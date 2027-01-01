import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createTerminalInput, sendTerminalPrompt, terminalControlKey } from '../apps/admin/src/features/terminals/terminal-input.js';
import { createPromptDecoder } from '../server/modules/terminals/prompt-decoder.js';
import { setLanguage } from '../apps/admin/src/app/i18n.js';
import { terminalHasInteraction } from '../apps/admin/src/features/terminals/terminal-interaction.js';

function fixture({ bracketed = true, codex = false, applicationCursor = false, initialState, sessions = new Map(), api, onPromptSent, interaction = () => false } = {}) {
  const input = { value: '', style: {}, scrollHeight: 44, focus(options) { this.focusOptions = options; } };
  const form = { toggleAttribute(name, value) { this[name] = value; } }, submit = { dataset: {}, setAttribute() {} }, status = {}, direct = { checked: false };
  const voiceButton = { setAttribute(name, value) { this[name] = value; } }, voiceStatus = {};
  const controls = Array.from({ length: 8 }, (_, index) => ({ dataset: { terminalKey: String(index) } }));
  const modifiers = ['ctrl', 'shift', 'alt'].map(key => ({ dataset: { terminalModifier: key }, setAttribute(name, value) { this[name] = value; } }));
  const hiddenRoot = () => ({ isConnected: false, replaceChildren() {}, append() {} });
  const elements = { '.image-input': hiddenRoot(), '#terminal-prompt-queue': hiddenRoot(), form, textarea: input, '[type="submit"]': submit, '[role="status"]': status, '#terminal-input-status': status, '#terminal-direct': direct, '.voice-input-button': voiceButton, '.voice-input-status': voiceStatus };
  const tools = { querySelector: selector => elements[selector], querySelectorAll: selector => selector === '[data-terminal-modifier]' ? modifiers : controls };
  elements['.terminal-input-tools'] = tools;
  const root = { querySelector: selector => elements[selector] };
  let id = 'one', online = true, submitting, composer;
  function session(key = id) {
    if (!sessions.has(key)) {
      const state = { prompts: [], packets: [] };
      state.decode = createPromptDecoder({ submit: text => state.prompts.push(text), echo() {}, interrupt() {}, end() {} });
      sessions.set(key, state);
    }
    return sessions.get(key);
  }
  function send(data) {
    if (!online) return false;
    const state = session(); state.packets.push(data); state.decode(data);
    if (data === '\x03') composer.cancelDraft();
    return true;
  }
  const directChanges = [];
  composer = createTerminalInput(root, { initialState, api, interaction, onPromptSent, promptControls: Boolean(api), queueRoot: elements['#terminal-prompt-queue'], send, bracketed: () => bracketed, applicationCursor: () => applicationCursor, onDirect: (enabled, focus) => directChanges.push({ enabled, focus }), sendPrompt: (text, options) => sendTerminalPrompt(text, { ...options, send, codex, bracketed, wait: async () => {} }) });
  form.requestSubmit = () => { submitting = form.onsubmit({ preventDefault() {} }); };
  const update = (key = id, connected = online, paused = false) => { id = key; online = connected; composer.update(id, online, true, true, undefined, paused); };
  update();
  return {
    composer, input, form, submit, attachments: elements['.image-input'], controls, modifiers, direct, directChanges, session, sessions, update, send, voiceButton, voiceStatus, status,
    type(text, event = {}) { input.value = text; input.oninput(event); },
    async key(key, extra = {}) {
      let prevented = false;
      input.onkeydown({ key, preventDefault() { prevented = true; }, ...extra });
      await submitting;
      return prevented;
    },
  };
}

