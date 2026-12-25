import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { notificationDestination, resolveNotificationDestination } from '../apps/admin/src/app/completion-push.js';

const origin = 'https://agent-harbor.example';
const source = readFileSync(new URL('../apps/admin/public/harbor-push.js', import.meta.url), 'utf8');

function fixture(windows = []) {
  const handlers = new Map(), opened = [], shown = [];
  const clients = {
    claim() {},
    matchAll: async () => windows,
    openWindow: async url => { opened.push(url); },
  };
  vm.runInNewContext(source, { URL, self: { location: { origin }, clients,
    addEventListener(type, handler) { handlers.set(type, handler); },
    registration: { async showNotification(title, options) { shown.push({ title, options }); } },
  } });
  function fire(type, event) {
    let pending;
    handlers.get(type)({ ...event, waitUntil: promise => { pending = promise; } });
    return pending;
  }
  return { fire, opened, shown };
}

test('click URL round-trips to the requested terminal, agent or team without trusting payload URLs', async () => {
  for (const kind of ['terminal', 'agent', 'team']) {
    const { fire, opened } = fixture();
    const data = { id: 'a/b & c', kind, serverId: 'local', url: 'https://other.example/capture' };
    let closed = false;
    await fire('notificationclick', { notification: { data, close() { closed = true; } } });
    assert.equal(closed, true);
    assert.equal(new URL(opened[0]).origin, origin);
    assert.deepEqual(notificationDestination(opened[0]), { id: data.id, kind, serverId: data.serverId });
  }
});

test('click navigates and focuses an existing app window without hijacking external or preview tabs', async () => {
  const navigated = [];
  let focused = 0;
  const ignored = url => ({ url, navigate() { assert.fail('unrelated tab was navigated'); } });
  const { fire, opened } = fixture([
    ignored('https://foreign.example/'), ignored(origin + '/preview/test'),
    { url: origin + '/', async navigate(url) { navigated.push(url); return { async focus() { focused++; } }; } },
  ]);
  await fire('notificationclick', { notification: { data: { id: 'id', kind: 'team', serverId: 'local' }, close() {} } });
  assert.equal(focused, 1);
  assert.deepEqual(opened, []);
  assert.deepEqual(notificationDestination(navigated[0]), { id: 'id', kind: 'team', serverId: 'local' });
});

test('invalid notification data and URLs do not open windows', async () => {
  const { fire, opened } = fixture();
  await fire('notificationclick', { notification: { close() {}, data: { id: '\n', kind: 'agent', serverId: 'local' } } });
  assert.deepEqual(opened, []);
  assert.equal(notificationDestination(origin + '/preview/?harborSession=x&harborKind=team&harborServer=local'), null);
});

test('an update notification opens the app root and ignores supplied external URLs', async () => {
  const { fire, opened } = fixture();
  await fire('notificationclick', { notification: { data: { kind: 'update', url: 'https://external.example/' }, close() {} } });
  assert.deepEqual(opened, [origin + '/']);
});

test('a browser without notification support shows a bell with Home Screen guidance', async () => {
  const messages = [], headers = new Map();
  const button = { setAttribute(name, value) { headers.set(name, value); } };
  const context = vm.createContext({
    ui: value => value, isSecureContext: true,
    document: { createElement: () => button },
    navigator: { serviceWorker: {} },
    api: () => assert.fail('unsupported browser contacted the push API'),
    toast: message => messages.push(message),
  });
  const client = readFileSync(new URL('../apps/admin/src/app/completion-push.js', import.meta.url), 'utf8')
    .replace(/^import .*\n/, '').replace(/^export /gm, '');
  vm.runInContext(client + '\ncreateCompletionPushToggle(api, toast, { settingsMenu: false });', context);
  assert.equal(Boolean(button.hidden), false);
  assert.equal(headers.get('aria-pressed'), 'false');
  assert.match(button.title, /Màn hình chính/);
  await button.onclick();
  assert.equal(messages.length, 1);
  assert.match(messages[0], /iPhone.*Màn hình chính/);
});

