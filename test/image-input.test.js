import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate as nextTick } from 'node:timers/promises';
import { createImageInput, clearImageScope, openSessionImage, resetImageCaches } from '../apps/admin/src/features/workspace/images.js';
import { setLanguage } from '../apps/admin/src/app/i18n.js';

setLanguage('vi');

test('editing a prompt restores its scoped image preview and file without uploading either again', async () => {
  const attachments = [
    { source: 'harbor-image:original', name: 'original.png', path: '/private/original.png' },
    { source: 'harbor-file:original', name: 'notes.txt', path: '/private/notes.txt' },
  ];
  const calls = [], input = createImageInput(async (path, options) => {
    calls.push({ path, options });
    return { dataUrl: 'data:image/png;base64,original' };
  }, () => 'original-session');
  try {
    await input.restoreAttachments('original-session', attachments);
    assert.equal(input.hasImages, true);
    assert.equal(input.snapshot()[0].dataUrl, 'data:image/png;base64,original');
    assert.equal(input.snapshot()[1].file, true);
    assert.deepEqual(await input.prepare('original-session', input.snapshot()), attachments);
    assert.equal(calls.length, 1);
    assert.match(calls[0].path, /scopeId=original-session&source=harbor-image%3Aoriginal/);
    assert.equal(calls[0].options, undefined);
  } finally { input.dispose(); }
});

test('clipboard images stage immediately and commit only to the session that sends them', async () => {
  const previous = globalThis.FileReader;
  globalThis.FileReader = class { readAsDataURL() { this.result = 'data:image/png;base64,Zml4dHVyZQ=='; this.onload(); } };
  try {
    let scope = 'first', finish, calls = 0;
    const api = async (path, options) => {
      calls++;
      if (path === '/attachments/stage') {
        await new Promise(resolve => { finish = resolve; });
        return {};
      }
      assert.equal(JSON.parse(options.body).scopeId, 'first');
      return { items: [{ source: 'harbor-file:fixture', path: '/private/fixture.png', name: 'fixture.png' }] };
    };
    const input = createImageInput(api, () => scope);
    let prevented = false;
    const event = { preventDefault() { prevented = true; }, clipboardData: { items: [{ kind: 'file', type: 'image/png', getAsFile: () => ({ type: 'image/png', size: 10, name: 'fixture.png' }) }] } };
    assert.equal(input.paste(event), true); assert.equal(prevented, true); assert.equal(input.blocked, true);
    await nextTick(); assert.equal(calls, 1); assert.equal(input.hasImages, true);
    const images = input.snapshot();
    await assert.rejects(input.prepare('first', images), /Đợi đính kèm/);
    scope = 'second'; finish(); await nextTick();
    const prepared = await input.prepare('first', images);
    assert.equal(input.hasImages, false); scope = 'first'; assert.equal(input.hasImages, true);
    assert.match(input.prompt('Question', prepared), /harbor-file:fixture/);
    assert.match(input.prompt('', prepared), /Hãy xem và phân tích/);
    input.clear('first', images); assert.equal(input.hasImages, false);
    assert.equal(input.prompt('  echo test  '), '  echo test  '); input.dispose();
  } finally { if (previous) globalThis.FileReader = previous; else delete globalThis.FileReader; }
});
test('ordinary text paste and image paste without a selected session are left untouched', () => {
  const input = createImageInput(async () => { throw new Error('must not upload'); }, () => null);
  assert.equal(input.paste({}), false);
  const selected = createImageInput(async () => { throw new Error('must not upload'); }, () => 'scope');
  assert.equal(selected.paste({ clipboardData: { items: [{ kind: 'string', type: 'text/plain' }] } }), false);
});

test('rich text with an image representation remains text, while Safari image files without items are attached', async () => {
  const previous = globalThis.FileReader;
  globalThis.FileReader = class { readAsDataURL() { this.result = 'data:image/png;base64,Zml4dHVyZQ=='; this.onload(); } };
  const input = createImageInput(async () => ({}), () => 'one');
  try {
    const image = { type: 'image/png', size: 10, name: 'clipboard.png' };
    const rich = { clipboardData: { getData: () => 'pasted text', items: [{ kind: 'file', type: 'image/png', getAsFile: () => image }] }, preventDefault() { assert.fail('Text must not be consumed as an attachment'); } };
    assert.equal(input.paste(rich), false); assert.equal(input.hasImages, false);
    let prevented = false;
    assert.equal(input.paste({ clipboardData: { files: [image] }, preventDefault() { prevented = true; } }), true);
    await nextTick(); assert.equal(prevented, true); assert.equal(input.hasImages, true);
  } finally { input.dispose(); if (previous) globalThis.FileReader = previous; else delete globalThis.FileReader; }
});

