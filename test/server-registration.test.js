import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { platform } from 'node:os';
import { createServer } from 'node:net';
import { openStore } from '../server/infrastructure/store.js';
import { createServers } from '../server/modules/servers/servers.js';
import { createMonitor } from '../server/index.js';

for (const existing of [false, true]) test(`local registration persists across restart (existing=${existing})`, () => {
  const directory = mkdtempSync('/tmp/tm-registration-');
  const store = openStore(directory);
  if (existing) store.set('admin', { username: 'existing-admin' });
  let servers = createServers(store, directory);
  try {
    assert.deepEqual(servers.list().map(row => row.id), existing ? ['local'] : []);
    servers.addLocal(); servers.addLocal();
    assert.deepEqual(servers.list().map(row => row.id), ['local']);
    const marker = join(directory, 'keep-profile'); writeFileSync(marker, 'keep');
    store.set('teamFolders', [{ id: 'keep-team' }]);
    assert.equal(servers.remove('local'), true);
    assert.equal(servers.remove('local'), false);
    servers.close(); servers = createServers(store, directory);
    assert.deepEqual(servers.list(), []);
    assert.equal(existsSync(marker), true);
    assert.deepEqual(store.get('teamFolders'), [{ id: 'keep-team' }]);
    const local = servers.addLocal();
    assert.equal(local.id, 'local');
    assert.equal(local.name, `${{ darwin: 'macOS', linux: 'Linux', win32: 'Windows' }[platform()] || platform()} - gốc`);
    assert.deepEqual(servers.list().map(row => row.id), ['local']);
  } finally { servers.close(); store.db.close(); rmSync(directory, { recursive: true, force: true }); }
});

test('a Node-only host can start, set up admin and register/remove local without tmux', async () => {
  const directory = mkdtempSync('/tmp/tm-node-only-'), previousPath = process.env.PATH;
  let monitor;
  process.env.PATH = directory;
  try {
    const reserve = createServer();
    await new Promise(resolve => reserve.listen(0, '127.0.0.1', resolve));
    const port = reserve.address().port;
    await new Promise(resolve => reserve.close(resolve));
    monitor = await createMonitor({ port, dataDir: directory, usageHome: directory, noVite: true });
    await new Promise(resolve => monitor.server.listen(port, '127.0.0.1', resolve));
    const base = 'http://127.0.0.1:' + port;
    let cookie = '';
    async function call(path, method = 'GET', body, headers = {}) {
      const response = await fetch(base + '/api' + path, { method, headers: { Origin: base, Cookie: cookie, 'Content-Type': 'application/json', ...headers }, ...(body ? { body: JSON.stringify(body) } : {}) });
      return { status: response.status, body: await response.json() };
    }
    assert.equal((await call('/servers/local', 'POST')).status, 401);
    assert.equal((await call('/setup', 'POST', { username: 'new-admin', password: 'fixture-long-password' })).status, 201);
    cookie = 'tm_session=' + monitor.store.login().token;
    assert.deepEqual((await call('/servers')).body, []);
    assert.equal((await call('/servers/local', 'POST', undefined, { Origin: 'https://untrusted.example' })).status, 403);
    const local = await call('/servers/local', 'POST');
    assert.equal(local.status, 201); assert.equal(local.body.type, 'local');
    assert.equal((await call('/servers/local', 'POST')).status, 201);
    assert.equal((await call('/servers')).body.length, 1);
    assert.equal((await call('/servers/local/check', 'POST')).status, 200);
    assert.throws(() => monitor.terminals.create({ name: 'Missing tmux', provider: 'shell', cwd: directory }), /tmux/);
    assert.equal(monitor.terminals.list().length, 0);
    assert.equal((await call('/servers/local', 'DELETE')).status, 200);
    assert.equal((await call('/servers/local', 'DELETE')).status, 404);
    assert.equal((await call('/servers/local/check', 'POST')).status, 404);
    assert.deepEqual((await call('/servers')).body, []);
    assert.equal(monitor.store.get('admin').username, 'new-admin');
    assert.equal((await call('/servers/local', 'POST')).status, 201);
  } finally {
    process.env.PATH = previousPath;
    await monitor?.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
