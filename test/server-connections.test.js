import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, mkdirSync, rmSync, statSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { WebSocket } from 'ws';
import { createServer } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';
import { createMonitor } from '../server/index.js';
import { sshArguments } from '../server/modules/servers/servers.js';

const directory = mkdtempSync('/tmp/tm-servers-'), remote = join(directory, 'remote'); mkdirSync(remote);
let monitor, base, cookie, profile;
before(async () => {
  const ssh = join(directory, 'ssh');
  writeFileSync(ssh, `#!${process.execPath}
const fs=require('node:fs'),cp=require('node:child_process');
fs.writeFileSync(${JSON.stringify(join(directory, 'ssh-args.json'))},JSON.stringify(process.argv.slice(2)));
if(process.env.HARBOR_SSH_SECRET_FILE){const password=cp.execFileSync(process.env.SSH_ASKPASS,['Password:'],{encoding:'utf8'}).trim();if(password!=='SSH_FIXTURE_PASSWORD')process.exit(9);}
const env={...process.env,HOME:${JSON.stringify(remote)},WORKSPACE_ROOT:${JSON.stringify(remote)},DATA_DIR:${JSON.stringify(join(remote, 'data'))},SHELL:'/bin/sh'};
for(const key of ['CODEX_HOME','CODEX_SQLITE_HOME','CLAUDE_CONFIG_DIR','GEMINI_CLI_HOME'])delete env[key];
process.stdout.write('null\\n[]\\n0\\n"banner"\\n');
const bad=process.argv.find(arg=>arg.startsWith('bad-ready-'));if(bad)console.log(JSON.stringify({type:'ready',protocol:1,hostname:'fixture',platform:'linux',nodeVersion:'v22',[bad.slice(10)]:{toString:null}}));
const child=cp.spawn('/bin/sh',['-c',process.argv.at(-1)],{env,stdio:['pipe','pipe','inherit']});child.stdout.pipe(process.stdout);process.stdin.pipe(child.stdin);child.stdin.write('null\\n[]\\nfalse\\n');process.on('SIGTERM',()=>child.kill('SIGTERM'));child.on('exit',code=>process.exit(code||0));
`, { mode: 0o700 });
  const reserve = createServer(); await new Promise(resolve => reserve.listen(0, '127.0.0.1', resolve)); const port = reserve.address().port; await new Promise(resolve => reserve.close(resolve));
  monitor = await createMonitor({ port, dataDir: join(directory, 'local'), usageHome: directory, sshCommand: ssh, noVite: true });
  await new Promise(resolve => monitor.server.listen(port, '127.0.0.1', resolve)); base = 'http://127.0.0.1:' + monitor.server.address().port;
  const login = monitor.store.login(); cookie = 'tm_session=' + login.token;
});
after(async () => { if (monitor) { for (const session of monitor.terminals.list()) monitor.terminals.remove(session.id); await monitor.close(); } rmSync(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); });