test('language UI rebuild preserves image drafts in memory without uploading them twice', async () => {
  const previous = globalThis.FileReader;
  globalThis.FileReader = class { readAsDataURL() { this.result = 'data:image/png;base64,Zml4dHVyZQ=='; this.onload(); } };
  let original, restored, calls = 0;
  try {
    const api = async (path, options) => {
      calls++;
      const body = JSON.parse(options.body || '{}');
      if (path === '/attachments/stage') {
        assert.equal(body.name, 'Đang chạy.png');
        assert.equal(body.data, 'Zml4dHVyZQ==');
        return {};
      }
      assert.equal(body.scopeId, 'draft-session');
      return { items: [{ source: 'harbor-file:restored', path: '/private/fixture.png', name: 'Đang chạy.png' }] };
    };
    original = createImageInput(api, () => 'draft-session');
    original.paste({ preventDefault() {}, clipboardData: { items: [{ kind: 'file', type: 'image/png', getAsFile: () => ({ type: 'image/png', size: 10, name: 'Đang chạy.png' }) }] } });
    await nextTick();
    const state = original.captureState();
    original.dispose({ preserveDrafts: true });
    restored = createImageInput(api, () => 'draft-session');
    restored.restoreState(state);
    assert.equal(calls, 1);
    assert.equal(restored.hasImages, true);
    assert.equal(restored.snapshot()[0].name, 'Đang chạy.png');
    assert.equal(restored.snapshot()[0].dataUrl, 'data:image/png;base64,Zml4dHVyZQ==');
    const images = restored.snapshot();
    const prepared = await restored.prepare('draft-session', images);
    assert.equal(prepared[0].source, 'harbor-file:restored');
    assert.equal(calls, 2);
    restored.clear('draft-session', images);
    assert.equal(restored.hasImages, false);
  } finally {
    original?.dispose(); restored?.dispose();
    if (previous) globalThis.FileReader = previous; else delete globalThis.FileReader;
  }
});

test('pending image viewers cannot reopen after session cleanup, logout or server switching', async () => {
  const previous = globalThis.document;
  let created = 0;
  globalThis.document = { querySelectorAll: () => [], createElement() { created++; throw new Error('Expired preview must not open'); } };
  try {
    for (const cleanup of [() => clearImageScope('ending-preview'), resetImageCaches]) {
      resetImageCaches();
      let finish;
      const opening = openSessionImage(() => new Promise(resolve => { finish = resolve; }), 'ending-preview', 'harbor-image:fixture');
      cleanup();
      finish({ name: 'private.png', dataUrl: 'data:image/png;base64,fixture' });
      await opening;
    }
    assert.equal(created, 0);
  } finally { resetImageCaches(); if (previous === undefined) delete globalThis.document; else globalThis.document = previous; }
});

test('ending the session cancels an in-flight upload and cleans up its staged id', async () => {
  const previous = Object.fromEntries(['FileReader','addEventListener','removeEventListener','dispatchEvent'].map(key => [key, globalThis[key]]));
  const bus = new EventTarget();
  globalThis.addEventListener = bus.addEventListener.bind(bus); globalThis.removeEventListener = bus.removeEventListener.bind(bus); globalThis.dispatchEvent = bus.dispatchEvent.bind(bus);
  globalThis.FileReader = class { readAsDataURL() { this.result = 'data:image/png;base64,Zml4dHVyZQ=='; this.onload(); } };
  try {
    let finish, upload;
    const calls = [];
    const input = createImageInput(async (path, options) => {
      calls.push(path);
      if (options.method === 'POST') {
        upload = options;
        await new Promise(resolve => { finish = resolve; });
      }
      return {};
    }, () => 'ending');
    input.paste({ preventDefault() {}, clipboardData: { items: [{ kind: 'file', type: 'image/png', getAsFile: () => ({ type: 'image/png', size: 10, name: 'fixture.png' }) }] } });
    await nextTick(); assert.equal(input.hasImages, true);
    clearImageScope('ending'); assert.equal(input.hasImages, false); finish();
    await nextTick();
    assert.equal(upload.signal.aborted, true);
    assert.deepEqual(calls, ['/attachments/stage', '/attachments/stage/' + JSON.parse(upload.body).id]);
    assert.equal(input.hasImages, false);
    input.dispose();
  } finally { for (const [key,value] of Object.entries(previous)) { if (value === undefined) delete globalThis[key]; else globalThis[key] = value; } }
});


test('remote HTTP image paste works when randomUUID is unavailable', async t => {
  const reader = globalThis.FileReader;
  const uuid = Object.getOwnPropertyDescriptor(globalThis.crypto, 'randomUUID');
  Object.defineProperty(globalThis.crypto, 'randomUUID', { configurable: true, value: undefined });
  t.after(() => { if (uuid) Object.defineProperty(globalThis.crypto, 'randomUUID', uuid); else delete globalThis.crypto.randomUUID; });
  globalThis.FileReader = class { readAsDataURL() { this.result = 'data:image/png;base64,Zml4dHVyZQ=='; this.onload(); } };
  const input = createImageInput(async () => ({}), () => 'remote');
  t.after(() => { input.dispose(); if (reader === undefined) delete globalThis.FileReader; else globalThis.FileReader = reader; });
  for (let i = 0; i < 2; i++) {
    assert.equal(input.paste({ preventDefault() {}, clipboardData: { files: [{ type: 'image/png', size: 10, name: 'Windows.png' }] } }), true);
    await nextTick();
  }
  assert.equal(input.snapshot().length, 2);
  assert.notEqual(input.snapshot()[0].source, input.snapshot()[1].source);
});
