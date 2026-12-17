import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { hostname, platform } from 'node:os';
import { join, isAbsolute, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { mkdirSync, writeFileSync, readFileSync, chmodSync, statSync, rmSync } from 'node:fs';
import { pullPreview } from './ssh-preview.js';
import { NativeRuntime, nativeBinary } from '../../runtime/native-runtime.js';

const quote = value => "'" + String(value).replace(/'/g, "'\"'\"'") + "'";
const failure = () => Object.assign(new Error('Không kết nối được SSH. Kiểm tra proxy/Jump Host, xác thực, known_hosts, Node.js/tmux và thư mục Agent Harbor trên máy đích.'), { status: 502 });
const validHost = value => typeof value === 'string' && value.length <= 253 && /^(?:[a-zA-Z0-9][a-zA-Z0-9._-]*|[a-fA-F0-9:]+)$/.test(value);
export function sshArguments(profile, secretFile, proxyBinary) {
  const path = profile.appPath.startsWith('~/') ? '"$HOME"/' + quote(profile.appPath.slice(2)) : quote(profile.appPath);
  const proxy = profile.proxy;
  const safe = value => quote(value).replace(/%/g, '%%');
  let proxyCommand;
  if (proxy?.type === 'jump') proxyCommand = ['ssh', '-T', '-o', 'BatchMode=yes', '-o', 'StrictHostKeyChecking=yes', '-o', 'ForwardAgent=no', '-o', 'ConnectTimeout=10', ...(proxy.port ? ['-p', String(proxy.port)] : []), ...(proxy.username ? ['-l', proxy.username] : []), ...(proxy.identityFile ? ['-i', proxy.identityFile] : [])].map(safe).join(' ') + " -W '[%h]:%p' " + safe(proxy.host);
  else if (['socks5', 'http'].includes(proxy?.type)) {
    const helper = proxyBinary ? [proxyBinary, 'proxy'] : [process.execPath, fileURLToPath(new URL('./ssh-proxy.js', import.meta.url))];
    proxyCommand = [...helper, secretFile].map(safe).join(' ') + " '%h' '%p'";
  }
  return ['-T', '-o', 'StrictHostKeyChecking=yes', '-o', 'ForwardAgent=no', '-o', 'ClearAllForwardings=yes', '-o', 'ConnectTimeout=10', '-o', 'ServerAliveInterval=15', '-o', 'ServerAliveCountMax=3',
    '-o', `BatchMode=${profile.authMethod === 'password' ? 'no' : 'yes'}`, ...(profile.authMethod === 'password' ? ['-o', 'NumberOfPasswordPrompts=1', '-o', 'PreferredAuthentications=password,keyboard-interactive'] : []),
    ...(profile.port ? ['-p', String(profile.port)] : []), ...(profile.username ? ['-l', profile.username] : []), ...(profile.identityFile && profile.authMethod !== 'password' ? ['-i', profile.identityFile] : []),
    ...(proxyCommand ? ['-o', 'ProxyCommand=' + proxyCommand] : []), profile.host, `cd ${path} && exec node server/ssh-worker.js`];
}

class Connection {
  constructor(profile, secretFile, sshCommand, native, proxyBinary) {
    this.pending = new Map(); this.channels = new Map(); this.status = 'connecting'; this.counter = 0;
    const env = { ...process.env };
    for (const name of Object.keys(env)) if (/^(OPENAI_|CODEX_|ANTHROPIC_|CLAUDE_|GEMINI_|HARBOR_API_)/.test(name) || name === 'GOOGLE_API_KEY') delete env[name];
    if (profile.authMethod === 'password') Object.assign(env, { SSH_ASKPASS: fileURLToPath(new URL('./ssh-askpass.js', import.meta.url)), SSH_ASKPASS_REQUIRE: 'force', DISPLAY: env.DISPLAY || ':0', HARBOR_SSH_SECRET_FILE: secretFile });
    this.ready = new Promise((resolve, reject) => { this.resolveReady = resolve; this.rejectReady = reject; });
    this.timer = setTimeout(() => this.close(), 20_000);
    const receive = message => {
      if (!message || typeof message !== 'object' || Array.isArray(message)) return;
      if (message.type === 'ready' && message.protocol === 1 && this.status === 'connecting') {
        if (![ ['hostname', 256], ['platform', 40], ['nodeVersion', 40] ].every(([key, limit]) => typeof message[key] === 'string' && message[key].length > 0 && message[key].length <= limit && !/[\x00-\x1f]/.test(message[key]))) { this.close(); return; }
        this.previewV1 = message.previewV1 === true;
        this.status = 'connected'; this.info = { hostname: message.hostname, platform: message.platform, nodeVersion: message.nodeVersion };
        clearTimeout(this.timer); this.resolveReady();
      } else if (message.id && this.pending.has(message.id)) {
        const pending = this.pending.get(message.id); this.pending.delete(message.id); clearTimeout(pending.timer);
        if (message.error || pending.binary !== Buffer.isBuffer(message.result)) pending.reject(failure());
        else pending.resolve(message.result);
      } else if (message.type === 'socket-data') {
        if (typeof message.data !== 'string' || message.data.length > 2 * 1024 * 1024) { this.close(); return; }
        this.channels.get(message.channel)?.data(message.data);
      } else if (message.type === 'socket-close') { this.channels.get(message.channel)?.close(); this.channels.delete(message.channel); }
    };
    if (native) {
      this.native = native; this.nativeId = randomUUID();
      const onMessage = event => { if (event.connection === this.nativeId) receive(event.message); };
      const onClose = event => { if (event.connection === this.nativeId) this.close(); };
      const onExit = () => this.close();
      native.on('ssh-message', onMessage); native.on('ssh-close', onClose); native.on('closed', onExit);
      this.detach = () => { native.off('ssh-message', onMessage); native.off('ssh-close', onClose); native.off('closed', onExit); };
      native.ready.then(() => {
        if (this.status !== 'closed') return native.request('ssh-open', { connection: this.nativeId, previewV1: native.previewV1, command: sshCommand, args: sshArguments(profile, secretFile, native.proxyV1 ? proxyBinary : undefined), env });
      }).catch(() => this.close());
      return;
    }
    this.child = spawn(sshCommand, sshArguments(profile, secretFile), { env, stdio: ['pipe', 'pipe', 'pipe'] });
    let buffer = '';
    this.child.stdout.setEncoding('utf8');
    this.child.stdout.on('data', chunk => {
      buffer += chunk.toString(); if (buffer.length > 16 * 1024 * 1024) { this.close(); return; }
      const lines = buffer.split('\n'); buffer = lines.pop();
      for (const line of lines) {
        let message; try { message = JSON.parse(line); } catch { continue; }
        receive(message);
      }
    });
    this.child.stderr.resume();
    this.child.stdin.on('error', () => this.close()); this.child.on('error', () => this.close()); this.child.on('exit', () => this.close());
  }
  send(message) {
    if (this.status === 'closed') throw failure();
    if (this.native) { this.native.send({ type: 'ssh-send', connection: this.nativeId, message }); return; }
    if (this.child.stdin.writableLength > 8 * 1024 * 1024) throw failure();
    this.child.stdin.write(JSON.stringify(message) + '\n');
  }
  async request(type, fields) {
    await this.ready;
    if (this.pending.size >= 64) throw failure();
    return new Promise((resolve, reject) => {
      const id = String(++this.counter), timer = setTimeout(() => { this.pending.delete(id); reject(failure()); }, 45_000);
      this.pending.set(id, { resolve, reject, timer, binary: type === 'preview-read-v1' });
      try { this.send({ id, type, ...fields }); } catch (error) { clearTimeout(timer); this.pending.delete(id); reject(error); }
    });
  }
  async socket(path, handlers) {
    const channel = randomUUID(); this.channels.set(channel, handlers);
    try { await this.request('socket-open', { path, channel }); }
    catch (error) { this.channels.delete(channel); throw error; }
    return { send: data => this.send({ type: 'socket-write', channel, data }), close: () => { this.channels.delete(channel); try { this.send({ type: 'socket-close', channel }); } catch {} } };
  }
  close() {
    if (this.status === 'closed') return;
    this.status = 'closed'; clearTimeout(this.timer); this.rejectReady(failure());
    if (this.native) { this.detach(); try { this.native.send({ type: 'ssh-close', connection: this.nativeId }); } catch {} }
    else this.child.kill('SIGTERM');
    for (const pending of this.pending.values()) { clearTimeout(pending.timer); pending.reject(failure()); } this.pending.clear();
    for (const handlers of this.channels.values()) handlers.close(); this.channels.clear();
  }
}

export function createServers(store, directory, { sshCommand = 'ssh', transportBinary = nativeBinary('harbor-transport'), proxyHelper = process.env.HARBOR_PROXY_HELPER } = {}) {
  const connections = new Map(), errors = new Map();
  // Prefer Go for eligible proxy links; the manager's handshake still gates selection.
  const preferGoProxy = proxyHelper === undefined || proxyHelper === '' || proxyHelper === 'go';
  const proxyBinary = preferGoProxy && transportBinary ? resolve(transportBinary) : undefined;
  let transport, closed = false;
  const secrets = join(directory, 'ssh-secrets'); mkdirSync(secrets, { recursive: true, mode: 0o700 }); chmodSync(secrets, 0o700);
  const saved = () => store.get('servers') || [];
  // Existing installations keep their local workspace; new installations opt in.
  if (store.get('localServerEnabled') === null) store.set('localServerEnabled', Boolean(store.get('admin') || store.db.prepare('SELECT id FROM terminals LIMIT 1').get() || store.db.prepare('SELECT id FROM accounts LIMIT 1').get()));
  const local = () => {
    const os = platform(), name = { darwin: 'macOS', linux: 'Linux', win32: 'Windows' }[os] || os;
    return { id: 'local', name: `${name} - gốc`, type: 'local', hostname: hostname(), platform: os };
  };
  const get = id => id === 'local' ? (store.get('localServerEnabled') ? local() : undefined) : saved().find(row => row.id === id);
  const secretFile = id => join(secrets, id + '.json');
  const readSecret = id => { try { return JSON.parse(readFileSync(secretFile(id), 'utf8')); } catch { return {}; } };
  function snapshot(profile) {
    const secret = profile.type === 'ssh' ? readSecret(profile.id) : {};
    return { ...profile, status: profile.type === 'local' ? 'connected' : connections.get(profile.id)?.status || 'disconnected', ...(connections.get(profile.id)?.info ? { remote: connections.get(profile.id).info } : {}), passwordConfigured: Boolean(secret.password), proxyPasswordConfigured: Boolean(secret.proxyPassword), error: errors.get(profile.id) || null };
  }
  function save(input, id) {
    const previous = id && get(id); if (id && (!previous || id === 'local')) throw Object.assign(new Error('Không chỉnh sửa được máy chủ này.'), { status: 404 });
    if (!id && saved().length >= 50) throw new Error('Tối đa 50 máy chủ SSH.');
    const value = { ...previous, ...input }, authMethod = value.authMethod || 'key';
    if (typeof value.name !== 'string' || !value.name.trim() || value.name.length > 80 || typeof value.host !== 'string' || !/^(?:[a-zA-Z0-9][a-zA-Z0-9._-]*|[a-fA-F0-9:]+)$/.test(value.host) || value.host.length > 253) throw new Error('Tên hoặc host SSH không hợp lệ.');
    if (value.username && (typeof value.username !== 'string' || !/^[a-zA-Z0-9_][a-zA-Z0-9_.-]{0,63}$/.test(value.username))) throw new Error('Username SSH không hợp lệ.');
    const port = value.port === '' || value.port == null ? null : Number(value.port);
    if (port !== null && (!Number.isInteger(port) || port < 1 || port > 65535)) throw new Error('Port SSH cần từ 1–65535.');
    if (!['key', 'password'].includes(authMethod)) throw new Error('Chọn xác thực SSH key hoặc mật khẩu.');
    if (typeof value.appPath !== 'string' || !/^(\/|~\/)/.test(value.appPath) || value.appPath.length > 1000 || /[\0\r\n]/.test(value.appPath)) throw new Error('Folder Agent Harbor phải là đường dẫn tuyệt đối hoặc bắt đầu bằng ~/.');
    if (value.identityFile && (!isAbsolute(value.identityFile) || !statSync(value.identityFile, { throwIfNoEntry: false })?.isFile())) throw new Error('File SSH key phải tồn tại trên máy chạy giao diện.');
    const profile = { id: id || 'server-' + randomUUID(), type: 'ssh', name: value.name.trim(), host: value.host, username: value.username || '', port, authMethod, identityFile: value.identityFile || '', appPath: value.appPath };
    const proxy = value.proxy || { type: 'none' };
    if (!['none', 'socks5', 'http', 'jump'].includes(proxy.type)) throw new Error('Loại proxy không hợp lệ.');
    if (proxy.type !== 'none') {
      const proxyPort = proxy.port === '' || proxy.port == null ? (proxy.type === 'jump' ? null : NaN) : Number(proxy.port);
      if (!validHost(proxy.host) || (proxyPort !== null && (!Number.isInteger(proxyPort) || proxyPort < 1 || proxyPort > 65535))) throw new Error('Host hoặc port proxy không hợp lệ.');
      if (proxy.username && (typeof proxy.username !== 'string' || Buffer.byteLength(proxy.username) > 255 || /[\x00-\x1f:]/.test(proxy.username) || (proxy.type === 'jump' && !/^[a-zA-Z0-9_][a-zA-Z0-9_.-]{0,63}$/.test(proxy.username)))) throw new Error('Username proxy không hợp lệ.');
      if (proxy.type === 'jump' && proxy.identityFile && (typeof proxy.identityFile !== 'string' || /[\0\r\n]/.test(proxy.identityFile) || !isAbsolute(proxy.identityFile) || !statSync(proxy.identityFile, { throwIfNoEntry: false })?.isFile())) throw new Error('File SSH key của Jump Host phải tồn tại.');
      profile.proxy = { type: proxy.type, host: proxy.host, port: proxyPort, username: proxy.username || '', ...(proxy.type === 'jump' ? { identityFile: proxy.identityFile || '' } : {}) };
    } else profile.proxy = { type: 'none' };
    const secret = readSecret(profile.id);
    if (input.password !== undefined && (typeof input.password !== 'string' || !input.password || input.password.length > 4096 || /[\0\r\n]/.test(input.password))) throw new Error('Mật khẩu SSH không hợp lệ.');
    if (authMethod === 'password' && !input.password && !secret.password) throw new Error('Nhập mật khẩu SSH.');
    if (input.password) secret.password = input.password;
    if (authMethod === 'key') delete secret.password;
    if (input.proxyPassword !== undefined && (typeof input.proxyPassword !== 'string' || !input.proxyPassword || Buffer.byteLength(input.proxyPassword) > (proxy.type === 'socks5' ? 255 : 4096) || /[\0\r\n]/.test(input.proxyPassword))) throw new Error('Mật khẩu proxy không hợp lệ.');
    if (JSON.stringify(previous?.proxy) !== JSON.stringify(profile.proxy)) delete secret.proxyPassword;
    if (input.proxyPassword) secret.proxyPassword = input.proxyPassword;
    if (['socks5', 'http'].includes(proxy.type)) {
      if (profile.proxy.username && !secret.proxyPassword) throw new Error('Nhập mật khẩu proxy.');
      if (!profile.proxy.username) delete secret.proxyPassword;
      secret.proxy = profile.proxy;
    } else { delete secret.proxy; delete secret.proxyPassword; }
    if (Object.keys(secret).length) { writeFileSync(secretFile(profile.id), JSON.stringify(secret), { mode: 0o600 }); chmodSync(secretFile(profile.id), 0o600); }
    else rmSync(secretFile(profile.id), { force: true });
    connections.get(profile.id)?.close(); connections.delete(profile.id); errors.delete(profile.id);
    store.set('servers', [...saved().filter(row => row.id !== profile.id), profile]); return snapshot(profile);
  }
  async function connection(id) {
    if (closed) throw failure();
    const profile = get(id); if (!profile || id === 'local') throw Object.assign(new Error('Không tìm thấy máy chủ SSH.'), { status: 404 });
    let current = connections.get(id);
    if (!current || current.status === 'closed') {
      if (transportBinary && (!transport || transport.closed)) transport = new NativeRuntime(transportBinary, 'go-transport');
      current = new Connection(profile, secretFile(id), sshCommand, transport, proxyBinary); connections.set(id, current);
    }
    try { await current.ready; errors.delete(id); return current; }
    catch (error) { errors.set(id, error.message); throw error; }
  }
  return {
    get, save, list: () => [get('local'), ...saved()].filter(Boolean).map(snapshot),
    addLocal() { store.set('localServerEnabled', true); return snapshot(local()); },
    async check(id) { const profile = get(id); if (!profile) throw Object.assign(new Error('Không tìm thấy máy chủ.'), { status: 404 }); if (id !== 'local') await connection(id); return snapshot(profile); },
    async request(id, fields) { return (await connection(id)).request('request', fields); },
    async preview(id, sessionId, input, signal) { return pullPreview(await connection(id), sessionId, input, signal); },
    async socket(id, path, handlers) { return (await connection(id)).socket(path, handlers); },
    remove(id) { if (!get(id)) return false; if (id === 'local') { store.set('localServerEnabled', false); return true; } connections.get(id)?.close(); connections.delete(id); errors.delete(id); store.set('servers', saved().filter(row => row.id !== id)); rmSync(secretFile(id), { force: true }); return true; },
    close() { closed = true; for (const current of connections.values()) current.close(); connections.clear(); transport?.close(); },
  };
}
