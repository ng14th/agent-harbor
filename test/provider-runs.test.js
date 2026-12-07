import { test } from 'node:test';
import assert from 'node:assert/strict';
import { claudeAnswer, coordinatorDecision } from '../server/provider-runs.js';

test('native result envelopes and Gemini JSON fences normalize to coordinator decisions', () => {
  const decision = { action: 'finish', memberId: '', task: '', result: 'Done' };
  assert.deepEqual(coordinatorDecision(claudeAnswer({ structured_output: decision }, true)), decision);
  assert.deepEqual(coordinatorDecision('```json\n' + JSON.stringify(decision) + '\n```'), decision);
  assert.match(claudeAnswer({ result: 'Partial', permission_denials: [{}] }, false), /từ chối 1/);
  assert.equal(claudeAnswer({ result: 'Answer' }, false), 'Answer');
});

test('CLI errors, malformed results and invalid coordinator JSON fail without exposing error secrets', () => {
  assert.throws(() => claudeAnswer({ is_error: true, result: 'PRIVATE_SECRET' }, false), error => !error.message.includes('PRIVATE_SECRET'));
  assert.throws(() => claudeAnswer({ error: { message: 'PRIVATE_SECRET' } }, false), error => !error.message.includes('PRIVATE_SECRET'));
  assert.throws(() => claudeAnswer({ result: null }, false), /không có phản hồi/);
  assert.throws(() => coordinatorDecision('not json'), /JSON/);
  assert.throws(() => coordinatorDecision('{"action":"unknown"}'), /không hợp lệ/);
});
