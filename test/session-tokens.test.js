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

test('native cache accounting and the latest model call remain separate from cumulative input', async t => {
  const f = fixture(t), at = '2099-01-01T01:00:00Z';
  const codex = { ...event(300, 40), timestamp: at };
  codex.payload.info.total_token_usage.cached_input_tokens = 200;
  codex.payload.info.last_token_usage = { input_tokens: 180, cached_input_tokens: 140, output_tokens: 12 };
  jsonl(f.codex('codex-native'), [codex, codex]);
  const result = await readAgentSessionTokens(f.job, 'codex');
  assert.equal(result.inputTokens, 300); assert.equal(result.cachedInputTokens, 200); assert.equal(result.uncachedInputTokens, 100);
  assert.deepEqual(result.lastCall, { inputTokens: 180, outputTokens: 12, cachedInputTokens: 140, uncachedInputTokens: 40, observedAt: '2099-01-01T01:00:00.000Z' });
  jsonl(join(f.root, 'gemini', '.gemini', 'antigravity-cli', 'brain', 'gemini-native', '.system_generated', 'logs', 'transcript.jsonl'), [
    { source: 'MODEL', step_index: 1, input_tokens: 200, cache_read_tokens: 150, output_tokens: 20, created_at: at },
    { source: 'MODEL', step_index: 1, input_tokens: 200, cache_read_tokens: 150, output_tokens: 25, created_at: at },
    { source: 'MODEL', step_index: 3, input_tokens: 40, cache_read_tokens: 300, output_tokens: 10, created_at: '2099-01-01T01:01:00Z' },
  ]);
  const anti = await readAgentSessionTokens(f.job, 'gemini');
  assert.equal(anti.inputTokens, 690, 'Antigravity fresh input and cache reads are separate counters');
  assert.equal(anti.cachedInputTokens, 450); assert.equal(anti.uncachedInputTokens, 240);
  assert.deepEqual(anti.lastCall, { inputTokens: 340, outputTokens: 10, cachedInputTokens: 300, uncachedInputTokens: 40, observedAt: '2099-01-01T01:01:00.000Z' });
  jsonl(join(f.root, 'claude', 'projects', 'workspace', 'claude-native.jsonl'), [
    { type: 'assistant', sessionId: 'claude-native', timestamp: at, message: { id: 'one', usage: { input_tokens: 10, cache_read_input_tokens: 20, cache_creation_input_tokens: 30, output_tokens: 5 } } },
    { type: 'assistant', sessionId: 'claude-native', timestamp: at, message: { id: 'one', usage: { input_tokens: 10, cache_read_input_tokens: 20, cache_creation_input_tokens: 30, output_tokens: 8 } } },
  ]);
  const claude = await readAgentSessionTokens(f.job, 'claude');
  assert.equal(claude.inputTokens, 60); assert.equal(claude.cachedInputTokens, 20);
  assert.equal(claude.lastCall.uncachedInputTokens, 40); assert.equal(claude.lastCall.outputTokens, 8);
});

test('missing cache or per-call usage is unknown and a newer total cannot retain a stale last call', async t => {
  const f = fixture(t), first = event(100, 10);
  first.payload.info.last_token_usage = { input_tokens: 100, output_tokens: 10, cached_input_tokens: 50 };
  jsonl(f.codex('codex-native'), [first, event(300, 40)]);
  const result = await readAgentSessionTokens(f.job, 'codex');
  assert.equal(result.inputTokens, 300); assert.equal(result.cachedInputTokens, null);
  assert.equal(result.uncachedInputTokens, null); assert.equal(result.lastCall, null);
});

