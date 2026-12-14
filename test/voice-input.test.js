import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { createVoiceInput } from '../src/components/voice-input.js';
import { setLanguage } from '../src/app/i18n.js';

afterEach(() => setLanguage('en'));
function fixture(t, { supported = true, secure = true, prefixed = false } = {}) {
  const originals = new Map(['SpeechRecognition', 'webkitSpeechRecognition', 'isSecureContext', 'document'].map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  const instances = [], controllers = [];
  class Recognition {
    constructor() { instances.push(this); }
    start() { this.started = true; this.onstart?.(); }
    stop() { this.stopped = true; }
    abort() { this.aborted = true; this.onend?.(); }
    result(...values) { this.onresult?.({ results: values.map(([transcript, isFinal]) => Object.assign([{ transcript }], { isFinal })) }); }
  }
  const document = new EventTarget(); document.hidden = false;
  for (const [key, value] of Object.entries({ SpeechRecognition: supported && !prefixed ? Recognition : undefined, webkitSpeechRecognition: supported && prefixed ? Recognition : undefined, isSecureContext: secure, document })) Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
  t.after(() => { controllers.forEach(controller => controller.dispose()); for (const [key, descriptor] of originals) { if (descriptor) Object.defineProperty(globalThis, key, descriptor); else delete globalThis[key]; } });
  const create = () => {
    let scope = 'session-one';
    const controller = createVoiceInput(() => scope); controllers.push(controller);
    const mount = (value = '', maxLength = 32000) => {
      const input = { value, maxLength, isConnected: true, selectionStart: value.length, selectionEnd: value.length, changes: [], focus() { this.focused = true; }, setSelectionRange(start, end) { this.selectionStart = start; this.selectionEnd = end; }, oninput() { this.changes.push(this.value); } };
      const button = { attrs: {}, setAttribute(key, value) { this.attrs[key] = value; } }, status = {};
      controller.bind(input, button, status);
      return { input, button, status };
    };
    return { controller, mount, switchScope(value) { scope = value; controller.update(); } };
  };
  return { instances, create, document };
}

test('dictation inserts final text at the cursor once, preserves edits, and keeps interim text outside the draft', t => {
  setLanguage('vi'); const { create, instances } = fixture(t), app = create(), { input, button, status } = app.mount('sửa lỗi giao diện');
  input.setSelectionRange(4, 7); button.onclick();
  const recognition = instances[0]; assert.equal(recognition.lang, 'vi-VN'); assert.equal(button.attrs['aria-pressed'], 'true');
  recognition.result(['vấn', false]); assert.equal(input.value, 'sửa lỗi giao diện'); assert.match(status.textContent, /vấn/);
  recognition.result(['vấn đề', true]); assert.equal(input.value, 'sửa vấn đề giao diện'); assert.equal(input.changes.length, 1);
  recognition.result(['vấn đề', true], ['mới', false]); assert.equal(input.changes.length, 1);
  input.setSelectionRange(input.value.length, input.value.length);
  recognition.result(['vấn đề', true], ['cho mobile', true]); assert.equal(input.value, 'sửa vấn đề giao diện cho mobile');
  button.onclick(); assert.equal(recognition.stopped, true); assert.equal(button.disabled, true);
  recognition.result(['vấn đề', true], ['cho mobile', true], ['ngay', true]); recognition.onend();
  assert.equal(input.value, 'sửa vấn đề giao diện cho mobile ngay'); assert.equal(button.attrs['aria-pressed'], 'false'); assert.equal(button.disabled, false);
  assert.match(status.textContent, /Kiểm tra nội dung/);
  assert.equal(input.focused, true);
});

test('team composer remounts retain the active microphone, while changing scope rejects late transcripts', t => {
  const { create, instances } = fixture(t), app = create(), first = app.mount('draft'); first.button.onclick();
  const recognition = instances[0], late = recognition.onresult;
  first.input.isConnected = false;
  const next = app.mount('draft'); assert.equal(recognition.aborted, undefined); assert.equal(next.button.attrs['aria-pressed'], 'true');
  recognition.result(['continues', true]); assert.equal(next.input.value, 'draft continues'); assert.equal(first.input.value, 'draft');
  app.switchScope('session-two'); assert.equal(recognition.aborted, true);
  late({ results: [Object.assign([{ transcript: 'wrong session' }], { isFinal: true })] }); assert.equal(next.input.value, 'draft continues');
  assert.equal(next.status.textContent, ''); assert.equal(app.controller.active, false);
});

test('permission and network failures release the microphone and allow an explicit retry', t => {
  const { create, instances } = fixture(t), app = create(), { button, status } = app.mount();
  button.onclick(); instances[0].onerror({ error: 'not-allowed' }); assert.equal(instances[0].aborted, true); assert.match(status.textContent, /permission was not granted/); assert.equal(button.disabled, false);
  button.onclick(); instances[1].onerror({ error: 'network' }); assert.match(status.textContent, /network/); assert.equal(app.controller.active, false);
  button.onclick(); assert.equal(instances.length, 3); assert.equal(instances[2].lang, 'en-US');
});

test('unsupported browsers and insecure pages leave typing available and explain the disabled voice control', t => {
  const { create, instances } = fixture(t, { supported: false }), { input, button, status } = create().mount('keep typing');
  assert.equal(button.disabled, true); assert.match(status.textContent, /does not support voice/); assert.equal(input.disabled, undefined);
  button.onclick(); assert.equal(instances.length, 0);
});

test('voice requires a secure page and does not request microphone access on mount', t => {
  const { create, instances } = fixture(t, { secure: false }), { button, status } = create().mount();
  assert.equal(button.disabled, true); assert.match(status.textContent, /HTTPS or localhost/);
  button.onclick(); assert.equal(instances.length, 0);
});

test('browsers exposing the WebKit recognition API can dictate without the standard constructor', t => {
  const { create, instances } = fixture(t, { prefixed: true }), { input, button } = create().mount();
  assert.equal(instances.length, 0); assert.equal(button.disabled, false);
  button.onclick(); instances[0].result(['mobile voice', true]); assert.equal(input.value, 'mobile voice');
});

test('only one composer records; hiding the page, disabling input and disposing cancel capture', t => {
  const { create, instances, document } = fixture(t), first = create(), second = create();
  const a = first.mount(), b = second.mount(); a.button.onclick(); b.button.onclick();
  assert.equal(instances[0].aborted, true); assert.equal(a.button.attrs['aria-pressed'], 'false');
  document.hidden = true; document.dispatchEvent(new Event('visibilitychange')); assert.equal(instances[1].aborted, true);
  document.hidden = false; a.button.onclick(); a.input.disabled = true; first.controller.update(); assert.equal(instances[2].aborted, true);
  b.button.onclick(); const late = instances[3].onresult; second.controller.dispose();
  late({ results: [Object.assign([{ transcript: 'late text' }], { isFinal: true })] }); assert.equal(b.input.value, ''); assert.equal(instances[3].aborted, true);
});

test('dictation enforces composer limits and strips control characters from recognized text', t => {
  const { create, instances } = fixture(t), app = create(), { input, button, status } = app.mount('abc', 8);
  button.onclick(); instances[0].result(['hello world', true]); assert.equal(input.value, 'abc hell'); assert.equal(instances[0].aborted, true); assert.match(status.textContent, /character limit/);
  const safe = create().mount(); safe.button.onclick(); instances[1].result(['echo\r\nhello\x03\tworld', true]);
  assert.equal(safe.input.value, 'echo  hello  world'); assert.doesNotMatch(safe.input.value, /[\r\n\x03\t]/);
});
