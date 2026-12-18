import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bindTerminalSudo, terminalSudoFields } from '../src/features/terminals/terminal-subagents.js';

function fixture(configuration = {}) {
  const checkbox = { checked: Boolean(configuration.fullServerAccess) }, password = { value: '' }, section = {};
  const fields = { setAttribute(name, value) { this[name] = value; } };
  const elements = { '[name="fullServerAccess"]': checkbox, '[name="sudoPassword"]': password, '.terminal-sudo-settings': section, '[data-terminal-sudo-password]': fields };
  const controls = bindTerminalSudo({ querySelector: selector => elements[selector] }, configuration);
  return { checkbox, password, section, fields, controls };
}

test('password is hidden before binding and while sudo is unchecked', () => {
  assert.match(terminalSudoFields({}, value => value), /data-terminal-sudo-password[^>]* hidden/);
  const app = fixture();
  assert.equal(app.fields.hidden, true);
  assert.equal(app.password.disabled, true); assert.equal(app.password.required, false);
  app.checkbox.checked = true; app.checkbox.onchange();
  assert.equal(app.fields.hidden, false); assert.equal(app.password.disabled, false); assert.equal(app.password.required, true);
  app.password.value = 'test-only'; app.checkbox.checked = false; app.checkbox.onchange();
  assert.equal(app.fields.hidden, true); assert.equal(app.password.value, '');
  assert.equal(app.password.disabled, true); assert.equal(app.password.required, false);
});

test('existing sudo authorization reveals the optional password; unsupported agents hide and clear it', () => {
  const configuration = { fullServerAccess: true, sudoAuthorized: true };
  assert.doesNotMatch(terminalSudoFields(configuration, value => value), /data-terminal-sudo-password[^>]* hidden/);
  const app = fixture(configuration);
  assert.equal(app.fields.hidden, false); assert.equal(app.password.required, false);
  app.password.value = 'test-only'; app.controls.setSupported(false);
  assert.equal(app.section.hidden, true); assert.equal(app.fields.hidden, true);
  assert.equal(app.checkbox.checked, false); assert.equal(app.password.value, '');
  app.controls.setSupported(true);
  assert.equal(app.section.hidden, false); assert.equal(app.fields.hidden, true);
});
