import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, mkdirSync, writeFileSync, symlinkSync, realpathSync, chmodSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { createServer } from 'node:net';
import { randomUUID } from 'node:crypto';
import { request as httpRequest } from 'node:http';
import { WebSocket } from 'ws';
import { createMonitor } from '../server/index.js';
import { codexUsage, validateManualUsage } from '../server/modules/accounts/usage.js';
import { attachmentChunk } from '../shared/attachment-limits.js';

const directory = mkdtempSync('/tmp/tm-test-');
let monitor, port, base, cookie, session;
const password = 'test-only-strong-password';

async function start() {
  monitor = await createMonitor({ port, dataDir: directory, noVite: true, usageHome: directory });
  await new Promise(resolve => monitor.server.listen(port, '127.0.0.1', resolve));
}
async function request(path, method = 'GET', body, overrides = {}) {
  const response = await fetch(base + '/api' + path, {
    method,
    headers: { Origin: base, Cookie: cookie || '', 'Content-Type': 'application/json', Connection: 'close', ...overrides },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { response, body: await response.json() };
}
function connect(id, headers = {}) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/terminal/${id}`, { headers: { Cookie: cookie, Origin: base, ...headers } });
    ws.once('open', () => resolve(ws));
    ws.once('error', reject);
    ws.once('unexpected-response', (req, res) => { res.resume(); reject(new Error(String(res.statusCode))); });
  });
}
function command(ws, input, expected) {
  return new Promise((resolve, reject) => {
    let output = '';
    const timer = setTimeout(() => { ws.off('message', onMessage); reject(new Error('Timed out waiting for terminal result')); }, 8000);
    function onMessage(raw) {
      const message = JSON.parse(raw.toString());
      if (message.type === 'output') output += message.data;
      if (output.includes(expected)) { clearTimeout(timer); ws.off('message', onMessage); resolve(output); }
    }
    ws.on('message', onMessage);
    ws.send(JSON.stringify({ type: 'input', data: input + '\r' }));
  });
}
async function disconnect(ws) { await new Promise(resolve => { ws.once('close', resolve); ws.close(); }); }

before(async () => {
  const reservation = createServer();
  await new Promise(resolve => reservation.listen(0, '127.0.0.1', resolve));
  port = reservation.address().port;
  await new Promise(resolve => reservation.close(resolve));
  base = `http://127.0.0.1:${port}`;
  await start();
});
after(async () => {
  if (monitor) {
    for (const row of monitor.terminals.list()) monitor.terminals.remove(row.id);
    await monitor.close();
  }
  rmSync(directory, { recursive: true, force: true });
});

test('anonymous access, Host and cross-site mutations are rejected', async () => {
  assert.equal((await request('/overview')).response.status, 401);
  assert.equal((await request('/directories?path=/')).response.status, 401);
  const hostStatus = await new Promise((resolve, reject) => {
    const req = httpRequest(base + '/api/auth', { headers: { Host: 'untrusted.test' } }, response => { response.resume(); resolve(response.statusCode); });
    req.on('error', reject); req.end();
  });
  assert.equal(hostStatus, 421);
  assert.equal((await request('/setup', 'POST', { username: 'admin', password }, { Origin: 'https://attacker.test' })).response.status, 403);
  assert.equal((await request('/setup', 'POST', { username: 'admin', password }, { 'X-Forwarded-For': '127.0.0.1' })).response.status, 403);
});

test('setup enforces password length and stores only a hash', async () => {
  assert.equal((await request('/setup', 'POST', { username: 'admin', password: 'short' })).response.status, 400);
  const result = await request('/setup', 'POST', { username: 'admin', password });
  assert.equal(result.response.status, 201);
  const header = result.response.headers.get('set-cookie');
  assert.match(header, /HttpOnly/);
  assert.match(header, /SameSite=Strict/);
  cookie = header.split(';')[0];
  assert.notEqual(monitor.store.get('admin').password.hash, password);
  assert.equal((await request('/setup', 'POST', { username: 'other', password })).response.status, 409);
});

test('invalid credentials and invalid session inputs are rejected', async () => {
  assert.equal((await request('/login', 'POST', { username: 'admin', password: 'wrong' })).response.status, 401);
  assert.equal((await request('/sessions', 'POST', { name: 'bad', provider: 'shell; touch /tmp/pwned', cwd: '/tmp' })).response.status, 400);
  assert.equal((await request('/sessions', 'POST', { name: 'bad', provider: 'shell', cwd: '/missing-directory' })).response.status, 400);
  assert.equal((await request('/sessions', 'POST', { name: '', provider: 'shell', cwd: '/tmp' })).response.status, 400);
});

