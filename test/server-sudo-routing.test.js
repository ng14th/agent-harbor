import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { createServer } from 'node:net';
import { createMonitor } from '../server/index.js';

test('full-access passwords are checked by the selected SSH server rather than the local Mac', async () => {
  const root = mkdtempSync('/tmp/remote-sudo-routing-'), ssh = join(root, 'ssh');
  writeFileSync(ssh, `#!${process.execPath}
    console.log(JSON.stringify({ type: 'ready', protocol: 1, hostname: 'remote-linux', platform: 'linux', nodeVersion: 'v22.13.0' }));
    require('node:readline').createInterface({ input: process.stdin }).on('line', line => {
      const message = JSON.parse(line);
      if (message.type !== 'request') return;
      const accepted = ['/api/team-runs', '/api/sessions'].includes(message.path) && message.body.fullServerAccess && message.body.sudoPassword === 'REMOTE_FIXTURE_PASSWORD';
      console.log(JSON.stringify({ id: message.id, result: { status: accepted ? 201 : 400, body: { checkedBy: 'remote-linux', accepted } } }));
    });
  `, { mode: 0o700 });
  const reserve = createServer(); await new Promise(resolve => reserve.listen(0, '127.0.0.1', resolve));
  const port = reserve.address().port; await new Promise(resolve => reserve.close(resolve));
  let localChecks = 0;
  const monitor = await createMonitor({ port, dataDir: join(root, 'data'), usageHome: root, noVite: true, sshCommand: ssh, createSudoSession: async () => { localChecks++; throw new Error('Local credentials must not be checked'); } });
  await new Promise(resolve => monitor.server.listen(port, '127.0.0.1', resolve));
  const origin = 'http://127.0.0.1:' + port, cookie = 'tm_session=' + monitor.store.login().token;
  async function request(path, body, serverId) {
    const response = await fetch(origin + '/api' + path, { method: 'POST', headers: { Origin: origin, Cookie: cookie, 'Content-Type': 'application/json', Connection: 'close', ...(serverId ? { 'X-Harbor-Server': serverId } : {}) }, body: JSON.stringify(body) });
    return { status: response.status, body: await response.json() };
  }
  try {
    const created = await request('/servers', { name: 'Remote Linux', host: 'fixture', appPath: resolve('.') });
    assert.equal(created.status, 201);
    const accepted = await request('/team-runs', { fullServerAccess: true, sudoPassword: 'REMOTE_FIXTURE_PASSWORD' }, created.body.id);
    assert.equal(accepted.status, 201); assert.equal(accepted.body.checkedBy, 'remote-linux'); assert.equal(localChecks, 0);
    const native = await request('/sessions', { fullServerAccess: true, sudoPassword: 'REMOTE_FIXTURE_PASSWORD' }, created.body.id);
    assert.equal(native.status, 201); assert.equal(native.body.checkedBy, 'remote-linux'); assert.equal(localChecks, 0);
    const rejected = await request('/team-runs', { fullServerAccess: true, sudoPassword: 'WRONG_PASSWORD' }, created.body.id);
    assert.equal(rejected.status, 400); assert.equal(localChecks, 0);
    assert.ok(!JSON.stringify(accepted.body).includes('REMOTE_FIXTURE_PASSWORD'));
    await request('/team-runs', { fullServerAccess: true, sudoPassword: 'LOCAL_FIXTURE_PASSWORD' }, 'local');
    assert.equal(localChecks, 1);
  } finally { await monitor.close(); rmSync(root, { recursive: true, force: true }); }
});
