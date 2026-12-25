import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bindTerminalTouch } from '../apps/admin/src/features/terminals/terminal-touch.js';
import { bindFolderPicker } from '../apps/admin/src/components/folders.js';
import { handleTerminalCopy } from '../apps/admin/src/features/terminals/terminal-input.js';

class Element {
  ownerDocument = this;
  children = []; attributes = {}; isConnected = true; hidden = true; value = ''; listeners = new Map();
  setAttribute(key, value) { this.attributes[key] = value; }
  removeAttribute(key) { delete this.attributes[key]; }
  append(...nodes) { this.children.push(...nodes); }
  replaceChildren(...nodes) { this.children = nodes; }
  get lastChild() { return this.children.at(-1); }
  querySelector(selector) {
    if (selector !== '.xterm-screen') return this.children.find(node => node.attributes.role === 'alert');
    if (!this.screen) {
      const classes = new Set(), listeners = new Map();
      this.screen = { listeners, classList: { contains: name => classes.has(name), add: name => classes.add(name) },
        getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 400 }),
        addEventListener: (type, listener) => listeners.set(type, listener), removeEventListener: type => listeners.delete(type) };
    }
    return this.screen;
  }
  addEventListener(type, handler) { this.listeners.set(type, handler); }
  removeEventListener(type) { this.listeners.delete(type); }
  dispatchEvent(event) { this.events.push(event); }
  focus() {}
  events = [];
}
const touch = (y, x = 50, identifier = 1) => ({ clientX: x, clientY: y, identifier });
function fire(element, type, touches, extra = {}) {
  const event = { type, touches, prevented: false, preventDefault() { this.prevented = true; }, stopPropagation() { this.stopped = true; }, stopImmediatePropagation() {}, ...extra };
  element.listeners.get(type)(event);
  return event;
}

test('touch scrolls normal history and sends wheel events to tmux/alternate applications', () => {
  const previous = globalThis.WheelEvent;
  globalThis.WheelEvent = class { constructor(type, options) { this.type = type; Object.assign(this, options); } };
  try {
    const element = new Element(), scrolled = [];
    const terminal = { element, rows: 20, modes: { mouseTrackingMode: 'none' }, buffer: { active: { type: 'normal' } }, scrollLines: lines => scrolled.push(lines) };
    const binding = bindTerminalTouch(terminal);
    fire(element, 'touchstart', [touch(100)]);
    assert.equal(fire(element, 'touchmove', [touch(104)]).prevented, false);
    assert.equal(fire(element, 'touchmove', [touch(143)]).prevented, true);
    assert.deepEqual(scrolled, [-2]);
    fire(element, 'touchmove', [touch(161)]);
    assert.deepEqual(scrolled, [-2, -1]);
    for (const mode of ['mouse', 'alternate']) {
      terminal.modes.mouseTrackingMode = mode === 'mouse' ? 'vt200' : 'none';
      terminal.buffer.active.type = mode === 'alternate' ? 'alternate' : 'normal';
      fire(element, 'touchstart', [touch(100)]);
      fire(element, 'touchmove', [touch(40)]);
      assert.equal(element.events.at(-1).type, 'wheel');
      assert.equal(element.events.at(-1).deltaY, 3);
      assert.equal(element.events.at(-1).deltaMode, 1);
    }
    binding.dispose(); assert.equal(element.listeners.size, 0);
  } finally { if (previous === undefined) delete globalThis.WheelEvent; else globalThis.WheelEvent = previous; }
});

