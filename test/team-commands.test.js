import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bindTeamCommands } from '../apps/admin/src/features/teams/team-commands.js';
import { bindTeamCommands as bindSharedCommands } from '../common/team-command-input.js';
import { setLanguage } from '../apps/admin/src/app/i18n.js';

function fixture(value = '/', employee = false) {
  const button = {}, menus = [], submissions = [];
  const menu = { attrs: {}, hidden: true, setAttribute(key, value) { this.attrs[key] = value; }, querySelector: () => button };
  const doc = { createElement: () => menu };
  const input = new EventTarget();
  Object.assign(input, {
    id: 'team-input', value, attrs: {}, ownerDocument: doc, form: { prepend: node => menus.push(node), requestSubmit: () => submissions.push(input.value) },
    setAttribute(key, value) { this.attrs[key] = value; }, removeAttribute(key) { delete this.attrs[key]; },
    focus() { doc.activeElement = this; this.onfocus?.(); },
    setSelectionRange(start, end) { this.selectionStart = start; this.selectionEnd = end; },
  });
  doc.activeElement = input;
  const binding = employee ? bindSharedCommands(input,{showExact:true}) : bindTeamCommands(input);
  const key = (key, extra = {}) => {
    const event = { key, ...extra, preventDefault() { this.prevented = true; }, stopPropagation() { this.stopped = true; } };
    return { handled: binding.keydown(event), event };
  };
  return { input, menu, button, doc, menus, submissions, binding, key };
}

test('slash suggestions filter command prefixes and ignore full commands, unknown commands and ordinary text', () => {
  for (const [value, visible] of [['/', true], ['/s', true], ['/STA', true], ['/status', false], ['/unknown', false], ['Read /source', false], ['/s\n', false], ['', false]]) {
    const app = fixture(value);
    assert.equal(app.menu.hidden, !visible, value);
    assert.equal(app.input.attrs['aria-expanded'], String(visible));
    assert.equal(app.input.attrs['aria-activedescendant'], visible ? 'team-input-commands-status' : undefined);
  }
});

test('Enter and Tab complete the suggestion without submitting; the next Enter follows normal submission', () => {
  for (const key of ['Enter', 'Tab']) {
    const app = fixture('/s'); let changes = 0;
    app.input.addEventListener('input', () => { changes++; app.binding.update(); });
    const event = app.key(key);
    assert.equal(event.handled, true); assert.equal(event.event.prevented, true); assert.equal(event.event.stopped, true);
    assert.equal(app.input.value, '/status'); assert.equal(app.menu.hidden, true); assert.equal(changes, 1);
    assert.equal(app.input.selectionStart, 7); assert.equal(app.input.selectionEnd, 7);
    assert.equal(app.key('Enter').handled, false); assert.deepEqual(app.submissions, []);
  }
});

test('Escape stays dismissed across live rerenders until the draft changes', () => {
  const app = fixture('/');
  assert.equal(app.key('Escape').handled, true); assert.equal(app.menu.hidden, true);
  assert.equal(bindTeamCommands(app.input), app.binding);
  assert.equal(app.menu.hidden, true); assert.equal(app.menus.length, 1);
  app.input.value = '/s'; app.binding.update(); assert.equal(app.menu.hidden, false);
});

test('IME composition and Shift+Enter keep the draft unchanged and arrow keys retain menu selection', () => {
  const app = fixture('/');
  assert.equal(app.key('Enter', { isComposing: true }).handled, false);
  assert.equal(app.key('Enter', { isComposing: false, keyCode: 229 }).handled, false);
  assert.equal(fixture('/', true).key('Enter', { keyCode: 229 }).handled, false);
  assert.equal(app.key('Enter', { shiftKey: true }).handled, false); assert.equal(app.input.value, '/');
  for (const key of ['ArrowUp', 'ArrowDown']) assert.equal(app.key(key).handled, true);
  assert.equal(app.input.value, '/'); assert.equal(app.menu.hidden, false);
});

test('pointer selection keeps focus in the composer and blur hides suggestions until focused again', () => {
  const app = fixture('/'), event = { preventDefault() { this.prevented = true; } };
  app.menu.onpointerdown(event); assert.equal(event.prevented, true);
  app.doc.activeElement = null; app.input.onblur(); assert.equal(app.menu.hidden, true);
  app.input.focus(); assert.equal(app.menu.hidden, false);
  app.button.onclick(event); assert.deepEqual(app.submissions, ['/status']); assert.equal(app.input.value, '/status'); assert.equal(app.doc.activeElement, app.input);
  assert.equal(app.menu.hidden, true);
});

test('touch release executes /status exactly once, keeping focus; the following synthetic click is ignored', () => {
  const app = fixture('/st'); let changes = 0;
  app.input.addEventListener('input', () => { changes++; app.binding.update(); });
  const event = { pointerType: 'touch', isPrimary: true, preventDefault() { this.prevented = true; } };
  app.menu.onpointerdown(event);
  app.button.onpointerup(event); app.button.onclick(event);
  assert.equal(event.prevented, true);
  assert.equal(app.input.value, '/status'); assert.equal(app.input.selectionStart, 7);
  assert.equal(app.doc.activeElement, app.input); assert.equal(app.menu.hidden, true);
  assert.equal(changes, 1); assert.deepEqual(app.submissions, ['/status']);
});

test('desktop mouse release waits for click and ignores secondary touch pointers', () => {
  const app = fixture('/st');
  const event = { pointerType: 'mouse', isPrimary: true, preventDefault() {} };
  app.button.onpointerup(event); app.button.onpointerup({ ...event, pointerType: 'touch', isPrimary: false });
  assert.deepEqual(app.submissions, []); assert.equal(app.input.value, '/st');
  app.button.onclick(event); assert.deepEqual(app.submissions, ['/status']);
});

test('suggestion descriptions use the selected UI language', () => {
  setLanguage('en'); assert.match(fixture().menu.innerHTML, /Check current progress without queueing/);
  setLanguage('vi'); assert.match(fixture().menu.innerHTML, /Xem tiến độ hiện tại, không thêm vào hàng đợi/);
  setLanguage('en');
});

test('Employee shows the helper for the full command; partial Tab completes and exact Enter submits normally',()=>{
 const app=fixture('/st',true);
 app.input.addEventListener('input',()=>app.binding.update());
 assert.equal(app.menu.hidden,false);
 assert.equal(app.key('Tab').handled,true);assert.equal(app.input.value,'/status');
 assert.equal(app.menu.hidden,false);
 assert.equal(app.key('Enter').handled,false);assert.equal(app.menu.hidden,true);
 app.input.value='/';app.binding.update();
 const event={pointerType:'touch',isPrimary:true,preventDefault(){}};
 app.button.onpointerup(event);app.button.onclick(event);
 assert.deepEqual(app.submissions,['/status']);
 assert.equal(app.menu.hidden,true);
});