for (const [processing, draftStreaming] of [[false, true], [true, true], [false, false]]) test(`queue-enabled typing ${processing ? 'waits locally while busy' : draftStreaming ? 'streams live while idle' : 'waits locally on an older server'} and submits exactly once`, async t => {
  const previous = globalThis.document;
  globalThis.document = { addEventListener() {}, removeEventListener() {}, createElement: () => ({ dataset: {}, append() {}, prepend() {}, setAttribute() {} }) };
  let app, payload, state = { supported: true, ready: true, draftStreaming, processing, items: [] };
  const api = async (_path, options) => {
    if (options?.method === 'POST') {
      payload = JSON.parse(options.body);
      if (!processing) {
        if (payload.streamedCharacters) app.send('\x7f'.repeat(payload.streamedCharacters));
        app.send('\x1b[200~' + payload.prompt + '\x1b[201~\r');
      }
      state = { ...state, processing: true }; return state;
    }
    return state;
  };
  app = fixture({ api });
  t.after(() => { app.composer.dispose(); if (previous === undefined) delete globalThis.document; else globalThis.document = previous; });
  await new Promise(resolve => setImmediate(resolve));
  app.type('Tiếng'); app.type('Tiếng Việt');
  assert.equal(app.status.textContent, '');
  assert.deepEqual(app.session().prompts, []);
  assert.equal(app.session().packets.length > 0, !processing && draftStreaming);
  await app.key('Enter');
  assert.equal(payload.text, 'Tiếng Việt');
  assert.equal(payload.streamedCharacters, !processing && draftStreaming ? [...'Tiếng Việt'].length : 0);
  assert.deepEqual(app.session().prompts, processing ? [] : ['Tiếng Việt']);
  assert.equal(app.input.value, ''); assert.equal(app.status.textContent, '');
});

test('Chat Beta keeps typing local and refreshes the matching conversation only after a successful send', async t => {
  const sent = [], app = fixture({ codex: true, onPromptSent: id => sent.push(id) });
  t.after(() => app.composer.dispose());
  app.composer.setChatMode(true);
  app.type('Xin chào'); app.update();
  assert.deepEqual(app.session().packets, []);
  app.composer.setChatMode(true, true);
  await app.key('Enter');
  assert.deepEqual(sent, []);
  assert.equal(app.input.value, 'Xin chào');
  app.composer.setChatMode(true);
  await app.key('Enter');
  assert.deepEqual(sent, ['one']);
  assert.deepEqual(app.session().prompts, ['Xin chào']);
  app.update('two', false); app.type('Offline draft'); await app.key('Enter');
  assert.deepEqual(sent, ['one']);
  assert.equal(app.input.value, 'Offline draft');
});

test('voice text stays unsubmitted until Send/Enter, and switching terminals cancels recognition', async () => {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'SpeechRecognition'), recordings = [];
  class Recognition {
    constructor() { recordings.push(this); }
    start() { this.onstart?.(); }
    abort() { this.aborted = true; }
    stop() {}
  }
  Object.defineProperty(globalThis, 'SpeechRecognition', { configurable: true, value: Recognition });
  const app = fixture();
  try {
    app.type('echo'); app.voiceButton.onclick();
    recordings[0].onresult({ results: [Object.assign([{ transcript: 'hello world' }], { isFinal: true })] });
    assert.equal(app.input.value, 'echo hello world'); assert.deepEqual(app.session().prompts, []);
    await app.key('Enter'); assert.deepEqual(app.session().prompts, ['echo hello world']); assert.equal(recordings[0].aborted, true);
    app.voiceButton.onclick(); const late = recordings[1].onresult; app.update('two');
    late({ results: [Object.assign([{ transcript: 'wrong session' }], { isFinal: true })] });
    assert.equal(app.input.value, ''); assert.equal(recordings[1].aborted, true); assert.deepEqual(app.session('two').prompts, []);
  } finally { app.composer.dispose(); if (descriptor) Object.defineProperty(globalThis, 'SpeechRecognition', descriptor); else delete globalThis.SpeechRecognition; }
});

test('typing streams immediately, edits replace the remote draft and Enter submits it exactly once', async () => {
  const app = fixture();
  app.type('echo hell'); app.type('echo hello');
  assert.deepEqual(app.session().packets, ['echo hell', 'o']);
  assert.deepEqual(app.session().prompts, []);
  app.type('echo brave hello'); app.type('echo hello ✓');
  assert.equal(await app.key('Enter'), true);
  assert.deepEqual(app.session().prompts, ['echo hello ✓']);
  assert.equal(app.input.value, '');
  assert.equal(app.session().packets.at(-1), '\r');
  app.update(); assert.equal(app.session().packets.at(-1), '\r');
  app.composer.dispose();
});

