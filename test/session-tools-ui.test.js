import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate as nextTick } from 'node:timers/promises';
import { createSessionTools } from '../apps/admin/src/features/workspace/session-tools.js';
import { resetImageCaches } from '../apps/admin/src/features/workspace/images.js';
import { setLanguage } from '../apps/admin/src/app/i18n.js';
import DOMPurify from 'dompurify';

class Element extends EventTarget {
  constructor(tag) {
    super();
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
  close() { this.open = false; this.dispatchEvent(new Event('close')); }
  requestSubmit() { return this.onsubmit?.({ preventDefault() {} }); }
  focus() {}
  scrollIntoView() {}
}

function fixture(t, api, saved = new Map()) {
  const previous = new Map(['document', 'localStorage'].map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  const body = new Element('body'); body.root = true;
  const document = new EventTarget();
  Object.assign(document, { body, createElement: tag => new Element(tag), createTextNode: text => Object.assign(new Element('#text'), { textContent: text }), createDocumentFragment: () => new Element('fragment'), querySelectorAll: selector => body.querySelectorAll(selector) });
  Object.defineProperty(globalThis, 'document', { configurable: true, value: document });
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: key => saved.get(key) || null, setItem: (key, value) => saved.set(key, value) } });
  setLanguage('en'); resetImageCaches();
  const tools = createSessionTools({ api, serverId: 'local' }), root = new Element('section'); body.append(root);
  tools.bind(root, { id: 'demo-session', name: 'Demo', cwd: '/tmp/demo' });
  t.after(() => { tools.dispose(); resetImageCaches(); for (const [key, descriptor] of previous) { if (descriptor) Object.defineProperty(globalThis, key, descriptor); else delete globalThis[key]; } });
  return { tools, root, body, saved, actions: root.querySelectorAll('button') };
}

test('Web preview loads the saved URL on the first click and releases access on Back', async t => {
  const calls = [], saved = new Map([['web-preview:v2:local:demo-session', 'http://localhost:3000/mobile']]);
  const app = fixture(t, async (path, options) => { calls.push({ path, options }); return path.endsWith('/preview') ? { token: 'preview-one', url: '/preview/preview-one/' } : { ok: true }; }, saved);
  app.actions[2].onclick(); await nextTick();
  assert.equal(calls.length, 1); assert.equal(JSON.parse(calls[0].options.body).url, 'http://localhost:3000/mobile');
  const dialog = app.body.querySelector('dialog'), frame = dialog.querySelector('iframe');
  assert.equal(dialog.open, true); assert.equal(frame.src, '/preview/preview-one/'); assert.equal(frame.hidden, false);
  assert.equal(frame.getAttribute('sandbox'), 'allow-scripts allow-forms allow-modals allow-downloads');
  assert.equal(dialog.querySelector('.session-tool-help').hidden, true);
  assert.equal(dialog.querySelector('form').querySelectorAll('button').length, 1);
  dialog.querySelector('button').onclick(); await nextTick();
  assert.equal(app.body.querySelector('dialog'), undefined); assert.equal(calls.at(-1).path, '/session-previews/preview-one'); assert.equal(calls.at(-1).options.method, 'DELETE');
});

test('a session without its own preview URL does not open another session server on port 5173', async t => {
  const calls = [], saved = new Map([['web-preview:v2:local:other-session', 'http://localhost:5173/'], ['web-preview:local:demo-session', 'http://localhost:5173/']]);
  const app = fixture(t, async path => { calls.push(path); return {}; }, saved);
  app.actions[2].onclick(); await nextTick();
  assert.deepEqual(calls, []); assert.equal(app.body.querySelector('input').value, '');
});

test('a preview response arriving after Back cannot reopen it', async t => {
  const calls = []; let finish;
  const app = fixture(t, (path, options) => { calls.push({ path, options }); return path.endsWith('/preview') ? new Promise(resolve => { finish = resolve; }) : Promise.resolve({ ok: true }); }, new Map([['web-preview:v2:local:demo-session', 'http://localhost:5173/']]));
  app.actions[2].onclick(); assert.equal(JSON.parse(calls[0].options.body).url, 'http://localhost:5173/');
  app.body.querySelector('dialog').querySelector('button').onclick(); finish({ token: 'late-preview', url: '/preview/late-preview/' }); await nextTick();
  assert.equal(app.body.querySelector('dialog'), undefined); assert.equal(calls.at(-1).path, '/session-previews/late-preview');
});

