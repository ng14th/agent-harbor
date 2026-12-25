import { test } from 'node:test';
import assert from 'node:assert/strict';
import { composerAction, createComposerQueue } from '../apps/admin/src/components/prompt-queue.js';

test('the composer sends a new draft while busy, pauses empty processing, and resumes empty paused sessions', () => {
  const running = { supported: true, processing: true }, paused = { supported: true, paused: true, needsContinuation: true };
  assert.equal(composerAction({ state: running }), 'pause');
  assert.equal(composerAction({ state: running, text: 'next request' }), 'send');
  assert.equal(composerAction({ state: running, hasAttachments: true }), 'send');
  assert.equal(composerAction({ state: paused }), 'resume');
  assert.equal(composerAction({ state: paused, text: 'revised request' }), 'send');
  assert.equal(composerAction({ state: { ...paused, pausing: true } }), 'wait');
  assert.equal(composerAction({ state: { supported: false } }), 'send');
});

test('queue polling retains DOM text selection and applies deferred changes when selection ends', async t => {
  const previous = globalThis.document;
  const selection = { isCollapsed: true, anchorNode: {}, focusNode: {} };
  const element = () => ({ children: [], dataset: {}, classList: { add() {} }, setAttribute() {}, append(...nodes) { this.children.push(...nodes); }, replaceChildren() { this.children = []; } });
  globalThis.document = { createElement: element, getSelection: () => selection };
  const root = Object.assign(element(), { isConnected: true, ownerDocument: document, contains: () => true });
  let state = { supported: true, items: [{ id: 'one', text: 'Select this queued message', revision: 1, attachments: [] }] };
  const queue = createComposerQueue({ api: async () => structuredClone(state) });
  t.after(() => { queue.dispose(); if (previous === undefined) delete globalThis.document; else globalThis.document = previous; });
  queue.mount(root, '/session/prompts', 'session'); await new Promise(resolve => setImmediate(resolve));
  const original = [...root.children]; await queue.refresh(); assert.deepEqual(root.children, original);
  selection.isCollapsed = false; state = { ...state, items: [...state.items, { id: 'two', text: 'Later request', revision: 1, attachments: [] }] };
  await queue.refresh(); assert.equal(queue.state.items.length, 2); assert.deepEqual(root.children, original);
  selection.isCollapsed = true; await queue.refresh(); assert.notEqual(root.children.at(-1), original.at(-1)); assert.equal(root.children.at(-1).children.length, 1);
  assert.match(root.children[0].textContent, /\(2\)/); root.children[0].onclick(); assert.equal(root.children.at(-1).children.length, 2);
  assert.deepEqual(queue.captureState().expanded, [['session', true]]);
});

test('terminal processing controls can stay below Direct interaction while queued messages render above it', async t => {
  const previous = globalThis.document;
  const element = () => ({ children: [], dataset: {}, classList: { add() {} }, setAttribute() {}, append(...nodes) { this.children.push(...nodes); }, replaceChildren() { this.children = []; } });
  globalThis.document = { createElement: element };
  const root = Object.assign(element(), { isConnected: true }), controls = element();
  const queue = createComposerQueue({ controlsRoot: controls, api: async () => ({ supported: true, processing: true, items: [{ id: 'one', text: 'First queued message', revision: 1, attachments: [] }] }) });
  t.after(() => { queue.dispose(); if (previous === undefined) delete globalThis.document; else globalThis.document = previous; });
  queue.mount(root, '/sessions/one/prompts', 'one'); await new Promise(resolve => setImmediate(resolve));
  assert.equal(controls.children[0].className, 'composer-queue-controls');
  assert.equal(root.children[0].className, 'composer-queue-heading composer-queue-toggle'); assert.equal(root.children.at(-1).children.length, 1);
});

