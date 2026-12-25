import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate as tick } from 'node:timers/promises';
import { createImageInput } from '../apps/admin/src/features/workspace/images.js';
import { setLanguage } from '../apps/admin/src/app/i18n.js';
import { attachmentChunk } from '../common/attachment-limits.js';

setLanguage('vi');
class Element {
  children = []; dataset = {}; isConnected = true; value = ''; attributes = {}; files = [];
  append(...children) { this.children.push(...children); }
  prepend(...children) { this.children.unshift(...children); }
  replaceChildren(...children) { this.children = children; }
  setAttribute(key, value) { this.attributes[key] = value; }
  contains(node) { return this === node || this.children.some(child => child.contains(node)); }
  click() { this.clicked = true; }
  showModal() { this.open = true; }
  close() { this.open = false; }
  addEventListener() {}
}
function fixture(t, { menu = false, slow = false, draftsFirst = false, onStage } = {}) {
  const previous = { document: globalThis.document, FileReader: globalThis.FileReader, window: globalThis.window };
  const readers = [], document = { body: new Element(), createElement: () => new Element(), addEventListener() {}, removeEventListener() {} };
  globalThis.document = document;
  globalThis.window = {};
  globalThis.FileReader = class {
    readAsDataURL(file) { this.result = `data:${file.type || 'application/octet-stream'};base64,Zml4dHVyZQ==`; if (slow) readers.push(this); else this.onload(); }
  };
  let scope = 'original';
  const calls = [], input = new Element(), root = new Element();
  const images = createImageInput(async (path, options) => {
    const call = { path, ...JSON.parse(options.body || '{}'), signal: options.signal };
    calls.push(call);
    if (path === '/attachments/stage') await onStage?.(call);
    return path === '/attachments/commit' ? { items: [{ source: 'harbor-file:saved' }] } : {};
  }, () => scope);
  images.bind(input, root, { attachmentMenu: menu, draftsFirst });
  const toolbar = menu ? root.children.find(child => child.className === 'attachment-menu').children[1] : root.children.find(child => child.className === 'image-toolbar');
  const add = toolbar.children[0], choose = root.children.find(child => child.accept);
  const fileChooser = root.children.find(child => child.type === 'file' && !child.accept && !Object.hasOwn(child.attributes, 'webkitdirectory'));
  const status = (menu ? root.children : toolbar.children).find(child => child.className === 'image-input-status');
  t.after(() => { images.dispose(); for (const [key, value] of Object.entries(previous)) { if (value === undefined) delete globalThis[key]; else globalThis[key] = value; } });
  const cards = root.children.find(child => child.className === 'image-drafts');
  const remove = (index = 0) => cards.children[index].children.at(-1).onclick();
  return { images, input, root, choose, add, fileChooser, status, readers, calls, cards, remove, setScope: value => { scope = value; images.render(); } };
}
for (const menu of [false, true]) test(`folder selection opens the native picker directly (${menu ? 'composer' : 'team form'})`, async t => {
  const f = fixture(t, { menu });
  const toolbar = menu ? f.root.children.find(child => child.className === 'attachment-menu').children[1] : f.root.children.find(child => child.className === 'image-toolbar');
  const directory = f.root.children.find(child => Object.hasOwn(child.attributes, 'webkitdirectory'));
  toolbar.children[1].onclick();
  const picker = document.body.children[0];
  await picker.children[1].children[1].onclick();
  assert.equal(picker.open, false);
  assert.equal(document.body.children.length, 1, 'no intermediate folder dialog');
  assert.equal(directory.clicked, true);
  // Cancel does not attach an item. Reopen and select from a different session.
  directory.onchange(); await tick();
  assert.equal(f.calls.length, 0);
  toolbar.children[1].onclick();
  await document.body.children.at(-1).children[1].children[1].onclick();
  f.setScope('other');
  directory.files = [{ webkitRelativePath: 'My folder/a.txt' }, { webkitRelativePath: 'My folder/sub/b.txt' }];
  directory.value = 'selected'; directory.onchange(); await tick();
  assert.equal(directory.value, '');
  assert.equal(f.images.hasImages, false);
  f.setScope('original');
  assert.equal(f.images.snapshot().length, 1);
  assert.equal(f.calls[0].name, 'My folder');
  assert.equal(f.calls[0].kind, 'folder');
  assert.equal(f.calls[0].device, 'client');
  assert.equal(f.calls[0].data, undefined);
});

