import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createTextCopier } from '../apps/admin/src/components/text-copy.js';

function fixture(t, { native = false, clipboard = false, modal = false } = {}) {
  const fields = [], copied = [], messages = [], dialogs = [], listeners = new Map();
  const field = () => ({
    style: {}, isConnected: true,
    focus() { document.activeElement = this; }, select() { this.selected = true; },
    setSelectionRange(start, end) { this.range = [start, end]; },
    remove() { fields.splice(fields.indexOf(this), 1); },
  });
  const fallback = field(), focused = field(), dialog = { append: value => fields.push(value) };
  const document = {
    activeElement: focused, body: { append: value => fields.push(value) },
    createElement: field,
    querySelector: selector => selector === '#copy-text' ? fallback : modal ? dialog : null,
    addEventListener: (type, listener) => listeners.set(type, listener),
    removeEventListener: type => listeners.delete(type),
    execCommand(command) {
      assert.equal(command, 'copy');
      assert.equal(fields.length, 1);
      assert.equal(document.activeElement.selected, true);
      if (native) listeners.get('copy')({ clipboardData: { setData(format, value) { assert.equal(format, 'text/plain'); copied.push(value); } }, preventDefault() {} });
      return native;
    },
  };
  const originalDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  t.after(() => {
    if (originalDocument) Object.defineProperty(globalThis, 'document', originalDocument); else delete globalThis.document;
    if (originalNavigator) Object.defineProperty(globalThis, 'navigator', originalNavigator); else delete globalThis.navigator;
  });
  globalThis.document = document;
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { clipboard: { async writeText(value) {
    if (!clipboard) throw new Error('Clipboard blocked');
    copied.push(value);
  } } } });
  const copy = createTextCopier({ toast: value => messages.push(value), openDialog: (...args) => dialogs.push(args) });
  return { copy, fields, copied, messages, dialogs, fallback, focused, document, setModal: value => { modal = value; } };
}

test('copy works through the native path on HTTP and restores focus without changing the source text', async t => {
  const f = fixture(t, { native: true, modal: true });
  const value = '# Tiếng Việt ✓\n</textarea><script>example</script>';
  await f.copy(value);
  assert.deepEqual(f.copied, [value]);
  assert.equal(f.messages.length, 1); assert.equal(f.dialogs.length, 0);
  assert.equal(f.fields.length, 0); assert.equal(f.document.activeElement, f.focused);
});

test('the async clipboard path is used when native copying fails', async t => {
  const f = fixture(t, { clipboard: true });
  await f.copy('Team result');
  assert.deepEqual(f.copied, ['Team result']); assert.equal(f.messages.length, 1);
  assert.equal(f.dialogs.length, 0); assert.equal(f.fields.length, 0);
});

test('blocked clipboard exposes the exact text in a selectable field without claiming success', async t => {
  const f = fixture(t), value = 'line one\nline two ✓';
  await f.copy(value);
  assert.equal(f.dialogs.length, 1); assert.equal(f.messages.length, 0);
  assert.equal(f.fallback.value, value); assert.deepEqual(f.fallback.range, [0, value.length]);
  assert.equal(f.document.activeElement, f.fallback);
});

test('a denied clipboard request cannot replace a dialog opened while it was pending', async t => {
  const f = fixture(t);
  const pending = f.copy('Terminal text');
  f.setModal(true);
  await pending;
  assert.equal(f.dialogs.length, 0); assert.equal(f.messages.length, 0);
});

test('a command reporting success without a Copy event still exposes the manual fallback', async t => {
  const f = fixture(t);
  f.document.execCommand = () => true;
  await f.copy('Text to keep');
  assert.equal(f.messages.length, 0); assert.equal(f.dialogs.length, 1);
  assert.equal(f.fallback.value, 'Text to keep');
});
