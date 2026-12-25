import { test } from 'node:test';
import assert from 'node:assert/strict';
import DOMPurify from 'dompurify';
import { conversationTurns, renderMarkdown } from '../apps/admin/src/components/chat-content.js';
import { terminalPayload, sendTerminalPrompt } from '../apps/admin/src/features/terminals/terminal-input.js';

test('chat keeps questions, revisions and final responses in their original turn without repeating the latest result', () => {
  const messages = [
    { kind: 'task', text: 'First question' },
    { kind: 'assignment', text: 'Implement' },
    { kind: 'reply', text: 'Done' },
    { kind: 'assignment', text: 'Revise' },
    { kind: 'reply', text: 'Revised' },
    { kind: 'result', text: '# Final answer' },
    { kind: 'task', text: 'Next question' },
    { kind: 'error', text: 'Retry is available' },
  ];
  const turns = conversationTurns({ messages, status: 'idle', result: 'old result' });
  assert.equal(turns.length, 2);
  assert.equal(turns[0].exchanges.length, 4);
  assert.equal(turns[0].answers.length, 1);
  assert.equal(turns[0].answers[0].text, '# Final answer');
  assert.equal(turns[1].index, 6);
  assert.equal(turns[1].answers[0].kind, 'error');
  assert.equal(turns[0].exchanges[2].index, 3);
  assert.equal(messages[3].index, undefined);
});

test('legacy final responses remain visible and a running turn never reuses an old result', () => {
  const run = { messages: [{ kind: 'task', text: 'Question' }], status: 'idle', result: 'Saved answer' };
  assert.equal(conversationTurns(run)[0].answers[0].text, 'Saved answer');
  assert.equal(conversationTurns({ ...run, status: 'running' })[0].answers.length, 0);
  assert.deepEqual(conversationTurns({}), []);
  assert.equal(conversationTurns({ messages: [{ kind: 'reply', text: 'Legacy reply' }] })[0].exchanges[0].text, 'Legacy reply');
});

test('terminal composer sends one submit, normalizes pasted line endings and respects bracketed-paste mode', () => {
  assert.equal(terminalPayload('echo hello'), 'echo hello\r');
  assert.equal(terminalPayload('  prompt  '), '  prompt  \r');
  assert.equal(terminalPayload('first\r\nsecond\rthird', false), 'first\rsecond\rthird\r');
  assert.equal(terminalPayload('first\r\nsecond', true), '\x1b[200~first\nsecond\x1b[201~\r');
  assert.equal(terminalPayload('one line', true), 'one line\r');
});

test('Codex composer pastes single and multiline prompts before a separate Enter and cancels if the session disconnects', async () => {
  for (const text of ['one line', 'first\r\nsecond']) {
    const events = [];
    assert.equal(await sendTerminalPrompt(text, {
      codex: true,
      send: data => { events.push(data); return true; },
      wait: async ms => { assert.ok(ms >= 100); events.push('wait'); },
    }), true);
    assert.deepEqual(events, ['\x1b[200~' + text.replace(/\r\n/g, '\n') + '\x1b[201~', 'wait', '\r']);
  }
  let connected = true;
  const sent = [];
  assert.equal(await sendTerminalPrompt('prompt', {
    codex: true,
    send: data => { if (!connected) return false; sent.push(data); return true; },
    wait: async () => { connected = false; },
  }), false);
  assert.deepEqual(sent, ['\x1b[200~prompt\x1b[201~']);
  const regular = [];
  await sendTerminalPrompt('echo hello', { send: data => { regular.push(data); return true; } });
  assert.deepEqual(regular, ['echo hello\r']);
});

test('adding deferred image previews preserves ordinary Markdown headings and paragraphs', () => {
  const previous = DOMPurify.sanitize;
  DOMPurify.sanitize = value => value;
  try {
    const rendered = renderMarkdown('# Kết quả\n\n**Đã tạo ảnh**\n\n![Ảnh](harbor-image:12345678-1234-1234-1234-123456789abc)');
    assert.match(rendered, /<h1>Kết quả<\/h1>/);
    assert.match(rendered, /<p><strong>Đã tạo ảnh<\/strong><\/p>/);
    assert.match(rendered, /data-image-source="harbor-image:12345678-1234-1234-1234-123456789abc"/);
    assert.ok(!rendered.includes('src='));
  } finally { if (previous) DOMPurify.sanitize = previous; else delete DOMPurify.sanitize; }
});

test('local Markdown links become document actions while external and unsafe links keep sanitization', () => {
  const previous = DOMPurify.sanitize;
  DOMPurify.sanitize = value => value;
  try {
    const rendered = renderMarkdown('[**Report**](/workspace/docs/report.md) [File](file:///workspace/plan.md) [Web](https://example.com/report.md)');
    assert.match(rendered, /data-document-source="\/workspace\/docs\/report.md"/);
    assert.match(rendered, /<strong>Report<\/strong>/);
    assert.match(rendered, /data-document-source="file:\/\/\/workspace\/plan.md"/);
    assert.match(rendered, /href="https:\/\/example.com\/report.md"/);
    assert.doesNotMatch(rendered, /data-document-source="https:/);
  } finally { if (previous) DOMPurify.sanitize = previous; else delete DOMPurify.sanitize; }
});