test('a quick swipe coasts through normal scrollback, then stops at an edge or a new touch', () => {
  const frames = new Map();
  let nextFrame = 0, reducedMotion = false;
  const animation = {
    requestAnimationFrame: callback => { frames.set(++nextFrame, callback); return nextFrame; },
    cancelAnimationFrame: id => frames.delete(id),
    matchMedia: () => ({ matches: reducedMotion }),
  };
  const previous = Object.fromEntries(Object.keys(animation).map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  Object.assign(globalThis, animation);
  const { element, terminal, binding } = selectionFixture();
  try {
    terminal.modes.mouseTrackingMode = 'none';
    const buffer = Object.assign(terminal.buffer.active, { type: 'normal', viewportY: 10, baseY: 100 });
    terminal.scrollLines = lines => { buffer.viewportY = Math.max(0, Math.min(buffer.baseY, buffer.viewportY + lines)); };
    function swipe(end = 'touchend') {
      fire(element, 'touchstart', [touch(100)], { timeStamp: 0 });
      fire(element, 'touchmove', [touch(140)], { timeStamp: 20 });
      fire(element, end, [], { timeStamp: 22 });
    }
    function frame(at) {
      const [[id, callback]] = frames;
      frames.delete(id); callback(at);
    }
    swipe();
    assert.equal(buffer.viewportY, 8);
    frame(42); assert.ok(buffer.viewportY < 8);
    for (let at = 62; frames.size && at < 600; at += 20) frame(at);
    assert.equal(buffer.viewportY, 0);
    assert.equal(frames.size, 0);
    buffer.viewportY = 50;
    swipe(); assert.equal(frames.size, 1);
    fire(element, 'touchstart', [touch(100)], { timeStamp: 30 });
    assert.equal(frames.size, 0);
    swipe('touchcancel'); assert.equal(frames.size, 0);
    reducedMotion = true;
    swipe(); assert.equal(frames.size, 0);
    reducedMotion = false;
    swipe(); assert.equal(frames.size, 1);
  } finally {
    binding.dispose();
    for (const [key, descriptor] of Object.entries(previous)) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
  }
  assert.equal(frames.size, 0);
});

test('tap, horizontal swipe, multitouch and cancelled gestures do not scroll', () => {
  const element = new Element();
  bindTerminalTouch({ element, scrollLines() { assert.fail('Unexpected scroll'); } });
  fire(element, 'touchstart', [touch(100)]);
  assert.equal(fire(element, 'touchmove', [touch(102)]).prevented, false);
  assert.equal(fire(element, 'touchmove', [touch(110, 100)]).prevented, false);
  fire(element, 'touchstart', [touch(100), touch(100, 60, 2)]);
  assert.equal(fire(element, 'touchmove', [touch(50)]).prevented, false);
  fire(element, 'touchstart', [touch(100)]); fire(element, 'touchcancel', []);
  assert.equal(fire(element, 'touchmove', [touch(50)]).prevented, false);
});

function selectionFixture() {
  const element = new Element(), selections = [], scrolls = [];
  const terminal = {
    element, rows: 20, cols: 80, modes: { mouseTrackingMode: 'vt200' },
    buffer: { active: { type: 'alternate', viewportY: 10, length: 40, getLine: () => ({ getCell: () => ({ getWidth: () => 1 }) }) } },
    select: (...range) => selections.push(range), scrollLines: lines => scrolls.push(lines),
    focus() { this.focused = true; },
    clearSelection() {},
  };
  return { element, terminal, selections, scrolls, binding: bindTerminalTouch(terminal) };
}

test('hold and drag selects across rows in both directions even when tmux owns mouse input', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { element, terminal, selections, scrolls, binding } = selectionFixture();
  fire(element, 'touchstart', [touch(110, 55)]);
  t.mock.timers.tick(449); assert.deepEqual(selections, []);
  t.mock.timers.tick(1); assert.deepEqual(selections.at(-1), [5, 15, 1]);
  assert.equal(fire(element, 'touchmove', [touch(150, 95)]).prevented, true);
  assert.deepEqual(selections.at(-1), [5, 15, 165]);
  fire(element, 'touchmove', [touch(70, 35)]);
  assert.deepEqual(selections.at(-1), [3, 13, 163]);
  assert.equal(fire(element, 'touchend', []).prevented, true);
  assert.equal(terminal.focused, true);
  assert.equal(fire(element, 'click', []).prevented, true);
  assert.deepEqual(element.events, []); assert.deepEqual(scrolls, []);
  // Ending the gesture keeps the range available to the Copy button.
  assert.deepEqual(selections.at(-1), [3, 13, 163]);
  binding.dispose(); assert.equal(element.listeners.size, 0);
});

