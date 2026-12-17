import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { ui, setLanguage } from '../src/app/i18n.js';
import { sessionEndConfirmation } from '../src/components/session-end-confirmation.js';

const main = readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
const stopDialog = main.slice(main.indexOf('function stopDialog('), main.indexOf('async function viewProfileUsage'));

test('ending or deleting a Terminal session asks for its exact name', async () => {
  setLanguage('en');
  for (const status of ['running', 'hibernated', 'stopped']) {
    const session = { id: 'terminal-1', name: 'Shell <dev>', status };
    const calls = [];
    let dialog;
    vm.runInNewContext(stopDialog + '\nstopDialog(session);', {
      ui, sessionEndConfirmation, session, esc: value => value.replaceAll('<', '&lt;').replaceAll('>', '&gt;'),
      openDialog: (title, body, button, submit, options) => { dialog = { title, body, button, submit, options }; },
      api: async (path, { method }) => { calls.push([method, path]); return {}; },
      selected: null, clearImageScope: () => {}, refresh: async () => {}, toast: () => {},
    });
    assert.match(dialog.body, /To confirm, type "Shell &lt;dev&gt;" in the box below\./);
    assert.equal(dialog.button, status === 'running' ? 'End session' : 'Delete session');
    assert.equal(dialog.options.destructive, true);
    for (const value of ['', 'Shell', 'shell <dev>', 'Shell <dev> ']) assert.equal(dialog.options.canSubmit({ sessionConfirmation: value }), false);
    assert.deepEqual(calls, []);
    assert.equal(dialog.options.canSubmit({ sessionConfirmation: session.name }), true);
    await dialog.submit();
    assert.deepEqual(calls, [['DELETE', '/sessions/terminal-1']]);
  }
});
