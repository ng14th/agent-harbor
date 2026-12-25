import { createServer } from 'node:net';
import { spawn, execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, chmodSync, rmSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir, userInfo } from 'node:os';
import { fileURLToPath } from 'node:url';
import { nativeBinary } from '../../runtime/native-runtime.js';
import { processTreeAsync } from '../terminals/terminal-lifecycle.js';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import pty from 'node-pty';

function passwordError() { return new Error('Mật khẩu máy chủ không đúng hoặc tài khoản thực thi không có quyền sudo.'); }
function passwordCommand(command, args, input, spawnProcess) {
  return new Promise((resolve, reject) => {
    let child;
    const timer = setTimeout(() => { child?.kill(); reject(passwordError()); }, 10000);
    try {
      child = spawnProcess(command, args, { stdio: ['pipe', 'ignore', 'ignore'] });
      child.once('error', () => { clearTimeout(timer); reject(passwordError()); });
      child.once('close', code => { clearTimeout(timer); code === 0 ? resolve() : reject(passwordError()); });
      child.stdin.on('error', () => {});
      child.stdin.end(input);
    } catch { clearTimeout(timer); reject(passwordError()); }
  });
}

export async function verifySudoPassword(password, { platform = process.platform, uid = process.getuid?.(), spawnPty = pty.spawn, spawnProcess = spawn, passwordHelper = ['/usr/sbin/unix_chkpwd', '/sbin/unix_chkpwd'].find(existsSync) } = {}) {
  if (typeof password !== 'string' || !password || password.length > 1024 || /[\r\n\0]/.test(password)) throw new Error('Nhập mật khẩu của tài khoản chạy agent trên máy chủ đang thực thi.');
  if (!['darwin', 'linux'].includes(platform)) throw Object.assign(new Error('Xác thực quyền sudo theo phiên hỗ trợ máy chủ macOS và Linux.'), { code: 'SUDO_SETUP_REQUIRED' });
  // Validate the account password independently of any existing NOPASSWD rules.
  if (platform === 'darwin') {
    await new Promise((resolve, reject) => {
      let sent = false, output = '', child;
      const timer = setTimeout(() => { child?.kill(); reject(passwordError()); }, 10000);
      try {
        child = spawnPty('/usr/bin/dscl', ['.', '-authonly', userInfo().username], { name: 'xterm', cols: 80, rows: 24, env: { PATH: '/usr/bin:/bin', LANG: 'en_US.UTF-8', LC_ALL: 'C' } });
        child.onData(data => {
          if (sent) return;
          output = (output + data).slice(-200);
          if (/password:/i.test(output)) { sent = true; output = ''; child.write(password + '\r'); }
        });
        child.onExit(({ exitCode }) => { clearTimeout(timer); sent && exitCode === 0 ? resolve() : reject(passwordError()); });
      } catch { clearTimeout(timer); reject(passwordError()); }
    });
  } else {
    if (!passwordHelper) throw Object.assign(new Error('Máy chủ Linux cần Linux-PAM unix_chkpwd để kiểm tra mật khẩu tài khoản thực thi.'), { code: 'SUDO_SETUP_REQUIRED' });
    if (Buffer.byteLength(password) > 512) throw passwordError();
    await passwordCommand(passwordHelper, [userInfo().username, 'nonull'], password + '\0', spawnProcess);
  }
  if (uid !== 0) await passwordCommand('/usr/bin/sudo', ['-S', '-k', '-p', '', '--', '/usr/bin/true'], password + '\n', spawnProcess);
  return true;
}