test('failed automatic preview stays editable and retries the changed URL', async t => {
  let requests = 0;
  const app = fixture(t, async path => { if (!path.endsWith('/preview')) return { ok: true }; if (!requests++) throw new Error('Server unavailable'); return { token: 'retry-preview', url: '/preview/retry-preview/' }; }, new Map([['web-preview:v2:local:demo-session', 'http://localhost:5173/']]));
  app.actions[2].onclick(); await nextTick();
  const dialog = app.body.querySelector('dialog'), form = dialog.querySelector('form'), input = form.querySelector('input');
  assert.equal(dialog.querySelector('.session-tool-help').textContent, 'Server unavailable');
  input.value = 'http://localhost:3001/'; await form.requestSubmit();
  assert.equal(requests, 2); assert.equal(app.saved.get('web-preview:v2:local:demo-session'), 'http://localhost:3001/'); assert.equal(dialog.querySelector('iframe').hidden, false);
});

test('switching session closes its old viewer and releases only its preview grant', async t => {
  const calls = [];
  const app = fixture(t, async path => { calls.push(path); return path.endsWith('/preview') ? { token: 'first-session', url: '/preview/first-session/' } : { ok: true }; }, new Map([['web-preview:v2:local:demo-session', 'http://localhost:5173/']]));
  app.actions[2].onclick(); await nextTick();
  app.tools.bind(app.root, { id: 'second', name: 'Second', cwd: '/tmp/demo' }); await nextTick();
  assert.equal(app.body.querySelector('dialog'), undefined);
  assert.ok(calls.includes('/session-previews/first-session'));
  app.root.querySelectorAll('button')[2].onclick(); await nextTick();
  assert.equal(app.body.querySelector('input').value, '');
  assert.equal(calls.filter(path => path.endsWith('/preview')).length, 1);
});

test('Session media opens four categories and toggles the active one back to all files', async t => {
  let lists = 0;
  const app = fixture(t, async path => path.endsWith('/media') ? (++lists, { items: [
    { key: 'pic.png', name: 'pic.png', tab: 'images', format: 'image', version: '1' },
    { key: 'clip.mp4', name: 'clip.mp4', tab: 'videos', format: 'video', version: '1' },
    { key: 'voice.m4a', name: 'voice.m4a', tab: 'audio', format: 'audio', version: '1' },
    { key: 'notes.md', name: 'notes.md', tab: 'other', format: 'markdown', version: '1' },
  ] }) : { text: '# Preview' });
  const menu = app.root.querySelector('details'); menu.open = true;
  const mediaAction = app.actions[0];
  assert.match(mediaAction.innerHTML, /M3 7a2 2.*m10 10 5\.5 3\.5L10 17Z/);
  assert.match(mediaAction.innerHTML, /aria-hidden="true"/);
  assert.equal(mediaAction.children.at(-1).textContent, 'Session media');
  mediaAction.onclick(); await nextTick();
  const dialog = app.body.querySelector('dialog'); assert.ok(dialog.className.includes('session-media-viewer')); assert.ok(dialog.open);
  assert.equal(menu.open, false);
  const tabs = () => dialog.querySelector('.session-media-tabs').querySelectorAll('button');
  const file = () => dialog.querySelector('.session-media-name').textContent;
  assert.equal(tabs().length, 4);
  assert.equal(dialog.querySelectorAll('.session-media-item').length, 4);
  assert.ok(tabs().every(tab => tab.getAttribute('aria-pressed') === 'false'));
  assert.equal(file(), 'pic');
  assert.equal(dialog.querySelector('.session-media-extension').textContent, '.png');
  tabs()[1].onclick(); assert.equal(file(), 'clip');
  tabs()[2].onclick(); assert.equal(file(), 'voice');
  tabs()[3].onclick(); assert.equal(file(), 'notes');
  assert.equal(tabs()[3].getAttribute('aria-pressed'), 'true');
  tabs()[3].onclick();
  assert.equal(dialog.querySelectorAll('.session-media-item').length, 4);
  assert.ok(tabs().every(tab => tab.getAttribute('aria-pressed') === 'false'));
  tabs()[0].onclick();
  assert.equal(file(), 'pic');
  assert.equal(dialog.querySelectorAll('.session-media-item').length, 1);
  assert.equal(dialog.querySelector('header').querySelectorAll('button').length, 1);
  app.actions[0].onclick(); await nextTick(); assert.equal(lists, 2);
  app.body.querySelector('dialog').querySelector('button').onclick(); assert.equal(app.body.querySelector('dialog'), undefined);
});

