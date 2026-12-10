import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { createServer } from 'node:net';
import { request } from 'node:http';
import { createMonitor } from '../server/index.js';

async function fixture({ dockerSetup = false, allowSetup = true, origin = 'http://localhost:4310' } = {}, run) {
  const directory = mkdtempSync('/tmp/tm-docker-setup-');
  const reserve = createServer();
  await new Promise(resolve => reserve.listen(0, '127.0.0.1', resolve));
  const port = reserve.address().port;
  await new Promise(resolve => reserve.close(resolve));
  const previous = process.env.DOCKER_LOCAL_SETUP;
  let monitor;
  try {
    if (dockerSetup) process.env.DOCKER_LOCAL_SETUP = '1'; else delete process.env.DOCKER_LOCAL_SETUP;
    try { monitor = await createMonitor({ port, dataDir: join(directory, 'data'), usageHome: directory, noVite: true, origin, allowSetup }); }
    finally { if (previous === undefined) delete process.env.DOCKER_LOCAL_SETUP; else process.env.DOCKER_LOCAL_SETUP = previous; }
    await new Promise(resolve => monitor.server.listen(port, '127.0.0.1', resolve));
    const call = (path, { method = 'GET', host = new URL(origin).host, headers = {}, body } = {}) => new Promise((resolve, reject) => {
      const req = request({ hostname: '127.0.0.1', port, path, method, headers: { Host: host, Origin: origin, 'Content-Type': 'application/json', Connection: 'close', ...headers } }, res => {
        let content = '';
        res.setEncoding('utf8'); res.on('data', chunk => { content += chunk; });
        res.on('end', () => resolve({ status: res.statusCode, body: JSON.parse(content) }));
      });
      req.on('error', reject); req.end(body === undefined ? undefined : JSON.stringify(body));
    });
    await run({ call, monitor, port });
  } finally { await monitor?.close(); rmSync(directory, { recursive: true, force: true }); }
}

const credentials = { username: 'docker-test', password: 'Docker-fixture-password-739' };

test('native bootstrap keeps its original loopback port restriction without Docker opt-in', async () => {
  await fixture({}, async ({ call, port }) => {
    const remapped = await call('/api/auth');
    assert.equal(remapped.status, 200); assert.equal(remapped.body.setupAllowed, false);
    assert.equal((await call('/api/setup', { method: 'POST', body: credentials })).status, 403);
    const native = await call('/api/auth', { host: `localhost:${port}` });
    assert.equal(native.body.setupAllowed, true);
  });
});

test('Docker bootstrap supports an exact remapped localhost origin without trusting proxy headers', async () => {
  await fixture({ dockerSetup: true }, async ({ call, monitor }) => {
    assert.equal((await call('/api/auth')).body.setupAllowed, true);
    assert.equal((await call('/api/auth', { host: 'attacker.example' })).status, 421);
    assert.equal((await call('/api/setup', { method: 'POST', headers: { Origin: 'https://attacker.example' }, body: credentials })).status, 403);
    for (const headers of [{ 'X-Forwarded-For': '127.0.0.1' }, { 'CF-Connecting-IP': '127.0.0.1' }]) {
      assert.equal((await call('/api/auth', { headers })).body.setupAllowed, false);
      assert.equal((await call('/api/setup', { method: 'POST', headers, body: credentials })).status, 403);
    }
    assert.equal(monitor.store.get('admin'), null);
    assert.equal((await call('/api/setup', { method: 'POST', body: credentials })).status, 201);
    assert.equal(monitor.store.get('admin').username, credentials.username);
    assert.ok(!JSON.stringify(monitor.store.get('admin')).includes(credentials.password));
    assert.equal((await call('/api/setup', { method: 'POST', body: credentials })).status, 409);
  });
});

test('Docker opt-in cannot override disabled setup or grant setup to a non-local origin', async () => {
  for (const options of [{ dockerSetup: true, allowSetup: false }, { dockerSetup: true, origin: 'http://server.example:4310' }]) {
    await fixture(options, async ({ call, monitor }) => {
      assert.equal((await call('/api/auth')).body.setupAllowed, false);
      assert.equal((await call('/api/setup', { method: 'POST', body: credentials })).status, 403);
      assert.equal(monitor.store.get('admin'), null);
    });
  }
});