test('directory browser lists only Mac folders, follows symlinks and reports invalid or inaccessible paths', async () => {
  const root = join(directory, 'folder browser');
  mkdirSync(join(root, 'Thư mục & "agent"'), { recursive: true });
  mkdirSync(join(root, '.hidden'));
  writeFileSync(join(root, 'not-a-folder.txt'), 'not a directory');
  symlinkSync(join(root, '.hidden'), join(root, 'folder-link'));
  symlinkSync(join(root, 'missing'), join(root, 'broken-link'));
  const listing = await request('/directories?path=' + encodeURIComponent(root));
  assert.equal(listing.response.status, 200);
  assert.equal(listing.body.path, realpathSync(root));
  assert.equal(listing.body.parent, realpathSync(directory));
  assert.deepEqual(listing.body.directories.map(row => row.name).sort(), ['.hidden', 'Thư mục & "agent"', 'folder-link'].sort());
  const linked = await request('/directories?path=' + encodeURIComponent(join(root, 'folder-link')));
  assert.equal(linked.body.path, realpathSync(join(root, '.hidden')));
  assert.deepEqual(linked.body.directories, []);
  assert.equal((await request('/directories?path=/')).body.parent, null);
  assert.equal((await request('/directories?path=relative/path')).response.status, 400);
  assert.equal((await request('/directories?path=a&path=b')).response.status, 400);
  assert.equal((await request('/directories?path=' + encodeURIComponent(join(root, 'missing')))).response.status, 404);
  assert.equal((await request('/directories?path=' + encodeURIComponent(join(root, 'not-a-folder.txt')))).response.status, 404);
  const inaccessible = join(root, 'no-access');
  mkdirSync(inaccessible);
  chmodSync(inaccessible, 0o000);
  try { assert.equal((await request('/directories?path=' + encodeURIComponent(inaccessible))).response.status, 403); }
  finally { chmodSync(inaccessible, 0o700); }
});

test('a folder returned by the browser becomes the real terminal working directory', async () => {
  const listing = await request('/directories?path=' + encodeURIComponent(join(directory, 'folder browser')));
  const chosen = listing.body.directories.find(row => row.name === 'Thư mục & "agent"');
  const created = await request('/sessions', 'POST', { name: 'Chosen directory', provider: 'shell', cwd: chosen.path });
  assert.equal(created.response.status, 201);
  try {
    const ws = await connect(created.body.id);
    try { await command(ws, 'printf "CHOSEN_DIR:%s\\n" "$PWD"', `CHOSEN_DIR:${realpathSync(chosen.path)}`); }
    finally { await disconnect(ws); }
  } finally { await request(`/sessions/${created.body.id}`, 'DELETE'); }
});

test('a real PTY preserves shell state across browser disconnects and concurrent viewers', async () => {
  const result = await request('/sessions', 'POST', { name: 'Persistence check', provider: 'shell', cwd: '/tmp' });
  assert.equal(result.response.status, 201);
  session = result.body;
  const ws = await connect(session.id);
  await command(ws, 'export TM_PERSIST_VALUE=harbor_739; printf "READY:%s\\n" "$TM_PERSIST_VALUE"', 'READY:harbor_739');
  const second = await connect(session.id);
  await disconnect(ws);
  await command(second, 'printf "SURVIVED:%s\\n" "$TM_PERSIST_VALUE"', 'SURVIVED:harbor_739');
  second.send(JSON.stringify({ type: 'resize', cols: 101, rows: 29 }));
  await command(second, 'printf "SIZE:"; stty size', '29 101');
  await disconnect(second);
  assert.equal((await request('/overview')).body.sessions[0].status, 'running');
});