test('local notifications require opt-in, skip backlog, deduplicate and stop polling when disabled', async () => {
  let checks = 0, requests = 0, tick;
  const notices = [], saved = new Map(), headers = new Map(), messages = [];
  const button = { setAttribute(name, value) { headers.set(name, value); } };
  const event = tag => ({ tag, kind: 'agent', id: 'tm-1', serverId: 'local', title: 'Agent Harbor', body: 'Done', prompt: 'private' });
  let events = [event('before')];
  const context = vm.createContext({
    ui: value => value, getLanguage: () => 'vi', isSecureContext: true, AbortController,
    document: { createElement: () => button },
    Notification: { permission: 'default', requestPermission: async function () { requests++; this.permission = 'granted'; return 'granted'; } },
    localStorage: { getItem: key => saved.get(key), setItem: (key, value) => saved.set(key, value) },
    navigator: { serviceWorker: {
      register: async path => { assert.equal(path, '/harbor-push.js'); },
      ready: Promise.resolve({ showNotification: async (title, options) => { notices.push({ title, options }); } }),
    } },
    setInterval: handler => { tick = handler; return 1; }, clearInterval: () => { tick = undefined; },
    addEventListener() {},
    api: async path => { assert.equal(path, '/notifications/completions?language=vi'); checks++; return { events }; },
    toast: message => messages.push(message),
  });
  const client = readFileSync(new URL('../apps/admin/src/app/completion-push.js', import.meta.url), 'utf8')
    .replace(/^import .*\n/, '').replace(/^export /gm, '');
  vm.runInContext(client + '\ncreateCompletionPushToggle(api, toast, { settingsMenu: false });', context);
  assert.equal(checks, 0);
  assert.equal(requests, 0);
  await button.onclick();
  assert.equal(requests, 1);
  assert.equal(checks, 1);
  assert.equal(headers.get('aria-pressed'), 'true');
  assert.deepEqual(notices, []);
  events = [event('before'), event('new'), event('new')];
  await tick();
  await tick();
  assert.equal(notices.length, 1);
  assert.equal(notices[0].options.tag, 'new');
  assert.equal(notices[0].options.icon, '/icons/agent-harbor-192.png');
  assert.equal(notices[0].options.data.prompt, undefined);
  await button.onclick();
  assert.equal(headers.get('aria-pressed'), 'false');
  assert.equal(tick, undefined);
});

test('Web Push only retains the opaque handle and resolves it through the authenticated API after click', async () => {
  const { fire, shown, opened } = fixture();
  const handle = 'A'.repeat(32);
  await fire('push', { data: { json: () => ({ handle, title: 'Agent Harbor', body: 'Work completed', tag: 'test',
    id: 'private-session', kind: 'team', url: 'https://external.example/' }) } });
  assert.equal(shown.length, 1);
  assert.equal(shown[0].options.body, 'Work completed');
  assert.equal(shown[0].options.icon, '/icons/agent-harbor-192.png');
  assert.deepEqual(Object.keys(shown[0].options.data), ['handle']);
  await fire('notificationclick', { notification: { data: shown[0].options.data, close() {} } });
  assert.deepEqual(opened, [origin + '/?harborNotice=' + handle]);
  const requested = [];
  assert.deepEqual(await resolveNotificationDestination(opened[0], async path => {
    requested.push(path);
    return { kind: 'team', id: 'actual-session', serverId: 'local' };
  }), { kind: 'team', id: 'actual-session', serverId: 'local' });
  assert.deepEqual(requested, ['/push/target/' + handle]);
  assert.equal(await resolveNotificationDestination(origin + '/?harborNotice=invalid', async () => assert.fail('invalid handle requested')), null);
  await fire('push', { data: { json: () => ({ handle: 'invalid', kind: 'terminal', id: 'raw', serverId: 'local' }) } });
  assert.equal(shown.length, 1);
});