test('tablet mouse emulation starts local selection without forwarding a mouse press to the host', () => {
  const { element, selections, binding } = selectionFixture();
  const forwarded = [];
  const event = { button: 0, clientX: 55, clientY: 110, preventDefault() {}, stopImmediatePropagation() { this.stopped = true; } };
  element.listeners.get('mousedown')?.(event);
  if (!event.stopped) forwarded.push('host mouse press');
  assert.deepEqual(forwarded, []);
  const move = { buttons: 1, clientX: 95, clientY: 150, preventDefault() {}, stopImmediatePropagation() { this.stopped = true; } };
  element.ownerDocument.listeners.get('mousemove')(move);
  assert.equal(move.stopped, true);
  assert.deepEqual(selections.at(-1), [5, 15, 165]);
  const up = { preventDefault() {}, stopImmediatePropagation() { this.stopped = true; } };
  element.ownerDocument.listeners.get('mouseup')(up);
  assert.equal(up.stopped, true);
  binding.dispose();
});

test('TUI hyperlinks reach xterm link activation while their button events never reach the agent', () => {
  const { element, selections, binding } = selectionFixture();
  const screen = element.querySelector('.xterm-screen'); screen.classList.add('xterm-cursor-pointer');
  const down = { button: 0, clientX: 55, clientY: 110, preventDefault() { this.prevented = true; }, stopImmediatePropagation() { this.stopped = true; }, stopPropagation() { this.bubbleStopped = true; } };
  element.listeners.get('mousedown')(down);
  assert.equal(down.stopped, undefined, 'xterm must receive the link mousedown');
  screen.listeners.get('mousedown')(down);
  assert.equal(down.bubbleStopped, true, 'the agent must not receive the button press');
  const up = { ...down, prevented: false, bubbleStopped: false };
  element.ownerDocument.listeners.get('mouseup')(up);
  assert.equal(up.stopped, undefined, 'selection must not consume link mouseup');
  screen.listeners.get('mouseup')(up); assert.equal(up.bubbleStopped, true);
  assert.deepEqual(selections, []);
  const right = { button: 2, preventDefault() { assert.fail('Right click was prevented'); }, stopPropagation() { assert.fail('Right click was stopped'); } };
  screen.listeners.get('mousedown')(right);
  binding.dispose(); assert.equal(screen.listeners.size, 0);
});

test('single caption taps open locally while drags and long holds keep selection', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { element, terminal, binding: original } = selectionFixture(); original.dispose();
  const opened = [];
  const binding = bindTerminalTouch(terminal, { openDocumentAt: event => { opened.push([event.clientX, event.clientY]); return true; } });
  fire(element, 'touchstart', [touch(110, 55)]); fire(element, 'touchend', []);
  assert.deepEqual(opened, [[55, 110]]);
  fire(element, 'click', []); assert.equal(opened.length, 1, 'synthetic click must not open twice');
  fire(element, 'touchstart', [touch(110, 55)]); t.mock.timers.tick(450); fire(element, 'touchend', []);
  assert.equal(opened.length, 1, 'hold selects rather than opens');
  binding.dispose();
});

test('touch identifies native hyperlinks before caption fallback without reporting hover to the agent', () => {
  const previous = globalThis.MouseEvent;
  globalThis.MouseEvent = class { constructor(type, options) { this.type = type; Object.assign(this, options); } };
  const { element, terminal, binding: original } = selectionFixture(); original.dispose();
  const screen = element.querySelector('.xterm-screen');
  screen.dispatchEvent = event => {
    assert.equal(event.type, 'mousemove'); assert.notEqual(event.bubbles, true);
    screen.classList.add('xterm-cursor-pointer');
  };
  const binding = bindTerminalTouch(terminal, { openDocumentAt() { assert.fail('Native link must bypass caption lookup'); } });
  try {
    fire(element, 'touchstart', [touch(110, 55)]);
    assert.equal(fire(element, 'touchend', []).prevented, false);
  } finally {
    binding.dispose();
    if (previous === undefined) delete globalThis.MouseEvent; else globalThis.MouseEvent = previous;
  }
});

