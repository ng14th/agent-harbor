import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pasteComposerText } from '../apps/admin/src/components/composer-paste.js';

const paste = value => ({ clipboardData: { getData: type => type === 'text/plain' ? value : '' }, preventDefault() { this.defaultPrevented = true; } });
test('native text paste replaces selection, preserves Unicode/newlines and emits one draft change without submitting', () => {
  let inputs = 0;
  const input = { value: 'first old last', selectionStart: 6, selectionEnd: 9, maxLength: 100, oninput() { inputs++; }, focus() {} };
  const event = paste('Tiếng Việt 🦀\r\nDòng hai');
  assert.equal(pasteComposerText(input, event), true); assert.equal(event.defaultPrevented, true);
  assert.equal(input.value, 'first Tiếng Việt 🦀\nDòng hai last');
  assert.equal(input.selectionStart, input.selectionEnd); assert.equal(inputs, 1);
});
test('paste honors length limits without splitting emoji and never mutates disabled, readonly or detached fields', () => {
  const input = { value: 'abc', selectionStart: 3, selectionEnd: 3, maxLength: 4 };
  assert.equal(pasteComposerText(input, paste('🦀')), true); assert.equal(input.value, 'abc');
  for (const flags of [{ disabled: true }, { readOnly: true }, { isConnected: false }]) {
    const field = { ...input, ...flags }, event = paste('new');
    assert.equal(pasteComposerText(field, event), false); assert.equal(field.value, 'abc'); assert.equal(event.defaultPrevented, undefined);
  }
  assert.equal(pasteComposerText(input, paste('')), false);
});