test('decomposed accents and pasted tabs stay literal while editing the streamed draft', async () => {
  const app = fixture();
  app.type('Tie\u0302\u0301ng'); app.type('Tiếng Việt\tcode');
  assert.deepEqual(app.session().prompts, []);
  await app.key('Enter');
  assert.deepEqual(app.session().prompts, ['Tiếng Việt\tcode']);
  app.composer.dispose();
});

test('Ctrl/Cmd+V and mobile Paste insert a draft even with virtual Ctrl selected and never submit it', async () => {
  const app = fixture();
  try {
    app.modifiers[0].onclick(); const before = app.session().packets.length;
    assert.equal(await app.key('v', { ctrlKey: true }), false);
    assert.equal(await app.key('v', { metaKey: true }), false);
    assert.equal(app.session().packets.length, before);
    const event = { clipboardData: { getData: type => type === 'text/plain' ? 'Tiếng Việt\r\nsecond line' : '' }, preventDefault() { this.prevented = true; } };
    app.input.onpaste(event); assert.equal(event.prevented, true);
    assert.equal(app.input.value, 'Tiếng Việt\nsecond line'); assert.deepEqual(app.session().prompts, []);
    await app.key('Enter'); assert.deepEqual(app.session().prompts, ['Tiếng Việt\nsecond line']);
  } finally { app.composer.dispose(); }
});

test('IME composition waits for the completed Vietnamese text and Shift+Enter never submits', async () => {
  const app = fixture({ codex: true });
  app.input.oncompositionstart(); app.type('tiee', { isComposing: true });
  assert.deepEqual(app.session().packets, []);
  assert.equal(await app.key('Enter', { isComposing: true }), false);
  app.input.value = 'tiếng Việt'; app.input.oncompositionend();
  assert.deepEqual(app.session().packets, ['tiếng Việt']);
  assert.equal(await app.key('Enter', { shiftKey: true }), false);
  app.type('tiếng Việt\nDòng thứ hai');
  assert.deepEqual(app.session().prompts, []);
  await app.key('Enter');
  assert.deepEqual(app.session().prompts, ['tiếng Việt\nDòng thứ hai']);
  app.composer.dispose();
});

test('offline edits resume without duplicating input and switching sessions keeps drafts separate', async () => {
  const app = fixture();
  app.type('first');
  app.update('one', false); app.type('first revised');
  assert.deepEqual(app.session('one').packets, ['first']);
  app.update('one', true);
  assert.deepEqual(app.session('one').packets, ['first', ' revised']);
  app.update('two'); app.type('second');
  app.update('one'); assert.equal(app.input.value, 'first revised');
  await app.key('Enter');
  assert.deepEqual(app.session('one').prompts, ['first revised']);
  assert.deepEqual(app.session('two').prompts, []);
  app.update('two'); await app.key('Enter');
  assert.deepEqual(app.session('two').prompts, ['second']);
  app.composer.dispose();
});

test('language rebuild keeps per-session drafts and streamed state without replaying terminal input', async () => {
  const app = fixture();
  const first = 'Tài khoản agents: Đang chạy', second = 'Hủy <script>kept as text</script>';
  app.type(first); app.update('two'); app.type(second); app.update('one');
  const snapshot = app.composer.captureState();
  const packetCounts = [app.session('one').packets.length, app.session('two').packets.length];
  app.composer.dispose();
  setLanguage('vi');
  const restored = fixture({ initialState: snapshot, sessions: app.sessions });
  try {
    assert.equal(restored.input.value, first);
    assert.equal(restored.session('one').packets.length, packetCounts[0]);
    restored.update('two'); assert.equal(restored.input.value, second);
    assert.equal(restored.session('two').packets.length, packetCounts[1]);
    await restored.key('Enter');
    assert.deepEqual(restored.session('two').prompts, [second]);
    restored.update('one'); await restored.key('Enter');
    assert.deepEqual(restored.session('one').prompts, [first]);
  } finally { restored.composer.dispose(); setLanguage('en'); }
});