test('native directory handle preserves empty folder selection and cancellation', async t => {
  const f = fixture(t);
  let canceled = true, calls = 0;
  window.showDirectoryPicker = async () => {
    calls++;
    if (canceled) throw new DOMException('canceled', 'AbortError');
    return { name: 'Empty folder' };
  };
  const button = f.root.children[0].children[1];
  async function choose() { button.onclick(); await document.body.children.at(-1).children[1].children[1].onclick(); await tick(); }
  await choose();
  assert.equal(calls, 1); assert.equal(f.images.hasImages, false);
  canceled = false; await choose();
  assert.equal(calls, 2); assert.equal(f.images.snapshot().length, 1);
  assert.equal(f.calls[0].name, 'Empty folder');
  assert.equal(f.calls[0].kind, 'folder');
});

const file = (type = 'image/png', name = 'Ảnh Windows & Linux.png') => ({ type, name, size: 20 });

test('separate attachment buttons keep image paste and file selection in the original task draft', async t => {
  const f = fixture(t), toolbar = f.root.children[0];
  const fileButton = toolbar.children[1], { fileChooser } = f;
  assert.equal(toolbar.className, 'image-toolbar'); assert.equal(f.root.children.some(child => child.className === 'attachment-menu'), false);
  assert.deepEqual(toolbar.children.slice(0, 3).map(button => button.textContent), [
    'Ảnh và video từ thiết bị này', 'Tệp / thư mục từ thiết bị này', 'Tệp / thư mục từ máy chủ gốc',
  ]);
  assert.ok(toolbar.children.slice(0, 3).every(button => button.children[0].innerHTML.includes('<svg')));
  assert.equal(f.choose.accept, 'image/*,video/*');
  f.input.onpaste({ preventDefault() {}, clipboardData: { files: [file()] } }); await tick();
  fileButton.onclick();
  const picker = document.body.children[0];
  assert.equal(picker.open, true);
  assert.equal(picker.children[0].children[1].attributes['aria-label'], 'Đóng');
  assert.deepEqual(picker.children[1].children.map(button => button.textContent), ['Chọn tệp', 'Chọn thư mục']);
  picker.children[1].children[0].onclick();
  assert.equal(fileChooser.clicked, true);
  f.setScope('other'); fileChooser.files = [new File(['notes'], 'notes.txt', { type: 'text/plain' })]; fileChooser.value = 'selected'; fileChooser.onchange(); await tick();
  assert.equal(fileChooser.value, ''); assert.equal(f.images.hasImages, false); assert.equal(f.calls.length, 2);
  f.setScope('original');
  const drafts = f.images.snapshot(); assert.equal(drafts.length, 2); assert.equal(drafts[1].file, true);
  await f.images.prepare('original', drafts);
  assert.deepEqual(f.calls.map(call => call.path), ['/attachments/stage', '/attachments/stage', '/attachments/commit']);
  assert.equal(f.calls.at(-1).scopeId, 'original');
  assert.deepEqual(f.calls.at(-1).ids, f.calls.slice(0, 2).map(call => call.id));
});

for (const menu of [false, true]) test(`file image chooser ${menu ? 'team' : 'terminal'} accepts empty MIME and resets after cancel/reselection`, async t => {
  const f = fixture(t, { menu });
  f.add.onclick(); assert.equal(f.choose.clicked, true);
  f.choose.files = []; f.choose.value = 'cancelled'; f.choose.onchange(); await tick();
  assert.equal(f.images.hasImages, false); assert.equal(f.choose.value, '');
  for (let i = 0; i < 2; i++) {
    f.add.onclick(); f.choose.files = [file('', 'ảnh đã chọn.PNG')]; f.choose.value = 'selected'; f.choose.onchange(); await tick();
    assert.equal(f.choose.value, '');
  }
  assert.equal(f.images.snapshot().length, 2);
  const draft = f.images.snapshot()[0]; assert.match(draft.dataUrl, /^data:image\/png;base64,/);
  await f.images.prepare('original', [draft]); assert.equal(f.calls.at(-1).scopeId, 'original');
});

