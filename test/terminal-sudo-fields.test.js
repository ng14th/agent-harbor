import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setLanguage } from '../apps/admin/src/app/i18n.js';
import { bindTerminalSudo, terminalSudoFields } from '../apps/admin/src/features/terminals/terminal-subagents.js';

function fixture(configuration = {}) {
  const checkbox = { checked: Boolean(configuration.fullServerAccess) }, password = { value: '' }, section = {};
  const fields = { hidden: false, setAttribute(name, value) { this[name] = value; } };
  const elements = { '[name="fullServerAccess"]': checkbox, '[name="sudoPassword"]': password, '.terminal-sudo-settings': section, '[data-terminal-sudo-password]': fields };
  const controls = bindTerminalSudo({ querySelector: selector => elements[selector] }, configuration);
  return { checkbox, password, section, fields, controls };
}

test('password and help stay visible but disabled while sudo is unchecked', () => {
  const markup = terminalSudoFields({}, value => value);
  assert.doesNotMatch(markup, /data-terminal-sudo-password[^>]* hidden/);
  assert.match(markup, /data-terminal-sudo-password aria-disabled="true"/);
  const app = fixture();
  assert.equal(app.fields.hidden, false); assert.equal(app.fields['aria-disabled'], 'true');
  assert.equal(app.password.disabled, true); assert.equal(app.password.required, false);
  app.checkbox.checked = true; app.checkbox.onchange();
  assert.equal(app.fields['aria-disabled'], 'false');
  assert.equal(app.fields.hidden, false); assert.equal(app.password.disabled, false); assert.equal(app.password.required, true);
  app.password.value = 'test-only'; app.checkbox.checked = false; app.checkbox.onchange();
  assert.equal(app.fields.hidden, false); assert.equal(app.fields['aria-disabled'], 'true'); assert.equal(app.password.value, '');
  assert.equal(app.password.disabled, true); assert.equal(app.password.required, false);
});

test('existing sudo authorization keeps the password optional; unsupported agents hide and clear the section', () => {
  const configuration = { fullServerAccess: true, sudoAuthorized: true };
  assert.doesNotMatch(terminalSudoFields(configuration, value => value), /data-terminal-sudo-password[^>]* hidden/);
  const app = fixture(configuration);
  assert.equal(app.fields.hidden, false); assert.equal(app.password.required, false);
  app.password.value = 'test-only'; app.controls.setSupported(false);
  assert.equal(app.section.hidden, true); assert.equal(app.fields.hidden, false);
  assert.equal(app.checkbox.checked, false); assert.equal(app.password.value, '');
  app.controls.setSupported(true);
  assert.equal(app.section.hidden, false); assert.equal(app.fields.hidden, false);
  assert.equal(app.fields['aria-disabled'], 'true'); assert.equal(app.password.disabled, true);
});

test('sudo copy identifies the connected server and uses a compact placeholder', () => {
  try {
    setLanguage('en');
    const english = terminalSudoFields({}, String);
    assert.match(english, /Terminal agent: sudo/);
    assert.match(english, /Connected server sudo password/);
    assert.match(english, /placeholder="Enter sudo password"/);
    const authorized = terminalSudoFields({ sudoAuthorized: true }, String);
    assert.match(authorized, /placeholder="Blank to keep sudo access"/);
    setLanguage('vi');
    assert.match(terminalSudoFields({}, String), /Mật khẩu sudo của máy chủ đang kết nối/);
    assert.match(terminalSudoFields({}, String), /placeholder="Nhập mật khẩu sudo"/);
  } finally { setLanguage('en'); }
});