test('running prompts offer cancellation, completed prompts hide controls, and paused work can still resume', async t => {
  const previous = globalThis.document;
  const element = () => ({ children: [], dataset: {}, classList: { add() {} }, setAttribute() {}, append(...nodes) { this.children.push(...nodes); }, replaceChildren() { this.children = []; } });
  globalThis.document = { createElement: element };
  const root = Object.assign(element(), { isConnected: true });
  const last = { id: 'finished', text: 'completed request' };
  let state = { supported: true, processing: true, active: last, last, items: [] };
  const queue = createComposerQueue({ api: async () => state });
  t.after(() => { queue.dispose(); if (previous === undefined) delete globalThis.document; else globalThis.document = previous; });
  queue.mount(root, '/sessions/one/prompts', 'one');
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(root.children[0].children[0].dataset.state, 'processing');
  assert.equal(root.children[0].children[0].textContent, 'Processing…');
  assert.equal(root.children[0].children[1].children.length, 1);
  state = { ...state, pausing: true };
  await queue.refresh();
  assert.equal(root.children[0].children[0].dataset.state, 'pausing');
  assert.equal(root.children[0].children[1].children.length, 0);
  state = { ...state, pausing: false };
  for (const paused of [false, true]) {
    state = { ...state, processing: false, active: null, paused, needsContinuation: false };
    await queue.refresh();
    assert.equal(root.children.length, 0);
    assert.equal(composerAction({ state }), 'send');
  }
  state = { ...state, needsContinuation: true };
  await queue.refresh();
  const bar = root.children.find(node => node.className === 'composer-queue-controls');
  assert.equal(bar.children[0].dataset.state, 'paused');
  assert.equal(bar.children[0].textContent, 'Paused');
  assert.equal(bar.children[1].className, 'composer-queue-current-actions');
  assert.deepEqual(bar.children[1].children.map(button => button.children[0].textContent), ['Edit request', 'Cancel request']);
  assert.equal(composerAction({ state }), 'resume');
  state = { ...state, needsContinuation: false, items: [{ id: 'next', text: 'next request', attachments: [] }] };
  await queue.refresh();
  assert.ok(root.children.some(node => node.className === 'composer-queue-list'));
  assert.equal(composerAction({ state }), 'resume');
});

test('queue rerenders retain the team mount class and ignore a late response from another session', async () => {
  const savedDocument = globalThis.document;
  globalThis.document = { createElement: () => ({ dataset: {}, setAttribute() {}, append() {} }) };
  const root = { isConnected: true, className: 'team-prompt-queue', replaceChildren() {}, append() {} };
  root.classList = { add: name => { if (!root.className.split(' ').includes(name)) root.className += ' ' + name; } };
  let resolveFirst;
  const queue = createComposerQueue({ api: path => path === '/first' ? new Promise(resolve => { resolveFirst = resolve; }) : Promise.resolve({ supported: true, paused: true, items: [] }) });
  try {
    queue.mount(root, '/first', 'first');
    queue.mount(root, '/second', 'second');
    await new Promise(resolve => setImmediate(resolve));
    resolveFirst({ supported: true, processing: true, items: [] });
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(queue.state.paused, true);
    assert.equal(queue.state.processing, undefined);
    assert.equal(root.className, 'team-prompt-queue composer-queue');
    queue.mount(root, '/second', 'second');
    assert.equal(queue.state.paused, true);
    assert.equal(root.hidden, false);
  } finally { queue.dispose(); if (savedDocument === undefined) delete globalThis.document; else globalThis.document = savedDocument; }
});

test('Apply marks a current replacement and paused rows allow Steer and a visible Cancel action', async t => {
  const previous = globalThis.document;
  const element = () => ({ children: [], dataset: {}, classList: { add() {} }, setAttribute() {}, append(...nodes) { this.children.push(...nodes); }, replaceChildren() { this.children = []; } });
  globalThis.document = { createElement: element };
  const root = Object.assign(element(), { isConnected: true }), requests = [];
  const paused = { supported: true, paused: true, canSteer: true, needsContinuation: true, items: [{ id: 'queued', revision: 1, text: 'waiting', attachments: [] }] };
  const queue = createComposerQueue({ api: async (path, options) => {
    if (options?.method === 'POST') {
      const body = JSON.parse(options.body); requests.push({ path, body });
      return body.action === 'edit-current' ? { ...paused, restore: { text: 'original' } } : paused;
    }
    return paused;
  } });
  t.after(() => { queue.dispose(); if (previous === undefined) delete globalThis.document; else globalThis.document = previous; });
  queue.mount(root, '/session/prompts', 'session');
  await new Promise(resolve => setImmediate(resolve));
  const row = root.children.find(node => node.className === 'composer-queue-list').children[0];
  const actions = row.children.find(node => node.className === 'composer-queue-actions');
  assert.equal(actions.children[0].disabled, false);
  assert.equal(actions.children[2].children[0].textContent, 'Cancel');
  await queue.control('edit-current');
  await queue.submit({ text: 'revised', prompt: 'revised', attachments: [] });
  assert.equal(requests.at(-1).body.replaceCurrent, true);
  assert.equal(requests.at(-1).body.resume, true);
  await queue.control('cancel');
  assert.equal(requests.at(-1).body.action, 'cancel');
});

