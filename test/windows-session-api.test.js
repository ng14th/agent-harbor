import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once, EventEmitter } from 'node:events';
import { createServer } from 'node:net';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { WebSocket } from 'ws';
import { createMonitor } from '../server/index.js';

const id = 'tm-11111111-2222-4333-8444-555555555555';
const username = 'win-fixture', password = 'test-only-long-password';

test('Windows shell uses the normal auth gate, detaches and reattaches across two Node gateways', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'harbor-windows-api-'));
  const ownerEvents = new EventEmitter();
  let row, monitor, cookie = '', detachCount = 0, closeCount = 0, stopCount = 0, ownerReady = true;
  const initFixture = () => ({
    available: true,
    async list() {
      if (!ownerReady) throw new Error('client unavailable');
      return row ? [row] : [];
    },
    async create({ name, cwd, shell }) {
      row = { id, name, cwd, shell, kind: 'agent', provider: 'shell', accountId: null, status: 'running', attachable: true, pid: 4242 };
      return row;
    },
    async attach(sessionId) {
      assert.equal(row.id, sessionId);
      let output;
      return {
        onData(fn) { output = fn; fn('saved screen'); return { dispose() { output = null; } }; },
        onExit() { return { dispose() {} }; },
        write(input) { output?.('persistent PID 4242: ' + input); },
        resize() {},
        kill() { detachCount++; ownerEvents.emit('detach'); },
      };
    },
    async remove(sessionId) {
      if (row?.id !== sessionId) return false;
      row = null; stopCount++; return true;
    },
    close() { closeCount++; },
  });
  const probe = createServer(); probe.listen(0, '127.0.0.1'); await once(probe, 'listening');
  const { port } = probe.address(), origin = `http://127.0.0.1:${port}`;
  await new Promise(resolve => probe.close(resolve));
  async function start() {
    monitor = await createMonitor({ port, dataDir: directory, noVite: true, usageHome: directory, windowsSessions: initFixture() });
    monitor.server.listen(port, '127.0.0.1'); await once(monitor.server, 'listening');
  }
  t.after(async () => { try { await monitor?.close(); } finally { await rm(directory, { recursive: true, force: true }); } });
  await start();
  function request(path, options = {}) {
    const { method = 'GET', body, headers = {} } = options;
    return fetch(origin + '/api' + path, { method, headers: { Origin: origin, Cookie: cookie, Connection: 'close', ...body && { 'content-type': 'application/json' }, ...headers }, body: body && JSON.stringify(body) });
  }
  function rejectSocket(status, headers) {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(`ws://127.0.0.1:${port}/terminal/${id}`, { headers });
      ws.once('unexpected-response', (_req, res) => { res.resume(); assert.equal(res.statusCode, status); resolve(); });
      ws.once('error', reject);
      ws.once('open', () => { ws.terminate(); reject(new Error('Unexpected upgrade')); });
    });
  }
  async function verifyAttach() {
    const detached = once(ownerEvents, 'detach', { signal: AbortSignal.timeout(5000) });
    await Promise.all([detached, new Promise((resolve, reject) => {
      const ws = new WebSocket(`ws://127.0.0.1:${port}/terminal/${id}`, { headers: { Cookie: cookie, Origin: origin }, handshakeTimeout: 3000 });
      const events = [];
      const timer = setTimeout(() => { ws.terminate(); reject(new Error('WS fixture timed out')); }, 4000);
      ws.once('open', () => ws.send(JSON.stringify({ type: 'input', data: 'same process' })));
      ws.once('error', error => { clearTimeout(timer); reject(error); });
      ws.on('message', raw => {
        events.push(JSON.parse(raw.toString()));
        if (events.at(-1).data === 'persistent PID 4242: same process') ws.close();
      });
      ws.once('close', () => {
        clearTimeout(timer);
        try { assert.deepEqual(events, [{ type: 'reset' }, { type: 'output', data: 'saved screen' }, { type: 'output', data: 'persistent PID 4242: same process' }]); resolve(); }
        catch (error) { reject(error); }
      });
    })]);
  }
  assert.equal((await request('/overview')).status, 401);
  await rejectSocket(401, { Origin: origin });
  const setup = await request('/setup', { method: 'POST', body: { username, password } });
  assert.equal(setup.status, 201);
  cookie = setup.headers.get('set-cookie').split(';')[0];
  assert.equal((await request('/sessions', { method: 'POST', body: { provider: 'codex' } })).status, 400);
  assert.equal((await request('/team-runs', { method: 'POST', body: {} })).status, 409);
  const created = await request('/sessions', { method: 'POST', body: { name: 'test shell', provider: 'shell', shell: 'cmd', cwd: directory } });
  assert.equal(created.status, 201); assert.equal((await created.json()).backend, 'windows-conpty');
  const overview = await (await request('/overview')).json();
  assert.deepEqual(overview.windowsSessions, { available: true, shells: ['powershell', 'cmd'] });
  assert.deepEqual(overview.providers.filter(item => item.installed).map(item => item.id), ['shell']);
  assert.equal(overview.sessions[0].pid, 4242);
  ownerReady = false;
  const interrupted = await (await request('/overview')).json();
  assert.equal(interrupted.windowsSessions.available, false);
  assert.equal(interrupted.sessions[0].id, id); assert.equal(interrupted.sessions[0].attachable, false); assert.equal(interrupted.sessions[0].statusKnown, false);
  await rejectSocket(503, { Cookie: cookie, Origin: origin });
  ownerReady = true;
  await rejectSocket(403, { Cookie: cookie, Origin: 'http://invalid.test' });
  await verifyAttach();
  assert.equal(stopCount, 0);
  await monitor.close();
  monitor = null;
  assert.equal(closeCount, 1);
  assert.equal(detachCount, 1);
  await start();
  await verifyAttach();
  assert.equal((await request(`/sessions/${id}`, { method: 'DELETE' })).status, 200);
  assert.equal(stopCount, 1);
  await rejectSocket(404, { Cookie: cookie, Origin: origin });
});

test('Windows gateway with a legacy host reports unavailable without offering unsupported terminals', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'harbor-windows-legacy-'));
  const probe = createServer(); probe.listen(0, '127.0.0.1'); await once(probe, 'listening');
  const { port } = probe.address(), origin = `http://127.0.0.1:${port}`;
  await new Promise(resolve => probe.close(resolve));
  let monitor;
  t.after(async () => { try { await monitor?.close(); } finally { await rm(directory, { recursive: true, force: true }); } });
  monitor = await createMonitor({ port, dataDir: directory, noVite: true, usageHome: directory, windowsSessions: { available: false, close() {} } });
  monitor.server.listen(port, '127.0.0.1'); await once(monitor.server, 'listening');
  const cookie = 'tm_session=' + monitor.store.login().token;
  const headers = { Origin: origin, Cookie: cookie, Connection: 'close', 'Content-Type': 'application/json' };
  const overview = await (await fetch(origin + '/api/overview', { headers })).json();
  assert.deepEqual(overview.windowsSessions, { available: false, shells: ['powershell', 'cmd'], compatible: false });
  assert.equal(overview.providers.some(item => item.installed), false);
  const response = await fetch(origin + '/api/sessions', { method: 'POST', headers, body: JSON.stringify({ name: 'legacy', provider: 'shell', cwd: directory }) });
  assert.equal(response.status, 503);
  assert.match((await response.json()).error, /harbor-host\.exe/);
  assert.deepEqual(monitor.terminals.records(), []);
});