test('an offline draft flushes only its unsent edit after rebuilding the language UI', async () => {
  const app = fixture();
  app.type('echo first'); app.update('one', false); app.type('echo first revised');
  const snapshot = app.composer.captureState(), sent = app.session().packets.length;
  app.composer.dispose();
  const restored = fixture({ initialState: snapshot, sessions: app.sessions });
  try {
    assert.equal(restored.input.value, 'echo first revised');
    assert.deepEqual(restored.session().packets.slice(sent), [' revised']);
    await restored.key('Enter');
    assert.deepEqual(restored.session().prompts, ['echo first revised']);
  } finally { restored.composer.dispose(); }
});

test('multiline input on terminals without paste support stays unsent until Enter', async () => {
  const app = fixture({ bracketed: false });
  app.type('echo one'); app.type('echo one\necho two');
  assert.deepEqual(app.session().packets, ['echo one']);
  assert.deepEqual(app.session().prompts, []);
  assert.equal(app.status.textContent, '');
  await app.key('Enter');
  assert.deepEqual(app.session().prompts, ['echo one', 'echo two']);
  app.composer.dispose();
});

test('direct interaction stays checked while both input surfaces share a draft', async () => {
  const app = fixture();
  app.direct.checked = true; app.direct.onchange({ target: app.direct });
  assert.equal(app.composer.direct, true);
  assert.deepEqual(app.directChanges.at(-1), { enabled: true, focus: true });
  app.type('cancel me');
  assert.equal(app.direct.checked, true);
  assert.equal(app.composer.captureState().direct, true);
  assert.equal(app.composer.direct, true);
  assert.deepEqual(app.directChanges.at(-1), { enabled: true, focus: false });
  app.send('\x03'); assert.equal(app.input.value, '');
  assert.equal(app.composer.direct, true);
  assert.deepEqual(app.directChanges.at(-1), { enabled: true, focus: false });
  app.type('next'); await app.key('Enter');
  assert.deepEqual(app.session().prompts, ['next']);
  assert.equal(app.composer.direct, true);
  assert.deepEqual(app.directChanges.at(-1), { enabled: true, focus: false });
  assert.deepEqual(app.input.focusOptions, { preventScroll: true });
  app.composer.dispose();
});

test('direct preference survives switching drafts and can be toggled while composing', () => {
  const app = fixture();
  app.type('first draft');
  app.direct.checked = true; app.direct.onchange({ target: app.direct });
  assert.equal(app.direct.checked, true);
  assert.equal(app.composer.direct, true);
  app.update('two'); assert.equal(app.composer.direct, true);
  app.update('one'); assert.equal(app.input.value, 'first draft');
  assert.equal(app.composer.direct, true);
  assert.equal(app.directChanges.at(-1).enabled, true);
  app.type(''); assert.equal(app.composer.direct, true);
  app.direct.checked = false; app.direct.onchange({ target: app.direct });
  app.type('another draft'); app.type('');
  assert.equal(app.composer.direct, false);
  assert.equal(app.directChanges.at(-1).enabled, false);
  app.composer.dispose();
});

test('rebuilding the composer preserves a checked direct preference with its shared draft', () => {
  const app = fixture();
  app.direct.checked = true; app.type('preserved draft');
  const snapshot = app.composer.captureState();
  app.composer.dispose();
  const restored = fixture({ initialState: snapshot, sessions: app.sessions });
  assert.equal(restored.direct.checked, true);
  assert.equal(restored.input.value, 'preserved draft');
  assert.equal(restored.composer.direct, true);
  assert.equal(restored.directChanges.at(-1).enabled, true);
  restored.type('');
  assert.equal(restored.composer.direct, true);
  assert.equal(restored.directChanges.at(-1).enabled, true);
  restored.composer.dispose();
});