test('Ctrl+C and Cmd+C copy selected terminal text locally and consume all shortcut events', () => {
  const terminal = { getSelection: () => 'Chữ từ terminal\nsecond line' };
  for (const modifier of ['ctrlKey', 'metaKey']) {
    const clipboard = [];
    for (const type of ['keydown', 'keypress', 'keyup']) {
      const event = { type, key: 'c', [modifier]: true, prevented: false, preventDefault() { this.prevented = true; }, stopImmediatePropagation() {} };
      assert.equal(handleTerminalCopy(event, terminal, text => clipboard.push(text)), true);
      assert.equal(event.prevented, true);
    }
    assert.deepEqual(clipboard, ['Chữ từ terminal\nsecond line']);
  }
});

test('Ctrl+C without selection keeps terminal behavior and Ctrl+V is left to the tablet browser', () => {
  for (const [text, key, modifiers] of [['', 'c', { ctrlKey: true }], ['selected', 'v', { ctrlKey: true }], ['selected', 'c', {}], ['selected', 'c', { ctrlKey: true, altKey: true }]]) {
    const event = { type: 'keydown', key, ...modifiers, preventDefault() { assert.fail('Unrelated input was prevented'); } };
    assert.equal(handleTerminalCopy(event, { getSelection: () => text }, () => assert.fail('Unexpected copy')), false);
  }
});

test('native browser Copy writes selected text to the device clipboard even in mouse-tracking mode', () => {
  const data = new Map();
  const event = { type: 'copy', clipboardData: { setData: (type, text) => data.set(type, text) }, preventDefault() { this.prevented = true; }, stopImmediatePropagation() { this.stopped = true; } };
  assert.equal(handleTerminalCopy(event, { getSelection: () => 'Tablet clipboard ✓' }), true);
  assert.equal(data.get('text/plain'), 'Tablet clipboard ✓');
  assert.equal(event.prevented, true); assert.equal(event.stopped, true);
});

test('selection includes both cells of wide glyphs and clamps dragging outside the screen', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { element, terminal, selections, binding } = selectionFixture();
  terminal.buffer.active.getLine = () => ({ getCell: column => ({ getWidth: () => column === 1 ? 2 : column === 2 ? 0 : 1 }) });
  fire(element, 'touchstart', [touch(10, 25)]); t.mock.timers.tick(450);
  assert.deepEqual(selections.at(-1), [1, 10, 2]);
  fire(element, 'touchmove', [touch(-100, -100)]);
  assert.deepEqual(selections.at(-1), [0, 10, 3]);
  fire(element, 'touchmove', [touch(900, 900)]);
  assert.deepEqual(selections.at(-1), [1, 10, 1599]);
  binding.dispose();
});

test('scrolling, multitouch, cancellation and disposal cancel pending touch selection', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  for (const cancel of ['scroll', 'multitouch', 'cancel', 'dispose']) {
    const { element, terminal, selections, binding } = selectionFixture();
    terminal.modes.mouseTrackingMode = 'none'; terminal.buffer.active.type = 'normal';
    fire(element, 'touchstart', [touch(100)]);
    if (cancel === 'scroll') fire(element, 'touchmove', [touch(140)]);
    if (cancel === 'multitouch') fire(element, 'touchstart', [touch(100), touch(100, 60, 2)]);
    if (cancel === 'cancel') fire(element, 'touchcancel', []);
    if (cancel === 'dispose') binding.dispose();
    t.mock.timers.tick(500); assert.deepEqual(selections, []);
    binding.dispose();
  }
});

test('touch context menu selects text while desktop context menus remain available', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { element, selections, binding } = selectionFixture();
  assert.equal(fire(element, 'contextmenu', []).prevented, false);
  fire(element, 'touchstart', [touch(110, 55)]);
  assert.equal(fire(element, 'contextmenu', []).prevented, true);
  assert.deepEqual(selections.at(-1), [5, 15, 1]);
  fire(element, 'touchmove', [touch(150, 95)]);
  fire(element, 'contextmenu', []);
  assert.deepEqual(selections.at(-1), [5, 15, 165]);
  binding.dispose();
});

