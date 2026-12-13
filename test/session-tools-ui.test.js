import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate as nextTick } from 'node:timers/promises';
import { createSessionTools } from '../src/session-tools.js';
import { resetImageCaches } from '../src/images.js';
import { setLanguage } from '../src/i18n.js';

class Element {
  constructor(tag) {
    this.tagName = tag.toUpperCase(); this.children = []; this.dataset = {}; this.attributes = {}; this.className = ''; this.value = '';
    this.classList = { add: (...names) => { this.className = [...new Set([...this.className.split(' ').filter(Boolean), ...names])].join(' '); } };
  }
  get isConnected() { return this.root || Boolean(this.parent?.isConnected); }
  append(...nodes) { for (const node of nodes) { node.remove(); node.parent = this; this.children.push(node); } }
  remove() { if (this.parent) this.parent.children = this.parent.children.filter(node => node !== this); this.parent = null; }
  replaceChildren(...nodes) { for (const node of [...this.children]) node.remove(); this.append(...nodes); }
  setAttribute(name, value) { this.attributes[name] = String(value); }
  getAttribute(name) { return this.attributes[name]; }
  removeAttribute(name) { delete this.attributes[name]; delete this[name]; }
  querySelectorAll(selector) {
    const matches = node => selector.startsWith('.') ? node.className.split(' ').includes(selector.slice(1)) : selector === '[data-image-scope]' ? node.dataset.imageScope !== undefined : node.tagName === selector.toUpperCase();
    return this.children.flatMap(node => [...(matches(node) ? [node] : []), ...node.querySelectorAll(selector)]);
  }
  querySelector(selector) { return this.querySelectorAll(selector)[0]; }
  showModal() { this.open = true; }
  close() { this.open = false; }
  requestSubmit() { return this.onsubmit?.({ preventDefault() {} }); }
}

function fixture(t, api, saved = new Map()) {
  const previous = new Map(['document', 'localStorage'].map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  const body = new Element('body'); body.root = true;
  Object.defineProperty(globalThis, 'document', { configurable: true, value: { body, createElement: tag => new Element(tag), querySelectorAll: selector => body.querySelectorAll(selector) } });
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: key => saved.get(key) || null, setItem: (key, value) => saved.set(key, value) } });
  setLanguage('en'); resetImageCaches();
  const tools = createSessionTools({ api, serverId: 'local' }), root = new Element('section'); body.append(root);
  tools.bind(root, { id: 'demo-session', name: 'Demo', cwd: '/tmp/demo' });
  t.after(() => { tools.dispose(); resetImageCaches(); for (const [key, descriptor] of previous) { if (descriptor) Object.defineProperty(globalThis, key, descriptor); else delete globalThis[key]; } });
  return { tools, root, body, saved, actions: root.querySelectorAll('button') };
}

test('Web preview loads the saved URL on the first click and releases access on Back', async t => {
  const calls = [], saved = new Map([['web-preview:local:demo-session', 'http://localhost:3000/mobile']]);
  const app = fixture(t, async (path, options) => { calls.push({ path, options }); return path.endsWith('/preview') ? { token: 'preview-one', url: '/preview/preview-one/' } : { ok: true }; }, saved);
  app.actions[2].onclick(); await nextTick();
  assert.equal(calls.length, 1); assert.equal(JSON.parse(calls[0].options.body).url, 'http://localhost:3000/mobile');
  const dialog = app.body.querySelector('dialog'), frame = dialog.querySelector('iframe');
  assert.equal(dialog.open, true); assert.equal(frame.src, '/preview/preview-one/'); assert.equal(frame.hidden, false);
  assert.equal(frame.getAttribute('sandbox'), 'allow-scripts allow-forms allow-modals allow-downloads');
  assert.equal(dialog.querySelector('.session-tool-help').hidden, true);
  dialog.querySelector('button').onclick(); await nextTick();
  assert.equal(app.body.querySelector('dialog'), undefined); assert.equal(calls.at(-1).path, '/session-previews/preview-one'); assert.equal(calls.at(-1).options.method, 'DELETE');
});

test('first-time preview uses port 5173 and a response arriving after Back cannot reopen it', async t => {
  const calls = []; let finish;
  const app = fixture(t, (path, options) => { calls.push({ path, options }); return path.endsWith('/preview') ? new Promise(resolve => { finish = resolve; }) : Promise.resolve({ ok: true }); });
  app.actions[2].onclick(); assert.equal(JSON.parse(calls[0].options.body).url, 'http://localhost:5173/');
  app.body.querySelector('dialog').querySelector('button').onclick(); finish({ token: 'late-preview', url: '/preview/late-preview/' }); await nextTick();
  assert.equal(app.body.querySelector('dialog'), undefined); assert.equal(calls.at(-1).path, '/session-previews/late-preview');
});

test('failed automatic preview stays editable and retries the changed URL', async t => {
  let requests = 0;
  const app = fixture(t, async path => { if (!path.endsWith('/preview')) return { ok: true }; if (!requests++) throw new Error('Server unavailable'); return { token: 'retry-preview', url: '/preview/retry-preview/' }; });
  app.actions[2].onclick(); await nextTick();
  const dialog = app.body.querySelector('dialog'), form = dialog.querySelector('form'), input = form.querySelector('input');
  assert.equal(dialog.querySelector('.session-tool-help').textContent, 'Server unavailable');
  input.value = 'http://localhost:3001/'; await form.requestSubmit();
  assert.equal(requests, 2); assert.equal(app.saved.get('web-preview:local:demo-session'), 'http://localhost:3001/'); assert.equal(dialog.querySelector('iframe').hidden, false);
});

test('Session images opens a fullscreen gallery and reloads without expanding the toolbar', async t => {
  let lists = 0;
  const app = fixture(t, async path => path.startsWith('/images?') ? (++lists, { images: [{ source: 'harbor-image:demo', name: 'demo.png', kind: 'workspace', version: String(lists) }] }) : { name: 'demo.png', dataUrl: 'data:image/png;base64,demo' });
  assert.equal(app.root.querySelector('details'), undefined);
  app.actions[0].onclick(); await nextTick();
  const dialog = app.body.querySelector('dialog'); assert.ok(dialog.className.includes('session-images-viewer')); assert.equal(dialog.open, true);
  assert.equal(dialog.querySelector('details').open, true); assert.equal(dialog.querySelectorAll('img').length, 1); assert.equal(app.root.querySelector('details'), undefined);
  await dialog.querySelector('header').querySelectorAll('button')[1].onclick(); await nextTick(); assert.equal(lists, 2);
  dialog.querySelector('button').onclick(); assert.equal(app.body.querySelector('dialog'), undefined);
});

test('empty galleries and image API errors remain visible in the fullscreen view', async t => {
  let failed = false;
  const app = fixture(t, async () => { if (failed) throw new Error('Images unavailable'); return { images: [] }; });
  app.actions[0].onclick(); await nextTick();
  const dialog = app.body.querySelector('dialog'); assert.equal(dialog.querySelector('.image-gallery-empty').textContent, 'No images in this session yet.');
  failed = true; await dialog.querySelector('header').querySelectorAll('button')[1].onclick();
  assert.equal(dialog.querySelector('.image-error').textContent, 'Images unavailable'); assert.equal(dialog.querySelector('details').hidden, false);
});