test('large edits stay inside the websocket packet limit and literal control codes never stream', async () => {
  const app = fixture();
  app.type('a'.repeat(32000)); app.type('b'.repeat(32000));
  assert.ok(app.session().packets.every(packet => packet.length <= 32768));
  await app.key('Enter'); assert.deepEqual(app.session().prompts, ['b'.repeat(32000)]);
  app.type('中'.repeat(24000));
  assert.ok(app.session().packets.every(packet => Buffer.byteLength(JSON.stringify({ type: 'input', data: packet })) < 65536));
  app.composer.cancelDraft();
  const count = app.session().packets.length;
  app.type('bad\x1b[201~\rcommand');
  assert.equal(app.session().packets.length, count);
  app.composer.dispose();
});

test('terminal modifier keys encode arrow combinations, backtab and character shortcuts', () => {
  assert.equal(terminalControlKey('ArrowUp', { ctrl: true }), '\x1b[1;5A');
  assert.equal(terminalControlKey('ArrowLeft', { ctrl: true, shift: true }), '\x1b[1;6D');
  assert.equal(terminalControlKey('Tab', { shift: true }), '\x1b[Z');
  assert.equal(terminalControlKey('c', { ctrl: true }), '\x03');
  assert.equal(terminalControlKey('d', { ctrl: true }), '\x04');
  assert.equal(terminalControlKey('x', { shift: true, alt: true }), '\x1bX');
  assert.equal(terminalControlKey('Enter', { alt: true }), '\x1b\r');
  assert.equal(terminalControlKey('Control', { ctrl: true }), null);
  assert.equal(terminalControlKey('ế', { ctrl: true }), null);
});

test('hardware arrows navigate agent menus after submitting a command and empty Enter confirms', async () => {
  const app = fixture({ codex: true });
  app.type('/skills'); await app.key('Enter');
  assert.deepEqual(app.session().prompts, ['/skills']);
  const before = app.session().packets.length;
  for (const key of ['ArrowDown', 'ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight', 'Escape', 'Enter']) {
    assert.equal(await app.key(key), true);
  }
  assert.deepEqual(app.session().packets.slice(before), ['\x1b[B', '\x1b[B', '\x1b[A', '\x1b[D', '\x1b[C', '\x1b', '\r']);
  assert.equal(app.composer.direct, false);
  app.composer.dispose();
});