test('an image chosen after switching sessions stays with the session that opened the chooser', async t => {
  const f = fixture(t);
  f.add.onclick(); f.setScope('other');
  f.choose.files = [file()]; f.choose.onchange(); await tick();
  assert.equal(f.images.hasImages, false);
  f.setScope('original'); assert.equal(f.images.snapshot().length, 1);
});

test('clipboard file paths and URLs do not hide a real image payload, while ordinary rich text remains text', async t => {
  const f = fixture(t);
  for (const text of ['C:\\Users\\user\\Pictures\\screen.png', '/home/user/ảnh.png', 'https://example.test/image.png']) {
    let prevented = false;
    assert.equal(f.images.paste({ preventDefault() { prevented = true; }, clipboardData: { getData: () => text, files: [file()] } }), true);
    await tick(); assert.equal(prevented, true);
  }
  assert.equal(f.images.snapshot().length, 3);
  assert.equal(f.images.paste({ clipboardData: { getData: () => 'Rich text selection', files: [file()] } }), false);
});

test('clipboard files without a MIME type and null clipboard items use the file fallback', async t => {
  const f = fixture(t), image = file('', 'clipboard.jpeg');
  assert.equal(f.images.paste({ preventDefault() {}, clipboardData: { items: [{ kind: 'file', type: 'image/jpeg', getAsFile: () => null }], files: [image] } }), true);
  await tick(); assert.match(f.images.snapshot()[0].dataUrl, /^data:image\/jpeg;base64,/);
});

test('a second paste during image processing is kept instead of silently dropped', async t => {
  const f = fixture(t, { slow: true });
  for (let i = 0; i < 2; i++) assert.equal(f.images.paste({ preventDefault() {}, clipboardData: { files: [file()] } }), true);
  await tick();
  f.readers[0].onload(); await tick();
  assert.equal(f.readers.length, 2);
  f.readers[1].onload(); await tick();
  assert.equal(f.images.snapshot().length, 2);
});

test('the media chooser rejects nonmedia files and accepts videos and camera images', async t => {
  const f = fixture(t);
  f.add.onclick(); f.choose.files = [new File(['notes'], 'notes.txt', { type: 'text/plain' })]; f.choose.onchange(); await tick();
  assert.equal(f.images.hasImages, false); assert.match(f.status.textContent, /Chỉ chọn tệp ảnh hoặc video/);
  assert.equal(f.add.disabled, false);
  const camera = [new File(['video'], 'clip.MOV'), new File(['photo'], 'camera.heic', { type: 'image/heic' })];
  f.add.onclick(); f.choose.files = camera; f.choose.onchange(); await tick();
  assert.deepEqual(f.calls.map(call => call.name), camera.map(blob => blob.name));
  assert.ok(f.images.snapshot().every(item => item.staged && !item.blob));
});


for (const [type, name, expected] of [
  ['image/jpeg', 'photo.jpg', 'image/jpeg'], ['image/jpg', 'photo.jpg', 'image/jpeg'],
  ['image/pjpeg', 'photo.jfif', 'image/jpeg'], ['image/gif', 'animation.gif', 'image/gif'],
  ['image/webp', 'photo.webp', 'image/webp'], ['application/octet-stream', 'Ảnh.PNG', 'image/png'],
]) test(`file chooser normalizes ${type} without changing the selected filename`, async t => {
  const f = fixture(t); f.add.onclick(); f.choose.files = [file(type, name)]; f.choose.onchange(); await tick();
  assert.equal(f.images.snapshot()[0].name, name);
  assert.ok(f.images.snapshot()[0].dataUrl.startsWith('data:' + expected + ';base64,'));
});

