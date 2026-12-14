import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync, symlinkSync, statSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { createImageStore, promptImages } from '../server/modules/workspace/images.js';
import { createApiConversation } from '../server/modules/agents/api-agent.js';
import { sessionWorkspaceImages } from '../server/modules/workspace/session-images.js';

const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/WZkAAAAASUVORK5CYII=';
function fixture() {
  const directory = mkdtempSync('/tmp/tm-images-'), cwd = join(directory, 'workspace'); mkdirSync(cwd);
  const scope = { key: 'scope', cwd, createdAt: new Date(Date.now() - 1000).toISOString(), active: true };
  const store = createImageStore(directory, id => ['one','two'].includes(id) ? { ...scope, key: id === 'one' ? 'scope' : 'other', workspaceImages: () => sessionWorkspaceImages(cwd, id === 'one' ? 'generated.png' : '') } : null);
  return { directory, cwd, store };
}
test('file attachments keep their content, safe names, private permissions and session cleanup', () => {
  const { directory, cwd, store } = fixture();
  try {
    const input = { scopeId: 'one', name: '../../notes.txt', dataUrl: 'data:text/plain;base64,' + Buffer.from('Tiếng Việt\n<script>fixture</script>').toString('base64') };
    const file = store.uploadFile(input), other = store.uploadFile({ ...input, scopeId: 'two', name: 'other.txt' });
    assert.equal(file.name, 'notes.txt');
    assert.equal(readFileSync(file.path, 'utf8'), 'Tiếng Việt\n<script>fixture</script>');
    assert.equal(statSync(file.path).mode & 0o777, 0o600);
    assert.equal(statSync(join(file.path, '..')).mode & 0o777, 0o700);
    assert.ok(!file.path.startsWith(cwd + '/'));
    assert.deepEqual(store.list('one').images, []);
    assert.throws(() => store.read('two', file.source));
    assert.throws(() => store.uploadFile({ ...input, scopeId: 'missing' }), /Không tìm thấy/);
    assert.throws(() => store.uploadFile({ ...input, dataUrl: 'data:text/plain;base64,invalid' }), /không hợp lệ/);
    assert.throws(() => store.uploadFile({ ...input, dataUrl: 'data:application/octet-stream;base64,' + Buffer.alloc(1024 * 1024 + 1).toString('base64') }), /1 MB|không hợp lệ/);
    const empty = store.uploadFile({ ...input, name: '..', dataUrl: 'data:;base64,' });
    assert.equal(empty.name, 'attachment');
    store.clear('scope'); assert.ok(!existsSync(file.path)); assert.ok(!existsSync(empty.path)); assert.ok(existsSync(other.path));
    store.reap(new Set()); assert.ok(!existsSync(other.path));
  } finally { rmSync(directory, { recursive: true, force: true }); }
});
test('image storage validates bytes and scope, preserves private permissions and confines generated previews to the workspace', () => {
  const { directory, cwd, store } = fixture();
  try {
    const uploaded = store.upload({ scopeId: 'one', name: 'clip.png', dataUrl: 'data:image/png;base64,' + png });
    assert.equal(store.list('one').images.find(image => image.source === uploaded.source).kind, 'input');
    assert.equal(statSync(uploaded.path).mode & 0o777, 0o600);
    assert.equal(store.read('one', uploaded.source).dataUrl, 'data:image/png;base64,' + png);
    for (const source of [uploaded.path, 'file://' + uploaded.path]) {
      assert.equal(store.read('one', source).dataUrl, 'data:image/png;base64,' + png);
      assert.throws(() => store.read('two', source), /không thuộc/);
    }
    assert.throws(() => store.read('two', uploaded.source), /không thuộc/);
    assert.throws(() => store.upload({ scopeId: 'missing', dataUrl: 'data:image/png;base64,' + png }), /Không tìm thấy/);
    assert.throws(() => store.upload({ scopeId: 'one', dataUrl: 'data:image/jpeg;base64,' + png }), /không hợp lệ/);
    assert.throws(() => store.upload({ scopeId: 'one', dataUrl: 'data:image/png;base64,' + Buffer.from('<svg onload="alert(1)"></svg>').toString('base64') }), /Chỉ hỗ trợ/);
    const outside = join(directory, 'private.png'); writeFileSync(outside, Buffer.from(png, 'base64'));
    symlinkSync(outside, join(cwd, 'escape.png'));
    assert.throws(() => store.read('one', '../private.png'), /workspace/);
    assert.throws(() => store.read('one', 'escape.png'), /workspace/);
    writeFileSync(join(cwd, 'generated.png'), Buffer.from(png, 'base64'));
    assert.equal(store.read('one', 'generated.png').dataUrl, 'data:image/png;base64,' + png);
    assert.ok(store.list('one').images.some(image => image.name === 'generated.png'));
    assert.equal(store.list('one').images.find(image => image.name === 'generated.png').kind, 'workspace');
    assert.ok(!store.list('two').images.some(image => image.name === 'generated.png'));
    assert.throws(() => store.read('two', 'generated.png'), /phiên/);
    assert.ok(!store.list('two').images.some(image => image.source === uploaded.source));
    const images = promptImages('![clip](' + uploaded.source + ')', join(directory, 'images'), 'scope');
    assert.equal(images.length, 1); assert.equal(images[0].mime, 'image/png');
  } finally { rmSync(directory, { recursive: true, force: true }); }
});
test('all API providers receive real multimodal input, and generated Gemini images use compact saved references', async () => {
  const { directory, cwd, store } = fixture();
  try {
    const uploaded = store.upload({ scopeId: 'one', name: 'clip.png', dataUrl: 'data:image/png;base64,' + png });
    for (const provider of ['codex', 'claude', 'gemini']) {
      const key = join(directory, provider + '-key.json'), file = join(directory, provider + '-history.json');
      writeFileSync(key, JSON.stringify({ provider, apiKey: 'FIXTURE_ONLY' }));
      let outgoing;
      const fetcher = async (_url, options) => {
        outgoing = JSON.parse(options.body);
        const result = provider === 'codex' ? { choices: [{ message: { content: 'IMAGE_SEEN' } }] } : provider === 'claude' ? { content: [{ type: 'text', text: 'IMAGE_SEEN' }] } : { candidates: [{ content: { role: 'model', parts: [{ text: 'IMAGE_SEEN' }, { inlineData: { mimeType: 'image/png', data: png } }] } }] };
        return new Response(JSON.stringify(result));
      };
      const api = createApiConversation({ provider, model: 'fixture', credentialFile: key, file, sessionId: provider, cwd, fetcher, imageRoot: join(directory, 'images'), imageScope: 'scope' });
      const result = await api.request('Describe ![clip](' + uploaded.source + ')');
      assert.match(result, /IMAGE_SEEN/);
      if (provider === 'codex') assert.equal(outgoing.messages.at(-1).content[1].image_url.url, 'data:image/png;base64,' + png);
      if (provider === 'claude') assert.equal(outgoing.messages.at(-1).content[1].source.data, png);
      if (provider === 'gemini') { assert.equal(outgoing.contents.at(-1).parts[1].inlineData.data, png); assert.match(result, /harbor-image:/); }
      assert.ok(!readFileSync(file, 'utf8').includes(png)); api.close();
    }
    assert.ok(store.list('one').images.some(image => image.name === 'Ảnh AI tạo' && image.kind === 'generated'));
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

test('ending a scope removes only its managed images and old references no longer break future prompts', () => {
  const { directory, cwd, store } = fixture();
  try {
    const first = store.upload({ scopeId: 'one', dataUrl: 'data:image/png;base64,' + png });
    const second = store.upload({ scopeId: 'two', dataUrl: 'data:image/png;base64,' + png });
    writeFileSync(join(cwd, 'project.png'), Buffer.from(png, 'base64'));
    store.clear('scope');
    assert.throws(() => store.read('one', first.source));
    assert.equal(store.read('two', second.source).dataUrl, 'data:image/png;base64,' + png);
    assert.deepEqual(promptImages(first.source, join(directory, 'images'), 'scope'), []);
    assert.ok(readFileSync(join(cwd, 'project.png')).length > 0);
    store.reap(new Set(['other'])); assert.equal(store.read('two', second.source).name, 'Ảnh đính kèm');
    store.reap(new Set()); assert.throws(() => store.read('two', second.source));
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

test('unsent server-side uploads expire and idle resumable team drafts get a short send grace period', () => {
  const { directory, cwd } = fixture();
  try {
    const store = createImageStore(directory, id => ({ key: id, cwd, active: false, canResume: true, createdAt: new Date().toISOString() }));
    const staged = store.upload({ scopeId: 'paused', dataUrl: 'data:image/png;base64,' + png });
    store.reap(new Set()); assert.ok(existsSync(staged.path));
    store.reap(new Set(['paused'])); store.reap(new Set()); assert.ok(!existsSync(staged.path));
    const abandoned = store.upload({ scopeId: 'paused', dataUrl: 'data:image/png;base64,' + png });
    store.reap(new Set(), Date.now() + 5 * 60_000 + 1); assert.ok(!existsSync(abandoned.path));
  } finally { rmSync(directory, { recursive: true, force: true }); }
});
