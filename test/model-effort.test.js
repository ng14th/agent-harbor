import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bindModelEffort } from '../apps/admin/src/components/model-effort.js';
import { setLanguage } from '../apps/admin/src/app/i18n.js';

function fixture(api, selection = { model: 'pro', effort: 'high' }, catalog = { models: [{ id: 'pro', efforts: ['low', 'high'] }, { id: 'fast', efforts: [], needsEffortLookup: true }] }) {
  setLanguage('vi');
  const model = { value: selection.model, disabled: false, isConnected: true };
  const effort = { value: '', options: [], disabled: false,
    set innerHTML(html) { this.options = [...html.matchAll(/value="([^"]*)"/g)].map(match => ({ value: match[1] })); },
    insertAdjacentHTML(_position, html) { this.options.push({ value: html.match(/value="([^"]*)"/)[1] }); },
  };
  const status = {}, root = { querySelector: selector => ({ '#agent-model': model, '#agent-effort': effort, '#model-effort-status': status })[selector] };
  const controls = bindModelEffort(root, { selection, catalog, esc: String, api, modelsPath: '/agents/one/models?teamId=team' });
  return { model, effort, status, controls };
}

test('pending effort discovery blocks saves, then exposes only efforts of the chosen model', async () => {
  let resolve, requested;
  const f = fixture(path => { requested = path; return new Promise(done => { resolve = done; }); });
  f.model.value = 'fast'; const pending = f.model.onchange();
  assert.equal(requested, '/agents/one/models?teamId=team&model=fast'); assert.equal(f.effort.disabled, true);
  assert.throws(() => f.controls.value(), /Đợi tải/);
  resolve({ models: [{ id: 'fast', efforts: ['medium'] }, { id: 'pro', efforts: [], needsEffortLookup: true }] }); await pending;
  assert.deepEqual(f.effort.options.map(row => row.value), ['', 'medium']);
  f.effort.value = 'medium'; assert.deepEqual(f.controls.value(), { model: 'fast', effort: 'medium' });
});

test('late discovery cannot overwrite a newer model choice', async () => {
  let resolve; const f = fixture(() => new Promise(done => { resolve = done; }));
  f.model.value = 'fast'; const pending = f.model.onchange();
  f.model.value = 'pro'; await f.model.onchange();
  resolve({ models: [{ id: 'fast', efforts: ['medium'] }] }); await pending;
  assert.deepEqual(f.effort.options.map(row => row.value), ['', 'low', 'high']);
  assert.deepEqual(f.controls.value(), { model: 'pro', effort: null });
});

test('discovery failures block invalid saves and a subsequent model change recovers', async () => {
  const f = fixture(async () => { throw new Error('CLI unavailable'); });
  f.model.value = 'fast'; await f.model.onchange();
  assert.throws(() => f.controls.value(), /CLI unavailable/);
  f.model.value = 'pro'; await f.model.onchange();
  assert.deepEqual(f.controls.value(), { model: 'pro', effort: null });
});

test('custom API models keep effort at the provider default', () => {
  const f = fixture(async () => {}, { model: 'api-model', effort: null }, { custom: true, models: [], efforts: [] });
  f.model.value = 'other-model'; f.effort.disabled = true;
  assert.deepEqual(f.controls.value(), { model: 'other-model', effort: null });
});
