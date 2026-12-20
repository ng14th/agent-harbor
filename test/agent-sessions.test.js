import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { createAgentSessions } from '../server/modules/agents/agent-sessions.js';
import { runTeam } from '../server/modules/teams/team-runner.js';
import { cliError } from '../server/modules/agents/cli-errors.js';

test('missing or damaged native session metadata never silently creates a fresh conversation', () => {
  const path = mkdtempSync('/tmp/tm-native-metadata-');
  try {
    writeFileSync(join(path, 'state.json'), JSON.stringify({ agentSessions: [{ id: 'agent', sessionId: 'existing-session' }] }));
    assert.throws(() => createAgentSessions({ path, members: [] }), /Thiếu mã phiên/);
    for (const value of [null, [], { agent: null }, { agent: { sessionId: 'bad/id', cursor: 0 } }, { agent: { sessionId: 'valid-id', cursor: -1 } }]) {
      writeFileSync(join(path, 'agent-sessions.json'), JSON.stringify(value));
      assert.throws(() => createAgentSessions({ path, members: [] }), /Không đọc được/);
    }
    for (const value of [{}, { agent: { provider: 'codex', sessionId: 'replacement-session', cursor: 0 } }]) {
      writeFileSync(join(path, 'agent-sessions.json'), JSON.stringify(value));
      assert.throws(() => createAgentSessions({ path, members: [] }), /Thiếu mã phiên/);
    }
  } finally { rmSync(path, { recursive: true, force: true }); }
});

test('a saved provider or transcript mismatch fails before starting any CLI', async () => {
  const path = mkdtempSync('/tmp/tm-native-mismatch-');
  try {
    const member = { id: 'agent', provider: 'codex', command: '/invalid-cli' };
    for (const record of [{ provider: 'claude', cursor: 0 }, { provider: 'codex', cursor: 10 }]) {
      writeFileSync(join(path, 'agent-sessions.json'), JSON.stringify({ agent: { ...record, sessionId: 'existing-session', seeded: true } }));
      const runtime = createAgentSessions({ path, members: [member] });
      await assert.rejects(runtime.request(member, () => 'must not send', 1, false, {}), /không khớp/);
      assert.equal(runtime.snapshot()[0].sessionId, 'existing-session');
      assert.equal(runtime.snapshot()[0].pid, null);
      runtime.close();
    }
  } finally { rmSync(path, { recursive: true, force: true }); }
});

test('Codex failures retain provider details, RPC errors and CLI stderr without exposing credentials', async () => {
  const path = mkdtempSync('/tmp/tm-native-errors-');
  const script = join(path, 'fixture.cjs');
  writeFileSync(script, `
    const readline = require('node:readline');
    const send = value => console.log(JSON.stringify(value));
    readline.createInterface({ input: process.stdin }).on('line', line => {
      const message = JSON.parse(line), mode = process.env.ERROR_FIXTURE;
      if (!message.id) return;
      if (message.method === 'initialize') return send({ id: message.id, result: {} });
      if (message.method === 'thread/start') return send({ id: message.id, result: { thread: { id: 'fixture-thread' } } });
      if (message.method !== 'turn/start') return;
      console.error('Diagnostic: model unavailable; token=' + process.env.API_TOKEN);
      if (mode === 'exit') return setTimeout(() => process.exit(7), 10);
      if (mode === 'rpc') return send({ id: message.id, error: { code: -32000, message: 'Model does not support this account' } });
      send({ id: message.id, result: { turn: { id: 'fixture-turn' } } });
      const error = { message: 'Usage limit reached', additionalDetails: 'Try after reset', codexErrorInfo: { httpConnectionFailed: { httpStatusCode: 429 } } };
      if (mode === 'notification' || mode === 'retry') send({ method: 'error', params: { threadId: 'fixture-thread', turnId: 'fixture-turn', error, willRetry: mode === 'retry' } });
      send({ method: 'item/completed', params: { threadId: 'fixture-thread', item: { type: 'agentMessage', text: 'Recovered' } } });
      send({ method: 'turn/completed', params: { threadId: 'fixture-thread', turn: { id: 'fixture-turn', status: mode === 'retry' ? 'completed' : 'failed', ...(mode === 'embedded' ? { error } : {}) } } });
    });
  `);
  try {
    for (const mode of ['embedded', 'notification', 'rpc', 'exit', 'retry']) {
      rmSync(join(path, 'agent-sessions.json'), { force: true });
      const member = { id: 'agent', name: 'Fixture', provider: 'codex', command: process.execPath, args: [script], scope: { unset: [], values: { ERROR_FIXTURE: mode, API_TOKEN: 'PRIVATE_FIXTURE_CREDENTIAL' } } };
      const runtime = createAgentSessions({ path, cwd: path, members: [member] });
      try {
        const result = runtime.request(member, () => 'Test request', 0, false, {});
        if (mode === 'retry') assert.equal(await result, 'Recovered');
        else await assert.rejects(result, error => {
          assert.ok(!error.message.includes('PRIVATE_FIXTURE_CREDENTIAL'));
          if (mode === 'rpc') { assert.match(error.message, /Model does not support this account/); assert.match(error.message, /-32000/); }
          else if (mode === 'exit') { assert.match(error.message, /mã 7/); assert.match(error.message, /Diagnostic: model unavailable/); }
          else { assert.match(error.message, /Usage limit reached/); assert.match(error.message, /Try after reset/); assert.match(error.message, /429/); assert.match(error.message, /fixture-turn/); }
          return true;
        });
      } finally { runtime.close(); }
    }
  } finally { rmSync(path, { recursive: true, force: true }); }
});