test('supported browser subscribes and unsubscribes through the owner API, without polling', async () => {
  let unsubscribed = 0, ticks = 0, requests = 0;
  const headers = new Map(), saved = new Map(), calls = [];
  const button = { setAttribute(name, value) { headers.set(name, value); } };
  const subscription = { endpoint: 'https://push.example/sub', toJSON: () => ({ endpoint: 'https://push.example/sub' }), unsubscribe: async () => { unsubscribed++; return true; } };
  let current = null;
  const worker = { active: { scriptURL: origin + '/harbor-push.js' }, pushManager: {
    getSubscription: async () => current,
    subscribe: async options => { assert.equal(options.userVisibleOnly, true); assert.equal(options.applicationServerKey.length, 65); return current = subscription; },
  } };
  const context = vm.createContext({
    ui: value => value, getLanguage: () => 'vi', isSecureContext: true, AbortController, AbortSignal, URL, atob, Uint8Array,
    document: { createElement: () => button }, PushManager: {},
    Notification: { permission: 'default', requestPermission: async function () { requests++; this.permission = 'granted'; return 'granted'; } },
    localStorage: { getItem: key => saved.get(key), setItem: (key, value) => saved.set(key, value) },
    navigator: { serviceWorker: { register: async () => {}, getRegistration: async () => worker, ready: Promise.resolve(worker) } },
    setInterval: () => { ticks++; }, clearInterval() {}, addEventListener() {},
    api: async (path, options) => { calls.push([path, options?.method, options?.body && JSON.parse(options.body)]); return { publicKey: 'A'.repeat(87) }; },
    toast() {},
  });
  const client = readFileSync(new URL('../apps/admin/src/app/completion-push.js', import.meta.url), 'utf8')
    .replace(/^import .*\n/, '').replace(/^export /gm, '');
  vm.runInContext(client + '\ncreateCompletionPushToggle(api, toast, { settingsMenu: false });', context);
  assert.deepEqual(calls, []);
  await button.onclick();
  assert.equal(requests, 1);
  assert.equal(ticks, 0);
  assert.equal(headers.get('aria-pressed'), 'true');
  assert.equal(button.title, 'Thông báo nền đang bật');
  assert.deepEqual(calls, [
    ['/push/key', undefined, undefined],
    ['/push/subscriptions', 'POST', { subscription: { endpoint: subscription.endpoint }, language: 'vi' }],
  ]);
  await button.onclick();
  assert.equal(unsubscribed, 1);
  assert.deepEqual(calls[2], ['/push/subscriptions', 'DELETE', { endpoint: subscription.endpoint }]);
  assert.equal(headers.get('aria-pressed'), 'false');
});

test('recoverable Web Push failure leaves explicitly opted-in local notifications available', async () => {
  const headers = new Map(), calls = [], saved = new Map();
  const button = { setAttribute(name, value) { headers.set(name, value); } };
  const worker = { showNotification() {} };
  const context = vm.createContext({
    ui: value => value, getLanguage: () => 'en', isSecureContext: true, AbortController, PushManager: {},
    document: { createElement: () => button },
    Notification: { permission: 'granted', requestPermission: async () => 'granted' },
    localStorage: { getItem: key => saved.get(key), setItem: (key, value) => saved.set(key, value) },
    navigator: { serviceWorker: { register: async () => {}, ready: Promise.resolve(worker) } },
    setInterval() {}, clearInterval() {}, addEventListener() {},
    api: async path => { calls.push(path); if (path === '/push/key') throw new Error('temporary outage'); return { events: [] }; },
    toast() {},
  });
  const client = readFileSync(new URL('../apps/admin/src/app/completion-push.js', import.meta.url), 'utf8')
    .replace(/^import .*\n/, '').replace(/^export /gm, '');
  vm.runInContext(client + '\ncreateCompletionPushToggle(api, toast, { settingsMenu: false });', context);
  await button.onclick();
  assert.deepEqual(calls, ['/push/key', '/notifications/completions?language=en']);
  assert.equal(headers.get('aria-pressed'), 'true');
  assert.equal(button.title, 'Thông báo đang bật (cần giữ tab mở)');
});

