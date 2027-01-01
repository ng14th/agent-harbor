import { test } from 'node:test';
import assert from 'node:assert/strict';
import { attachmentPrompt } from '../common/attachment-prompt.js';
import { createTerminalChatMedia, terminalChatAttachments, terminalChatAttachmentSources } from '../apps/admin/src/features/terminals/terminal-chat-media.js';

const photo = 'harbor-file:11111111-2222-4333-8444-123456789abc';
const clip = 'harbor-file:22222222-3333-4444-8555-123456789abc';
const note = 'harbor-file:33333333-4444-4555-8666-123456789abc';
const items = [
  { key: photo, name: 'photo [1].png', origin: 'user', format: 'image', version: 'p1', mime: 'image/png', size: 120 },
  { key: clip, name: 'video.mp4', origin: 'user', format: 'video', version: 'v1', mime: 'video/mp4', size: 240 },
  { key: note, name: 'notes.txt', origin: 'user', format: 'text', version: 'n1', mime: 'text/plain', size: 60 },
];
const esc = value => String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');

test('sent images and videos become chat previews while captions and document links remain intact', () => {
  const text = attachmentPrompt('Xem các file này', items.map(row => ({ source: row.key, name: row.name })));
  const result = terminalChatAttachments({ role: 'user', text }, items, esc);
  assert.deepEqual(result.items.map(item => item.key), [photo, clip]);
  assert.match(result.markup, /data-question-media-key/);
  assert.match(result.markup, /data-chat-play/);
  assert.match(result.markup, /<video[^>]*controls[^>]*playsinline[^>]*preload="none"/);
  assert.doesNotMatch(result.markup, /autoplay| src=/);
  assert.match(result.text, /Xem các file này/);
  assert.match(result.text, /notes\.txt/);
  assert.doesNotMatch(result.text, /photo|video\.mp4/);
});

test('pending sends keep attachment previews before native history has recorded the prompt', () => {
  const message = { role: 'user', text: 'Caption only', attachments: items.map(row => ({ source: row.key, name: row.name })) };
  assert.deepEqual(terminalChatAttachmentSources(message), [photo, clip, note]);
  const result = terminalChatAttachments(message, items, esc);
  assert.equal(result.text, 'Caption only');
  assert.equal(result.items.length, 2);
  assert.match(result.markup, /photo \[1\]\.png/);
});

test('chat previews use only exact user attachments in this session and escape filenames', () => {
  const message = { role: 'user', text: attachmentPrompt('Keep text', [{ source: photo, name: 'photo.png' }, { source: clip, name: 'clip.mp4' }]) };
  assert.equal(terminalChatAttachments(message, [], esc).markup, '');
  assert.equal(terminalChatAttachments(message, items.map(item => ({ ...item, origin: 'agent' })), esc).markup, '');
  assert.equal(terminalChatAttachments({ ...message, role: 'assistant' }, items, esc).markup, '');
  assert.deepEqual(terminalChatAttachmentSources({ role: 'user', text: 'https://example.test/clip.mp4 /tmp/photo.png ' + photo }), []);
  const result = terminalChatAttachments(message, [{ ...items[0], name: '<img onerror=bad>.png' }], esc);
  assert.match(result.markup, /&lt;img onerror=bad&gt;/);
  assert.doesNotMatch(result.markup, /<img onerror=/);
  assert.match(result.text, /clip\.mp4/);
});

test('remote video previews do not download the original clip before the user presses play', async () => {
  let reads = 0;
  const api = async () => { reads++; throw new Error('Video must remain lazy'); }; api.binaryMedia = () => false;
  const image = { dataset: { questionMediaKey: clip, questionMediaVersion: 'v1', questionMediaFormat: 'video', questionMediaSize: '240', questionMediaMime: 'video/mp4' }, isConnected: true };
  const root = { querySelectorAll: selector => selector.startsWith('img') ? [image] : [] };
  const media = createTerminalChatMedia(api);
  media.hydrate(root, 'one');
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(reads, 0);
  assert.equal(image.hidden, true);
  media.reset(root);
});
