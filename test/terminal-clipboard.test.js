import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bindTerminalClipboard } from '../apps/admin/src/features/terminals/terminal-clipboard.js';

function fixture() {
  const listeners = new Map(), data = new Map(), fallback = [], messages = [], selections = [];
  let text = 'Chữ trên tablet ✓', active = true, native = true, selection = null;
  const fields = [];
  let clearOnFocus = false;
  const textarea = { tagName: 'TEXTAREA', focus() { document.activeElement = this; } };
  const document = {
    activeElement: textarea,
    body: { append(field) { fields.push(field); } },
    createElement() { return { style: {}, focus() { document.activeElement = this; if (clearOnFocus) text = ''; }, select() { this.selected = true; }, remove() { fields.splice(fields.indexOf(this), 1); } }; },
    getSelection: () => selection,
    addEventListener: (type, listener) => listeners.set(type, listener),
    removeEventListener: type => listeners.delete(type),
    execCommand(command) {
      assert.equal(command, 'copy');
      if (!native) return false;
      if (!document.activeElement.selected) return false;
      listeners.get('copy')(event('copy', document.activeElement, { clipboardData: { setData: (format, value) => data.set(format, value) } }));
      return true;
    },
  };
  const terminal = { textarea, element: { ownerDocument: document, contains: node => Boolean(node?.terminalText) }, getSelection: () => text, selectAll() { text = 'Entire terminal history'; } };
  const binding = bindTerminalClipboard(terminal, { active: () => active, copy: value => fallback.push(value), copied: () => messages.push('copied locally'), selectionChanged: value => selections.push(value) });
  return { listeners, data, fallback, messages, selections, document, textarea, binding, fields,
    clearSelectionOnFocus() { clearOnFocus = true; },
    select(value) { text = value; }, setActive(value) { active = value; }, setNative(value) { native = value; },
    selectPageText() { selection = { isCollapsed: false, anchorNode: {} }; },
    selectNativeText(value) {
      const node = { terminalText: true };
      selection = { isCollapsed: false, anchorNode: node, focusNode: node, rangeCount: 1, toString: () => value, getRangeAt: () => ({ cloneRange: () => ({}) }), removeAllRanges() { this.isCollapsed = true; this.rangeCount = 0; }, addRange() { this.isCollapsed = false; this.rangeCount++; } };
      return selection;
    },
  };
}
function event(type, target, extra = {}) {
  return { type, target, key: 'c', ctrlKey: true, preventDefault() { this.prevented = true; }, stopImmediatePropagation() { this.stopped = true; }, ...extra };
}

test('Ctrl+C reaches the tablet clipboard when focus is in the composer, not xterm', () => {
  const app = fixture();
  app.document.activeElement = { tagName: 'TEXTAREA', id: 'terminal-command', selectionStart: 0, selectionEnd: 0 };
  const key = event('keydown', app.document.activeElement);
  app.listeners.get('keydown')(key);
  assert.equal(key.prevented, true); assert.equal(key.stopped, true);
  assert.equal(app.data.get('text/plain'), 'Chữ trên tablet ✓');
  assert.deepEqual(app.fallback, []); assert.deepEqual(app.messages, ['copied locally']);
  app.binding.dispose(); assert.equal(app.listeners.size, 0);
});

test('copy button and keyboard share the native Copy path and only use the async fallback if necessary', () => {
  const app = fixture();
  app.binding.copy(); assert.equal(app.data.get('text/plain'), 'Chữ trên tablet ✓');
  app.setNative(false); app.select('fallback text');
  app.binding.copy(); assert.deepEqual(app.fallback, ['fallback text']);
  assert.deepEqual(app.messages, ['copied locally']);
  app.binding.dispose();
});

test('copy uses a real selected field and retains the text even if focusing it clears the xterm range', () => {
  const app = fixture(); app.textarea.readOnly = true; app.clearSelectionOnFocus();
  app.binding.copy();
  assert.equal(app.data.get('text/plain'), 'Chữ trên tablet ✓');
  assert.equal(app.document.activeElement, app.textarea);
  assert.equal(app.fields.length, 0);
  assert.deepEqual(app.fallback, []);
  app.binding.dispose();
});