for (const scenario of ['restore', 'server unavailable', 'subscription missing', 'permission revoked']) test(`saved Web Push preference on reload: ${scenario}`, async () => {
  const headers = new Map(), calls = [];
  const setting = 'harbor-completion-notifications';
  const saved = new Map([[setting, 'push']]);
  let permissions = 0, subscribed = 0, unsubscribed = 0, ticks = 0, registrations = 0;
  const button = { isConnected: true, setAttribute(name, value) { headers.set(name, value); } };
  const subscription = {
    toJSON: () => ({ endpoint: 'https://push.example/existing' }),
    unsubscribe: async () => { unsubscribed++; return true; },
  };
  const worker = { active: { scriptURL: origin + '/harbor-push.js' }, showNotification() {}, pushManager: {
    getSubscription: async () => scenario === 'subscription missing' ? null : subscription,
    subscribe: async () => { subscribed++; return subscription; },
  } };
  const context = vm.createContext({
    ui: value => value, getLanguage: () => 'vi', isSecureContext: true, AbortController, AbortSignal, URL,
    document: { createElement: () => button }, PushManager: {},
    Notification: { permission: scenario === 'permission revoked' ? 'denied' : 'granted', requestPermission: async () => { permissions++; return 'granted'; } },
    localStorage: { getItem: key => saved.get(key), setItem: (key, value) => saved.set(key, value) },
    navigator: { serviceWorker: { register: async () => { registrations++; }, getRegistration: async () => worker, ready: Promise.resolve(worker) } },
    setInterval: () => { ticks++; return 1; }, clearInterval() {}, addEventListener() {},
    api: async (path, options) => {
      calls.push([path, options?.method, options?.body && JSON.parse(options.body)]);
      if (scenario === 'server unavailable' && path === '/push/subscriptions') throw new Error('temporary outage');
      return { events: [] };
    },
    toast() {},
  });
  const client = readFileSync(new URL('../apps/admin/src/app/completion-push.js', import.meta.url), 'utf8')
    .replace(/^import .*\n/, '').replace(/^export /gm, '');
  vm.runInContext(client + '\ncreateCompletionPushToggle(api, toast, { settingsMenu: false });', context);
  await new Promise(setImmediate);
  assert.equal(permissions, 0);
  assert.equal(subscribed, 0);
  assert.equal(unsubscribed, 0);
  if (scenario === 'permission revoked') {
    assert.equal(saved.get(setting), 'off');
    assert.equal(headers.get('aria-pressed'), 'false');
    assert.equal(ticks, 0);
    assert.deepEqual(calls, []);
  } else {
    const expected = scenario === 'subscription missing' ? [] : [
      ['/push/subscriptions', 'POST', { subscription: { endpoint: 'https://push.example/existing' }, language: 'vi' }],
    ];
    const local = scenario !== 'restore';
    if (local) expected.push(['/notifications/completions?language=vi', undefined, undefined]);
    assert.deepEqual(calls, expected);
    assert.equal(saved.get(setting), local ? 'local' : 'push');
    assert.equal(ticks, local ? 1 : 0);
    assert.equal(button.title, local ? 'Thông báo đang bật (cần giữ tab mở)' : 'Thông báo nền đang bật');
    if (!local) assert.ok(registrations > 0, 'reload checks the service worker for updated notification assets');
  }
  assert.equal(Boolean(button.disabled), false);
});