test('the last call across native replacements uses timestamps and never guesses from reference ordering', async t => {
  const f = fixture(t);
  const sample = (input, timestamp) => { const item = event(input, 10); item.timestamp = timestamp; item.payload.info.last_token_usage = { input_tokens: input, output_tokens: 10, cached_input_tokens: 20 }; return item; };
  jsonl(f.codex('codex-native'), [sample(100, '2099-01-01T01:00:00Z')]);
  rememberAgentTokenSessions(f.job, f.records);
  f.records.codex.sessionId = 'codex-next'; json(join(f.job.path, 'agent-sessions.json'), f.records);
  jsonl(f.codex('codex-next'), [sample(200, '2099-01-01T02:00:00Z')]);
  assert.equal((await readAgentSessionTokens(f.job, 'codex')).lastCall.inputTokens, 200);
  jsonl(f.codex('codex-native'), [sample(100, undefined)]);
  assert.equal((await readAgentSessionTokens(f.job, 'codex')).lastCall, null);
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
    const fetcher = async (_url, { body }) => {
      assert.equal(JSON.parse(body).cache_control, undefined, 'standalone requests keep their original cache behavior');
      calls++;
      const data = provider === 'codex' ? { choices: [{ message: { content: 'Done' } }], usage: { prompt_tokens: 100, prompt_tokens_details: { cached_tokens: 40 }, completion_tokens: 20 } } : provider === 'claude' ? { content: [{ type: 'text', text: 'Done' }], usage: { input_tokens: 10, cache_read_input_tokens: 20, cache_creation_input_tokens: 30, output_tokens: 20 } } : { candidates: [{ content: { parts: [{ text: 'Done' }] } }], usageMetadata: { promptTokenCount: 100, cachedContentTokenCount: 40, candidatesTokenCount: 15, thoughtsTokenCount: 5 } };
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
    assert.equal(usage.cachedInputTokens, provider === 'claude' ? 40 : 80);
    assert.equal(usage.lastCall.cachedInputTokens, provider === 'claude' ? 20 : 40);
    assert.equal(usage.lastCall.inputTokens, provider === 'claude' ? 60 : 100);
    assert.equal(usage.lastCall.outputTokens, 20);
    if (provider === 'codex') {
      const legacy = JSON.parse(readFileSync(file)); delete legacy.tokenUsage; delete legacy.tokenUsageIncomplete; json(file, legacy);
      api = createApiConversation(options); await api.request('Legacy follow-up'); api.close();
      const partial = await readAgentSessionTokens(job, provider);
      assert.equal(partial.inputTokens, 100); assert.equal(partial.partial, true, 'old API history without usage must not be presented as a full total');
      assert.equal(partial.cachedInputTokens, null); assert.equal(partial.lastCall.cachedInputTokens, 40);
    }
  }
});

test('Claude team requests opt in to ephemeral caching while the prior request start is recent', async t => {
  const f = fixture(t), file = join(f.job.path, 'claude-cache.json'), credentialFile = join(f.root, 'key.json');
  json(credentialFile, { provider: 'claude', apiKey: 'PRIVATE_FIXTURE_KEY' });
  writeFileSync(join(f.root, 'guide.md'), 'Omitted introduction\nExact tool evidence\nOmitted appendix');
  const bodies = [];
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  const options = { provider: 'claude', model: 'fixture', file, credentialFile, sessionId: 'team-api', cwd: f.root, teamPromptCaching: true, fetcher: async (_url, { body }) => {
    bodies.push(JSON.parse(body));
    const content = bodies.length === 1 ? [{ type: 'tool_use', id: 'tool-1', name: 'read_file', input: { path: 'guide.md', start_line: 2, end_line: 2 } }] : [{ type: 'text', text: 'Done' }];
    return { ok: true, text: async () => {
      if (bodies.length === 3) now += 3 * 60_000;
      return JSON.stringify({ content, usage: { input_tokens: 10, cache_creation_input_tokens: bodies.length === 2 ? 30 : 0, cache_read_input_tokens: bodies.length === 3 ? 20 : 0, output_tokens: 1 } });
    } };
  } };
  let api = createApiConversation(options);
  assert.equal(await api.request('Read the exact guide.'), 'Done');
  api.close();
  api = createApiConversation(options);
  await api.request('Recent follow-up'); api.close();
  const saved = JSON.parse(readFileSync(file, 'utf8'));
  assert.equal(saved.tokenUsage.cachedInputTokens, 20);
  now += 2 * 60_000;
  api = createApiConversation(options);
  await api.request('After cache expiry'); api.close();
  assert.deepEqual(bodies.map(body => body.cache_control), [undefined, { type: 'ephemeral' }, { type: 'ephemeral' }, undefined]);
  assert.deepEqual(bodies[2].messages.slice(0, 3), bodies[1].messages);
  assert.deepEqual(bodies[1].messages.at(-1).content, [{ type: 'tool_result', tool_use_id: 'tool-1', content: 'Exact tool evidence\n' }]);
  const read = bodies[0].tools.find(tool => tool.name === 'read_file').input_schema;
  assert.equal(read.properties.start_line.type, 'integer');
  assert.equal(read.properties.end_line.type, 'integer');
  assert.deepEqual(read.required, ['path']);
  assert.ok(JSON.parse(readFileSync(file, 'utf8')).history.every(message => !message.cache_control));
});