test('keyboard navigation preserves draft editing, browser shortcuts and IME composition', async () => {
  const app = fixture();
  app.type('draft'); const before = app.session().packets.length;
  for (const key of ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Tab', 'Escape']) assert.equal(await app.key(key), false);
  assert.equal(app.session().packets.length, before); assert.equal(app.input.value, 'draft');
  app.composer.cancelDraft();
  assert.equal(await app.key('ArrowUp', { metaKey: true }), false);
  assert.equal(await app.key('ArrowDown', { isComposing: true }), false);
  assert.equal(await app.key('ArrowDown', { keyCode: 229 }), false);
  app.input.oncompositionstart();
  assert.equal(await app.key('ArrowDown'), false);
  app.input.oncompositionend();
  app.update('one', false);
  await app.key('ArrowDown'); assert.equal(app.session().packets.length, before);
  app.composer.dispose();
});

test('terminal-focused navigation sends once and honors application cursor mode for hardware and virtual arrows', async () => {
  const app = fixture({ applicationCursor: true });
  for (const type of ['keydown', 'keypress', 'keyup']) {
    let prevented = false;
    assert.equal(app.composer.handleKeyEvent({ type, key: 'ArrowDown', preventDefault() { prevented = true; } }), true);
    assert.equal(prevented, true);
  }
  assert.deepEqual(app.session().packets, ['\x1bOB']);
  app.controls[3].onclick(); assert.equal(app.session().packets.at(-1), '\x1bOA');
  await app.key('ArrowUp', { ctrlKey: true }); assert.equal(app.session().packets.at(-1), '\x1b[1;5A');
  assert.equal(app.composer.handleKeyEvent({ type: 'keydown', key: 'a' }), false);
  app.composer.dispose();
});

test('virtual modifiers apply to the next control or typed key and reset on session changes', async () => {
  const app = fixture(), [ctrl, shift, alt] = app.modifiers;
  ctrl.onclick(); assert.equal(ctrl['aria-pressed'], 'true');
  app.controls[3].onclick(); assert.equal(app.session().packets.at(-1), '\x1b[1;5A');
  assert.equal(ctrl['aria-pressed'], 'false');
  shift.onclick(); app.controls[1].onclick(); assert.equal(app.session().packets.at(-1), '\x1b[Z');
  ctrl.onclick(); assert.equal(await app.key('d'), true); assert.equal(app.session().packets.at(-1), '\x04');
  assert.equal(ctrl['aria-pressed'], 'false'); assert.equal(app.input.value, '');
  alt.onclick(); app.update('two'); assert.equal(alt['aria-pressed'], 'false');
  ctrl.onclick(); app.update('two', false); assert.equal(ctrl['aria-pressed'], 'false');
  assert.ok(app.modifiers.every(button => button.disabled));
  app.composer.dispose();
});

test('tablet text input supports Ctrl shortcuts without a keydown and IME remains untouched', () => {
  const app = fixture(), [ctrl] = app.modifiers;
  app.type('cancel me'); ctrl.onclick();
  const event = { inputType: 'insertText', data: 'c', preventDefault() { this.prevented = true; } };
  app.input.onbeforeinput(event);
  assert.equal(event.prevented, true); assert.equal(app.session().packets.at(-1), '\x03');
  assert.equal(app.input.value, ''); assert.equal(ctrl['aria-pressed'], 'false');
  ctrl.onclick(); app.input.oncompositionstart();
  const composing = { inputType: 'insertText', data: 'a', isComposing: true, preventDefault() { this.prevented = true; } };
  const before = app.session().packets.length; app.input.onbeforeinput(composing);
  assert.equal(composing.prevented, undefined); assert.equal(app.session().packets.length, before);
  app.composer.dispose();
});

test('virtual Shift+Enter inserts a newline without sending the prompt, while other controls preserve drafts', async () => {
  const app = fixture(), [ctrl, shift] = app.modifiers;
  app.type('first line'); shift.onclick(); app.controls[0].onclick();
  assert.equal(app.input.value, 'first line\n'); assert.deepEqual(app.session().prompts, []);
  assert.equal(shift['aria-pressed'], 'false');
  ctrl.onclick(); const before = app.session().packets.length;
  app.controls[6].onclick(); assert.equal(app.session().packets.length, before);
  assert.equal(app.input.value, 'first line\n');
  ctrl.onclick(); app.controls[0].onclick(); await app.key('Unidentified');
  assert.deepEqual(app.session().prompts, ['first line\n']);
  app.composer.dispose();
});


test('direct typing, Unicode paste and deletion update the composer without replay on refresh', async () => {
  const app = fixture();
  app.direct.checked = true;
  function direct(data) { app.send(data); app.composer.receiveDirectInput(data); }
  direct('Tiếng Việt');
  assert.equal(app.input.value, 'Tiếng Việt');
  direct('\x7f'); assert.equal(app.input.value, 'Tiếng Việ');
  direct('t'); direct('\x1b[200~\nsecond line\x1b[201~');
  assert.equal(app.input.value, 'Tiếng Việt\nsecond line');
  const count = app.session().packets.length; app.update();
  assert.equal(app.session().packets.length, count);
  app.type('Tiếng Việt\nsecond line!');
  await app.key('Enter');
  assert.deepEqual(app.session().prompts, ['Tiếng Việt\nsecond line!']);
  assert.equal(app.input.value, ''); app.composer.dispose();
});

test('direct cursor edits share the draft and textbox edits first return the terminal cursor to the end', () => {
  const app = fixture();
  app.type('abc');
  app.composer.receiveDirectInput('\x1b[D');
  app.composer.receiveDirectInput('X');
  assert.equal(app.input.value, 'abXc');
  const count = app.session().packets.length;
  app.update(); assert.equal(app.session().packets.length, count);
  app.type('abXc!');
  assert.deepEqual(app.session().packets.slice(count), ['\x1b[C', '!']);
  app.composer.receiveDirectInput('\x03'); assert.equal(app.input.value, '');
  app.composer.receiveDirectInput('next');
  app.update('two'); assert.equal(app.input.value, '');
  app.update('one'); assert.equal(app.input.value, 'next');
  app.composer.dispose();
});


test('terminal protocol replies preserve an unsent local draft', () => {
  const app = fixture();
  app.update('one', false); app.type('keep this draft');
  app.composer.receiveDirectInput('\x1b[12;45R');
  assert.equal(app.input.value, 'keep this draft');
  app.update('one', true);
  app.composer.receiveDirectInput('\x1b[?1;2c');
  assert.equal(app.input.value, 'keep this draft');
  app.composer.dispose();
});

test('terminal color and capability replies never become draft text or get streamed back as typing', () => {
  const app = fixture(); app.direct.checked = true; app.type('keep this draft');
  const packets = app.session().packets.length;
  for (const reply of [
    '\x1b]10;rgb:ecec/ecec/ecec\x1b\\',
    '\x1b]11;rgb:1313/1b1b/2424\x07',
    '\x1bP1+r544e=787465726d\x1b\\',
  ]) {
    app.composer.receiveDirectInput(reply);
    assert.equal(app.input.value, 'keep this draft');
    app.update(); assert.equal(app.session().packets.length, packets);
  }
  app.composer.receiveDirectInput(' rgb:ecec is literal text');
  assert.equal(app.input.value, 'keep this draft rgb:ecec is literal text');
  app.composer.dispose();
});

test('split color replies are ignored through their terminator and pasted text stays literal', () => {
  const app = fixture(); app.type('draft');
  for (const data of ['\x1b]10;rgb:', 'ecec/ecec/ecec\x1b', '\\']) {
    app.composer.receiveDirectInput(data); assert.equal(app.input.value, 'draft');
  }
  app.composer.receiveDirectInput('!\x1b]11;rgb:1313/1b1b/2424\x07 next');
  assert.equal(app.input.value, 'draft! next');
  app.composer.receiveDirectInput('\x1b[200~literal \x1b]10;rgb:ecec/ecec/ecec\x07\x1b[201~');
  assert.equal(app.input.value, 'draft! nextliteral \x1b]10;rgb:ecec/ecec/ecec\x07');
  app.composer.receiveDirectInput('\x1b]11;rgb:'); app.update('two');
  app.composer.receiveDirectInput('new session'); assert.equal(app.input.value, 'new session');
  app.composer.receiveDirectInput('\x1b]10;rgb:'); app.update('two', false); app.update('two', true);
  app.composer.receiveDirectInput('!'); assert.equal(app.input.value, 'new session!');
  app.composer.dispose();
});

test('virtual direct navigation and deletion update the same shared draft', () => {
  const app = fixture(); app.direct.checked = true; app.type('abc');
  app.controls[5].onclick();
  app.composer.receiveDirectInput('X');
  assert.equal(app.input.value, 'abXc');
  app.composer.receiveDirectInput('\x7f'); assert.equal(app.input.value, 'abc');
  app.composer.receiveDirectInput('\x01');
  app.composer.receiveDirectInput('\x1b[3~'); assert.equal(app.input.value, 'bc');
  app.composer.receiveDirectInput('\x05');
  app.composer.receiveDirectInput('\x15'); assert.equal(app.input.value, '');
  app.composer.receiveDirectInput('abc def');
  app.composer.receiveDirectInput('\x17'); assert.equal(app.input.value, 'abc ');
  app.composer.receiveDirectInput('\r'); assert.equal(app.input.value, '');
  const count = app.session().packets.length; app.update();
  assert.equal(app.session().packets.length, count);
  app.composer.dispose();
});


test('confirmation and menu keys go directly to the terminal without becoming composer text', async () => {
  let interacting = false;
  const app = fixture({ interaction: () => interacting });
  app.type('keep my draft');
  interacting = true;
  const count = app.session().packets.length;
  for (const key of ['y', 'N', '1', '2', '3', 'Tab', 'Escape', 'ArrowDown', 'Enter']) await app.key(key);
  assert.deepEqual(app.session().packets.slice(count), ['y', 'N', '1', '2', '3', '\t', '\x1b', '\x1b[B', '\r']);
  assert.equal(app.input.value, 'keep my draft');
  const sent = app.session().packets.length;
  app.update(); assert.equal(app.session().packets.length, sent);
  app.composer.receiveDirectInput('y'); app.composer.receiveDirectInput('2'); app.composer.receiveDirectInput('\r');
  assert.equal(app.input.value, 'keep my draft');
  interacting = false; app.update(); assert.equal(app.session().packets.length, sent);
  app.type('keep my draft!'); assert.equal(app.session().packets.at(-1), '!');
  app.composer.dispose();
});

test('mobile menu choices and virtual Enter bypass draft submission', () => {
  let interacting = false;
  const app = fixture({ interaction: () => interacting }); app.type('next task'); interacting = true;
  const event = { inputType: 'insertText', data: '3', preventDefault() { this.prevented = true; } };
  app.input.onbeforeinput(event); assert.equal(event.prevented, true);
  app.controls[0].onclick(); app.controls[2].onclick();
  assert.deepEqual(app.session().packets.slice(-3), ['3', '\r', '\x1b']);
  assert.equal(app.input.value, 'next task'); app.composer.dispose();
});

test('ordinary prompts still synchronize words beginning with y/n and numeric text', () => {
  const app = fixture();
  app.composer.receiveDirectInput('n'); app.composer.receiveDirectInput('pm test 123');
  assert.equal(app.input.value, 'npm test 123');
  app.composer.receiveDirectInput('\r');
  app.composer.receiveDirectInput('y'); app.composer.receiveDirectInput('es');
  assert.equal(app.input.value, 'yes'); app.composer.dispose();
});

test('answered confirmations leave y/n and digits editable until a new terminal question appears', async () => {
  let screen = 'Continue? [y/n]\ny\nDone\n❯ ';
  const app = fixture({ interaction: () => {
    const lines = screen.split('\n');
    return terminalHasInteraction({ buffer: { active: { baseY: 0, cursorY: lines.length - 1, length: lines.length, getLine: row => ({ translateToString: () => lines[row] }) } } });
  } });
  for (const key of ['n', 'y', '1', '2', '3']) {
    assert.equal(await app.key(key), false);
    const event = { inputType: 'insertText', data: key, preventDefault() { this.prevented = true; } };
    app.input.onbeforeinput(event); assert.equal(event.prevented, undefined);
    app.type(app.input.value + key);
  }
  assert.equal(app.input.value, 'ny123'); assert.deepEqual(app.session().prompts, []);
  screen += '\nProceed? [y/n]';
  assert.equal(await app.key('n'), true);
  assert.equal(app.input.value, 'ny123'); assert.equal(app.session().packets.at(-1), 'n');
  app.composer.dispose();
});

test('a paused terminal locks input even before the socket closes and retains its draft', async () => {
  const app = fixture();
  try {
    app.type('keep this draft');
    app.update('one', true, true);
    assert.equal(app.input.disabled, true);
    assert.equal(app.submit.disabled, true);
    assert.equal(app.attachments.inert, true);
    assert.equal(app.form['data-composer-paused'], true);
    assert.equal(app.input.value, 'keep this draft');
    await app.key('Enter');
    assert.deepEqual(app.session().prompts, []);
    app.update('one', false);
    assert.equal(app.input.disabled, false);
    assert.equal(app.attachments.inert, false);
    assert.equal(app.input.value, 'keep this draft');
  } finally { app.composer.dispose(); }
});

test('terminal media reply stays outside text and submits exact reference on Enter',async()=>{
  const app=fixture();
  try{
    app.composer.addMediaReply([{name:'report.pdf',source:'output:report.pdf'}]);
    assert.equal(app.input.value,'');assert.deepEqual(app.session().prompts,[]);
    await app.key('Enter');assert.equal(app.session().prompts.length,1);
    assert.match(app.session().prompts[0],/Phản hồi về tệp:.*output:report.pdf/);
    assert.equal(app.composer.captureState().mediaReplies.length,0);
  }finally{app.composer.dispose();}
});