test('explicit test push shows only valid test payloads and opens app root, not a counterfeit session', async () => {
  const { fire, shown, opened } = fixture();
  const valid = { kind: 'test', title: 'Agent Harbor', body: 'Test notification', tag: 'harbor-test' };
  for (const invalid of [{ ...valid, tag: 'bad' }, { ...valid, handle: 'A'.repeat(32) }, { ...valid, title: 'fake' }, { ...valid, body: '' }]) {
    await fire('push', { data: { json: () => invalid } });
  }
  assert.equal(shown.length, 0);
  await fire('push', { data: { json: () => valid } });
  assert.equal(shown.length, 1);
  assert.equal(shown[0].options.data.kind, 'test');
  await fire('notificationclick', { notification: { data: shown[0].options.data, close() {} } });
  assert.deepEqual(opened, [origin + '/']);
});

test('test control gates opt-in and distinguishes a local browser display request from provider acceptance', async () => {
  const saved = new Map([['harbor-completion-notifications', 'local']]), shown = [], messages = [], calls = [];
  const worker = { showNotification: async (...args) => shown.push(args) };
  const button = { setAttribute() {} };
  const context = vm.createContext({
    getLanguage: () => 'en', ui: value => value, isSecureContext: true, document: { createElement: () => button },
    Notification: { permission: 'granted' }, localStorage: { getItem: k => saved.get(k), setItem: (k,v) => saved.set(k,v) },
    navigator: { serviceWorker: { register: async () => {}, ready: Promise.resolve(worker) } },
    api: async (...args) => { calls.push(args); return { accepted: true }; }, toast: message => messages.push(message)
  });
  const client = readFileSync(new URL('../apps/admin/src/app/completion-push.js', import.meta.url), 'utf8')
    .replace(/^import .*\n/, '').replace(/^export /gm, '');
  vm.runInContext(client + '\nglobalThis.runTest = () => sendCompletionTest(api).then(toast, error => toast(error.message));', context);
  await context.runTest();
  assert.equal(shown.length, 1); assert.equal(shown[0][1].data.kind, 'test');
  assert.deepEqual(calls, []); assert.match(messages[0], /local mode/);
  context.Notification.permission = 'denied';
  await context.runTest();
  assert.equal(shown.length, 1); assert.match(messages[1], /Enable notifications/);
});

test('push test requires the current worker to support test payloads and a current subscription before contacting server', async () => {
  const saved = new Map([['harbor-completion-notifications', 'push']]), calls = [], messages = [];
  const endpoint = 'https://fcm.googleapis.com/fcm/send/test';
  let available = true, ready = true;
  const button = { setAttribute() {} };
  class Channel {
    constructor() {
      this.port1 = { close() {} };
      this.port2 = { postMessage: value => this.port1.onmessage({ data: value }) };
    }
  }
  const worker = {
    active: { postMessage(message, [port]) { assert.equal(message, 'harbor-test-ready'); port.postMessage(ready ? message : 'stale'); } },
    pushManager: { getSubscription: async () => available ? { endpoint } : null },
    showNotification() { assert.fail('Push mode must not substitute a local notification'); },
  };
  const context = vm.createContext({
    getLanguage: () => 'en', ui: value => value, isSecureContext: true, document: { createElement: () => button },
    Notification: { permission: 'granted' }, MessageChannel: Channel, setTimeout, clearTimeout,
    localStorage: { getItem: k => saved.get(k), setItem: (k,v) => saved.set(k,v) },
    navigator: { serviceWorker: { register: async () => {}, ready: Promise.resolve(worker) } },
    api: async (path, options) => { calls.push([path, options.method, JSON.parse(options.body)]); return { accepted: true }; }, toast: message => messages.push(message)
  });
  const client = readFileSync(new URL('../apps/admin/src/app/completion-push.js', import.meta.url), 'utf8')
    .replace(/^import .*\n/, '').replace(/^export /gm, '');
  vm.runInContext(client + '\nglobalThis.runTest = () => sendCompletionTest(api).then(toast, error => toast(error.message));', context);
  await context.runTest();
  assert.deepEqual(calls, [['/push/test', 'POST', { endpoint }]]);
  assert.match(messages.at(-1), /Web Push accepted the test/);
  ready = false;
  await context.runTest();
  assert.equal(calls.length, 1); assert.match(messages.at(-1), /Reload Agent Harbor/);
  available = false;
  await context.runTest();
  assert.equal(calls.length, 1); assert.match(messages.at(-1), /Subscription missing/);
});

