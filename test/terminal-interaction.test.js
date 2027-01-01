import { test } from 'node:test';
import assert from 'node:assert/strict';
import { terminalHasInteraction, terminalErrorMessage } from '../apps/admin/src/features/terminals/terminal-interaction.js';

function terminal(screen) {
  const lines = screen.split('\n');
  return { buffer: { active: { baseY: 0, cursorY: lines.length - 1, length: lines.length, getLine: row => ({ translateToString: () => lines[row] }) } } };
}

test('detects confirmations, numbered agent approvals and command menus', () => {
  for (const screen of [
    'Continue? [Y/n]', 'Proceed (y/N)',
    'Would you like to run this command?\n› 1. Yes, proceed (y)\n  2. No (esc)',
    'Trust this folder?\n❯ 1. Yes\n  2. No',
    '❯ /model Choose model\n  /help Show help\nEnter to select · Esc to dismiss',
  ]) assert.equal(terminalHasInteraction(terminal(screen)), true, screen);
});

test('normal prompts, numbered answers and old scrollback do not become menu input', () => {
  for (const screen of ['❯ npm test', '› 123', '$ yes', '1. Install\n2. Test\n❯ ', 'Press Tab to complete\n❯ ']) {
    assert.equal(terminalHasInteraction(terminal(screen)), false, screen);
  }
  assert.equal(terminalHasInteraction(terminal('Continue? [y/n]\n' + '\n'.repeat(20) + '❯ npm test')), false);
  assert.equal(terminalHasInteraction(null), false);
});

test('nearby answered confirmations and old menus cannot consume normal letters or digits', () => {
  for (const screen of [
    'Continue? [y/n]\ny\nDone\n❯ ',
    'Proceed (y/N)\n› npm test',
    'Trust this folder?\n❯ 1. Yes\n  2. No\n❯ ',
    '❯ /model Choose model\nEnter to select · Esc to dismiss\n› next request',
    'The documentation uses [y/n] to confirm.\nReady for your request',
    '› 1. Fix the mobile layout',
  ]) assert.equal(terminalHasInteraction(terminal(screen)), false, screen);
  assert.equal(terminalHasInteraction(terminal('Continue? [y/n]\n')), true);
});

test('chat reads provider failures from the current terminal screen, including wrapped JSON', () => {
  const error = { error: { code: 'session_turn_limit_exceeded', message: 'Reached 100 model turns. Run /compact or /new.', type: 'invalid_request_error' } };
  const raw = JSON.stringify(error), parts = raw.match(/.{1,38}/g);
  const lines = ['Old output', '■ ' + parts[0], ...parts.slice(1), '', '──────', '› Ask Codex to do anything', '──────', 'GPT model · /project'];
  const view = terminal(lines.join('\n'));
  view.buffer.active.getLine = row => ({ isWrapped: row > 1 && row <= parts.length, translateToString: () => lines[row] });
  assert.equal(terminalErrorMessage(view), 'session_turn_limit_exceeded\n' + error.error.message);
  assert.equal(terminalErrorMessage(terminal('API Error: 429 Too many requests\n❯ ')), 'API Error: 429 Too many requests');
  assert.equal(terminalErrorMessage(terminal('■ stream disconnected before completion\n\n› ')), 'stream disconnected before completion');
});

test('chat does not mistake shell output, old scrollback, or a previous failed request for a current provider error', () => {
  assert.equal(terminalErrorMessage(null), '');
  assert.equal(terminalErrorMessage(terminal('Error: a test failed\n❯ ')), '');
  assert.equal(terminalErrorMessage(terminal('■ failure\n› Try again\nWorking (esc to interrupt)')), '');
  const view = terminal('■ old failure\nAll done\n› ');
  view.buffer.active.baseY = 1;
  assert.equal(terminalErrorMessage(view), '');
});