test('image reader failures release processing and allow the next paste', async t => {
  const f = fixture(t, { slow: true });
  const paste = () => f.images.paste({ preventDefault() {}, clipboardData: { files: [file()] } });
  paste(); await tick(); f.readers[0].onerror(); await tick();
  assert.equal(f.images.busy, false); assert.equal(f.images.blocked, true);
  assert.match(f.status.textContent, /Không đọc được ảnh/);
  f.remove(); assert.equal(f.images.blocked, false);
  paste(); await tick(); f.readers[1].onload(); await tick(); assert.equal(f.images.hasImages, true);
});

test('large images are resized and a failed canvas export cannot be attached as an empty image', async t => {
  const f = fixture(t), previous = globalThis.Image, create = globalThis.document.createElement;
  t.after(() => { if (previous === undefined) delete globalThis.Image; else globalThis.Image = previous; });
  globalThis.Image = class { width = 2400; height = 1800; set src(value) { this.onload(); } };
  let exports = 0;
  const canvas = { getContext: () => ({ fillRect() {}, drawImage() {} }), toDataURL: () => ++exports === 1 ? 'data:,' : 'data:image/jpeg;base64,Zml4dHVyZQ==' };
  globalThis.document.createElement = tag => tag === 'canvas' ? canvas : create(tag);
  f.add.onclick(); f.choose.files = [{ ...file(), size: 2 * 1024 * 1024 }]; f.choose.onchange(); await tick();
  assert.equal(exports, 2); assert.equal(f.images.hasImages, true); assert.ok(canvas.width < 1600);
  assert.match(f.images.snapshot()[0].dataUrl, /^data:image\/jpeg;base64,/);
});

test('ending a session discards both a processing image and its queued pastes', async t => {
  const previous = Object.fromEntries(['addEventListener', 'removeEventListener'].map(key => [key, globalThis[key]]));
  const bus = new EventTarget();
  globalThis.addEventListener = bus.addEventListener.bind(bus); globalThis.removeEventListener = bus.removeEventListener.bind(bus);
  const f = fixture(t, { slow: true });
  t.after(() => { for (const [key, value] of Object.entries(previous)) { if (value === undefined) delete globalThis[key]; else globalThis[key] = value; } });
  f.add.onclick();
  for (let i = 0; i < 2; i++) f.images.paste({ preventDefault() {}, clipboardData: { files: [file()] } });
  await tick();
  bus.dispatchEvent(new CustomEvent('harbor-image-scope-ended', { detail: 'original' }));
  f.readers[0].onload(); await tick();
  f.choose.files = [file()]; f.choose.onchange(); await tick();
  assert.equal(f.readers.length, 1); assert.equal(f.images.hasImages, false); assert.equal(f.images.blocked, false);
});

for (const complete of [false, true]) test(`removing a ${complete ? 'completed' : 'running'} upload cleans the staged file after reporting acknowledged progress`, async t => {
  const acknowledgements = [];
  const f = fixture(t, { onStage: () => new Promise(resolve => acknowledgements.push(resolve)) });
  f.add.onclick();
  f.choose.files = [new File([new Uint8Array(attachmentChunk * 2)], 'clip.mp4', { type: 'video/mp4' })];
  f.choose.onchange();
  assert.equal(f.images.blocked, true);
  await tick();
  const progress = () => f.cards.children[0].children.find(child => child.className === 'attachment-upload')?.children[0].textContent;
  assert.match(progress(), /0%/);
  await assert.rejects(f.images.prepare('original', f.images.snapshot()), /Đợi đính kèm/);
  acknowledgements[0](); await tick();
  assert.match(progress(), /50%/);
  const last = f.calls[1];
  assert.equal(last.last, true);
  if (complete) {
    acknowledgements[1](); await tick();
    assert.equal(f.images.blocked, false);
    assert.equal(progress(), undefined);
  }
  f.remove();
  assert.equal(f.images.hasImages, false);
  assert.equal(f.images.blocked, false);
  assert.equal(f.calls.at(-1).path, '/attachments/stage/' + last.id);
  if (!complete) {
    assert.equal(last.signal.aborted, true);
    acknowledgements[1](); await tick();
    assert.equal(f.images.hasImages, false);
  }
  assert.equal(f.calls.some(call => call.path === '/attachments/commit'), false);
});