test('notification menu uses visible icon-labelled options and preserves keyboard, dismissal and action dispatch', () => {
  const actions=[], listeners=new Map(), globals=new Map();
  let document;
  class Element {
    constructor(tag){this.tag=tag;this.children=[];this.attributes={};this.style={};this.handlers=new Map();this.isConnected=true;}
    setAttribute(name,value){this.attributes[name]=value;}
    append(child){this.children.push(child);}
    focus(){document.activeElement=this;}
    remove(){this.isConnected=false;}
    contains(child){return this===child||this.children.some(node=>node.contains(child));}
    addEventListener(type,handler,options){this.handlers.set(type,{handler,signal:options.signal});}
    getBoundingClientRect(){return {right:314,bottom:54};}
  }
  document={createElement:tag=>new Element(tag),body:new Element('body'),addEventListener(type,handler,options){listeners.set(type,{handler,signal:options.signal});}};
  const anchor=new Element('button');
  const context=vm.createContext({document,anchor,ui:value=>value,getLanguage:()=> 'en',AbortController,innerWidth:320,innerHeight:780,actions,
    addEventListener(type,handler,options){globals.set(type,{handler,signal:options.signal});}});
  const client=readFileSync(new URL('../apps/admin/src/app/completion-push.js', import.meta.url),'utf8').replace(/^import .*\n/,'').replace(/^export /gm,'');
  vm.runInContext(client+'\nglobalThis.open=()=>openNotificationMenu(anchor,{test:()=>actions.push("test"),disable:()=>actions.push("disable")});',context);
  const open=()=>{context.open();const menu=document.body.children.at(-1);menu.offsetWidth=224;menu.offsetHeight=110;globals.get('resize').handler();return menu;};
  const key=(menu,value)=>{let prevented=false;menu.handlers.get('keydown').handler({key:value,preventDefault(){prevented=true;}});return prevented;};
  let menu=open();
  assert.equal(menu.attributes.role,'menu');assert.equal(anchor.attributes['aria-expanded'],'true');
  const [first,second]=menu.children;
  assert.deepEqual(menu.children.map(button=>button.attributes.role),['menuitem','menuitem']);
  assert.deepEqual(menu.children.map(button=>button.children[0].textContent),['Test notifications','Turn off notifications']);
  for(const button of menu.children) assert.match(button.innerHTML,/<svg[^>]+aria-hidden="true"/);
  assert.notEqual(first.innerHTML,second.innerHTML);
  assert.equal(document.activeElement,first);assert.equal(menu.style.left,'88px');
  assert.ok(key(menu,'ArrowDown'));assert.equal(document.activeElement,second);
  assert.ok(key(menu,'ArrowDown'));assert.equal(document.activeElement,first);
  assert.ok(key(menu,'End'));assert.equal(document.activeElement,second);
  assert.ok(key(menu,'Home'));assert.equal(document.activeElement,first);
  assert.ok(key(menu,'Escape'));assert.equal(anchor.attributes['aria-expanded'],'false');assert.equal(document.activeElement,anchor);
  assert.ok(menu.handlers.get('keydown').signal.aborted);
  menu=open();listeners.get('pointerdown').handler({target:anchor});assert.equal(menu.isConnected,true);
  listeners.get('pointerdown').handler({target:new Element('div')});assert.equal(menu.isConnected,false);
  menu=open();menu.children[0].onclick();assert.deepEqual(actions,['test']);assert.equal(anchor.attributes['aria-expanded'],'false');
  menu=open();menu.children[1].onclick();assert.deepEqual(actions,['test','disable']);assert.equal(document.activeElement,anchor);
  menu=open();assert.equal(key(menu,'Tab'),false);assert.equal(menu.isConnected,false);
});
