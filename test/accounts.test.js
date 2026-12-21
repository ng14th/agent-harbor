import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync, statSync, symlinkSync, realpathSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { createServer } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';
import { createMonitor } from '../server/index.js';

const directory = mkdtempSync('/tmp/tm-accounts-');
const bin = join(directory, 'bin');
const savedPath = process.env.PATH;
const savedKey = process.env.OPENAI_API_KEY;
let monitor, port, base, cookie, first, second, claude, gemini;

async function start() {
  monitor = await createMonitor({ port, dataDir: directory, usageHome: directory, noVite: true });
  await new Promise(resolve => monitor.server.listen(port, '127.0.0.1', resolve));
}
async function request(path, method = 'GET', body, anonymous = false) {
  const response = await fetch(`${base}/api${path}`, { method, headers: { Origin: base, Cookie: anonymous ? '' : cookie || '', 'Content-Type': 'application/json', Connection: 'close' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  return { status: response.status, body: await response.json() };
}
async function until(predicate) {
  for (let attempt = 0; attempt < 100; attempt++) { if (await predicate()) return; await delay(20); }
  throw new Error('Timed out waiting for fixture CLI');
}
async function login(account) {
  const result = await request(`/accounts/${account.id}/login`, 'POST', {});
  assert.equal(result.status, 201);
  await until(() => monitor.terminals.list().find(row => row.id === result.body.session.id)?.status !== 'running');
  // A stopped CLI can still be held by the background authentication check.
  // Wait for successful-login cleanup before starting another account operation.
  for (let attempt = 0; attempt < 150 && monitor.terminals.records().some(row => row.id === result.body.session.id); attempt++) await delay(30);
  assert.ok(!monitor.terminals.records().some(row => row.id === result.body.session.id));
  return result.body.session;
}
before(async () => {
  mkdirSync(bin);
  // Stand-in CLIs exercise real exec/tmux/PTY without provider network calls.
  const fixture = `#!${process.execPath}
const fs=require('node:fs'),path=require('node:path');
const binary=path.basename(process.argv[1]);const provider=binary==='agy'?'gemini':binary;
const dir=provider==='codex'?process.env.CODEX_HOME:provider==='claude'?process.env.CLAUDE_CONFIG_DIR:path.join(process.env.HOME||'', '.gemini');
let args=process.argv.slice(2); if(args[0]==='-c')args=args.slice(2);
const file=path.join(dir||'',provider==='gemini'?'antigravity-cli/antigravity-oauth-token':'auth.json');
if(args.includes('status') || args.includes('--status')) {
  const active=fs.existsSync(file);
  if(provider==='claude') { console.log(JSON.stringify({loggedIn:active})); console.error('fixture warning'); }
  else console.log(active?'Logged in using an API key: FIXTURE_ONLY_SECRET':'Not logged in');
  process.exit(active?0:1);
}
if(args.includes('logout')) { if(fs.existsSync(path.join(dir,'fail-logout')))process.exit(2);fs.rmSync(file,{force:true}); console.log('Signed out'); process.exit(0); }
if(args.includes('login')) {
  if(fs.existsSync(path.join(dir,'fail-login'))) { console.log('Fixture login failed'); process.exit(7); }
  if(fs.existsSync(path.join(dir,'empty-login')))process.exit(0);
  if(fs.existsSync(path.join(dir,'waiting-login'))) { setInterval(()=>{},1000); return; }
  const idToken='header.'+Buffer.from(JSON.stringify({email:'fixture@example.test'})).toString('base64url')+'.signature';
  fs.mkdirSync(path.dirname(file),{recursive:true}); fs.writeFileSync(file,JSON.stringify({refresh_token:'FIXTURE_ONLY_SECRET',tokens:{id_token:idToken}}),{mode:0o600}); console.log('Fixture login complete'); process.exit(0);
}
fs.mkdirSync(dir,{recursive:true}); fs.writeFileSync(path.join(dir,'agent-start.json'),JSON.stringify({cwd:process.cwd(),dir,args:process.argv.slice(2),apiKeyInherited:!!process.env.OPENAI_API_KEY}));
setInterval(()=>{},1000);
`;
  for (const provider of ['codex', 'claude', 'gemini']) writeFileSync(join(bin, provider === 'gemini' ? 'agy' : provider), fixture, { mode: 0o700 });
  process.env.PATH = `${bin}:${savedPath}`;
  process.env.OPENAI_API_KEY = 'POISON_INHERITED_KEY';
  const reserve = createServer();
  await new Promise(resolve => reserve.listen(0, '127.0.0.1', resolve));
  port = reserve.address().port;
  await new Promise(resolve => reserve.close(resolve));
  base = `http://127.0.0.1:${port}`;
  await start();
  const response = await fetch(`${base}/api/setup`, { method: 'POST', headers: { Origin: base, 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'tester', password: 'Isolated-test-password-739' }) });
  assert.equal(response.status, 201);
  cookie = response.headers.get('set-cookie').split(';')[0];
});
after(async () => {
  if (monitor) { for (const session of monitor.terminals.list()) monitor.terminals.remove(session.id); await monitor.close(); }
  process.env.PATH = savedPath;
  if (savedKey === undefined) delete process.env.OPENAI_API_KEY; else process.env.OPENAI_API_KEY = savedKey;
  rmSync(directory, { recursive: true, force: true });
});

test('account API requires authentication and validates profile input', async () => {
  assert.equal((await request('/accounts', 'GET', undefined, true)).status, 401);
  assert.equal((await request('/accounts', 'POST', { name: 'bad', provider: 'shell' })).status, 400);
  assert.equal((await request('/accounts', 'POST', { name: '', provider: 'codex' })).status, 400);
  assert.equal((await request('/accounts/missing/login', 'POST')).status, 404);
  const system = (await request('/accounts')).body;
  assert.deepEqual(system.map(account => account.id), ['mac-codex', 'mac-claude', 'mac-gemini']);
});

test('multiple named profiles get independent provider configuration', async () => {
  first = (await request('/accounts', 'POST', { name: 'Cá nhân & "A"', provider: 'codex' })).body;
  second = (await request('/accounts', 'POST', { name: 'Công việc', provider: 'codex' })).body;
  claude = (await request('/accounts', 'POST', { name: 'Claude work', provider: 'claude' })).body;
  gemini = (await request('/accounts', 'POST', { name: 'Gemini work', provider: 'gemini' })).body;
  assert.notEqual(monitor.accounts.configPath(first), monitor.accounts.configPath(second));
  const scope = monitor.accounts.environment(claude);
  assert.equal(scope.values.CLAUDE_CONFIG_DIR, scope.values.CLAUDE_SECURESTORAGE_CONFIG_DIR);
  assert.match(readFileSync(join(monitor.accounts.configPath(first), 'config.toml'), 'utf8'), /cli_auth_credentials_store = "file"/);
  assert.equal((await request('/sessions', 'POST', { name: 'wrong provider', provider: 'claude', accountId: first.id, cwd: directory })).status, 400);
  assert.equal((await request('/sessions', 'POST', { name: 'wrong profile', provider: 'codex', accountId: '../escape', cwd: directory })).status, 400);
});

test('successful Codex login is automatically removed while credentials remain available', async () => {
  const session = await login(first);
  assert.equal(session.kind, 'login');
  const check = await request(`/accounts/${first.id}/check`, 'POST');
  assert.equal(check.body.status, 'logged-in');
  assert.equal(check.body.email, 'fixture@example.test');
  assert.equal(JSON.stringify(check.body).includes('FIXTURE_ONLY_SECRET'), false);
  assert.equal((await request(`/accounts/${second.id}/check`, 'POST')).body.status, 'logged-out');
  assert.ok((await request('/accounts')).body.some(account => account.id === second.id));
  assert.ok(!monitor.terminals.records().some(row => row.id === session.id));
  assert.ok(existsSync(join(monitor.accounts.configPath(first), 'auth.json')));
});


test('real tmux launch uses the selected profile and removes inherited provider API keys', async () => {
  const result = await request('/sessions', 'POST', { name: 'Scoped agent', provider: 'codex', accountId: first.id, cwd: directory });
  assert.equal(result.status, 201);
  const marker = join(monitor.accounts.configPath(first), 'agent-start.json');
  await until(() => existsSync(marker));
  const started = JSON.parse(readFileSync(marker, 'utf8'));
  assert.equal(started.dir, monitor.accounts.configPath(first));
  assert.equal(started.apiKeyInherited, false);
  assert.equal(result.body.accountId, first.id);
  assert.equal((await request(`/accounts/${first.id}/logout`, 'POST', { confirmed: true })).status, 409);
  assert.equal((await request(`/accounts/${first.id}/login`, 'POST', {})).status, 409);
  await request(`/sessions/${result.body.id}`, 'DELETE');
});

test('logout requires confirmation and clears only the selected Codex profile', async () => {
  await login(second);
  await request('/usage/codex', 'PUT', { accountId: first.id, remainingPercent: 20 });
  assert.equal((await request(`/accounts/${first.id}/logout`, 'POST', {})).status, 400);
  const result = await request(`/accounts/${first.id}/logout`, 'POST', { confirmed: true });
  assert.equal(result.status, 200);
  assert.equal(result.body.account.status, 'logged-out');
  assert.equal(result.body.removed, true);
  assert.ok(!(await request('/accounts')).body.some(account => account.id === first.id));
  assert.ok((await request('/accounts/archived')).body.some(account => account.id === first.id));
  assert.ok(existsSync(join(monitor.accounts.configPath(first), 'config.toml')));
  assert.ok(existsSync(join(monitor.accounts.configPath(first), 'agent-start.json')));
  assert.equal((await request(`/accounts/${second.id}/check`, 'POST')).body.status, 'logged-in');
});

test('Claude uses its own CLI login/logout and parses status despite stderr warnings', async () => {
  await login(claude);
  assert.equal((await request(`/accounts/${claude.id}/check`, 'POST')).body.status, 'logged-in');
  assert.equal((await request(`/accounts/${claude.id}/logout`, 'POST', { confirmed: true })).body.account.status, 'logged-out');
  assert.ok(!(await request('/accounts')).body.some(account => account.id === claude.id));
  assert.equal((await request(`/accounts/${second.id}/check`, 'POST')).body.status, 'logged-in');
});

test('Antigravity login, status and logout use the private profile through agy', async () => {
  await login(gemini);
  assert.equal((await request(`/accounts/${gemini.id}/check`, 'POST')).body.status, 'logged-in');
  const path = monitor.accounts.configPath(gemini);
  const result = await request(`/accounts/${gemini.id}/logout`, 'POST', { confirmed: true });
  assert.equal(result.status, 200);
  assert.equal(result.body.removed, true);
  assert.equal(existsSync(join(path, '.gemini/antigravity-cli/antigravity-oauth-token')), false);
  await monitor.close(); await start();
  assert.ok(!(await request('/accounts')).body.some(account => account.id === gemini.id));
  assert.ok((await request('/accounts/archived')).body.some(account => account.id === gemini.id));
  assert.equal((await request(`/accounts/${gemini.id}/check`, 'POST')).body.status, 'logged-out');
});

test('removed profiles restore with the same IDs, paths and saved usage while Mac defaults stay visible', async () => {
  assert.equal((await request('/accounts/archived', 'GET', undefined, true)).status, 401);
  assert.equal((await request(`/accounts/${first.id}/restore`, 'POST', {}, true)).status, 401);
  assert.equal((await request('/accounts/mac-codex/restore', 'POST', {})).status, 400);
  assert.equal((await request('/accounts/missing/restore', 'POST', {})).status, 404);
  assert.equal((await request(`/accounts/${first.id}/login`, 'POST', {})).status, 409);
  assert.equal((await request(`/accounts/${first.id}/login-command`)).status, 409);
  assert.equal((await request('/sessions', 'POST', { name: 'Archived', provider: 'codex', accountId: first.id, cwd: directory })).status, 400);
  const active = (await request('/accounts')).body;
  assert.deepEqual(active.filter(account => account.system).map(account => account.id), ['mac-codex', 'mac-claude', 'mac-gemini']);
  const archived = (await request('/accounts/archived')).body;
  assert.equal(archived.length, 3);
  for (const account of [first, claude, gemini]) {
    const restored = await request(`/accounts/${account.id}/restore`, 'POST', {});
    assert.equal(restored.status, 200); assert.equal(restored.body.id, account.id);
    assert.equal(restored.body.path, monitor.accounts.configPath(account));
    assert.equal(restored.body.archivedAt, null);
  }
  assert.equal((await request('/accounts/archived')).body.length, 0);
  assert.equal(existsSync(join(monitor.accounts.configPath(first), 'auth.json')), false);
  assert.equal(monitor.store.get(`usage:account:${first.id}`).remainingPercent, 20);
});

test('usage reports and quota logs stay with their own account after reauthentication', async () => {
  await request('/usage/codex', 'PUT', { accountId: first.id, remainingPercent: 20 });
  await request('/usage/codex', 'PUT', { accountId: second.id, remainingPercent: 80 });
  assert.equal((await request('/usage/claude', 'PUT', { accountId: first.id, remainingPercent: 10 })).status, 400);
  const logRoot = join(monitor.accounts.configPath(second), 'sessions/2026/12/04');
  mkdirSync(logRoot, { recursive: true });
  writeFileSync(join(logRoot, 'quota.jsonl'), JSON.stringify({ timestamp: new Date(Date.now() + 100).toISOString(), payload: { type: 'token_count', rate_limits: { primary: { used_percent: 33, window_minutes: 300, resets_at: Date.now() / 1000 + 3600 } } } }) + '\n');
  let data = (await request('/usage')).body;
  assert.equal(data.find(row => row.accountId === first.id).manual.remainingPercent, 20);
  assert.equal(data.find(row => row.accountId === second.id).manual.remainingPercent, 80);
  assert.equal(data.find(row => row.accountId === first.id).windows.length, 0);
  assert.equal(data.find(row => row.accountId === second.id).windows[0].remainingPercent, 67);
  await delay(120);
  await login(second);
  data = (await request('/usage')).body;
  assert.equal(data.find(row => row.accountId === second.id).windows.length, 0);
});

test('profiles, credentials and session account assignments persist through server restart', async () => {
  await monitor.close();
  await start();
  const accounts = (await request('/accounts')).body;
  assert.equal(accounts.length, 7);
  assert.equal(accounts.find(account => account.id === first.id).name, first.name);
  assert.equal((await request(`/accounts/${second.id}/check`, 'POST')).body.status, 'logged-in');
  assert.equal(JSON.stringify(accounts).includes('FIXTURE_ONLY_SECRET'), false);
});

test('folder creation and custom profile placement reuse populated folders but reject occupied and default profiles', async () => {
  assert.equal((await request('/directories', 'POST', { parent: directory, name: 'unsafe' }, true)).status, 401);
  for (const name of ['..', ' .. ', 'a/b', 'a\\b', '']) assert.equal((await request('/directories', 'POST', { parent: directory, name })).status, 400);
  const made = await request('/directories', 'POST', { parent: directory, name: 'Hồ sơ & "riêng"' });
  assert.equal(made.status, 201); assert.equal(statSync(made.body.path).mode & 0o777, 0o700);
  assert.equal((await request('/directories', 'POST', { parent: directory, name: 'Hồ sơ & "riêng"' })).status, 409);
  const custom = await request('/accounts', 'POST', { name: 'Chosen folder', provider: 'codex', path: made.body.path });
  assert.equal(custom.status, 201); assert.equal(custom.body.path, made.body.path);
  const populated = join(directory, 'existing-profile'); mkdirSync(populated);
  writeFileSync(join(populated, 'notes.txt'), 'keep this file');
  writeFileSync(join(populated, 'config.toml'), 'model = "old"\n');
  const reused = await request('/accounts', 'POST', { name: 'Reuse folder', provider: 'codex', path: populated });
  assert.equal(reused.status, 201); assert.equal(reused.body.path, realpathSync(populated));
  assert.equal(readFileSync(join(populated, 'notes.txt'), 'utf8'), 'keep this file');
  assert.equal(readFileSync(join(populated, 'config.toml'), 'utf8'), 'model = "old"\n');
  const reusedAccount = await request('/accounts', 'POST', { name: 'Renamed folder', provider: 'codex', path: made.body.path });
  assert.equal(reusedAccount.status, 201);
  assert.equal(reusedAccount.body.id, custom.body.id);
  assert.equal(reusedAccount.body.name, 'Renamed folder');
  assert.equal((await request('/accounts')).body.filter(row => row.path === made.body.path).length, 1);
  assert.equal((await request('/accounts', 'POST', { name: 'Wrong provider', provider: 'claude', path: made.body.path })).status, 400);
  assert.equal((await request('/accounts', 'POST', { name: 'Relative', provider: 'codex', path: 'relative' })).status, 400);
  const empty = join(directory, 'empty-profile'); mkdirSync(empty);
  const link = join(directory, 'profile-link'); symlinkSync(empty, link);
  assert.equal((await request('/accounts', 'POST', { name: 'Link', provider: 'codex', path: link })).status, 400);
  const defaultRoot = join(directory, '.codex'); mkdirSync(defaultRoot, { recursive: true });
  assert.equal((await request('/accounts', 'POST', { name: 'Nested default', provider: 'codex', path: join(defaultRoot, 'nested') })).status, 400);
  assert.equal(existsSync(join(defaultRoot, 'nested')), false);
  await monitor.close(); await start();
  assert.equal((await request('/accounts')).body.find(row => row.id === custom.body.id).path, made.body.path);
});

test('personal profiles persist skill and shared-folder choices and link only provider resources', async () => {
  const root = join(directory, 'resource-library');
  const extra = join(root, 'extra'), claudeHome = join(root, '.claude'), geminiHome = join(root, '.gemini'), codexHome = join(root, '.codex');
  for (const path of [extra, claudeHome, geminiHome, join(codexHome, 'skills', 'shared')]) mkdirSync(path, { recursive: true });
  writeFileSync(join(extra, 'SKILL.md'), 'Extra skill');
  writeFileSync(join(codexHome, 'skills', 'shared', 'SKILL.md'), 'Shared skill');
  writeFileSync(join(codexHome, 'auth.json'), 'SOURCE_ONLY');
  writeFileSync(join(codexHome, 'AGENTS.md'), 'Shared guidance');
  const resources = { skillsPaths: [extra, extra], sharedCodexPath: codexHome, sharedClaudePath: claudeHome, sharedGeminiPath: geminiHome };
  const created = await request('/accounts', 'POST', { name: 'Private skills', provider: 'codex', resources });
  assert.equal(created.status, 201);
  const { id, path } = created.body;
  const endpoint = '/accounts/' + id + '/resources';
  assert.deepEqual(created.body.resources.skillsPaths, [realpathSync(extra)]);
  assert.equal(readFileSync(join(path, 'skills', 'extra', 'SKILL.md'), 'utf8'), 'Extra skill');
  assert.equal(readFileSync(join(path, 'skills', 'shared', 'SKILL.md'), 'utf8'), 'Shared skill');
  assert.equal(readFileSync(join(path, 'AGENTS.md'), 'utf8'), 'Shared guidance');
  assert.equal(existsSync(join(path, 'auth.json')), false);
  assert.equal((await request('/accounts')).body.find(row => row.id === id).resources.sharedGeminiPath, realpathSync(geminiHome));

  assert.equal((await request(endpoint, 'PUT', { skillsPaths: ['relative'] })).status, 400);
  assert.ok(existsSync(join(path, 'skills', 'extra', 'SKILL.md')));
  const local = join(path, 'skills', 'local');
  mkdirSync(local); writeFileSync(join(local, 'SKILL.md'), 'Local skill');
  assert.equal((await request(endpoint, 'PUT', { skillsPaths: [] })).status, 200);
  assert.equal(existsSync(join(path, 'skills', 'extra')), false);
  assert.equal(existsSync(join(path, 'skills', 'shared')), false);
  assert.equal(readFileSync(join(local, 'SKILL.md'), 'utf8'), 'Local skill');
  assert.equal(readFileSync(join(codexHome, 'auth.json'), 'utf8'), 'SOURCE_ONLY');
});

test('generated login commands work for each provider in quoted paths without changing simulated Mac defaults', async () => {
  assert.equal((await request('/accounts/mac-codex/login-command')).status, 400);
  assert.equal((await request('/accounts/missing/login-command')).status, 404);
  const saved = { CODEX_HOME: process.env.CODEX_HOME, CLAUDE_CONFIG_DIR: process.env.CLAUDE_CONFIG_DIR, GEMINI_CLI_HOME: process.env.GEMINI_CLI_HOME };
  const defaults = join(directory, 'simulated-default'); mkdirSync(defaults);
  process.env.CODEX_HOME = defaults; process.env.CLAUDE_CONFIG_DIR = defaults; process.env.GEMINI_CLI_HOME = defaults;
  writeFileSync(join(defaults, 'auth.json'), 'DEFAULT_UNCHANGED');
  try {
    for (const provider of ['codex', 'claude', 'gemini']) {
      const path = join(directory, `${provider} 'quoted' $HOME & profile`);
      const created = await request('/accounts', 'POST', { name: `${provider} external login`, provider, path });
      assert.equal(created.status, 201);
      const result = await request(`/accounts/${created.body.id}/login-command`);
      assert.equal(result.status, 200); assert.equal(result.body.command.includes('FIXTURE_ONLY_SECRET'), false);
      for (const platform of ['macos', 'linux']) {
        if (provider === 'gemini') rmSync(join(path, '.gemini', 'antigravity-cli', 'antigravity-oauth-token'), { force: true });
        const generated = await request(`/accounts/${created.body.id}/login-command?platform=${platform}`);
        assert.equal(generated.status, 200);
        assert.equal(generated.body.platform, platform);
        execFileSync('/bin/sh', ['-c', generated.body.command], { env: process.env, timeout: 8000, stdio: 'pipe' });
      }
      const windows = await request(`/accounts/${created.body.id}/login-command?platform=windows`);
      assert.equal(windows.status, 200);
      assert.equal(windows.body.platform, 'windows');
      assert.ok(windows.body.command.includes(path.replace(/'/g, "''")));
      assert.ok(windows.body.command.includes('try {'));
      assert.ok(windows.body.command.includes('finally {'));
      assert.ok(windows.body.command.includes('[Environment]::SetEnvironmentVariable($key, $saved[$key]'));
      assert.ok(!windows.body.command.includes('/usr/bin/env'));
      assert.ok(!windows.body.command.includes('umask'));
      assert.ok(windows.body.command.includes(`& '${provider === 'gemini' ? 'agy' : provider}'`));
      assert.equal((await request(`/accounts/${created.body.id}/login-command?platform=invalid`)).status, 400);

      assert.equal((await request(`/accounts/${created.body.id}/check`, 'POST')).body.status, 'logged-in');
      assert.equal(readFileSync(join(defaults, 'auth.json'), 'utf8'), 'DEFAULT_UNCHANGED');
    }
  } finally {
    for (const [key, value] of Object.entries(saved)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
  }
});

test('a failed CLI logout keeps the named profile active and preserves its credentials', async () => {
  const account = (await request('/accounts', 'POST', { name: 'Logout failure', provider: 'codex' })).body;
  await login(account);
  const path = monitor.accounts.configPath(account), original = readFileSync(join(path, 'auth.json'), 'utf8');
  writeFileSync(join(path, 'fail-logout'), 'fixture');
  assert.equal((await request(`/accounts/${account.id}/logout`, 'POST', { confirmed: true })).status, 400);
  assert.ok((await request('/accounts')).body.some(row => row.id === account.id));
  assert.ok(!(await request('/accounts/archived')).body.some(row => row.id === account.id));
  assert.equal(readFileSync(join(path, 'auth.json'), 'utf8'), original);
});

test('new agent terminals start Codex and Claude with full access and Antigravity in sandboxed Auto mode', async () => {
  const flags = { codex: ['--dangerously-bypass-approvals-and-sandbox'], claude: ['--dangerously-skip-permissions'], gemini: ['--mode', 'auto', '--sandbox'] };
  for (const [provider, expected] of Object.entries(flags)) {
    const name = `${provider} startup mode`;
    const account = (await request('/accounts', 'POST', { name, provider })).body;
    await login(account);
    const result = await request('/sessions', 'POST', { name, provider, accountId: account.id, cwd: directory });
    assert.equal(result.status, 201);
    try {
      const profile = monitor.accounts.configPath(account);
      const marker = join(profile, ...(provider === 'gemini' ? ['.gemini'] : []), 'agent-start.json');
      await until(() => existsSync(marker));
      const started = JSON.parse(readFileSync(marker, 'utf8'));
      const required = [...monitor.accounts.args(account), ...expected];
      assert.deepEqual(started.args.slice(0, required.length), required);
      if (provider === 'gemini') assert.ok(!started.args.includes('--dangerously-skip-permissions'));
      assert.ok(monitor.store.get('terminalLifecycle')[result.body.id].activityFile);
      // Login, model discovery and team transports keep their own permission settings.
      for (const action of ['agent', 'login', 'check', 'logout']) assert.ok(!monitor.accounts.args(account, action).some(arg => expected.includes(arg)));
    } finally { await request(`/sessions/${result.body.id}`, 'DELETE'); monitor.accounts.archive(account); }
  }
});

test('failed, unverified and waiting logins remain available for diagnosis', async () => {
  for (const mode of ['fail-login', 'empty-login', 'waiting-login']) {
    const account = (await request('/accounts', 'POST', { name: mode, provider: 'codex' })).body;
    writeFileSync(join(monitor.accounts.configPath(account), mode), 'fixture');
    const result = await request(`/accounts/${account.id}/login`, 'POST', {});
    assert.equal(result.status, 201);
    const id = result.body.session.id;
    if (mode !== 'waiting-login') await until(() => monitor.terminals.list().find(row => row.id === id)?.status === 'stopped');
    await monitor.terminals.sweepLogins();
    assert.ok(monitor.terminals.records().some(row => row.id === id));
    monitor.terminals.remove(id);
  }
});