test('CLI error formatting preserves useful diagnostics and bounds/redacts displayed output', () => {
  const error = cliError('Codex failed', ['HTTP 403 request_id=req-123\nAuthorization: Bearer private-token\napi_key="private-key"\n sk-privatekey', 'x'.repeat(9000)]);
  assert.match(error.message, /HTTP 403 request_id=req-123/);
  assert.doesNotMatch(error.message, /private-token|private-key|sk-privatekey/);
  assert.match(error.message, /rút gọn/);
  assert.ok(error.message.length < 8100);
});

test('Claude error results never report success and retain redacted provider diagnostics', async () => {
  const path = mkdtempSync('/tmp/tm-claude-errors-');
  const script = join(path, 'fixture.cjs');
  writeFileSync(script, `#!${process.execPath}
    require('node:readline').createInterface({ input: process.stdin }).on('line', line => {
      const message = JSON.parse(line);
      console.log(JSON.stringify({ type: 'result', session_id: message.session_id,
        subtype: process.env.ERROR_SUBTYPE, is_error: true,
        result: 'API Error: 524 · token=' + process.env.API_TOKEN }));
    });
  `, { mode: 0o700 });
  try {
    for (const subtype of ['success', '', 'error_during_execution']) {
      rmSync(join(path, 'agent-sessions.json'), { force: true });
      const member = { id: 'agent', provider: 'claude', command: script, scope: { unset: [], values: { ERROR_SUBTYPE: subtype, API_TOKEN: 'PRIVATE_FIXTURE_CREDENTIAL' } } };
      const runtime = createAgentSessions({ path, cwd: path, members: [member] });
      try {
        await assert.rejects(runtime.request(member, () => 'Test request', 0, false, {}), error => {
          assert.match(error.message, /API Error: 524/);
          assert.doesNotMatch(error.message, /Claude: success|PRIVATE_FIXTURE_CREDENTIAL/);
          assert.match(error.message, subtype === 'error_during_execution' ? /error_during_execution/ : /lượt xử lý thất bại/);
          return true;
        });
      } finally { runtime.close(); }
    }
  } finally { rmSync(path, { recursive: true, force: true }); }
});

test('team errors identify the failing agent in both terminal output and saved conversation', async () => {
  const path = mkdtempSync('/tmp/tm-team-error-');
  const log = console.log, output = [];
  const runtime = { snapshot: () => [], request: async () => { throw new Error('Codex: HTTP 429 · quota exhausted'); }, close() {} };
  console.log = (...args) => output.push(args.join(' '));
  try {
    const state = await runTeam({ path, prompt: 'Test', leaderId: 'leader', members: [{ id: 'leader', name: 'Codex Leader', provider: 'codex', model: 'fixture-model' }] }, [], runtime);
    assert.equal(state.status, 'failed');
    assert.match(state.error, /Codex Leader \(leader\) · codex · fixture-model/);
    assert.match(state.error, /HTTP 429/);
    const message = state.messages.find(row => row.kind === 'error');
    assert.equal(message.agentId, 'leader'); assert.equal(message.text, state.error);
    assert.ok(output.some(text => text.includes('HTTP 429') && text.includes('Codex Leader')));
  } finally { console.log = log; rmSync(path, { recursive: true, force: true }); }
});

test('prompt acknowledgements persist with native metadata and failed sends do not acknowledge new context', async () => {
  const path = mkdtempSync('/tmp/tm-prompt-ack-'), key = join(path, 'fixture-key.json');
  writeFileSync(key, JSON.stringify({ provider: 'codex', apiKey: 'PRIVATE_FIXTURE_KEY' }));
  const member = { id: 'worker', name: 'Worker', provider: 'codex', connectionMode: 'api', model: 'fixture', scope: { values: { HARBOR_API_KEY_FILE: key } } };
  const job = { id: 'session', path, cwd: path, members: [member] };
  const first = { version: 2, context: 'first', policy: 'first', task: 'first', checkpoint: { requestId: 'request', tasks: { t: 'first-evidence' } } }, next = { ...first, context: 'next', checkpoint: { requestId: 'request', tasks: { t: 'new-evidence' } } };
  const response = async () => ({ ok: true, text: async () => JSON.stringify({ choices: [{ message: { content: 'Verified report' } }] }) });
  let runtime;
  try {
    runtime = createAgentSessions(job, { apiFetch: response });
    await runtime.request(member, () => 'Initial context', 1, false, {}, first); runtime.close();
    runtime = createAgentSessions(job, { apiFetch: async () => { throw new Error('Fixture send failed'); } });
    await assert.rejects(runtime.request(member, record => { assert.deepEqual(record.promptState, first); return 'Changed context'; }, 2, false, {}, next));
    runtime.close();
    runtime = createAgentSessions(job, { apiFetch: response });
    await runtime.request(member, record => { assert.deepEqual(record.promptState, first); assert.equal(record.cursor, 1); return 'Resend changed context'; }, 2, false, {}, next);
  } finally { runtime?.close(); rmSync(path, { recursive: true, force: true }); }
});
