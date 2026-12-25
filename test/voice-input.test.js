import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { createVoiceInput } from '../apps/admin/src/components/voice-input.js';
import { setLanguage } from '../apps/admin/src/app/i18n.js';

afterEach(() => setLanguage('en'));
function fixture(t, { supported = true, secure = true, prefixed = false, savedLanguage, storageAvailable = true, withMenu = false } = {}) {
  const originals = new Map(['SpeechRecognition', 'webkitSpeechRecognition', 'isSecureContext', 'document', 'localStorage'].map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  const instances = [], controllers = [];
  const storage = new Map(savedLanguage ? [['voice-language', savedLanguage]] : []);
  const localStorage = { getItem(key) { if (!storageAvailable) throw new Error('Storage blocked'); return storage.get(key) ?? null; }, setItem(key, value) { if (!storageAvailable) throw new Error('Storage blocked'); storage.set(key, value); } };
  class Recognition {
    constructor() { instances.push(this); }
    start() { this.started = true; this.onstart?.(); }
    stop() { this.stopped = true; }
    abort() { this.aborted = true; this.onend?.(); }
    result(...values) { this.onresult?.({ results: values.map(([transcript, isFinal]) => Object.assign([{ transcript }], { isFinal })) }); }
  }
  const document = new EventTarget(); document.hidden = false;
  for (const [key, value] of Object.entries({ SpeechRecognition: supported && !prefixed ? Recognition : undefined, webkitSpeechRecognition: supported && prefixed ? Recognition : undefined, isSecureContext: secure, document, localStorage })) Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
  t.after(() => { controllers.forEach(controller => controller.dispose()); for (const [key, descriptor] of originals) { if (descriptor) Object.defineProperty(globalThis, key, descriptor); else delete globalThis[key]; } });
  const create = () => {
    let scope = 'session-one';
    const controller = createVoiceInput(() => scope); controllers.push(controller);
    const mount = (value = '', maxLength = 32000) => {
      const input = { value, maxLength, isConnected: true, selectionStart: value.length, selectionEnd: value.length, changes: [], focus() { this.focused = true; }, setSelectionRange(start, end) { this.selectionStart = start; this.selectionEnd = end; }, oninput() { this.changes.push(this.value); } };
      const button = { attrs: {}, setAttribute(key, value) { this.attrs[key] = value; }, focus() { this.focused = true; } }, status = {};
      const choices = ['vi-VN', 'en-US'].map(value => ({ dataset: { voiceLanguage: value }, attrs: {}, setAttribute(key, value) { this.attrs[key] = value; }, focus() { this.focused = true; } }));
      const menu = withMenu ? { hidden: true, querySelectorAll: () => choices, contains: target => choices.includes(target) } : undefined;
      controller.bind(input, button, status, menu);
      return { input, button, status, menu, choices };
    };
    return { controller, mount, switchScope(value) { scope = value; controller.update(); } };
  };
  return { instances, create, document, storage };
}

test('voice defaults to Vietnamese even when the interface is English', t => {
  setLanguage('en'); const { create, instances } = fixture(t), { button } = create().mount();
  button.onclick(); assert.equal(instances[0].lang, 'vi-VN');
});

test('voice language is saved across composers and remounts without following the interface language', t => {
  const { create, instances, storage } = fixture(t, { withMenu: true }), app = create(), first = app.mount();
  assert.equal(first.choices[0].attrs['aria-checked'], 'true');
  first.button.onclick(); first.choices[1].onclick();
  assert.equal(storage.get('voice-language'), 'en-US');
  assert.equal(instances[0].lang, 'en-US');
  setLanguage('vi'); app.controller.update();
  const next = app.mount(); assert.equal(next.choices[1].attrs['aria-checked'], 'true'); assert.equal(first.choices[1].onclick, null);
  assert.equal(instances[0].aborted, undefined);
  next.button.onclick(); instances[0].onend();
  const other = create().mount(); assert.equal(other.choices[1].attrs['aria-checked'], 'true');
  other.button.onclick(); other.choices[1].onclick(); assert.equal(instances[1].lang, 'en-US');
});

test('choosing another voice language preserves the draft and ignores late recognition results', t => {
  const { create, instances } = fixture(t, { withMenu: true }), { input, button, choices } = create().mount('bản nháp');
  button.onclick(); choices[0].onclick(); const late = instances[0].onresult;
  button.onclick(); instances[0].onend();
  button.onclick(); choices[1].onclick(); assert.equal(instances[1].lang, 'en-US');
  late({ results: [Object.assign([{ transcript: 'không được chèn' }], { isFinal: true })] });
  assert.equal(input.value, 'bản nháp');
});

test('unsupported saved voice language falls back to Vietnamese', t => {
  const { create, instances } = fixture(t, { savedLanguage: 'fr-FR', withMenu: true }), { button, choices } = create().mount();
  assert.equal(choices[0].attrs['aria-checked'], 'true'); button.onclick(); choices[0].onclick(); assert.equal(instances[0].lang, 'vi-VN');
});

test('blocked browser storage still permits choosing voice language and preserves it on remount', t => {
  const { create, instances } = fixture(t, { storageAvailable: false, withMenu: true }), app = create(), first = app.mount();
  first.button.onclick(); first.choices[1].onclick(); first.button.onclick(); instances[0].onend();
  const next = app.mount(); assert.equal(next.choices[1].attrs['aria-checked'], 'true');
  next.button.onclick(); next.choices[1].onclick(); assert.equal(instances[1].lang, 'en-US');
});

test('microphone opens a language menu without recording; escape, outside clicks and selection close it', t => {
  const { create, instances, document } = fixture(t, { withMenu: true }), { button, menu, choices } = create().mount();
  assert.equal(menu.hidden, true); button.onclick();
  assert.equal(menu.hidden, false); assert.equal(button.attrs['aria-expanded'], 'true'); assert.equal(instances.length, 0);
  menu.onkeydown({ key: 'ArrowDown', target: choices[0], preventDefault() {} }); assert.equal(choices[1].focused, true);
  menu.onkeydown({ key: 'Escape', preventDefault() {} }); assert.equal(menu.hidden, true); assert.equal(button.focused, true);
  button.onclick(); document.dispatchEvent(new Event('pointerdown')); assert.equal(menu.hidden, true); assert.equal(instances.length, 0);
  button.onclick(); choices[0].onclick(); assert.equal(menu.hidden, true); assert.equal(button.attrs['aria-expanded'], 'false');
  assert.equal(instances[0].lang, 'vi-VN'); button.onclick(); assert.equal(instances[0].stopped, true);
});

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
  button.onclick(); assert.equal(instances.length, 3); assert.equal(instances[2].lang, 'vi-VN');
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