test('an API response missing usage invalidates stale last-call and cache totals without inventing zero', async t => {
  const f = fixture(t), sessionId = 'codex-api', file = join(f.job.path, 'api-' + sessionId + '.json'), credentialFile = join(f.root, 'api-key.json');
  json(credentialFile, { provider: 'codex', apiKey: 'PRIVATE_FIXTURE_KEY' });
  const member = { id: 'codex', provider: 'codex', connectionMode: 'api' }, job = { path: f.job.path, members: [member] };
  json(join(job.path, 'agent-sessions.json'), { codex: { provider: 'codex', connectionMode: 'api', sessionId } });
  let calls = 0;
  const api = createApiConversation({ provider: 'codex', model: 'fixture', credentialFile, file, sessionId, cwd: f.root, fetcher: async () => ({ ok: true, text: async () => JSON.stringify({ choices: [{ message: { content: 'Done' } }], ...(++calls === 2 ? {} : { usage: { prompt_tokens: 100, prompt_tokens_details: { cached_tokens: 40 }, completion_tokens: 20 } }) }) }) });
  t.after(() => api.close());
  await api.request('First'); await api.request('Missing usage');
  const missing = await readAgentSessionTokens(job, 'codex');
  assert.equal(missing.inputTokens, 100); assert.equal(missing.outputTokens, 20);
  assert.equal(missing.partial, true); assert.equal(missing.cachedInputTokens, null); assert.equal(missing.lastCall, null);
  await api.request('Reported usage again');
  const resumed = await readAgentSessionTokens(job, 'codex');
  assert.equal(resumed.inputTokens, 200); assert.equal(resumed.cachedInputTokens, null);
  assert.equal(resumed.partial, true); assert.equal(resumed.lastCall.cachedInputTokens, 40);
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
    const start='2026-12-22T06:00:00Z', ended='2026-12-22T06:00:10Z', observed='2026-12-22T06:00:05Z';
    const sample=event(100+index,10+index);
    Object.assign(sample,{timestamp:observed});
    sample.payload.info.last_token_usage={input_tokens:100+index,output_tokens:10+index};
    jsonl(f.codex('thread-' + id), [{type:'session_meta',payload:{id:'thread-'+id}},sample]);
    json(join(path,'state.json'),{messages:[{kind:'task',at:start},{kind:'result',agentId:'codex',at:ended}]});
    jsonl(join(path,'prompt-log','timeline.jsonl'),[{id:'audit-'+id,agentId:'codex',agentName:'Agent '+id,provider:'codex',connectionMode:'cli',sessionId:'thread-'+id,purpose:'turn',status:'completed',at:start,endedAt:ended}]);
    return { id, sessionId: 'session-' + id, terminalId: 'alias-' + id };
  });
  monitor.store.set('teamRuns', runs);
  const request = async (path, loggedIn = true) => { const response = await fetch(base + '/api' + path, { headers: { Origin: base, Cookie: loggedIn ? cookie : '', Connection: 'close' } }); return { status: response.status, body: await response.json() }; };
  assert.equal((await request('/team-runs/session-one/agents/codex/usage', false)).status, 401);
  assert.equal((await request('/team-runs/session-one/request-tokens', false)).status,401);
  assert.equal((await request('/team-runs/missing/request-tokens')).status,404);
  const tokenOne=await request('/team-runs/session-one/request-tokens'), tokenTwo=await request('/team-runs/alias-two/request-tokens');
  assert.equal(tokenOne.status,200);assert.equal(tokenTwo.status,200);
  assert.equal(tokenOne.body.reports[1][0].totalTokens,110);
  assert.equal(tokenTwo.body.reports[1][0].totalTokens,112);
  assert.doesNotMatch(JSON.stringify(tokenOne.body), /CODEX_HOME|scope|credential|thread-one/);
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
  secondJob.fullServerAccess = true; secondJob.members[0].accessMode = 'ask-leader'; json(secondFile, secondJob);
  const worker = (await request('/team-runs/session-two/agents/codex/usage')).body;
  assert.equal(worker.configuration.accessMode, 'ask-leader', 'session sudo only grants full access to the leader');
  assert.equal(worker.configuration.readOnly, false); assert.equal(worker.inputTokens, 101);
  secondJob.members[0].accessMode='full-access';json(secondFile,secondJob);
  const independentlyFull=(await request('/team-runs/session-two/agents/codex/usage')).body;
  assert.equal(independentlyFull.configuration.accessMode,'full-access','worker Full Access remains independent of session sudo');
});
