import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { createServer } from 'node:net';
import { createMonitor } from '../server/index.js';

test('terminal subagent API validates provider choices, persists settings and rejects stale writes without restarting the CLI', async () => {
  const path = mkdtempSync('/tmp/harbor-terminal-subagent-api-'), bin = join(path, 'bin'), priorPath = process.env.PATH;
  mkdirSync(bin);
  writeFileSync(join(bin, 'claude'), `#!${process.execPath}
if(process.argv.includes('--print'))require('node:readline').createInterface({input:process.stdin}).on('line',line=>{const m=JSON.parse(line);console.log(JSON.stringify({type:'control_response',response:{request_id:m.request_id,subtype:'success',response:{models:[{value:'sonnet',supportsEffort:true,supportedEffortLevels:['low','high']},{value:'haiku'}]}}}));});
else{console.log('Fixture terminal');setInterval(()=>{},1000);}`, { mode: 0o700 });
  process.env.PATH = bin + ':' + priorPath;
  let monitor;
  try {
    const reserve = createServer(); await new Promise(resolve => reserve.listen(0, '127.0.0.1', resolve));
    const port = reserve.address().port; await new Promise(resolve => reserve.close(resolve));
    monitor = await createMonitor({ port, dataDir: path, noVite: true, usageHome: path });
    await new Promise(resolve => monitor.server.listen(port, '127.0.0.1', resolve));
    const base = `http://127.0.0.1:${monitor.server.address().port}`;
    let cookie = '';
    const request = async (route, method = 'GET', body, anonymous = false) => {
      const response = await fetch(base + '/api' + route, { method, headers: { Origin: base, Cookie: anonymous ? '' : cookie, 'Content-Type': 'application/json', Connection: 'close' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
      const result = { status: response.status, body: await response.json(), cookie: response.headers.get('set-cookie') };
      return result;
    };
    const setup = await request('/setup', 'POST', { username: 'admin', password: 'fixture-only-password' });
    assert.equal(setup.status, 201, JSON.stringify(setup.body)); cookie = setup.cookie.split(';')[0];
    const account = (await request('/accounts', 'POST', { name: 'Native Claude', provider: 'claude' })).body;
    assert.equal((await request(`/accounts/${account.id}/subagent-models`, 'GET', undefined, true)).status, 401);
    const options = await request(`/accounts/${account.id}/subagent-models`);
    assert.equal(options.status, 200); assert.equal(options.body.supported, true);
    const input = { name: 'Configured terminal', provider: 'claude', cwd: path, accountId: account.id, subagentsEnabled: true, subagentSettings: { maxConcurrent: 5, model: 'sonnet', effort: 'high' } };
    assert.equal((await request('/sessions', 'POST', { ...input, subagentSettings: { maxConcurrent: 11 } })).status, 400);
    assert.equal((await request('/sessions', 'POST', { ...input, subagentSettings: { model: 'haiku', effort: 'high' } })).status, 400);
    const created = await request('/sessions', 'POST', input); assert.equal(created.status, 201, JSON.stringify(created.body));
    const endpoint = `/sessions/${created.body.id}/subagents`, config = (await request(endpoint)).body;
    assert.deepEqual(config.settings, input.subagentSettings);
    const pid = monitor.terminals.list().find(row => row.id === created.body.id).pid;
    const settings = { maxConcurrent: 3, model: null, effort: null };
    const saved = await request(endpoint, 'PUT', { enabled: true, settings, revision: config.revision });
    assert.equal(saved.status, 200); assert.equal(saved.body.deferred, true);
    assert.equal(monitor.terminals.list().find(row => row.id === created.body.id).pid, pid);
    assert.equal((await request(endpoint, 'PUT', { enabled: false, revision: config.revision })).status, 409);
    assert.deepEqual((await request(endpoint)).body.settings, settings);
    const shell = await request('/sessions', 'POST', { name: 'Shell', provider: 'shell', cwd: path });
    assert.equal((await request(`/sessions/${shell.body.id}/subagents`)).status, 404);
    assert.equal((await request('/sessions/missing/subagents')).status, 404);
  } finally {
    if (monitor) { for (const session of monitor.terminals.list()) monitor.terminals.remove(session.id); await monitor.close(); }
    process.env.PATH = priorPath; rmSync(path, { recursive: true, force: true });
  }
});