async function call(path, method = 'GET', body, serverId, authenticated = true) {
  const response = await fetch(base + '/api' + path, { method, headers: { Origin: base, Cookie: authenticated ? cookie : '', 'Content-Type': 'application/json', ...(serverId ? { 'X-Harbor-Server': serverId } : {}) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  return { status: response.status, body: await response.json() };
}
test('server profiles require login, validate SSH inputs and never expose a saved password', async () => {
  assert.equal((await call('/servers', 'GET', undefined, undefined, false)).status, 401);
  const local = await call('/servers'); assert.deepEqual(local.body, []);
  assert.equal((await call('/servers/local', 'DELETE')).status, 404);
  for (const input of [{ host: '-oProxyCommand=bad' }, { username: 'user;bad' }, { port: 70000 }, { appPath: 'relative' }, { authMethod: 'password', password: '' }]) {
    assert.equal((await call('/servers', 'POST', { name: 'Invalid', host: 'fixture', appPath: resolve('.'), ...input })).status, 400);
  }
  const created = await call('/servers', 'POST', { name: 'Remote fixture', host: 'fixture', appPath: resolve('.'), authMethod: 'password', password: 'SSH_FIXTURE_PASSWORD' });
  assert.equal(created.status, 201); profile = created.body;
  assert.ok(profile.passwordConfigured); assert.ok(!JSON.stringify(created.body).includes('SSH_FIXTURE_PASSWORD'));
  const secret = join(directory, 'local/ssh-secrets', profile.id + '.json'); assert.equal(statSync(secret).mode & 0o777, 0o600);
  assert.ok(!JSON.stringify(monitor.store.get('servers')).includes('SSH_FIXTURE_PASSWORD'));
  assert.equal((await call('/overview', 'GET', undefined, 'server-unknown')).status, 404);
  assert.equal((await call('/overview', 'GET', undefined, undefined, false)).status, 401);
  const overview = await call('/overview');
  assert.equal(overview.status, 200);
  assert.ok(overview.body.monitoring.cpu.cores > 0);
  assert.ok(overview.body.monitoring.memory.totalBytes > 0);
  assert.equal(overview.body.monitoring.disk.path, overview.body.defaultCwd);
});
test('SSH stdio ignores malformed JSON frames and routes HTTP and terminal WebSockets to an isolated companion', async () => {
  const checked = await call(`/servers/${profile.id}/check`, 'POST'); assert.equal(checked.status, 200, JSON.stringify(checked)); assert.equal(checked.body.status, 'connected');
  const remoteOverview = await call('/overview', 'GET', undefined, profile.id);
  assert.equal(remoteOverview.status, 200);
  assert.equal(remoteOverview.body.monitoring.disk.path, remoteOverview.body.defaultCwd);
  assert.ok(remoteOverview.body.monitoring.disk.path.startsWith(remote));
  assert.ok(remoteOverview.body.monitoring.memory.totalBytes > 0);
  assert.ok(Number.isFinite(remoteOverview.body.monitoring.cpu.usedPercent) && remoteOverview.body.monitoring.cpu.usedPercent >= 0 && remoteOverview.body.monitoring.cpu.usedPercent <= 100);
  const args = JSON.parse(readFileSync(join(directory, 'ssh-args.json'))); assert.ok(args.includes('StrictHostKeyChecking=yes')); assert.ok(args.includes('ForwardAgent=no')); assert.ok(!args.join(' ').includes('SSH_FIXTURE_PASSWORD'));
  const created = await call('/sessions', 'POST', { name: 'Remote shell', provider: 'shell', cwd: remote }, profile.id); assert.equal(created.status, 201, JSON.stringify(created));
  assert.ok(!(await call('/overview')).body.sessions.some(row => row.id === created.body.id));
  assert.ok((await call('/overview', 'GET', undefined, profile.id)).body.sessions.some(row => row.id === created.body.id));
  const ws = new WebSocket(base.replace('http:', 'ws:') + `/terminal/${created.body.id}?serverId=${profile.id}`, { headers: { Origin: base, Cookie: cookie } });
  let output = ''; ws.on('message', data => { const value = JSON.parse(data); if (value.type === 'output') output += value.data; });
  await new Promise((resolve, reject) => { ws.once('open', resolve); ws.once('error', reject); });
  ws.send(JSON.stringify({ type: 'input', data: "printf 'REMOTE_PTY_OK\\n'\r" }));
  for (let n = 0; n < 150 && !output.includes('REMOTE_PTY_OK'); n++) await delay(30);
  assert.ok(output.includes('REMOTE_PTY_OK'), output); ws.close();
  await delay(100); assert.equal((await call('/overview', 'GET', undefined, profile.id)).body.sessions.find(row => row.id === created.body.id).status, 'running');
  await call(`/sessions/${created.body.id}`, 'DELETE', undefined, profile.id);
  assert.equal((await call(`/servers/${profile.id}`, 'DELETE')).status, 200);
  assert.equal((await call('/overview', 'GET', undefined, profile.id)).status, 404);
});
test('remote command paths are shell quoted and key authentication uses batch mode', () => {
  const args = sshArguments({ host: 'alias', appPath: "~/folder with 'quotes'", authMethod: 'key' });
  assert.ok(args.includes('BatchMode=yes')); assert.ok(args.at(-1).includes("'\"'\"'")); assert.ok(!args.includes('-A'));
});

test('an unconfigured SSH companion cannot be claimed through loopback setup', async () => {
  const reserve = createServer(); await new Promise(resolve => reserve.listen(0, '127.0.0.1', resolve)); const port = reserve.address().port; await new Promise(resolve => reserve.close(resolve));
  const service = await createMonitor({ port, dataDir: join(directory, 'no-setup'), usageHome: directory, allowSetup: false, noVite: true });
  await new Promise(resolve => service.server.listen(port, '127.0.0.1', resolve));
  try {
    const origin = 'http://127.0.0.1:' + port;
    const response = await fetch(origin + '/api/setup', { method: 'POST', headers: { Origin: origin, Connection: 'close', 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'attacker', password: 'long-fixture-password' }) });
    assert.equal(response.status, 403); assert.equal(service.store.get('admin'), null);
  } finally { await service.close(); }
});

test('malformed ready metadata fails its SSH connection without crashing the administration service', async () => {
  for (const field of ['hostname', 'platform', 'nodeVersion']) {
    const created = await call('/servers', 'POST', { name: 'Malformed ' + field, host: 'bad-ready-' + field, appPath: resolve('.') }); assert.equal(created.status, 201);
    assert.equal((await call(`/servers/${created.body.id}/check`, 'POST')).status, 502);
    assert.equal((await call('/servers')).status, 200); assert.equal((await call('/overview')).status, 200);
    await call(`/servers/${created.body.id}`, 'DELETE');
  }
});