test('native Copy from the tablet edit menu writes the selected terminal text', () => {
  const app = fixture();
  const copy = event('copy', app.textarea, { clipboardData: { setData: (format, value) => app.data.set(format, value) } });
  app.listeners.get('copy')(copy);
  assert.equal(copy.stopped, true); assert.equal(copy.prevented, true);
  assert.equal(app.data.get('text/plain'), 'Chữ trên tablet ✓');
  app.binding.dispose();
});

test('copying text inside another field or dialog keeps the browser behavior', () => {
  const app = fixture();
  for (const target of [
    { tagName: 'TEXTAREA', id: 'terminal-command', selectionStart: 0, selectionEnd: 4 },
    { tagName: 'INPUT', selectionStart: 0, selectionEnd: 4 },
    { isContentEditable: true },
    { closest: selector => selector === 'dialog' ? {} : null },
  ]) {
    const key = event('keydown', target);
    app.listeners.get('keydown')(key);
    assert.equal(key.prevented, undefined); assert.equal(key.stopped, undefined);
  }
  assert.equal(app.data.size, 0); assert.deepEqual(app.fallback, []);
  app.binding.dispose();
});

test('no selection, hidden terminal and Ctrl+V do not trigger copying or steal terminal input', () => {
  const app = fixture();
  const paste = event('keydown', app.textarea, { key: 'v' });
  app.listeners.get('keydown')(paste); assert.equal(paste.prevented, undefined);
  app.select('');
  const interrupt = event('keydown', app.textarea);
  app.listeners.get('keydown')(interrupt); assert.equal(interrupt.prevented, undefined);
  app.select('selected'); app.setActive(false);
  const hidden = event('keydown', app.textarea);
  app.listeners.get('keydown')(hidden); assert.equal(hidden.prevented, undefined);
  assert.deepEqual(app.fallback, []); assert.equal(app.data.size, 0);
  app.binding.dispose();
});

test('a selection elsewhere on the page wins over an old terminal range, while the Copy button remains explicit', () => {
  const app = fixture(); app.selectPageText();
  const key = event('keydown', { tagName: 'SPAN' });
  app.listeners.get('keydown')(key);
  assert.equal(key.prevented, undefined); assert.equal(app.data.size, 0);
  app.binding.copy();
  assert.equal(app.data.get('text/plain'), 'Chữ trên tablet ✓');
  app.binding.dispose();
});

test('a reported command success without a Copy event does not claim the clipboard was updated', () => {
  const app = fixture(); app.document.execCommand = () => true;
  app.binding.copy();
  assert.deepEqual(app.fallback, ['Chữ trên tablet ✓']);
  assert.deepEqual(app.messages, []);
  app.binding.dispose();
});

test('native text selection wins over an old xterm range even while its hidden input remains focused', () => {
  const app = fixture(); app.selectPageText();
  const copy = event('copy', app.textarea, { clipboardData: { setData() { assert.fail('Native selection must be copied by the browser'); } } });
  app.listeners.get('copy')(copy);
  assert.equal(copy.prevented, undefined); assert.equal(copy.stopped, true);
  assert.deepEqual(app.messages, []);
  app.binding.dispose();
});

test('desktop Copy reads the stable native overlay, retains its range and Select all replaces it with complete history', () => {
  const app = fixture(); app.select('old canvas selection');
  const range = app.selectNativeText('Stable desktop Codex text');
  app.listeners.get('selectionchange')(); assert.deepEqual(app.selections, [true]);
  app.binding.copy(); assert.equal(app.data.get('text/plain'), 'Stable desktop Codex text');
  assert.equal(range.rangeCount, 1); assert.equal(range.isCollapsed, false); assert.equal(app.binding.hasSelection(), true);
  app.binding.selectAll(); assert.equal(range.isCollapsed, true);
  app.binding.copy(); assert.equal(app.data.get('text/plain'), 'Entire terminal history');
  app.binding.dispose(); assert.equal(app.listeners.size, 0);
});
