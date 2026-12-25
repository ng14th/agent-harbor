import { test } from 'node:test';
import assert from 'node:assert/strict';
import { renderAgentAccessChoices } from '../apps/admin/src/components/agent-access.js';

test('access modes render three mutually exclusive radio choices with the original API values', () => {
  const html = renderAgentAccessChoices({ mode: 'ask-leader', name: 'agent-access-1', agentId: '1' }, String);
  assert.equal((html.match(/type="radio"/g)||[]).length, 3);
  assert.equal((html.match(/name="agent-access-1"/g)||[]).length, 3);
  assert.match(html, /value="ask-leader"[^>]*checked/);
  assert.equal((html.match(/\bchecked\b/g)||[]).length, 1);
  assert.match(html, /value="default"/); assert.match(html, /value="full-access"/);
});
test('leader is fixed to Full Access regardless of its previous member preference', () => {
  const html = renderAgentAccessChoices({ mode: 'ask-leader', locked: true }, String);
  assert.match(html, /value="full-access"[^>]*checked\s+disabled/);
  assert.equal((html.match(/\bdisabled\b/g)||[]).length, 4); // group aria-disabled plus three radios
  assert.equal((html.match(/\bchecked\b/g)||[]).length, 1);
});
