import { test } from 'node:test';
import assert from 'node:assert/strict';
import { terminalHasInteraction } from '../src/features/terminals/terminal-interaction.js';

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
