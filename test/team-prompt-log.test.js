import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, statSync, appendFileSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { startPromptLog, readPromptLog, promptLogPayload } from '../server/modules/teams/team-prompt-log.js';
import { createAgentSessions } from '../server/modules/agents/agent-sessions.js';
import { fileURLToPath } from 'node:url';

test('prompt timeline preserves dispatch order across parallel completion and survives a partial append', t => {
  const path = mkdtempSync('/tmp/harbor-prompt-log-'); t.after(() => rmSync(path, { recursive: true, force: true }));
  assert.deepEqual(readPromptLog(path), { entries: [] });
  const text = 'ROLE\n\nRaw tiếng Việt\t<script>literal</script>\n' + 'Full prompt\n'.repeat(20_000);
  const leader = startPromptLog(path, { agentId: 'leader', role: 'leader' }, text, { outputSchema: { type: 'object' } });
  const first = startPromptLog(path, { agentId: 'a', role: 'worker' }, 'First worker');
  const second = startPromptLog(path, { agentId: 'b', role: 'worker' }, 'Second worker');
  second.finish('completed'); first.finish('failed'); leader.finish('completed');
  appendFileSync(join(path, 'prompt-log/timeline.jsonl'), '{"unfinished":');
  const { entries } = readPromptLog(path);
  assert.deepEqual(entries.map(entry => [entry.agentId, entry.status, entry.sequence]), [['leader', 'completed', 0], ['a', 'failed', 1], ['b', 'completed', 2]]);
  assert.ok(entries.every(entry => !Object.hasOwn(entry, 'prompt') && !Object.hasOwn(entry, 'payload')));
  const detail = readPromptLog(path, leader.id);
  assert.equal(detail.prompt, text); assert.equal(detail.bytes, Buffer.byteLength(text)); assert.deepEqual(detail.payload, { outputSchema: { type: 'object' } });
  assert.equal(statSync(join(path, 'prompt-log')).mode & 0o777, 0o700);
  for (const file of readdirSync(join(path, 'prompt-log'))) assert.equal(statSync(join(path, 'prompt-log', file)).mode & 0o777, 0o600);
  assert.throws(() => readPromptLog(path, '../state'), { status: 404 });
  assert.throws(() => readPromptLog(path, '00000000-0000-0000-0000-000000000000'), { status: 404 });
  assert.ok(!readFileSync(join(path, 'prompt-log/timeline.jsonl'), 'utf8').includes('ROLE'));
});

test('API audit omits image byte payloads while preserving raw instructions, tool data and the actual outgoing body', () => {
  const body = { messages: [{ content: [{ type: 'text', text: 'Raw instructions' }, { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'PRIVATE_IMAGE_BYTES' } }, { type: 'image_url', image_url: { url: 'data:image/png;base64,PRIVATE_IMAGE_BYTES' } }] }], contents: [{ parts: [{ inlineData: { mimeType: 'image/png', data: 'PRIVATE_IMAGE_BYTES' } }] }], tool: { data: 'preserve this raw tool field' } };
  const original = JSON.stringify(body), logged = promptLogPayload(body);
  assert.equal(JSON.stringify(body), original); assert.ok(!JSON.stringify(logged).includes('PRIVATE_IMAGE_BYTES'));
  assert.equal(logged.tool.data, body.tool.data); assert.equal(logged.messages[0].content[0].text, 'Raw instructions');
});

test('native turns and steering log exactly the submitted text without polluting the conversation', async t => {
  const path = mkdtempSync('/tmp/harbor-prompt-steer-');
  const member = { id: 'leader', name: 'Leader', provider: 'codex', model: 'default', command: process.execPath, args: [fileURLToPath(new URL('./fixtures/prompt-cli.cjs', import.meta.url))], scope: { unset: [], values: { CODEX_HOME: path } } };
  const runtime = createAgentSessions({ id: 'team', path, cwd: path, leaderId: member.id, members: [member] });
  t.after(() => { runtime.close(); rmSync(path, { recursive: true, force: true }); });
  const pending = runtime.request(member, () => 'HOLD raw first prompt', 0, false, {});
  let steered = false;
  for (let n = 0; n < 100 && !steered; n++) { await new Promise(resolve => setTimeout(resolve, 20)); steered = await runtime.steer(member.id, 'Exact steering text\nTiếng Việt'); }
  assert.equal(steered, true); assert.equal(await pending, 'Steered result');
  const entries = readPromptLog(path).entries;
  assert.deepEqual(entries.map(entry => [entry.purpose, entry.status]), [['turn', 'completed'], ['steer', 'accepted']]);
  const observed = readFileSync(join(path, 'prompt-events.jsonl'), 'utf8').trim().split('\n').map(JSON.parse);
  assert.deepEqual(entries.map(entry => readPromptLog(path, entry.id).prompt), observed.map(entry => entry.prompt));
});
