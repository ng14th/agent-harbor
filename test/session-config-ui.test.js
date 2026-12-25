import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bindSubagentSettings, renderSubagentSettings } from '../apps/admin/src/features/teams/leader-subagent-settings.js';

test('subagent form uses the same accessible stepper for Terminal and Team', () => {
  for (const terminal of [false, true]) {
    const markup = renderSubagentSettings({}, String, { terminal });
    assert.match(markup, terminal ? /<strong>Terminal Subagents<\/strong>/ : /<strong>Leader Subagents<\/strong>/);
    assert.match(markup, /for="subagent-limit"/);
    assert.match(markup, /data-subagent-step="-1"[^>]*aria-label=/);
    assert.match(markup, /data-subagent-limit min="1" max="10" step="1"/);
    assert.match(markup, /data-subagent-step="1"[^>]*aria-label=/);
    assert.match(markup, /data-subagent-default/);
  }
});

test('stepper honors bounds, disabled settings and default reset', () => {
  const enabled = { checked: false }, limit = { min: '1', max: '10', value: '3', dispatchEvent() {} };
  const model = { value: '' }, effort = { value: '' }, status = {}, reset = {}, warning = {};
  const minus = { dataset: { subagentStep: '-1' } }, plus = { dataset: { subagentStep: '1' } };
  const panel = { setAttribute(key, value) { this[key] = value; }, querySelectorAll: () => [limit, model, effort, reset, minus, plus] };
  const lookup = { '[name="leaderSubagentsEnabled"]': enabled, '[data-subagent-options]': panel, '[data-subagent-limit]': limit, '[data-subagent-model]': model, '[data-subagent-effort]': effort, '[data-subagent-catalog]': status, '[data-subagent-default]': reset, '[data-subagent-unavailable]': warning };
  const settings = bindSubagentSettings({ querySelector: key => lookup[key], querySelectorAll: () => [minus, plus] }, { api: async () => ({}), esc: String, catalogPath: () => null });
  assert.equal(minus.disabled, true);
  assert.equal(plus.disabled, true);
  enabled.checked = true; enabled.onchange();
  plus.onclick(); assert.equal(settings.value().maxConcurrent, 4);
  limit.value = '10'; limit.oninput(); assert.equal(plus.disabled, true);
  minus.onclick(); assert.equal(settings.value().maxConcurrent, 9); assert.equal(plus.disabled, false);
  limit.value = '1'; limit.oninput(); assert.equal(minus.disabled, true);
  reset.onclick(); assert.equal(settings.value().maxConcurrent, 3);
  assert.equal(minus.disabled, false); assert.equal(plus.disabled, false);
  settings.setSupported(false); assert.equal(enabled.checked, false); assert.equal(plus.disabled, true);
});
