import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, symlinkSync, rmSync, utimesSync } from 'node:fs';
import { join } from 'node:path';
import { codexImages } from '../server/modules/workspace/codex-images.js';
import { createImageStore } from '../server/modules/workspace/images.js';

test('Codex previews include referenced generated files outside cwd, reject unrelated, old and escaping files, and expire with the session', () => {
  const directory = mkdtempSync('/tmp/tm-codex-images-');
  try {
    const profile = join(directory, 'codex'), generated = join(profile, 'generated_images', 'thread'), cwd = join(directory, 'workspace');
    mkdirSync(generated, { recursive: true }); mkdirSync(cwd);
    const name = 'exec-533312c9-3ca8-4916-aaa6-bb6a0e4f38b1.png';
    const other = 'exec-00000000-0000-4000-8000-000000000000.png';
    const old = 'exec-00000000-0000-4000-8000-000000000001.png';
    const escape = 'exec-00000000-0000-4000-8000-000000000002.png';
    const data = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/WZkAAAAASUVORK5CYII=', 'base64');
    for (const file of [name, other, old]) writeFileSync(join(generated, file), data);
    utimesSync(join(generated, old), new Date(0), new Date(0));
    writeFileSync(join(directory, 'private.png'), data); symlinkSync(join(directory, 'private.png'), join(generated, escape));
    const scope = { key: 'one', cwd, createdAt: new Date(Date.now() - 1000).toISOString(), active: true };
    scope.generatedImages = () => codexImages(profile, `Generated image: ${name}\n${old}\n${escape}`, scope.createdAt);
    const store = createImageStore(directory, () => scope);
    assert.deepEqual(store.list('one').images.map(image => image.name), [name]);
    assert.equal(store.list('one').images[0].kind, 'generated');
    for (const source of [name, join(generated, name), 'file://' + join(generated, name)]) assert.equal(store.read('one', source).dataUrl, 'data:image/png;base64,' + data.toString('base64'));
    for (const source of [join(generated, other), join(generated, old), join(generated, escape)]) assert.throws(() => store.read('one', source), /workspace/);
    scope.active = false;
    assert.deepEqual(store.list('one').images, []);
    assert.throws(() => store.read('one', name), /kết thúc phiên/);
  } finally { rmSync(directory, { recursive: true, force: true }); }
});