test('empty media and API errors stay visible', async t => {
  let failed = false;
  const app = fixture(t, async () => { if (failed) throw new Error('Media unavailable'); return { items: [] }; });
  app.actions[0].onclick(); await nextTick();
  const dialog = app.body.querySelector('dialog'); assert.equal(dialog.querySelector('.session-media-list').querySelector('p').textContent, 'This session has no files yet.');
  failed = true; app.actions[0].onclick(); await nextTick();
  assert.equal(app.body.querySelector('dialog').querySelector('.session-tool-help').textContent, 'Media unavailable');
});

test('Markdown opens in a fullscreen reader with a Back button and renders report text', async t => {
  const previous = DOMPurify.sanitize; DOMPurify.sanitize = value => value;
  t.after(() => { if (previous) DOMPurify.sanitize = previous; else delete DOMPurify.sanitize; });
  let requested;
  const app = fixture(t, async path => { requested = path; return { name: 'report.md', path: '/tmp/demo/docs/report.md', content: '# Báo cáo\n\n**Đã triển khai**' }; });
  await app.tools.showDocument({ id: 'demo-session', name: 'Demo', cwd: '/tmp/demo' }, 'docs/report.md');
  assert.match(requested, /\/session-tools\/demo-session\/document\?source=docs%2Freport.md/);
  const dialog = app.body.querySelector('dialog');
  assert.ok(dialog.className.includes('session-document-viewer')); assert.equal(dialog.open, true);
  assert.equal(dialog.querySelector('strong').textContent, 'report.md');
  assert.match(dialog.querySelector('article').innerHTML, /<h1>Báo cáo<\/h1>/);
  assert.match(dialog.querySelector('article').innerHTML, /<strong>Đã triển khai<\/strong>/);
  dialog.querySelector('button').onclick(); assert.equal(app.body.querySelector('dialog'), undefined);
});

test('an explicit repository plan link opens the document reader when excluded from session media', async t => {
  const previous = DOMPurify.sanitize; DOMPurify.sanitize = value => value;
  t.after(() => { if (previous) DOMPurify.sanitize = previous; else delete DOMPurify.sanitize; });
  const calls = [], source = '/tmp/demo/plans/go-media/plan.md';
  const app = fixture(t, async path => {
    calls.push(path);
    if (path.endsWith('/media')) return { items: [] };
    return { name: 'plan.md', path: source, content: '# Go media\n\n10 attachments per turn' };
  });
  app.tools.showMedia({ id: 'demo-session', name: 'Demo', cwd: '/tmp/demo' }, source);
  await nextTick(); await nextTick();
  assert.equal(calls.length, 2);
  assert.equal(new URL(calls[1], 'http://fixture').searchParams.get('source'), source);
  const dialog = app.body.querySelector('dialog');
  assert.ok(dialog.className.includes('session-document-viewer'));
  assert.match(dialog.querySelector('article').innerHTML, /10 attachments per turn/);
  assert.equal(app.body.querySelectorAll('dialog').length, 1);
});

test('a document response arriving after Back never reopens the reader; errors stay visible', async t => {
  let resolve, failing = false;
  const app = fixture(t, () => failing ? Promise.reject(new Error('Document unavailable')) : new Promise(done => { resolve = done; }));
  const loading = app.tools.showDocument({ id: 'demo-session', name: 'Demo', cwd: '/tmp/demo' }, 'report.md');
  app.body.querySelector('dialog').querySelector('button').onclick(); resolve({ name: 'report.md', path: '/tmp/demo/report.md', content: 'late' });
  await loading; assert.equal(app.body.querySelector('dialog'), undefined);
  failing = true;
  await app.tools.showDocument({ id: 'demo-session', name: 'Demo', cwd: '/tmp/demo' }, 'report.md');
  assert.equal(app.body.querySelector('.session-tool-help').textContent, 'Document unavailable');
});