for (const action of ['pause', 'resume', 'submit']) test(`a late queue poll cannot overwrite ${action}`, async t => {
  const previous = globalThis.document;
  globalThis.document = { createElement: () => ({ dataset: {}, setAttribute() {}, append() {} }) };
  const root = { isConnected: true, replaceChildren() {}, append() {}, classList: { add() {} } };
  const initial = { supported: true, paused: action === 'resume', items: [] };
  let finishPoll, polling = false;
  const queue = createComposerQueue({ api: (_path, options) => {
    if (options?.method === 'POST') return Promise.resolve({ ...initial, paused: action === 'pause', processing: action !== 'pause' });
    if (polling) return new Promise(resolve => { finishPoll = resolve; });
    return Promise.resolve(initial);
  } });
  t.after(() => { queue.dispose(); if (previous === undefined) delete globalThis.document; else globalThis.document = previous; });
  queue.mount(root, '/session/prompts', 'session');
  await new Promise(resolve => setImmediate(resolve));
  polling = true;
  const poll = queue.refresh();
  if (action === 'submit') await queue.submit({ text: 'next request', prompt: 'next request', attachments: [] });
  else await queue.control(action);
  const state = queue.state;
  finishPoll(initial); await poll;
  assert.equal(queue.state, state);
  assert.equal(queue.state.paused, action === 'pause');
  assert.equal(queue.busy, false);
});

for (const provider of ['codex', 'claude', 'gemini']) test(`${provider} can use terminal input when the server lacks prompt routes`, async t => {
  const previous = globalThis.document;
  globalThis.document = { createElement: () => ({ dataset: {}, setAttribute() {}, append() {} }) };
  const root = { isConnected: true, replaceChildren() {}, append() {}, classList: { add() {} } };
  const queue = createComposerQueue({ api: async () => { throw Object.assign(new Error('API endpoint not found.'), { status: 404, code: 'API_NOT_FOUND' }); } });
  t.after(() => { queue.dispose(); if (previous === undefined) delete globalThis.document; else globalThis.document = previous; });
  queue.mount(root, `/sessions/${provider}/prompts`, provider);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(queue.checking, false);
  assert.equal(queue.supported, false);
});

for (const status of [401, 404, 500]) test(`HTTP ${status} errors never silently bypass the prompt queue`, async t => {
  const previous = globalThis.document;
  globalThis.document = {};
  let message;
  const queue = createComposerQueue({ api: async () => { throw Object.assign(new Error('Request failed'), { status }); }, onError: value => { message = value; } });
  t.after(() => { queue.dispose(); if (previous === undefined) delete globalThis.document; else globalThis.document = previous; });
  queue.mount({ isConnected: false }, '/sessions/session/prompts', 'session');
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(queue.checking, true);
  assert.equal(queue.state, null);
  assert.equal(message, 'Request failed');
});


test('deleting a queue scope drops its edit memory and ignores an outstanding poll without clearing another session', async () => {
  let respond;
  const root = { isConnected: true, classList: { add() {} }, replaceChildren() {}, append() {} };
  const queue = createComposerQueue({ api: () => new Promise(resolve => { respond = resolve; }), initialState: { edits: [['deleted', { id: 'draft' }], ['kept', { id: 'other' }]] } });
  try {
    queue.mount(root, '/deleted/prompts', 'deleted');
    queue.forget('deleted');
    respond({ supported: true, processing: true, items: [] });
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(queue.state, null); assert.deepEqual(queue.captureState().edits, [['kept', { id: 'other' }]]);
  } finally { queue.dispose(); }
});


test('reopened waiting sessions offer Resume for retained requests while a new draft still sends', () => {
  const state = { supported: true, waiting: true, paused: false, items: [{ id: 'held' }] };
  assert.equal(composerAction({ state }), 'resume'); assert.equal(composerAction({ state, text: 'next request' }), 'send');
  assert.equal(composerAction({ state: { ...state, items: [] } }), 'send');
});

test('reconnected queue polls clear a stale network error without hiding an action error', async () => {
  const previous = globalThis.document;
  globalThis.document = { createElement: () => ({ dataset: {}, setAttribute() {}, append() {} }) };
  let offline = true;
  const errors = [], root = { isConnected: true, replaceChildren() {}, append() {}, classList: { add() {} } };
  const queue = createComposerQueue({ onError: message => errors.push(message), api: async (path, options) => {
    if (options?.method) throw new Error('Action denied');
    if (offline) throw Object.assign(new TypeError('Network unavailable'), { code: 'NETWORK_ERROR' });
    return { supported: true, items: [] };
  } });
  try {
    queue.mount(root, '/team/prompts', 'team'); await new Promise(resolve => setImmediate(resolve));
    assert.equal(errors.at(-1), 'Network unavailable');
    offline = false; await queue.refresh(); assert.equal(errors.at(-1), '');
    await queue.control('resume'); assert.equal(errors.at(-1), 'Action denied');
    await queue.refresh(); assert.equal(errors.at(-1), 'Action denied');
  } finally { queue.dispose(); if (previous === undefined) delete globalThis.document; else globalThis.document = previous; }
});


