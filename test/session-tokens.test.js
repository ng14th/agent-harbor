import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { createServer } from 'node:net';
import { readAgentSessionTokens, rememberAgentTokenSessions } from '../server/modules/agents/session-tokens.js';
import { createApiConversation } from '../server/modules/agents/api-agent.js';
import { createAgentSessions } from '../server/modules/agents/agent-sessions.js';
import { createMonitor } from '../server/index.js';

const json = (file, value) => { mkdirSync(join(file, '..'), { recursive: true }); writeFileSync(file, JSON.stringify(value)); };
const jsonl = (file, values) => { mkdirSync(join(file, '..'), { recursive: true }); writeFileSync(file, values.map(value => JSON.stringify(value)).join('\n') + '\n{incomplete'); };
const event = (input_tokens, output_tokens) => ({ type: 'event_msg', payload: { type: 'token_count', info: { total_token_usage: { input_tokens, output_tokens } } } });
function fixture(t) {
  const root = mkdtempSync('/tmp/harbor-session-tokens-'), path = join(root, 'run'); mkdirSync(path);
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const members = ['codex', 'claude', 'gemini'].map(provider => ({ id: provider, provider, scope: { values: { CODEX_HOME: join(root, 'codex'), CLAUDE_CONFIG_DIR: join(root, 'claude'), HOME: join(root, 'gemini') } } }));
  const records = Object.fromEntries(members.map(member => [member.id, { provider: member.provider, sessionId: member.id + '-native', cursor: 0 }]));
  json(join(path, 'agent-sessions.json'), records);
  return { root, job: { path, members }, records, codex: sid => join(root, 'codex', 'sessions', '2099', '01', '01', 'rollout-' + sid + '.jsonl') };
}

test('native token totals isolate each thread and deduplicate cumulative/streamed usage', async t => {
  const f = fixture(t);
  jsonl(f.codex('codex-native'), [event(100, 10), event(300, 40), event(300, 40)]);
  jsonl(f.codex('other-thread'), [event(999999, 999999)]);
  const assistant = (id, input, output, extra = {}) => ({ type: 'assistant', sessionId: 'claude-native', message: { id, usage: { input_tokens: input, output_tokens: output, ...extra } } });
  jsonl(join(f.root, 'claude', 'projects', 'workspace', 'claude-native.jsonl'), [
    assistant('m1', 10, 5, { cache_read_input_tokens: 20, cache_creation_input_tokens: 30 }),
    assistant('m1', 10, 8, { cache_read_input_tokens: 20, cache_creation_input_tokens: 30 }),
    assistant('m2', 0, 0, { cache_read_input_tokens: 10 }),
    { ...assistant('foreign', 999999, 999999), sessionId: 'another-session' },
  ]);
  jsonl(join(f.root, 'gemini', '.gemini', 'antigravity-cli', 'brain', 'gemini-native', '.system_generated', 'logs', 'transcript.jsonl'), [
    { source: 'USER_EXPLICIT', step_index: 0, input_tokens: 999999, output_tokens: 999999 },
    { source: 'MODEL', step_index: 1, input_tokens: 200, output_tokens: 20 },
    { source: 'MODEL', step_index: 1, input_tokens: 200, output_tokens: 25 },
    { source: 'MODEL', step_index: 2, input_tokens: 400, output_tokens: 50 },
  ]);
  for (const [provider, input, output] of [['codex', 300, 40], ['claude', 70, 8], ['gemini', 600, 75]]) {
    const result = await readAgentSessionTokens(f.job, provider);
    assert.equal(result.inputTokens, input); assert.equal(result.outputTokens, output); assert.equal(result.partial, false);
  }
});