test('shared Code change renders literal diff, labels workspace scope and prevents review decisions', async t => {
  const calls = [];
  const app = fixture(t, async (path, options) => {
    calls.push({ path, options });
    return { mode: 'question', questionId: 'q', questions: [{ id: 'q', label: 'Review this question', startedAt: 1, status: 'completed' }], files: [{ path: 'src/test.js', status: 'M', additions: 1, deletions: 1 }], selectedFile: 'src/test.js', diff: 'diff --git a/test.js b/test.js\n-old\n+<script>literal</script>', sharedWorkspace: true, revision: 'fixture', since: 1 };
  });
  app.actions[1].onclick(); await nextTick();
  const dialog = app.body.querySelector('dialog'), footer = dialog.querySelector('footer');
  assert.match(dialog.querySelector('.session-tool-help').textContent, /Changes within the selected question/);
  assert.equal(dialog.querySelector('.review-file-tree').querySelector('summary').textContent, 'src');
  assert.match(dialog.querySelector('.session-review-status').textContent, /Shared workspace.*Read only/);
  assert.equal(dialog.querySelector('.session-diff').querySelectorAll('span').at(-1).textContent, '+<script>literal</script>');
  assert.equal(footer.hidden, true);
  for (const button of footer.querySelectorAll('button')) { assert.equal(button.disabled, true); await button.onclick(); }
  assert.equal(calls.length, 1); assert.equal(calls[0].options, undefined);
  assert.equal(dialog.querySelector('header').querySelectorAll('button').length, 1);
  app.actions[1].onclick(); await nextTick();
  assert.equal(calls.length, 2); assert.equal(app.body.querySelector('dialog').querySelector('footer').hidden, true);
});

test('Code change falls back to the latest commit when old questions lack snapshots, and selects one file at a time', async t => {
  const calls = [];
  const files = [{ path: 'src/a.js', status: 'M', additions: 2, deletions: 1 }, { path: 'src/b.js', status: 'A', additions: 1, deletions: 0 }];
  const app = fixture(t, async path => {
    calls.push(path); const query = new URL('http://fixture' + path).searchParams;
    if (query.get('mode') === 'question') return { mode: 'question', files: [], questions: [], diff: '', unavailable: true };
    const selectedFile = query.get('file') || files[0].path;
    return { mode: 'commit', files, questions: [], selectedFile, commit: { hash: '1234567890', subject: 'Only latest commit' }, diff: '+' + selectedFile, revision: 'commit' };
  });
  app.actions[1].onclick(); await nextTick();
  const dialog = app.body.querySelector('dialog');
  assert.equal(calls.length, 2); assert.match(calls[1], /mode=commit/);
  assert.match(dialog.querySelector('.session-tool-help').textContent, /Latest commit · 12345678 · Only latest commit/);
  assert.equal(dialog.querySelector('.review-file-heading').textContent, 'src/a.js');
  dialog.querySelector('.review-file-tree').querySelectorAll('button')[1].onclick(); await nextTick();
  assert.match(calls.at(-1), /file=src%2Fb.js/);
  assert.equal(dialog.querySelector('.review-file-heading').textContent, 'src/b.js');
  assert.equal(dialog.querySelector('.session-diff').querySelector('span').textContent, '+src/b.js');
});

test('Code change refuses an older server full-session diff instead of labeling it as a question diff', async t => {
  const app = fixture(t, async () => ({ diff: '+unscoped old changes', revision: 'old' }));
  app.actions[1].onclick(); await nextTick();
  const dialog = app.body.querySelector('dialog');
  assert.match(dialog.querySelector('.session-review-status').textContent, /Update the server/);
  assert.equal(dialog.querySelector('.session-diff').textContent, '');
});

test('a late approval response stays with its question when the viewer switches to the latest commit', async t => {
  let finish, posted;
  const file = { path: 'a.js', status: 'M', additions: 1, deletions: 1 };
  const app = fixture(t, async (path, options) => {
    if (options?.method === 'POST') { posted = JSON.parse(options.body); return new Promise(resolve => { finish = resolve; }); }
    if (path.includes('mode=commit')) return { mode: 'commit', files: [file], selectedFile: file.path, questions: [], commit: { hash: 'commit123', subject: 'Latest only' }, diff: '+latest commit', revision: 'commit' };
    return { mode: 'question', questionId: 'q1', questions: [{ id: 'q1', label: 'First', startedAt: 1 }], files: [file], selectedFile: file.path, diff: '+first question', revision: 'question' };
  });
  app.actions[1].onclick(); await nextTick();
  const dialog = app.body.querySelector('dialog');
  const approval = dialog.querySelector('footer').querySelectorAll('button')[1].onclick();
  const mode = dialog.querySelector('select'); mode.value = 'commit'; mode.onchange(); await nextTick();
  finish({ decision: 'approved', at: 1 }); await approval;
  assert.equal(posted.questionId, 'q1'); assert.equal(posted.revision, 'question');
  assert.match(dialog.querySelector('.session-tool-help').textContent, /Latest only/);
  assert.doesNotMatch(dialog.querySelector('.session-review-status').textContent, /Approved/);
  assert.equal(dialog.querySelector('.session-diff').querySelector('span').textContent, '+latest commit');
});