test('remote HTTP prompt retries keep a valid id without randomUUID', async t => {
  const uuid = Object.getOwnPropertyDescriptor(globalThis.crypto, 'randomUUID');
  Object.defineProperty(globalThis.crypto, 'randomUUID', { configurable: true, value: undefined });
  const requests = [], state = { supported: true, items: [] };
  const queue = createComposerQueue({ api: async (_path, options) => {
    if (options?.method === 'POST') { requests.push(JSON.parse(options.body)); if (requests.length === 1) throw new Error('Connection lost'); }
    return state;
  } });
  t.after(() => { queue.dispose(); if (uuid) Object.defineProperty(globalThis.crypto, 'randomUUID', uuid); else delete globalThis.crypto.randomUUID; });
  queue.mount({ isConnected: false }, '/prompts', 'remote');
  await new Promise(resolve => setImmediate(resolve));
  const prompt = { text: 'Windows paste', prompt: 'Windows paste', attachments: [] };
  await assert.rejects(queue.submit(prompt), /Connection lost/);
  await queue.submit(prompt);
  assert.match(requests[0].id, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.equal(requests[0].id, requests[1].id);
});

test('team cancellation blocks composer actions until the targeted turn acknowledges', () => {
  const state={supported:true,processing:true,canceling:true,active:{id:'current'},items:[]};
  assert.equal(composerAction({state}),'canceling');
  assert.equal(composerAction({state,text:'draft'}),'canceling');
  assert.equal(composerAction({state:{supported:true,waiting:true,items:[]}}),'send');
});

test('Team current cancel moves to the matched header, captures item ID and keeps queue and Terminal behaviors', async t => {
  const previous = globalThis.document;
  const element = () => ({ children: [], dataset: {}, classList: { add() {} }, setAttribute() {}, append(...nodes) { this.children.push(...nodes); }, replaceChildren() { this.children = []; } });
  globalThis.document = { createElement: element };
  const root=Object.assign(element(),{isConnected:true}), requests=[];
  let header=Object.assign(element(),{isConnected:true}), activeSlot=true;
  let state={supported:true,cancelSupported:true,processing:true,canSteer:true,active:{id:'item-1',continuationOf:'logical-request'},items:[{id:'waiting',revision:1,text:'queued',attachments:[]}]};
  const queue=createComposerQueue({teamRequestControls:(_scope,s)=>activeSlot&&s.processing&&!s.paused&&!s.pausing&&s.active?header:null,api:async(path,options)=>{
    if(options?.method==='POST'){requests.push(JSON.parse(options.body));return {...state,canceling:true};}
    return structuredClone(state);
  }});
  t.after(()=>{queue.dispose();if(previous===undefined)delete globalThis.document;else globalThis.document=previous;});
  queue.mount(root,'/team-runs/team/prompts','team');await new Promise(resolve=>setImmediate(resolve));
  assert.equal(root.children.some(node=>node.className==='composer-queue-controls'),false);
  assert.equal(header.hidden,false);assert.match(header.children[0].className,/is-cancel/);
  assert.ok(root.children.some(node=>node.className==='composer-queue-list'));
  const oldButton=header.children[0];
  const oldHeader=header;header=Object.assign(element(),{isConnected:true});await queue.refresh();
  assert.equal(oldHeader.hidden,true);assert.equal(header.children.length,1);
  // A detached control can't accidentally target a successor.
  state={...state,active:{id:'item-2'}};await queue.refresh();
  await oldButton.onclick();assert.equal(requests[0].expectedId,'item-1');
  assert.equal(header.children[0].disabled,true);
  assert.equal(header.children[0].children[0].textContent,'Cancelling request…');
  state={...state,paused:true,processing:false,canceling:false};await queue.refresh();
  assert.equal(header.hidden,true);assert.ok(root.children.some(node=>node.className==='composer-queue-controls'));
  activeSlot=false;state={...state,paused:false,processing:true};await queue.refresh();
  assert.ok(root.children.some(node=>node.className==='composer-queue-controls'),'legacy/missing-card fallback remains available');
});