const quote = value => "'" + value.replace(/'/g, "'\"'\"'") + "'";
// The token is a capability but team agents share the same OS account. Do not
// trust it alone: verify the kernel's connected peer PID and the actual pane
// runner/leader ancestry. No peer-supplied PID is used as identity.
function socketPeerPid(socket, binary) {
  return new Promise(resolve => {
    let child, output = '', done = false;
    const finish = value => { if (done) return; done = true; clearTimeout(timer); resolve(value); };
    const timer = setTimeout(() => { child?.kill(); finish(null); }, 1000);
    try {
      child = spawn(binary, ['peer-pid'], { stdio: ['ignore', 'pipe', 'ignore', socket] });
      child.stdout.setEncoding('utf8'); child.stdout.on('data', chunk => {
        output += chunk; if (output.length > 64) { child.kill(); finish(null); }
      });
      child.once('error', () => finish(null));
      child.once('close', code => finish(code === 0 && /^[1-9]\d*\n?$/.test(output) && Number.isSafeInteger(Number(output)) ? Number(output) : null));
    } catch { finish(null); }
  });
}
function isDescendant(pid, leader, processes) {
  const parent = new Map(processes.map(row => [row.pid, row.ppid])), seen = new Set();
  for (let current = pid; current && !seen.has(current) && seen.size < 100; current = parent.get(current)) {
    if (current === leader) return true;
    seen.add(current);
  }
  return false;
}
export async function createSudoSession(password, { verify = verifySudoPassword, isActive = () => true, sudoCommand = '/usr/bin/sudo', uid = process.getuid?.(), teamRunnerPid = null, terminalPid = null, peerBinary = null } = {}) {
  if (await verify(password) !== true) throw passwordError();
  // Team grants are bound to a leader process, even when Workers have ordinary
  // full CLI access. Unsupported or old native binaries fail closed.
  const boundTeam = typeof teamRunnerPid === 'function' && uid !== 0;
  const boundTerminal = typeof terminalPid === 'function' && uid !== 0;
  if (boundTeam || boundTerminal) {
    try {
      peerBinary ||= nativeBinary('harbor-transport');
      if (execFileSync(peerBinary, ['peer-pid', '--probe'], { encoding: 'utf8', timeout: 1000, stdio: ['ignore', 'pipe', 'ignore'] }).trim() !== 'peer-pid-v1') throw new Error();
    } catch { throw Object.assign(new Error('Cần cập nhật native runtime để cấp sudo riêng cho Leader.'), { code: 'SUDO_SETUP_REQUIRED' }); }
  }
  const directory = mkdtempSync(join(tmpdir(), 'harbor-sudo-')); chmodSync(directory, 0o700);
  const socketPath = join(directory, 'auth.sock'), token = randomBytes(32).toString('hex');
  const askpass = join(directory, 'askpass'), wrapper = join(directory, 'sudo');
  if (uid === 0) {
    password = null;
    writeFileSync(wrapper, '#!/bin/sh\nexec "$@"\n', { mode: 0o700 });
    return { environment: { HARBOR_SUDO_WRAPPER: wrapper }, close() { rmSync(directory, { recursive: true, force: true }); } };
  }
  let secret = Buffer.from(password); password = null;
  const sockets = new Set(); let closed = false, boundLeader = null;
  const server = createServer(socket => {
    sockets.add(socket); socket.setTimeout(5000, () => socket.destroy());
    socket.on('error', () => {}); socket.on('close', () => sockets.delete(socket));
    let input = '';
    socket.on('data', chunk => {
      input += chunk;
      if (Buffer.byteLength(input) > 4096) { socket.destroy(); return; }
      if (!input.includes('\n')) return;
      let request; try { request = JSON.parse(input.split('\n')[0]); } catch { socket.destroy(); return; }
      const supplied = request?.token;
      const active = () => { try { return !closed && isActive(); } catch { return false; } };
      if (typeof supplied !== 'string' || Buffer.byteLength(supplied) !== Buffer.byteLength(token) || !timingSafeEqual(Buffer.from(supplied), Buffer.from(token)) || !active()) { socket.destroy(); return; }
      socket.removeAllListeners('data');
      if (!boundTeam && !boundTerminal) {
        socket.end(JSON.stringify({ password: secret.toString() }) + '\n'); return;
      }
      socket.pause();
      void (async () => {
        const peer = await socketPeerPid(socket, peerBinary);
        const runner = boundTeam ? teamRunnerPid() : terminalPid(), processes = await processTreeAsync();
        if (!Number.isSafeInteger(runner) || runner <= 0 || !peer || !processes || !active() || socket.destroyed) { socket.destroy(); return; }
        if (boundTerminal) {
          if(request.action !== undefined || !isDescendant(peer,runner,processes)) {socket.destroy();return;}
          socket.end(JSON.stringify({password:secret.toString()})+'\n');return;
        }
        if (request.action === 'bind_leader') {
          // Only the real managed runner may register its own direct Leader
          // child. A Worker cannot register itself even if it sees the token.
          if (peer !== runner || !Number.isSafeInteger(request.pid) || !processes.some(row => row.pid === request.pid && row.ppid === runner)) { socket.destroy(); return; }
          boundLeader = { runner, pid: request.pid };
          socket.end(JSON.stringify({ ok: true }) + '\n'); return;
        }
        if (request.action !== undefined || boundLeader?.runner !== runner || !processes.some(row => row.pid === boundLeader.pid && row.ppid === runner) || !isDescendant(peer, boundLeader.pid, processes)) { socket.destroy(); return; }
        if (!active() || socket.destroyed) { socket.destroy(); return; }
        socket.end(JSON.stringify({ password: secret.toString() }) + '\n');
      })().catch(() => socket.destroy());
    });
  });
  function close() {
    if (closed) return;
    closed = true; secret.fill(0); secret = Buffer.alloc(0);
    for (const socket of sockets) socket.destroy();
    server.close(); rmSync(directory, { recursive: true, force: true });
  }
  try {
    writeFileSync(askpass, '#!/bin/sh\nexec ' + quote(process.execPath) + ' ' + quote(fileURLToPath(new URL('./sudo-askpass.js', import.meta.url))) + '\n', { mode: 0o700 });
    writeFileSync(wrapper, '#!/bin/sh\nexec ' + quote(sudoCommand) + ' -A -k "$@"\n', { mode: 0o700 });
    await new Promise((resolve, reject) => { server.once('error', reject); server.listen(socketPath, resolve); });
    chmodSync(socketPath, 0o600);
    return { environment: { SUDO_ASKPASS: askpass, HARBOR_SUDO_SOCKET: socketPath, HARBOR_SUDO_TOKEN: token, HARBOR_SUDO_WRAPPER: wrapper, ...(boundTeam ? { HARBOR_SUDO_BIND_REQUIRED: '1' } : {}) }, close };
  } catch (error) { close(); throw error; }
}