test('native terminal text keeps the browser touch selection menu and handles without selecting canvas cells', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { element, terminal, selections, binding } = selectionFixture();
  const target = { closest: selector => selector === '.terminal-native-text' ? target : null };
  fire(element, 'touchstart', [touch(110, 55)], { target });
  t.mock.timers.tick(500);
  assert.deepEqual(selections, []);
  assert.equal(fire(element, 'contextmenu', [], { target }).prevented, false);
  assert.equal(fire(element, 'touchmove', [touch(150, 95)], { target }).prevented, false);
  assert.equal(fire(element, 'touchend', [], { target }).prevented, false);
  assert.equal(terminal.focused, undefined);
  assert.deepEqual(selections, []);
  binding.dispose();
});

test('native terminal scrolling reaches the text layer so its touch freeze ends on release', () => {
  const { element, terminal, scrolls, binding } = selectionFixture();
  terminal.modes.mouseTrackingMode = 'none'; terminal.buffer.active.type = 'normal';
  const target = { closest: () => target };
  fire(element, 'touchstart', [touch(100)], { target });
  const move = fire(element, 'touchmove', [touch(40)], { target });
  assert.equal(move.prevented, true); assert.equal(move.stopped, undefined);
  assert.deepEqual(scrolls, [3]);
  const end = fire(element, 'touchend', [], { target });
  assert.equal(end.stopped, undefined);
  binding.dispose();
});

test('tablet browses server folders, navigates and creates a folder without opening Finder', async () => {
  const navigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator'), document = globalThis.document;
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { maxTouchPoints: 5 } });
  globalThis.document = { createElement: () => new Element() };
  try {
    const input = new Element(), button = new Element(), picker = new Element(), calls = [], selections = [];
    input.value = '/work'; picker.id = 'folders';
    const api = async (path, options) => {
      calls.push(path);
      if (options) { assert.deepEqual(JSON.parse(options.body), { parent: '/work/child', name: 'new' }); return { path: '/work/child/new' }; }
      const current = new URL(path, 'http://fixture').searchParams.get('path') || '/home';
      return { path: current, parent: current === '/' ? null : '/work', directories: [{ name: '<child>', path: '/work/child' }] };
    };
    bindFolderPicker({ api, input, button, picker, allowCreate: true, onSelect: path => selections.push(path) });
    await button.onclick(); assert.equal(picker.hidden, false); assert.equal(button.attributes['aria-expanded'], 'true');
    assert.equal(picker.children[2].children[0].textContent, '<child>');
    await picker.children[2].children[0].onclick();
    assert.equal(picker.children[1].textContent, '/work/child');
    const toolbar = picker.children[0], create = toolbar.lastChild;
    assert.equal(create.className, 'folder-create');
    assert.equal(toolbar.children.length, 3);
    assert.equal(picker.lastChild.className, 'folder-actions');
    const name = create.children[0].children[0]; name.value = 'new';
    const before = calls.length;
    for (const ime of [{ isComposing: true }, { isComposing: false, keyCode: 229 }]) {
      await name.onkeydown({ key: 'Enter', ...ime, preventDefault() { assert.fail('IME confirmation must remain available'); } });
      assert.equal(calls.length, before, 'IME confirmation must not create a folder');
    }
    let prevented = false;
    await name.onkeydown({ key: 'Enter', keyCode: 13, preventDefault() { prevented = true; } });
    assert.equal(prevented, true);
    assert.equal(picker.children[1].textContent, '/work/child/new');
    await picker.children[3].lastChild.onclick();
    assert.equal(input.value, '/work/child/new'); assert.deepEqual(selections, ['/work/child/new']); assert.equal(picker.hidden, true);
    assert.ok(calls.every(path => !path.includes('/select')));
  } finally {
    if (navigator) Object.defineProperty(globalThis, 'navigator', navigator); else delete globalThis.navigator;
    if (document === undefined) delete globalThis.document; else globalThis.document = document;
  }
});

