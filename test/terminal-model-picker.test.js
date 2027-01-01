import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createTerminalModelPicker } from '../apps/admin/src/features/terminals/terminal-model-picker.js';

const settle = () => new Promise(resolve => setImmediate(resolve));
function fixture(t, initial) {
  const priorDocument = globalThis.document, priorWindow = globalThis.window;
  const element = () => ({
    children: [], dataset: {}, attributes: {}, style: { setProperty() {} }, classList: { toggle() {} },
    append(...nodes) { this.children.push(...nodes); }, replaceChildren() { this.children = []; },
    setAttribute(name, value) { this.attributes[name] = value; }, focus() {}, remove() {},
  });
  const root = element(), trigger = element(), modelLabel = element(), effortLabel = element();
  root.querySelector = selector => ({ button: trigger, '[data-model-label]': modelLabel, '[data-effort-label]': effortLabel })[selector];
  trigger.getBoundingClientRect = () => ({ right: 340, top: 600 });
  const dialog = element(), model = element(), effort = element(), slider = element(), note = element(), details = element(), detailLabel = element();
  const fields = { '.terminal-model-quick': element(), '.terminal-model-settings': element(), '.terminal-model-details': details, input: slider, '.terminal-effort-ticks': element(), output: element(), '.terminal-model-note': note, '.terminal-model-done': element() };
  details.querySelector = () => detailLabel;
  dialog.querySelector = selector => fields[selector]; dialog.querySelectorAll = () => [model, effort];
  dialog.closedBy = 'any'; dialog.showModal = () => { dialog.open = true; }; dialog.close = () => { dialog.open = false; dialog.onclose?.(); };
  dialog.offsetWidth = 320; dialog.offsetHeight = 180;
  globalThis.document = { createElement: tag => tag === 'dialog' ? dialog : tag === 'div' ? root : element() };
  globalThis.window = { innerWidth: 390, addEventListener() {}, removeEventListener() {} };
  const row = { insertBefore() {}, querySelector() { return element(); }, closest() { return { append() {} }; } };
  let state = { model: 'pro', effort: 'medium', editable: true, available: true, revision: 'r1', models: [{ id: 'pro', name: 'Pro model', efforts: ['low', 'medium', 'high'] }], ...initial };
  const calls = [], errors = [];
  let update;
  const picker = createTerminalModelPicker({ row, api: async (path, options) => {
    calls.push({ path, options });
    if (options?.method === 'PUT') return update();
    return structuredClone(state);
  }, onBusy() {}, onError: error => errors.push(error) });
  t.after(() => { picker.dispose(); if (priorDocument === undefined) delete globalThis.document; else globalThis.document = priorDocument; if (priorWindow === undefined) delete globalThis.window; else globalThis.window = priorWindow; });
  picker.update('one', { enabled: true, available: true, busy: false });
  return { picker, root, trigger, dialog, model, effort, slider, note, modelLabel, effortLabel, calls, errors,
    setState(value) { state = { ...state, ...value }; }, onUpdate(callback) { update = callback; } };
}

test('processing hides the model picker and closes its dialog, then idle restores the selection', async t => {
  const f = fixture(t); await settle();
  assert.equal(f.root.hidden, false);
  f.trigger.onclick(); await settle();
  assert.equal(f.dialog.open, true);
  f.picker.update('one', { enabled: true, available: true, busy: true });
  assert.equal(f.root.hidden, true);
  assert.equal(f.dialog.open, false);
  assert.equal(f.trigger.attributes['aria-expanded'], 'false');
  assert.equal(f.slider.disabled, true);
  f.picker.update('one', { enabled: true, available: true, busy: false });
  assert.equal(f.root.hidden, false);
  assert.equal(f.modelLabel.textContent, 'Pro model');
  assert.equal(f.effort.value, 'medium');
  assert.equal(f.slider.disabled, false);
});

test('server unavailability disables changes while keeping the current picker inspectable', async t => {
  const reason = 'Terminal has an unsent draft.';
  const f = fixture(t, { available: false, unavailableReason: reason }); await settle();
  assert.equal(f.modelLabel.textContent, 'Pro model');
  assert.equal(f.model.disabled, true); assert.equal(f.effort.disabled, true); assert.equal(f.slider.disabled, true);
  assert.equal(f.note.textContent, reason);
  f.trigger.onclick(); await settle();
  assert.equal(f.dialog.open, true); assert.equal(f.trigger.attributes['aria-expanded'], 'true');
  assert.equal(f.modelLabel.textContent, 'Pro model');
  f.slider.value = '2'; f.slider.onchange(); await settle();
  assert.equal(f.calls.some(call => call.options?.method === 'PUT'), false);
});

test('a save conflict refreshes availability and preserves the specific error through that refresh', async t => {
  const f = fixture(t); await settle();
  assert.equal(f.slider.disabled, false);
  f.onUpdate(() => {
    f.setState({ available: false, unavailableReason: 'Terminal is displaying a menu.' });
    throw Object.assign(new Error('Finish the current Terminal menu first.'), { status: 409 });
  });
  f.slider.value = '2'; f.slider.onchange(); await settle();
  assert.equal(f.calls.filter(call => !call.options).length, 2, 'refreshes the catalog after the conflict');
  assert.equal(f.note.textContent, 'Finish the current Terminal menu first.');
  assert.equal(f.modelLabel.textContent, 'Pro model'); assert.equal(f.effort.value, 'medium');
  assert.equal(f.slider.disabled, true);
  assert.equal(f.errors.at(-1), 'Finish the current Terminal menu first.');
  f.setState({ available: true, unavailableReason: '' });
  f.trigger.onclick(); await settle();
  assert.equal(f.slider.disabled, false); assert.equal(f.note.textContent, '');
});
