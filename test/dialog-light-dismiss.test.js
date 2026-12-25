import { test } from 'node:test';
import assert from 'node:assert/strict';
import { enableDialogLightDismiss } from '../common/dialog-light-dismiss.js';

function fixture(native = false) {
  const calls = [], handlers = new Map(), attributes = new Map();
  const dialog = {
    setAttribute: (key, value) => attributes.set(key, value),
    addEventListener: (type, handler) => handlers.set(type, handler),
    getBoundingClientRect: () => ({ left: 20, right: 180, top: 30, bottom: 170 }),
    close: () => calls.push('close'),
  };
  if (native) dialog.closedBy = 'closerequest';
  enableDialogLightDismiss(dialog);
  return { calls, handlers, attributes, dialog, click: options => handlers.get('click')?.({ target: dialog, detail: 1, ...options }) };
}
test('native light-dismiss delegates backdrop and Escape behavior to the platform', () => {
  const { attributes, handlers } = fixture(true);
  assert.equal(attributes.get('closedby'), 'any');
  assert.equal(handlers.size, 0, 'no duplicate legacy listener');
});
test('older Safari light-dismiss ignores padding, keyboard clicks and descendants', () => {
  const app = fixture();
  assert.equal(app.attributes.get('closedby'), 'any');
  app.click({ clientX: 20, clientY: 30 });
  app.click({ clientX: 40, clientY: 40 });
  app.click({ clientX: 0, clientY: 0, detail: 0 });
  app.click({ target: {}, clientX: 0, clientY: 0 });
  assert.deepEqual(app.calls, []);
  app.click({ clientX: 181, clientY: 50 });
  assert.deepEqual(app.calls, ['close']);
});
