import { test } from 'node:test';
import assert from 'node:assert/strict';
import { codexModelInputStatus } from '../server/modules/terminals/codex-model-input.js';

const ready = text => 'Previous output\n────────\n\x1b[1m›\x1b[0m \x1b[2m' + text + '\x1b[0m\n────────\nGPT model · /project';
const cursor = { x: 2, y: 2 };

test('model selection recognizes the active empty composer with any dim CLI suggestion', () => {
  for (const suggestion of ['Ask Codex to do anything', 'Ask a follow-up question', 'Summarize recent commits', 'Find and fix a bug in @filename', 'Nhập yêu cầu cho Codex']) {
    assert.equal(codexModelInputStatus(ready(suggestion), cursor), 'ready', suggestion);
  }
  assert.equal(codexModelInputStatus('Previous › text\n────────\n› \n────────', cursor), 'ready');
  assert.equal(codexModelInputStatus(ready('Long suggestion\ncontinuation'), cursor), 'ready');
});

test('a real draft is protected even if it matches a CLI suggestion or the cursor is at its beginning', () => {
  for (const text of ['Do this work', 'Ask Codex to do anything']) {
    assert.equal(codexModelInputStatus('Old output\n────────\n› ' + text + '\n────────', cursor), 'draft');
  }
  assert.equal(codexModelInputStatus('Old output\n────────\n› \n  second draft line\n────────', cursor), 'draft');
  assert.equal(codexModelInputStatus(ready('Ask Codex to do anything'), { x: 10, y: 2 }), 'draft');
  assert.equal(codexModelInputStatus('Old output\n────────\n› \x1b[38;2;120;120;120mColored draft\x1b[0m\n────────', cursor), 'draft');
  assert.equal(codexModelInputStatus('────────\n› keep this draft\n  › \n────────', { x: 4, y: 2 }), 'draft');
  assert.equal(codexModelInputStatus('› keep this draft\n› \n────────', { x: 2, y: 1 }), 'draft');
  assert.equal(codexModelInputStatus('────────\n› keep this draft\n  ────────\n  › \n────────', { x: 4, y: 3 }), 'draft');
});

test('scrollback, active menus, busy indicators, or missing cursor data never authorize a model command', () => {
  assert.equal(codexModelInputStatus('› \nOld message\nWorking\n', { x: 2, y: 2 }), 'unavailable');
  assert.equal(codexModelInputStatus(ready('Ask Codex to do anything') + '\nWorking (esc to interrupt)', cursor), 'unavailable');
  assert.equal(codexModelInputStatus('Select model\n› 1. Model\n  2. Another model\nEnter to select', { x: 0, y: 1 }), 'unavailable');
  assert.equal(codexModelInputStatus(ready('Ask Codex to do anything'), { x: NaN, y: NaN }), 'unavailable');
  assert.equal(codexModelInputStatus(ready('Ask Codex to do anything'), { x: 2, y: 99 }), 'unavailable');
});
