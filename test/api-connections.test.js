import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, statSync, rmSync, existsSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { openStore } from '../server/infrastructure/store.js';
import { createAccounts } from '../server/modules/accounts/accounts.js';
import { createTerminals } from '../server/modules/terminals/terminals.js';
import { createAgentSessions } from '../server/modules/agents/agent-sessions.js';
import { runTeam } from '../server/modules/teams/team-runner.js';
import { apiKeyName } from '../server/modules/accounts/api-credentials.js';
import { createApiConversation, workspaceTool } from '../server/modules/agents/api-agent.js';
import { createMonitor } from '../server/index.js';
import harnessDecision from './fixtures/team-harness.cjs';
import { readPromptLog } from '../server/modules/teams/team-prompt-log.js';

const directory = mkdtempSync('/tmp/tm-api-'), home = join(directory, 'home'), calls = [], savedPath = process.env.PATH;
let mock, base, store, accounts, terminals, sources;
const textOf = value => typeof value === 'string' ? value : Array.isArray(value) ? value.map(textOf).join('\n') : value && typeof value === 'object' ? [value.text, value.content, value.parts].filter(Boolean).map(textOf).join('\n') : '';
async function providerFetch(url, options) {
  const provider = url.includes('openai.com') ? 'codex' : url.includes('anthropic.com') ? 'claude' : 'gemini';
  return fetch(base + '/' + provider + new URL(url).pathname, options);
}
before(async () => {
  mkdirSync(home); const bin = join(directory, 'bin'); mkdirSync(bin);
  for (const provider of ['codex', 'claude', 'gemini']) writeFileSync(join(bin, provider === 'gemini' ? 'agy' : provider), `#!${process.execPath}
const fs=require('node:fs');fs.writeFileSync(${JSON.stringify(join(directory, provider + '-cli.json'))},JSON.stringify({pid:process.pid,args:process.argv.slice(2),key:process.env[${JSON.stringify({ codex: 'OPENAI_API_KEY', claude: 'ANTHROPIC_API_KEY', gemini: 'GEMINI_API_KEY' }[provider])}],scope:process.env[${JSON.stringify({ codex: 'CODEX_HOME', claude: 'CLAUDE_CONFIG_DIR', gemini: 'HOME' }[provider])}]}));console.log('API_KEY_CLI_OK');setInterval(()=>{},1000);
`, { mode: 0o700 });
  process.env.PATH = bin + ':' + savedPath;
  mock = createServer(async (req, res) => {
    let raw = ''; for await (const part of req) raw += part;
    const provider = req.url.split('/')[1], body = raw ? JSON.parse(raw) : null; calls.push({ provider, body, headers: req.headers });
    res.setHeader('Content-Type', 'application/json');
    const key = req.headers.authorization?.replace('Bearer ', '') || req.headers['x-goog-api-key'];
    if (key === 'reject-key') { res.statusCode = 401; res.end('{"error":"PRIVATE_PROVIDER_ERROR"}'); return; }
    if (req.method === 'GET') { res.end('{"data":[],"models":[]}'); return; }
    const messages = body.messages || body.contents, text = messages.map(textOf).join('\n'), leader = !JSON.stringify(body.tools).includes('write_file');
    let answer, tool;
    if (leader && text.includes('PROPOSED ACTION / WORKER REPORT')) {
      answer = JSON.stringify({ approved: true, reason: 'Approved the exact fixture file write' });
    } else if (leader) {
      const roster = JSON.parse(text.match(/TEAM: ([^\n]+)/)[1]), ownId = JSON.parse(text.match(/You are agent ("[^"]+")/)[1]);
      const conversation = [...text.matchAll(/SHARED CONVERSATION[^\n]*\n([^\n]+)/g)].flatMap(match => JSON.parse(match[1]));
      const latest = conversation.slice(conversation.findLastIndex(message => message.kind === 'task'));
      const next = roster.find(member => member.id !== ownId && !latest.some(message => message.kind === 'reply' && message.agentId === member.id));
      answer = JSON.stringify(harnessDecision(next ? { action: 'delegate', memberId: next.id, task: 'Write the fixture file', result: '' } : { action: 'finish', memberId: '', task: '', result: provider + '_API_TEAM_OK' }, text));
    } else {
      const last = messages.at(-1), isResult = last.role === 'tool' || Array.isArray(last.content) && last.content.some(item => item.type === 'tool_result') || last.parts?.some(item => item.functionResponse);
      if (!isResult) tool = { id: 'call_' + randomUUID(), name: 'write_file', args: { path: provider + '-result.txt', content: provider + '_SAVED' } };
      else answer = provider + '_API_WORKER_OK';
    }
    let result;
    if (provider === 'codex') result = { choices: [{ finish_reason: tool ? 'tool_calls' : 'stop', message: { role: 'assistant', content: tool ? null : answer, ...(tool ? { tool_calls: [{ id: tool.id, type: 'function', function: { name: tool.name, arguments: JSON.stringify(tool.args) } }] } : {}) } }] };
    if (provider === 'claude') result = { stop_reason: tool ? 'tool_use' : 'end_turn', content: tool ? [{ type: 'tool_use', id: tool.id, name: tool.name, input: tool.args }] : [{ type: 'text', text: answer }] };
    if (provider === 'gemini') result = { candidates: [{ finishReason: 'STOP', content: { role: 'model', parts: tool ? [{ functionCall: tool }] : [{ text: answer }] } }] };
    res.end(JSON.stringify(result));
  });
  await new Promise(resolve => mock.listen(0, '127.0.0.1', resolve)); base = 'http://127.0.0.1:' + mock.address().port;
  store = openStore(join(directory, 'data')); accounts = createAccounts(store, join(directory, 'data'), home, providerFetch); terminals = createTerminals(store, join(directory, 'data'), accounts);
  sources = ['codex', 'claude', 'gemini'].map(provider => accounts.create({ name: provider + ' API', provider, connectionMode: 'api', authMode: 'api-key', apiKey: 'fixture-' + provider + '-key', model: 'fixture-model' }));
});
after(async () => { if (terminals) for (const session of terminals.list()) terminals.remove(session.id); process.env.PATH = savedPath; store?.db.close(); await new Promise(resolve => mock.close(resolve)); rmSync(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); });

test('API profiles redact keys, validate provider credentials, rotate independently and copy their mode into clones', async () => {
  for (const source of sources) {
    const file = join(accounts.configPath(source), apiKeyName);
    assert.equal(statSync(file).mode & 0o777, 0o600);
    assert.ok(!JSON.stringify(accounts.snapshot(source)).includes('fixture-' + source.provider + '-key'));
    assert.equal((await accounts.ensureStatus(source)).keyVerified, false);
    assert.equal((await accounts.check(source)).keyVerified, true);
    const clone = accounts.copyProfile(source, source.provider + ' clone', join(directory, source.provider + ' clone'));
    assert.equal(clone.connectionMode, 'api'); assert.equal(clone.model, 'fixture-model');
    accounts.configureConnection(source, { apiKey: 'rotated-' + source.provider + '-key' });
    assert.equal(JSON.parse(readFileSync(join(accounts.configPath(clone), apiKeyName))).apiKey, 'fixture-' + source.provider + '-key');
    await accounts.logout(clone); assert.ok(!existsSync(join(accounts.configPath(clone), apiKeyName))); assert.ok(existsSync(file));
  }
  assert.ok(!JSON.stringify(store.get('accountConnections')).includes('rotated-'));
  assert.throws(() => accounts.create({ name: 'Invalid', provider: 'codex', connectionMode: 'api', authMode: 'cli' }));
  assert.throws(() => accounts.create({ name: 'Invalid', provider: 'codex', connectionMode: 'api', authMode: 'api-key', apiKey: 'key', model: 'default' }));
});
test('API-key CLI terminals receive scoped environment credentials without keys in process arguments', async () => {
  for (const provider of ['codex', 'claude', 'gemini']) {
    const account = accounts.create({ name: provider + ' CLI key', provider, connectionMode: 'cli', authMode: 'api-key', apiKey: 'CLI_FIXTURE_' + provider });
    const session = terminals.create({ name: 'Key CLI', provider, cwd: directory, accountId: account.id });
    const file = join(directory, provider + '-cli.json'); for (let n = 0; n < 100 && !existsSync(file); n++) await delay(30);
    const observed = JSON.parse(readFileSync(file)); assert.equal(observed.key, 'CLI_FIXTURE_' + provider); assert.equal(observed.scope, accounts.configPath(account)); assert.ok(!JSON.stringify(observed.args).includes(observed.key));
    terminals.remove(session.id);
  }
});
test('each provider coordinates API-only teams with real HTTP tool calls and durable per-member conversations', async () => {
  for (const leader of sources) {
    const path = join(directory, leader.provider + '-run'); mkdirSync(path);
    const job = { id: randomUUID(), harnessVersion: 1, path, cwd: directory, leaderId: leader.id, prompt: 'First API task', coordinationPrompt: 'Delegate and summarize', members: sources.map(account => ({ id: account.id, name: account.name, path: accounts.configPath(account), provider: account.provider, connectionMode: 'api', instructions: 'Complete the assigned fixture work.', model: account.model, scope: accounts.environment(account), args: [] })) };
    let runtime = createAgentSessions(job, { apiFetch: providerFetch });
    const first = await runTeam(job, [], runtime); assert.equal(first.result, leader.provider + '_API_TEAM_OK'); assert.equal(first.messages.filter(message => message.kind === 'reply').length, 2);
    assert.equal(first.messages.filter(message => message.kind === 'approval_decision' && message.text.startsWith('Cho phép')).length, 2);
    const ids = runtime.snapshot().map(member => member.sessionId); assert.ok(runtime.snapshot().every(member => member.pid === null && member.transport === 'HTTPS JSON'));
    runtime.close(); runtime = createAgentSessions(job, { apiFetch: providerFetch });
    const next = await runTeam({ ...job, prompt: 'Follow-up API task' }, first.messages, runtime, first.revision, first.harness); assert.equal(next.result, leader.provider + '_API_TEAM_OK');
    assert.equal(next.harness.requests.length, 2); assert.ok(next.harness.requests.every(request => request.status === 'completed'));
    assert.deepEqual(runtime.snapshot().map(member => member.sessionId), ids); runtime.close();
    for (const member of job.members.filter(member => member.id !== job.leaderId)) assert.equal(readFileSync(join(directory, member.provider + '-result.txt'), 'utf8'), member.provider + '_SAVED');
    assert.ok(!readFileSync(join(path, 'agent-sessions.json'), 'utf8').includes('rotated-'));
    const audit = readPromptLog(path).entries;
    assert.ok(audit.some(entry => entry.role === 'leader') && audit.some(entry => entry.role === 'worker'));
    for (const entry of audit.filter(entry => entry.purpose === 'api-call')) {
      const logged = readPromptLog(path, entry.id), body = JSON.parse(logged.prompt);
      assert.ok(calls.some(call => call.body && JSON.stringify(call.body) === JSON.stringify(body)));
      assert.ok(audit.some(parent => parent.id === entry.parentId)); assert.equal(entry.status, 'responded');
      assert.ok(!logged.prompt.includes('rotated-') && !logged.prompt.includes('fixture-' + entry.provider + '-key'));
    }
  }
  assert.ok(calls.some(call => call.provider === 'codex' && call.body?.messages?.some(message => message.role === 'tool')));
  assert.ok(calls.some(call => call.provider === 'claude' && call.body?.messages?.some(message => Array.isArray(message.content) && message.content.some(item => item.type === 'tool_result'))));
  assert.ok(calls.some(call => call.provider === 'gemini' && call.body?.contents?.some(message => message.parts?.some(part => part.functionResponse))));
});
test('API filesystem tools deny traversal, escaping symlinks and coordinator writes', () => {
  const workspace = join(directory, 'workspace'); mkdirSync(workspace); writeFileSync(join(directory, 'outside.txt'), 'PRIVATE'); symlinkSync(join(directory, 'outside.txt'), join(workspace, 'link'));
  writeFileSync(join(workspace, apiKeyName), 'PRIVATE KEY');
  for (const path of ['../outside.txt', 'link', apiKeyName]) assert.match(workspaceTool('read_file', { path }, workspace), /denied/);
  assert.match(workspaceTool('write_file', { path: 'file', content: 'bad' }, workspace, [], true), /denied/); assert.ok(!existsSync(join(workspace, 'file')));
  assert.match(workspaceTool('write_file', { path: 'link', content: 'bad' }, workspace), /denied/); assert.equal(readFileSync(join(directory, 'outside.txt'), 'utf8'), 'PRIVATE');
});

test('one API coordinator and one API-key CLI worker continue together in their original sessions', async () => {
  const leader = sources[0], worker = accounts.create({ name: 'Mixed CLI', provider: 'claude', authMode: 'api-key', apiKey: 'MIXED_CLI_KEY' });
  const path = join(directory, 'mixed-mode-run'); mkdirSync(path);
  const cli = join(path, 'claude');
  writeFileSync(cli, `#!${process.execPath}
const rl=require('node:readline').createInterface({input:process.stdin});const args=process.argv.slice(2),id=args[args.indexOf('--session-id')+1];if(process.env.ANTHROPIC_API_KEY!=='MIXED_CLI_KEY')process.exit(9);rl.on('line',line=>{const value=JSON.parse(line);if(value.type==='user'){console.log(JSON.stringify({type:'system',subtype:'init',session_id:id}));console.log(JSON.stringify({type:'result',session_id:id,is_error:false,result:'CLI_WORKER_OK'}));}});
`, { mode: 0o700 });
  const job = { path, cwd: directory, leaderId: leader.id, prompt: 'Mixed mode task', coordinationPrompt: 'Delegate and summarize', members: [leader, worker].map(account => ({ id: account.id, name: account.name, path: accounts.configPath(account), provider: account.provider, connectionMode: account.connectionMode, model: account.model || 'default', instructions: 'Perform the fixture task', scope: accounts.environment(account), args: [], command: cli })) };
  const runtime = createAgentSessions(job, { apiFetch: providerFetch });
  try {
    const first = await runTeam(job, [], runtime); assert.equal(first.result, 'codex_API_TEAM_OK'); assert.ok(first.messages.some(message => message.text === 'CLI_WORKER_OK'));
    const identities = runtime.snapshot().map(({ sessionId, pid }) => ({ sessionId, pid }));
    const next = await runTeam({ ...job, prompt: 'Continue mixed mode' }, first.messages, runtime, first.revision); assert.equal(next.result, 'codex_API_TEAM_OK');
    assert.deepEqual(runtime.snapshot().map(({ sessionId, pid }) => ({ sessionId, pid })), identities);
  } finally { runtime.close(); }
});
test('provider failures are sanitized and missing API history cannot silently start a new native session', async () => {
  const account = accounts.create({ name: 'Bad key', provider: 'codex', connectionMode: 'api', authMode: 'api-key', apiKey: 'reject-key', model: 'fixture-model' });
  assert.equal((await accounts.check(account)).status, 'unknown');
  const conversation = createApiConversation({ provider: 'codex', model: account.model, credentialFile: join(accounts.configPath(account), apiKeyName), file: join(directory, 'error-history.json'), sessionId: randomUUID(), cwd: directory, fetcher: providerFetch });
  await assert.rejects(conversation.request('Hello'), error => error.message.includes('HTTP 401') && !error.message.includes('PRIVATE_PROVIDER_ERROR') && !error.message.includes('reject-key')); conversation.close();
  const path = join(directory, 'missing-api-history'); mkdirSync(path);
  const member = { id: 'agent', provider: 'codex', connectionMode: 'api', model: 'fixture-model', scope: accounts.environment(account) };
  writeFileSync(join(path, 'agent-sessions.json'), JSON.stringify({ agent: { provider: 'codex', connectionMode: 'api', sessionId: randomUUID(), cursor: 0, seeded: true } }));
  const runtime = createAgentSessions({ path, cwd: directory, members: [member] }, { apiFetch: providerFetch });
  await assert.rejects(runtime.request(member, () => 'Follow up', 0, false, {}), /Thiếu lịch sử phiên API/); runtime.close();
});

test('HTTP API key configuration enforces login and active-session locks, and persists modes after restart', async () => {
  const dataDir = join(directory, 'http-data'); let monitor;
  const reserve = createServer(); await new Promise(resolve => reserve.listen(0, '127.0.0.1', resolve)); const port = reserve.address().port; await new Promise(resolve => reserve.close(resolve));
  const origin = 'http://127.0.0.1:' + port; let cookie;
  const start = async () => { monitor = await createMonitor({ port, dataDir, usageHome: home, apiFetch: providerFetch, noVite: true }); await new Promise(resolve => monitor.server.listen(port, '127.0.0.1', resolve)); cookie = 'tm_session=' + monitor.store.login().token; };
  async function request(path, method, body, authenticated = true) { const response = await fetch(origin + '/api' + path, { method, headers: { Connection: 'close', Origin: origin, Cookie: authenticated ? cookie : '', 'Content-Type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }); return { status: response.status, body: await response.json() }; }
  try {
    await start();
    assert.equal((await request('/accounts', 'POST', {}, false)).status, 401);
    const config = { env: { ANTHROPIC_BASE_URL: 'https://gateway.example', ANTHROPIC_AUTH_TOKEN: 'JSON_PRIVATE_TOKEN', ANTHROPIC_MODEL: 'custom-opus', ANTHROPIC_DEFAULT_HAIKU_MODEL: 'custom-haiku' } };
    const jsonAccount = await request('/accounts', 'POST', { name: 'JSON Claude', provider: 'claude', profileJson: JSON.stringify(config) });
    assert.equal(jsonAccount.status, 201);
    const settingsFile = join(jsonAccount.body.path, 'settings.json');
    assert.deepEqual(JSON.parse(readFileSync(settingsFile, 'utf8')), config);
    assert.equal(statSync(settingsFile).mode & 0o777, 0o600);
    assert.ok(!JSON.stringify(jsonAccount.body).includes('JSON_PRIVATE_TOKEN'));
    const jsonUrl = `/accounts/${jsonAccount.body.id}/profile-json`;
    assert.equal((await request(jsonUrl, 'PUT', { profileJson: JSON.stringify(config) }, false)).status, 401);
    assert.equal((await request(jsonUrl, 'PUT', { profileJson: '{BAD_PRIVATE_TOKEN' })).status, 400);
    assert.deepEqual(JSON.parse(readFileSync(settingsFile, 'utf8')), config);
    assert.equal((await request('/accounts/mac-claude/profile-json', 'PUT', { profileJson: JSON.stringify(config) })).status, 400);
    const jsonSession = await request('/sessions', 'POST', { name: 'Busy JSON', provider: 'claude', cwd: directory, accountId: jsonAccount.body.id });
    assert.equal(jsonSession.status, 201);
    assert.equal((await request(jsonUrl, 'PUT', { profileJson: JSON.stringify(config) })).status, 409);
    await request(`/sessions/${jsonSession.body.id}`, 'DELETE');
    const changed = { env: { ...config.env, ANTHROPIC_MODEL: 'custom-sonnet' } };
    assert.equal((await request(jsonUrl, 'PUT', { profileJson: JSON.stringify(changed) })).status, 200);
    assert.equal(JSON.parse(readFileSync(settingsFile, 'utf8')).env.ANTHROPIC_MODEL, 'custom-sonnet');
    const codexJson = { OPENAI_API_KEY: 'JSON_CODEX_PRIVATE' };
    const importedCodex = await request('/accounts', 'POST', { name: 'JSON Codex', provider: 'codex', profileJson: JSON.stringify(codexJson) });
    assert.equal(importedCodex.status, 201);
    assert.deepEqual(JSON.parse(readFileSync(join(importedCodex.body.path, 'auth.json'), 'utf8')), codexJson);
    assert.ok(!JSON.stringify(importedCodex.body).includes('JSON_CODEX_PRIVATE'));
    const gatewayToml = 'model_provider = "gateway"\nmodel = "fixture-astra"\n[model_providers.gateway]\nbase_url = "https://gateway.example/v1"\nwire_api = "responses"\nrequires_openai_auth = false\nexperimental_bearer_token = "TOML_PRIVATE_TOKEN"\n';
    const codexUrl = `/accounts/${importedCodex.body.id}/profile-json`;
    const bothFiles = await request(codexUrl, 'PUT', { configToml: gatewayToml, profileJson: JSON.stringify(codexJson) });
    assert.equal(bothFiles.status, 200);
    const tomlFile = join(importedCodex.body.path, 'config.toml');
    assert.equal(readFileSync(tomlFile, 'utf8'), gatewayToml);
    assert.equal(statSync(tomlFile).mode & 0o777, 0o600);
    assert.ok(!JSON.stringify(bothFiles.body).includes('TOML_PRIVATE_TOKEN'));
    assert.equal((await request(codexUrl, 'PUT', { configToml: 'token = "PRIVATE_BROKEN' })).status, 400);
    assert.equal(readFileSync(tomlFile, 'utf8'), gatewayToml);
    assert.equal((await request(codexUrl, 'PUT', { configToml: gatewayToml + '# unchanged\n', profileJson: '{invalid' })).status, 400);
    assert.equal(readFileSync(tomlFile, 'utf8'), gatewayToml);
    assert.equal((await request(codexUrl, 'PUT', { configToml: gatewayToml })).status, 200);
    assert.deepEqual(JSON.parse(readFileSync(join(importedCodex.body.path, 'auth.json'), 'utf8')), codexJson);
    const catalogPath = join(directory, 'selected-model-catalog.json');
    writeFileSync(catalogPath, JSON.stringify({ models: [{ slug: 'private-fixture-model' }] }));
    const catalogAccount = await request('/accounts', 'POST', { name: 'Catalog Codex', provider: 'codex', configToml: gatewayToml, modelCatalogPath: catalogPath });
    assert.equal(catalogAccount.status, 201);
    const catalogUrl = `/accounts/${catalogAccount.body.id}/profile-json`;
    assert.equal(JSON.parse(readFileSync(join(catalogAccount.body.path, 'codex-models.json'), 'utf8')).models[0].slug, 'private-fixture-model');
    assert.equal((await request(catalogUrl, 'PUT', { modelCatalogPath: catalogPath }, false)).status, 401);
    assert.equal((await request(catalogUrl, 'PUT', { modelCatalogPath: catalogPath })).status, 200);
    const savedCatalogConfig = readFileSync(join(catalogAccount.body.path, 'config.toml'), 'utf8');
    assert.match(savedCatalogConfig, /model_catalog_json = "codex-models.json"/);
    assert.equal((await request(catalogUrl, 'PUT', { modelCatalogPath: join(directory, 'missing-catalog.json') })).status, 400);
    assert.equal(readFileSync(join(catalogAccount.body.path, 'config.toml'), 'utf8'), savedCatalogConfig);
    const tokenOnly = await request('/accounts', 'POST', { name: 'TOML Codex', provider: 'codex', configToml: gatewayToml });
    assert.equal(tokenOnly.status, 201);
    assert.equal(readFileSync(join(tokenOnly.body.path, 'config.toml'), 'utf8'), gatewayToml);
    assert.equal(existsSync(join(tokenOnly.body.path, 'auth.json')), false);
    const tomlStatus = await request(`/accounts/${tokenOnly.body.id}/check`, 'POST');
    assert.equal(tomlStatus.status, 200); assert.equal(tomlStatus.body.keyVerified, false);
    assert.equal(tomlStatus.body.status, 'logged-in');
    assert.ok(!JSON.stringify(tomlStatus.body).includes('TOML_PRIVATE_TOKEN'));
    assert.equal((await request(jsonUrl, 'PUT', { configToml: gatewayToml })).status, 400);
    const badConfig = { env: { ...config.env, ANTHROPIC_BASE_URL: '[https://gateway.example](https://gateway.example)' } };
    assert.equal((await request(jsonUrl, 'PUT', { profileJson: JSON.stringify(badConfig) })).status, 400);
    const checkedJson = await request(`/accounts/${jsonAccount.body.id}/check`, 'POST');
    assert.equal(checkedJson.body.keyVerified, false);
    assert.ok(!JSON.stringify(checkedJson.body).includes('JSON_PRIVATE_TOKEN'));
    assert.ok(!JSON.stringify((await request('/accounts', 'GET')).body).includes('JSON_PRIVATE_TOKEN'));
    const originalSettings = readFileSync(settingsFile, 'utf8');
    rmSync(settingsFile); const externalSettings = join(directory, 'outside-settings.json'); writeFileSync(externalSettings, originalSettings);
    symlinkSync(externalSettings, settingsFile);
    assert.equal((await request(jsonUrl, 'PUT', { profileJson: JSON.stringify(config) })).status, 400);
    assert.equal(readFileSync(externalSettings, 'utf8'), originalSettings);
    rmSync(settingsFile); writeFileSync(settingsFile, originalSettings, { mode: 0o600 });
    const created = await request('/accounts', 'POST', { name: 'HTTP CLI key', provider: 'codex', authMode: 'api-key', connectionMode: 'cli', apiKey: 'HTTP_PRIVATE_KEY' }); assert.equal(created.status, 201); assert.ok(!JSON.stringify(created.body).includes('HTTP_PRIVATE_KEY'));
    const account = created.body, session = await request('/sessions', 'POST', { name: 'Busy key', provider: 'codex', cwd: directory, accountId: account.id }); assert.equal(session.status, 201);
    assert.equal((await request(`/accounts/${account.id}/connection`, 'PUT', { apiKey: 'ROTATED_HTTP_KEY' })).status, 409);
    await request(`/sessions/${session.body.id}`, 'DELETE');
    const rotated = await request(`/accounts/${account.id}/connection`, 'PUT', { apiKey: 'ROTATED_HTTP_KEY' }); assert.equal(rotated.status, 200); assert.ok(!JSON.stringify(rotated.body).includes('ROTATED_HTTP_KEY'));
    const direct = await request('/accounts', 'POST', { name: 'HTTP API', provider: 'gemini', authMode: 'api-key', connectionMode: 'api', apiKey: 'HTTP_API_KEY', model: 'fixture-model' }); assert.equal(direct.status, 201);
    const checked = await request(`/accounts/${direct.body.id}/check`, 'POST'); assert.equal(checked.body.keyVerified, true);
    await monitor.close(); await start(); assert.equal(readFileSync(tomlFile, 'utf8'), gatewayToml); assert.equal(JSON.parse(readFileSync(settingsFile, 'utf8')).env.ANTHROPIC_MODEL, 'custom-sonnet'); assert.equal(monitor.accounts.get(direct.body.id).connectionMode, 'api'); assert.equal(monitor.accounts.get(direct.body.id).model, 'fixture-model');
    const result = await request(`/accounts/${direct.body.id}/logout`, 'POST', { confirmed: true }); assert.equal(result.status, 200); assert.equal(result.body.removed, true); assert.ok(!existsSync(join(direct.body.path, apiKeyName)));
  } finally { if (monitor) { for (const session of monitor.terminals.list()) monitor.terminals.remove(session.id); await monitor.close(); } }
});