test('native sessions accumulate once across reconfiguration and unknown transcripts never become zero', async t => {
  const f = fixture(t);
  jsonl(f.codex('codex-native'), [event(300, 40)]);
  const runtime = createAgentSessions(f.job, { reset: true }); runtime.close();
  assert.equal((await readAgentSessionTokens(f.job, 'codex')).inputTokens, 300, 'reconfiguration preserves the previous native session before clearing resume metadata');
  rememberAgentTokenSessions(f.job, f.records); rememberAgentTokenSessions(f.job, f.records);
  f.records.codex.sessionId = 'codex-next';
  json(join(f.job.path, 'agent-sessions.json'), f.records);
  jsonl(f.codex('codex-next'), [event(400, 50)]);
  rememberAgentTokenSessions(f.job, f.records);
  const total = await readAgentSessionTokens(f.job, 'codex'); assert.equal(total.inputTokens, 700); assert.equal(total.outputTokens, 90);
  const refs = JSON.parse(readFileSync(join(f.job.path, 'agent-token-sessions.json')));
  assert.equal(refs.filter(ref => ref.agentId === 'codex').length, 2);
  rmSync(f.codex('codex-native'));
  const partial = await readAgentSessionTokens(f.job, 'codex'); assert.equal(partial.inputTokens, 400); assert.equal(partial.partial, true);
  const unknown = await readAgentSessionTokens(f.job, 'claude'); assert.equal(unknown.inputTokens, null); assert.equal(unknown.outputTokens, null);
  f.records.codex.sessionId = '../other-thread'; json(join(f.job.path, 'agent-sessions.json'), f.records);
  assert.equal((await readAgentSessionTokens(f.job, 'codex')).inputTokens, 400, 'invalid IDs cannot select unrelated transcripts');
});

test('a Codex transcript belonging to a different native thread is never counted', async t => {
  const f = fixture(t);
  jsonl(f.codex('codex-native'), [
    { type: 'session_meta', payload: { id: 'another-thread' } }, event(999999, 999999),
  ]);
  const usage = await readAgentSessionTokens(f.job, 'codex');
  assert.equal(usage.inputTokens, null); assert.equal(usage.outputTokens, null);
});

test('API token usage survives reconnects and counts only actual provider responses', async t => {
  const f = fixture(t);
  for (const provider of ['codex', 'claude', 'gemini']) {
    const sessionId = provider + '-api', file = join(f.job.path, 'api-' + sessionId + '.json'), credentialFile = join(f.root, provider + '-key.json');
    json(credentialFile, { provider, apiKey: 'PRIVATE_FIXTURE_KEY' });
    let calls = 0;
    const fetcher = async () => {
      calls++;
      const data = provider === 'codex' ? { choices: [{ message: { content: 'Done' } }], usage: { prompt_tokens: 100, completion_tokens: 20 } } : provider === 'claude' ? { content: [{ type: 'text', text: 'Done' }], usage: { input_tokens: 10, cache_read_input_tokens: 20, cache_creation_input_tokens: 30, output_tokens: 20 } } : { candidates: [{ content: { parts: [{ text: 'Done' }] } }], usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 15, thoughtsTokenCount: 5 } };
      return { ok: true, text: async () => JSON.stringify(data) };
    };
    const options = { provider, model: 'fixture', credentialFile, file, sessionId, cwd: f.root, fetcher };
    let api = createApiConversation(options); await api.request('First'); api.close();
    api = createApiConversation(options); await api.request('Second'); api.close();
    assert.equal(calls, 2);
    const member = { id: provider, provider, connectionMode: 'api' }, job = { path: f.job.path, members: [member] };
    json(join(job.path, 'agent-sessions.json'), { [provider]: { provider, connectionMode: 'api', sessionId } });
    const usage = await readAgentSessionTokens(job, provider);
    assert.equal(usage.inputTokens, provider === 'claude' ? 120 : 200); assert.equal(usage.outputTokens, 40);
    if (provider === 'codex') {
      const legacy = JSON.parse(readFileSync(file)); delete legacy.tokenUsage; delete legacy.tokenUsageIncomplete; json(file, legacy);
      api = createApiConversation(options); await api.request('Legacy follow-up'); api.close();
      const partial = await readAgentSessionTokens(job, provider);
      assert.equal(partial.inputTokens, 100); assert.equal(partial.partial, true, 'old API history without usage must not be presented as a full total');
    }
  }
});

