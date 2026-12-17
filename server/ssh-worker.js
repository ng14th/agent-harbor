import { createMonitor } from './index.js';
import { createPreviewWorker } from './modules/servers/ssh-preview.js';
import { hostname } from 'node:os';
import { createServer } from 'node:net';
import { WebSocket } from 'ws';

// This helper is reached only through the SSH user's authenticated stdio.
for (const key of ['TLS_CERT_FILE', 'TLS_KEY_FILE', 'LOCAL_PORT', 'ALLOWED_CLIENT_CIDRS', 'VPN_ONLY']) delete process.env[key];
const reserve = createServer(); await new Promise(resolve => reserve.listen(0, '127.0.0.1', resolve));
const port = reserve.address().port; await new Promise(resolve => reserve.close(resolve));
const base = `http://127.0.0.1:${port}`;
const monitor = await createMonitor({ port, localPort: 0, origin: base, allowedClientCidrs: ['127.0.0.0/8'], allowSetup: false, noVite: true, sessionCookieName: 'tm_session' });
await new Promise(resolve => monitor.server.listen(port, '127.0.0.1', resolve));
const sockets = new Map(), tokens = [];
let login;
function credentials() {
  if (!login || login.expires - Date.now() < 60_000) { login = monitor.store.login(); tokens.push(login.token); }
  return { Origin: base, Cookie: 'tm_session=' + login.token };
}
const write = frame => { if (process.stdout.writableLength > 16 * 1024 * 1024) process.exit(1); process.stdout.write(frame); };
const send = message => write(JSON.stringify(message) + '\n');
const previews = createPreviewWorker({
  blockedPorts: [port], send, write,
  async checkSession(sessionId, signal) {
    const response = await fetch(base + '/api/session-tools/' + encodeURIComponent(sessionId) + '/context', { headers: credentials(), signal, redirect: 'error' });
    await response.body?.cancel();
    if (response.status !== 200) throw Object.assign(new Error('Không tìm thấy phiên.'), { status: response.status });
  },
});
async function receive(message) {
  try {
    if (['preview-open-v1', 'preview-read-v1', 'preview-cancel-v1'].includes(message.type)) {
      await previews.receive(message);
    } else if (message.type === 'request') {
      if (typeof message.path !== 'string' || !message.path.startsWith('/api/') || /^\/api\/(auth|login|logout|setup|servers)(?:[/?]|$)/.test(message.path) || !['GET', 'POST', 'PUT', 'DELETE'].includes(message.method)) throw new Error();
      const response = await fetch(base + message.path, { method: message.method, headers: { ...credentials(), 'Content-Type': 'application/json' }, ...(message.body === undefined ? {} : { body: JSON.stringify(message.body) }), signal: AbortSignal.timeout(40_000) });
      send({ id: message.id, result: { status: response.status, body: await response.json() } });
    } else if (message.type === 'socket-open') {
      if (typeof message.channel !== 'string' || sockets.has(message.channel) || sockets.size >= 64 || !/^\/(terminal|team-runs)\/tm-[a-f0-9-]+$/.test(message.path)) throw new Error();
      const socket = new WebSocket(base.replace('http:', 'ws:') + message.path, { headers: credentials() }); sockets.set(message.channel, socket);
      socket.on('message', data => send({ type: 'socket-data', channel: message.channel, data: data.toString() }));
      socket.on('close', () => { sockets.delete(message.channel); send({ type: 'socket-close', channel: message.channel }); });
      socket.on('error', () => socket.close());
      await new Promise((resolve, reject) => { socket.once('open', resolve); socket.once('error', reject); });
      send({ id: message.id, result: { ok: true } });
    } else if (message.type === 'socket-write') {
      const socket = sockets.get(message.channel); if (socket?.readyState === WebSocket.OPEN && typeof message.data === 'string' && message.data.length <= 64 * 1024) socket.send(message.data);
    } else if (message.type === 'socket-close') sockets.get(message.channel)?.close();
  } catch { if (message.id) send({ id: message.id, error: 'Remote operation failed' }); }
}
let buffer = '', pending = 0;
process.stdin.setEncoding('utf8'); process.stdin.on('data', chunk => {
  buffer += chunk; if (buffer.length > 2 * 1024 * 1024) process.exit(1);
  const lines = buffer.split('\n'); buffer = lines.pop();
  for (const line of lines) { let message; try { message = JSON.parse(line); } catch { continue; } if (!message || typeof message !== 'object' || Array.isArray(message)) continue; if (++pending > 64) process.exit(1); receive(message).finally(() => pending--); }
});
let closing = false;
async function close() {
  if (closing) return; closing = true;
  previews.close();
  for (const socket of sockets.values()) socket.terminate();
  for (const token of tokens) monitor.store.logout(token);
  await monitor.close(); process.exit(0);
}
process.stdin.on('end', close); process.once('SIGTERM', close); process.once('SIGINT', close);
send({ type: 'ready', protocol: 1, previewV1: true, hostname: hostname(), platform: process.platform, nodeVersion: process.version });
