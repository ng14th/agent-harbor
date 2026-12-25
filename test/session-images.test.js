import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, symlinkSync, rmSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { imageReferences, sessionWorkspaceImages } from '../server/modules/workspace/session-images.js';

test('workspace gallery uses references from its own session, not every new image in a shared cwd', () => {
  const root = mkdtempSync('/tmp/tm-image-scope-'), cwd = join(root, 'work'); mkdirSync(cwd);
  try {
    for (const file of ['first.png', 'second.png', 'with spaces.png']) writeFileSync(join(cwd, file), 'fixture');
    writeFileSync(join(root, 'outside.png'), 'private'); symlinkSync(join(root, 'outside.png'), join(cwd, 'escape.png'));
    const first = sessionWorkspaceImages(cwd, '![Own](first.png) ![Spaces](<with spaces.png>) escape.png ../outside.png');
    assert.deepEqual(first.map(row => row.name), ['first.png', 'with spaces.png']);
    assert.deepEqual(sessionWorkspaceImages(cwd, 'second.png').map(row => row.name), ['second.png']);
    assert.deepEqual(sessionWorkspaceImages(cwd, ''), []);
    assert.equal(first[0].source, join(realpathSync(cwd), 'first.png'));
    const cached = imageReferences('![Spaces](<with spaces.png>)').map(name => `[image](<${name}>)`).join('\n');
    assert.deepEqual(sessionWorkspaceImages(cwd, cached).map(row => row.name), ['with spaces.png']);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('image reference scanning handles long tokens and keeps file URI and Markdown paths',()=>{
  const output='z'.repeat(128*1024)+' /tmp/demo.png file:///tmp/photo.jpg ![Image](<with spaces.webp>)';
  assert.deepEqual(imageReferences(output),['/tmp/demo.png','file:///tmp/photo.jpg','with spaces.webp']);
});