test('member token API requires authentication and keeps separate team sessions isolated', async t => {
  const f = fixture(t), reserve = createServer(); await new Promise(resolve => reserve.listen(0, '127.0.0.1', resolve));
  const port = reserve.address().port; await new Promise(resolve => reserve.close(resolve));
  const monitor = await createMonitor({ port, dataDir: join(f.root, 'server'), usageHome: f.root, noVite: true });
  await new Promise(resolve => monitor.server.listen(port, '127.0.0.1', resolve));
  t.after(() => monitor.close()); monitor.store.set('admin', { username: 'fixture' });
  const cookie = 'tm_session=' + monitor.store.login().token, base = 'http://127.0.0.1:' + port;
  const runs = ['one', 'two'].map((id, index) => {
    const path = join(f.root, 'server', 'team-runs', id), records = { codex: { provider: 'codex', sessionId: 'thread-' + id } };
    json(join(path, 'job.json'), { ...f.job, path, name: 'Saved ' + id, leaderId: index ? 'other' : 'codex', members: [{ ...f.job.members[0], model: 'session-' + id + '-model', effort: 'high', accessMode: index ? 'ask-leader' : 'full-access' }] }); json(join(path, 'agent-sessions.json'), records);
    jsonl(f.codex('thread-' + id), [event(100 + index, 10 + index)]);
    return { id, sessionId: 'session-' + id, terminalId: 'alias-' + id };
  });
  monitor.store.set('teamRuns', runs);
  const request = async (path, loggedIn = true) => { const response = await fetch(base + '/api' + path, { headers: { Origin: base, Cookie: loggedIn ? cookie : '', Connection: 'close' } }); return { status: response.status, body: await response.json() }; };
  assert.equal((await request('/team-runs/session-one/agents/codex/usage', false)).status, 401);
  assert.equal((await request('/team-runs/missing/agents/codex/usage')).status, 404);
  assert.equal((await request('/team-runs/session-one/agents/other/usage')).status, 404);
  const first = (await request('/team-runs/session-one/agents/codex/usage')).body;
  assert.equal(first.inputTokens, 100); assert.equal(first.sessionName, 'Saved one');
  assert.deepEqual(first.configuration, { role: 'leader', instructions: '', model: 'session-one-model', effort: 'high', accessMode: 'full-access', readOnly: false });
  const second = (await request('/team-runs/alias-two/agents/codex/usage')).body;
  assert.equal(second.inputTokens, 101);
  assert.deepEqual(second.configuration, { role: 'member', instructions: '', model: 'session-two-model', effort: 'high', accessMode: 'ask-leader', readOnly: false });
  assert.doesNotMatch(JSON.stringify(first), /CODEX_HOME|CLAUDE_CONFIG_DIR|scope|credential/);
  const firstFile = join(f.root, 'server', 'team-runs', 'one', 'job.json'), firstJob = JSON.parse(readFileSync(firstFile));
  firstJob.members[0].accessMode = 'default'; json(firstFile, firstJob);
  const restricted = (await request('/team-runs/session-one/agents/codex/usage')).body;
  assert.equal(restricted.configuration.accessMode, 'default'); assert.equal(restricted.configuration.readOnly, true);
  const secondFile = join(f.root, 'server', 'team-runs', 'two', 'job.json'), secondJob = JSON.parse(readFileSync(secondFile));
  secondJob.fullServerAccess = true; secondJob.members[0].accessMode = 'full-access'; json(secondFile, secondJob);
  const worker = (await request('/team-runs/session-two/agents/codex/usage')).body;
  assert.equal(worker.configuration.accessMode, 'default', 'session sudo only grants full access to the leader');
  assert.equal(worker.configuration.readOnly, false); assert.equal(worker.inputTokens, 101);
});
