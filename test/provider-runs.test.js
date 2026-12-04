import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { invocation, providerAnswer, coordinatorDecision } from '../server/provider-runs.js';

test('provider invocations use native headless modes and restrictive coordinator permissions', () => {
  const root = mkdtempSync('/tmp/tm-provider-'), schema = join(root, 'schema.json'); writeFileSync(schema, '{}');
  try {
    for (const provider of ['codex', 'claude', 'gemini']) {
      const member = { provider, args: [], model: provider === 'codex' ? 'gpt-6.1-sol' : 'default', effort: provider === 'claude' ? 'high' : null };
      const leader = invocation(member, true, '/tmp/result', schema, root), worker = invocation(member, false, '/tmp/result', schema, root);
      assert.ok(!leader.concat(worker).some(value => /yolo|bypass/.test(value)));
      if (provider === 'codex') { assert.equal(leader[leader.indexOf('--sandbox') + 1], 'read-only'); assert.equal(worker[worker.indexOf('--sandbox') + 1], 'workspace-write'); }
      if (provider === 'claude') { assert.equal(leader[leader.indexOf('--tools') + 1], 'Read,Glob,Grep'); assert.equal(worker[worker.indexOf('--permission-mode') + 1], 'acceptEdits'); assert.ok(worker.includes('--effort')); assert.equal(worker[worker.indexOf('--permission-prompts') + 1], 'none'); }
      if (provider === 'gemini') { assert.equal(leader[leader.indexOf('--approval-mode') + 1], 'plan'); assert.equal(worker[worker.indexOf('--approval-mode') + 1], 'auto_edit'); }
      if (provider !== 'codex') assert.ok(!worker.includes('--model'));
    }
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('native result envelopes and Gemini JSON fences normalize to coordinator decisions', () => {
  const decision = { action: 'finish', memberId: '', task: '', result: 'Done' };
  assert.deepEqual(coordinatorDecision(providerAnswer('claude', JSON.stringify({ structured_output: decision }), true)), decision);
  assert.deepEqual(coordinatorDecision(providerAnswer('gemini', JSON.stringify({ response: '```json\n' + JSON.stringify(decision) + '\n```' }), true)), decision);
  assert.match(providerAnswer('claude', JSON.stringify({ result: 'Partial', permission_denials: [{}] }), false), /từ chối 1/);
  assert.equal(providerAnswer('gemini', JSON.stringify({ response: 'Answer' }), false), 'Answer');
});

test('CLI errors, malformed results and invalid coordinator JSON fail without exposing error secrets', () => {
  assert.throws(() => providerAnswer('claude', JSON.stringify({ is_error: true, result: 'PRIVATE_SECRET' }), false), error => !error.message.includes('PRIVATE_SECRET'));
  assert.throws(() => providerAnswer('gemini', JSON.stringify({ error: { message: 'PRIVATE_SECRET' } }), false), error => !error.message.includes('PRIVATE_SECRET'));
  assert.throws(() => providerAnswer('gemini', 'broken json', false), /JSON/);
  assert.throws(() => coordinatorDecision('not json'), /JSON/);
  assert.throws(() => coordinatorDecision('{"action":"unknown"}'), /không hợp lệ/);
});