test('failed file upload stays stopped until explicit retry, which uses a fresh staging ID', async t => {
  let fail = true;
  const f = fixture(t, { onStage: async () => { if (fail) { fail = false; throw new Error('fixture failure'); } } });
  f.add.onclick(); f.choose.files = [new File(['movie'], 'clip.mp4', {type:'video/mp4'})]; f.choose.onchange();
  await tick(); await tick();
  const first = f.calls.find(call => call.path === '/attachments/stage').id;
  assert.equal(f.cards.children[0].dataset.uploadState,'failed');
  assert.equal(f.cards.children[0].children.some(node=>node.className==='attachment-upload'),false);
  assert.equal(f.images.blocked,true); assert.equal(f.images.busy,false);
  assert.equal(f.calls.at(-1).path,'/attachments/stage/'+first);
  assert.ok(f.images.snapshot()[0].blob);
  const retry = f.cards.children[0].children.find(node=>node.className==='attachment-retry');
  const requests=f.calls.length; await tick(); assert.equal(f.calls.length,requests);
  retry.onclick(); retry.onclick();
  assert.equal(f.cards.children[0].dataset.uploadState,'loading');
  await tick(); await tick();
  const staged = f.calls.filter(call=>call.path==='/attachments/stage');
  assert.equal(staged.length,2);assert.notEqual(staged[1].id,first);
  assert.equal(staged[0].data,staged[1].data);
  assert.equal(f.cards.children[0].dataset.uploadState,'ready');
  assert.ok(f.cards.children[0].children.find(node=>node.className==='attachment-ready'));
  assert.equal(f.images.blocked,false);assert.equal(f.images.snapshot()[0].blob,undefined);
  await f.images.prepare('original',f.images.snapshot());
  assert.deepEqual(f.calls.at(-1).ids,[staged[1].id]);
});

test('image preparation can be retried after FileReader failure and keeps original draft', async t => {
  const f=fixture(t,{slow:true});
  f.add.onclick();f.choose.files=[file()];f.choose.onchange();
  await tick(); f.readers[0].onerror(); await tick();
  assert.equal(f.cards.children[0].dataset.uploadState,'failed');
  f.cards.children[0].children.find(node=>node.className==='attachment-retry').onclick();
  await tick(); assert.equal(f.readers.length,2);
  f.readers[1].onload(); await tick();
  assert.equal(f.cards.children[0].dataset.uploadState,'ready');
  assert.equal(f.images.snapshot().length,1);
  assert.equal(f.calls.filter(call=>call.path==='/attachments/stage').length,1);
});

test('new Team attachment layout places the draft list before the three pickers', async t => {
  const f=fixture(t,{draftsFirst:true});
  assert.equal(f.root.children[0],f.cards);
  assert.ok(Object.hasOwn(f.cards.attributes, 'data-no-session-swipe'));
  assert.equal(f.root.children[1].className,'image-toolbar');
  f.add.onclick(); f.choose.files=[new File(['sample'],'sample.mp4',{type:'video/mp4'})]; f.choose.onchange(); await tick();
  assert.equal(f.root.children[0].children[0].dataset.uploadState,'ready');
  assert.equal(f.root.children[1].children.slice(0,3).length,3);
});

test('a draft accepts ten attachments and refuses the eleventh', async t => {
  const f=fixture(t);
  f.add.onclick(); f.choose.files=Array.from({length:11},(_,i)=>new File(['fixture'],'clip-'+i+'.mp4',{type:'video/mp4'}));f.choose.onchange();
  for(let i=0;i<20&&f.images.busy;i++)await tick();
  assert.equal(f.images.snapshot().length,10);
  assert.equal(f.images.blocked,false);
  assert.match(f.status.textContent,/tối đa 10/);
  assert.ok(f.cards.children.every(card=>card.dataset.uploadState==='ready' && card.children[0].children[0].dataset.kind==='video'));
});