test('SSH key file pickers keep their native endpoint', async () => {
  for (const endpoint of ['/servers/identity-file/select']) {
    const input = new Element(), button = new Element(), picker = new Element();
    bindFolderPicker({ input, button, picker, endpoint, api: async path => { assert.equal(path, endpoint); return { path: '/chosen' }; } });
    await button.onclick(); assert.equal(input.value, '/chosen'); assert.equal(picker.hidden, true);
  }
});

test('desktop browsers browse host folders directly without opening a native chooser', async () => {
  const navigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator'), document = globalThis.document;
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { maxTouchPoints: 0 } });
  globalThis.document = { createElement: () => new Element() };
  try {
    const input = new Element(), button = new Element(), picker = new Element(), calls = [], selections = [];
    input.value = '/work'; picker.id = 'folders';
    const api = async (path, options) => {
      calls.push(path);
      if (path === '/directories/select') { assert.equal(options.method, 'POST'); throw new Error('Native chooser unavailable'); }
      const current = new URL(path, 'http://fixture').searchParams.get('path');
      return { path: current, parent: '/', directories: [{ name: '<user-folder>', path: '/work/child' }] };
    };
    bindFolderPicker({ api, input, button, picker, onSelect: path => selections.push(path) });
    await button.onclick();
    assert.deepEqual(calls, ['/directories?path=%2Fwork']); assert.equal(picker.hidden, false);
    assert.equal(button.attributes['aria-expanded'], 'true');
    assert.equal(button.attributes['aria-haspopup'], undefined);
    assert.equal(picker.children[2].children[0].textContent, '<user-folder>');
    await picker.children[2].children[0].onclick();
    await picker.children[3].lastChild.onclick();
    assert.equal(input.value, '/work/child'); assert.deepEqual(selections, ['/work/child']);
    assert.equal(picker.hidden, true);
  } finally {
    if (navigator) Object.defineProperty(globalThis, 'navigator', navigator); else delete globalThis.navigator;
    if (document === undefined) delete globalThis.document; else globalThis.document = document;
  }
});


test('web folder selection recovers from a failed listing and a rejected selection without changing the input', async () => {
  const previous = globalThis.document;
  globalThis.document = { createElement: () => new Element() };
  try {
    const input = new Element(), button = new Element(), picker = new Element();
    input.value = '/missing'; picker.id = 'remote-folders';
    let listings = 0, selections = 0;
    bindFolderPicker({ input, button, picker, api: async () => {
      if (++listings === 1) throw new Error('Network disconnected');
      return { path: '/home/Ảnh & thư mục', parent: '/home', directories: [] };
    }, onSelect: async () => { if (++selections === 1) throw new Error('Selection failed'); } });
    await button.onclick();
    assert.equal(input.value, '/missing'); assert.equal(picker.attributes['aria-busy'], undefined);
    assert.equal(picker.children.at(-1).textContent, 'Network disconnected');
    await picker.children[0].children[0].onclick();
    assert.equal(picker.children[1].textContent, '/home/Ảnh & thư mục');
    await picker.children[3].children[1].onclick();
    assert.equal(input.value, '/missing'); assert.equal(picker.hidden, false);
    await picker.children[3].children[1].onclick();
    assert.equal(input.value, '/home/Ảnh & thư mục'); assert.equal(picker.hidden, true);
  } finally { if (previous === undefined) delete globalThis.document; else globalThis.document = previous; }
});

test('closing the web folder browser during a request keeps it closed when the listing arrives', async () => {
  const previous = globalThis.document;
  globalThis.document = { createElement: () => new Element() };
  try {
    const input = new Element(), button = new Element(), picker = new Element(); let finish;
    bindFolderPicker({ input, button, picker, api: () => new Promise(resolve => { finish = resolve; }) });
    const opening = button.onclick();
    await picker.children[0].children[1].onclick();
    finish({ path: '/host', parent: '/', directories: [] }); await opening;
    assert.equal(picker.hidden, true); assert.equal(button.attributes['aria-expanded'], 'false');
    assert.equal(input.value, '');
  } finally { if (previous === undefined) delete globalThis.document; else globalThis.document = previous; }
});