test('terminal discovery preserves running state without a UTF-8 locale', () => {
  const locale = { LANG: process.env.LANG, LC_ALL: process.env.LC_ALL };
  process.env.LANG = 'C';
  process.env.LC_ALL = 'C';
  try {
    const active = monitor.terminals.list().find(row => row.id === session.id);
    assert.equal(active.status, 'running');
    assert.equal(active.attachable, true);
  } finally {
    for (const [key, value] of Object.entries(locale)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});

test('service restart retains terminal, metadata, authentication and process state', async () => {
  await monitor.close();
  await start();
  assert.equal((await request('/auth')).body.authenticated, true);
  assert.equal((await request('/overview')).body.sessions[0].id, session.id);
  const ws = await connect(session.id);
  await command(ws, 'printf "RESTARTED:%s\\n" "$TM_PERSIST_VALUE"', 'RESTARTED:harbor_739');
  await disconnect(ws);
});

test('WebSocket rejects missing authentication and a foreign Origin', async () => {
  await assert.rejects(connect(session.id, { Cookie: '' }), /401/);
  await assert.rejects(connect(session.id, { Origin: 'https://attacker.test' }), /403/);
});

test('sign-in cookie opens the workspace and uploads a multi-chunk PNG to the session', async () => {
  const login = await request('/login', 'POST', { username: 'admin', password }, { Cookie: '' });
  assert.equal(login.response.status, 200);
  const headers = { Cookie: login.response.headers.get('set-cookie').split(';')[0] };
  assert.equal((await request('/auth', 'GET', undefined, headers)).body.authenticated, true);
  assert.equal((await request('/overview', 'GET', undefined, headers)).response.status, 200);

  const png = Buffer.concat([Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/WZkAAAAASUVORK5CYII=', 'base64'), Buffer.alloc(attachmentChunk)]);
  const upload = { id: randomUUID(), name: 'IMG_6113.png', device: 'client', kind: 'file', size: png.length };
  for (let offset = 0; offset < png.length; offset += attachmentChunk) {
    const chunk = png.subarray(offset, offset + attachmentChunk);
    const stored = await request('/attachments/stage', 'POST', { ...upload, offset, last: offset + chunk.length === png.length, data: chunk.toString('base64') }, headers);
    assert.equal(stored.response.status, 201, JSON.stringify(stored.body));
  }
  const saved = await request('/attachments/commit', 'POST', { scopeId: session.id, ids: [upload.id] }, headers);
  assert.equal(saved.response.status, 201, JSON.stringify(saved.body));
  assert.equal(saved.body.items[0].name, 'IMG_6113.png');
  const tooLarge = await request('/attachments/stage', 'POST', { data: 'A'.repeat(769 * 1024) }, headers);
  assert.equal(tooLarge.response.status, 413);
  await request('/logout', 'POST', {}, headers);
});

test('discard removes staged bytes and prevents a late upload from recreating the draft', async () => {
  const data = Buffer.alloc(attachmentChunk).toString('base64');
  for (const last of [false, true]) {
    const id = randomUUID();
    const upload = { id, name: 'clip.mp4', device: 'client', kind: 'file', size: last ? attachmentChunk : attachmentChunk + 1, offset: 0, last, data };
    const staging = join(directory, 'attachment-staging', id);
    assert.equal((await request('/attachments/stage', 'POST', upload)).response.status, 201);
    assert.equal((await request('/attachments/stage/' + id, 'DELETE', undefined, { Cookie: '' })).response.status, 401);
    assert.equal(existsSync(staging), true);
    assert.equal((await request('/attachments/stage/' + id, 'DELETE')).response.status, 200);
    assert.equal(existsSync(staging), false);
    assert.equal((await request('/attachments/stage', 'POST', upload)).response.status, 409);
    assert.equal(existsSync(staging), false);
  }
});

test('manual usage has explicit provenance and rejects invalid percentages/costs', async () => {
  assert.equal((await request('/usage/claude', 'PUT', { remainingPercent: 101 })).response.status, 400);
  assert.equal((await request('/usage/claude', 'PUT', { apiCostUsd: -1 })).response.status, 400);
  assert.equal((await request('/usage/claude', 'PUT', { resetAt: 'invalid' })).response.status, 400);
  const report = await request('/usage/claude', 'PUT', { remainingPercent: 42, apiCostUsd: 12.50, apiBudgetUsd: 20 });
  assert.equal(report.body.source, 'Nhập tay');
  assert.equal((await request('/usage')).body.find(row => row.provider === 'claude').manual.apiCostUsd, 12.50);
  assert.equal(validateManualUsage({}).remainingPercent, null);
});

test('Codex log parsing uses event times, separates quota windows and ignores broken lines', async () => {
  const logs = join(directory, '.codex/sessions/2026/12/04');
  mkdirSync(logs, { recursive: true });
  writeFileSync(join(logs, 'sample.jsonl'), 'broken\n' + JSON.stringify({ timestamp: new Date().toISOString(), payload: { type: 'token_count', rate_limits: { primary: { used_percent: 20, window_minutes: 300, resets_at: Date.now() / 1000 + 3600 }, secondary: { used_percent: 45, window_minutes: 10080, resets_at: Date.now() / 1000 - 1 } }, info: { total_token_usage: { total_tokens: 12345 } } } }) + '\n');
  const result = await codexUsage(directory);
  assert.equal(result.windows[0].remainingPercent, 80);
  assert.equal(result.windows[0].expired, false);
  assert.equal(result.windows[1].remainingPercent, 55);
  assert.equal(result.windows[1].expired, true);
  assert.equal(result.tokens.total_tokens, 12345);
});

test('logout closes open sockets and revokes the session without stopping agents', async () => {
  const ws = await connect(session.id);
  const closed = new Promise(resolve => ws.once('close', resolve));
  assert.equal((await request('/logout', 'POST', {})).response.status, 200);
  assert.equal(await closed, 4001);
  assert.equal((await request('/overview')).response.status, 401);
  assert.equal(monitor.terminals.list()[0].status, 'running');
});

test('login is rate limited after repeated failures', async () => {
  for (let attempt = 0; attempt < 10; attempt++) assert.equal((await request('/login', 'POST', { username: 'admin', password: 'wrong' })).response.status, 401);
  assert.equal((await request('/login', 'POST', { username: 'admin', password })).response.status, 429);
});
