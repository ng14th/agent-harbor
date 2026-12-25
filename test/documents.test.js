import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, symlinkSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { readSessionDocument } from '../server/modules/workspace/documents.js';
import { isDocumentLink, documentLinks } from '../common/document-links.js';
import { bindTerminalDocuments } from '../apps/admin/src/features/terminals/terminal-documents.js';
import { sessionMediaLinks } from '../common/session-media-links.js';

test('Markdown reads support absolute, relative, file URL, line suffix and nested document links', async () => {
  const root = mkdtempSync(join(tmpdir(), 'harbor-documents-')), cwd = join(root, 'workspace'); mkdirSync(cwd);
  const folder = join(cwd, 'docs'); mkdirSync(folder);
  const file = join(folder, 'Báo cáo.md'), content = '# Báo cáo\n\nĐã triển khai 🦀\n';
  writeFileSync(file, content); writeFileSync(join(folder, 'next.md'), '# Next');
  try {
    for (const source of [file, 'docs/Báo cáo.md', encodeURI(file) + ':12#L12', pathToFileURL(file).href]) {
      const result = await readSessionDocument({ cwd }, source);
      assert.equal(result.content, content); assert.equal(result.name, 'Báo cáo.md');
    }
    assert.equal((await readSessionDocument({ cwd }, 'next.md', file)).content, '# Next');
    assert.equal((await readSessionDocument({ cwd }, '../docs/Báo cáo.md', file)).content, content);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('document reads enforce workspace boundaries, UTF-8 text, size and valid session', async () => {
  const root = mkdtempSync(join(tmpdir(), 'harbor-document-guard-')), cwd = join(root, 'workspace'); mkdirSync(cwd);
  const outside = join(root, 'private.md'); writeFileSync(outside, 'private');
  symlinkSync(outside, join(cwd, 'escape.md')); writeFileSync(join(cwd, 'binary.md'), Buffer.from([0xff,0xfe]));
  writeFileSync(join(cwd, 'nul.md'), 'before\0after'); writeFileSync(join(cwd, 'large.md'), 'x'.repeat(1024 * 1024 + 1));
  mkdirSync(join(cwd, 'folder.md'));
  try {
    await assert.rejects(readSessionDocument(null, 'report.md'), { status: 404 });
    for (const source of [outside, '../private.md', 'escape.md']) await assert.rejects(readSessionDocument({ cwd }, source), { status: 403 });
    await assert.rejects(readSessionDocument({ cwd }, 'missing.md'), { status: 404 });
    await assert.rejects(readSessionDocument({ cwd }, 'large.md'), { status: 413 });
    for (const source of ['binary.md', 'nul.md', 'folder.md', '.env', 'https://example.com/report.md', '//example.com/report.md', 'javascript:report.md', 'file:///tmp/report.md%00']) await assert.rejects(readSessionDocument({ cwd }, source));
    await assert.rejects(readSessionDocument({ cwd }, 'anything.md', outside), { status: 403 });
    await assert.rejects(readSessionDocument({ cwd }, ['report.md']));
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('document link parsing preserves Markdown destinations and never claims external URLs', () => {
  for (const source of ['/tmp/report.md:12', 'docs/report.markdown', 'file:///tmp/report.md', 'C:\\project\\report.md']) assert.equal(isDocumentLink(source), true, source);
  for (const source of ['https://example.com/report.md', 'javascript:alert(1).md', 'javascript%3Aalert(1).md', '//example.com/a.md', '%2F%2Fexample.com/a.md', 'bad%00.md', '#heading', 'image.png']) assert.equal(isDocumentLink(source), false, source);
  const links = documentLinks('[Report](</tmp/report with spaces.md>) and docs/next.md:12 https://example.com/a.md');
  assert.deepEqual(links.map(link => link.source), ['/tmp/report with spaces.md', 'docs/next.md:12']);
});

test('document link parser handles long extension-free output and preserves supported destinations',()=>{
  const links=documentLinks('z'.repeat(128*1024)+' docs/report.md:12 file:///tmp/next.markdown [Report](</tmp/report with spaces.md>) https://example.test/private.md');
  assert.deepEqual(links.map(link=>link.source),['docs/report.md:12','file:///tmp/next.markdown','/tmp/report with spaces.md']);
});

test('phone terminal links span wrapped rows and account for wide characters before a path', () => {
  const source = '/workspace/docs/native-runtimes.md';
  const text = '🦀 ' + source, cols = 12, cells = [];
  for (const char of text) {
    cells.push({ getChars: () => char, getWidth: () => char === '🦀' ? 2 : 1 });
    if (char === '🦀') cells.push({ getChars: () => '', getWidth: () => 0 });
  }
  const lines = [];
  for (let offset = 0; offset < cells.length; offset += cols) lines.push({ isWrapped: offset > 0, getCell: column => cells[offset + column] });
  let provider, opened;
  bindTerminalDocuments({ cols, buffer: { active: { length: lines.length, getLine: index => lines[index] } }, registerLinkProvider(value) { provider = value; return { dispose() {} }; } }, value => { opened = value; });
  provider.provideLinks(2, links => {
    assert.equal(links.length, 1); assert.equal(links[0].text, source);
    assert.deepEqual(links[0].range.start, { x: 4, y: 1 });
    assert.ok(links[0].range.end.y >= 3);
    let prevented = false; links[0].activate({ preventDefault() { prevented = true; } });
    assert.equal(prevented, true); assert.equal(opened, source);
  });
});

test('attachment hyperlinks remain clickable across hard line breaks inserted by the CLI', () => {
  const source = 'harbor-file:cc12940e-aaf1-4dd3-b3f7-0b39a6a98d0a';
  const text = ['  IMG_6122.png (harbor-file:cc12940e-aaf1-4dd3-', '  b3f7-0b39a6a98d0a)'];
  const cols = 52, lines = text.map(line => ({ isWrapped: false,
    getCell: column => ({ getChars: () => line[column] || ' ', getWidth: () => 1 }) }));
  let provider;
  const opened = [];
  const terminal = { cols, rows: 2,
    element: { querySelector: () => ({ getBoundingClientRect: () => ({ left: 0, top: 0, right: cols * 10, bottom: 40, width: cols * 10, height: 40 }) }) },
    buffer: { active: { viewportY: 0, length: 2, getLine: row => lines[row] } },
    registerLinkProvider(value) { provider = value; return { dispose() {} }; },
  };
  const binding = bindTerminalDocuments(terminal, value => opened.push(value));
  for (const row of [1, 2]) {
    provider.provideLinks(row, links => {
      const attachments = links.filter(link => link.text.startsWith('harbor-'));
      assert.equal(attachments.length, 1);
      assert.equal(attachments[0].text, source);
      assert.equal(attachments[0].range.start.y, 1);
      assert.equal(attachments[0].range.end.y, 2);
      attachments[0].activate({ preventDefault() {} });
    });
    const x = row === 1 ? 25 : 5;
    assert.equal(binding.openAt({ clientX: x * 10 + 5, clientY: (row - 1) * 20 + 5, preventDefault() {} }), true);
  }
  assert.deepEqual(opened, [source, source, source, source]);
  binding.dispose();
});

test('wrapped attachment IDs normalize only whitespace and retain their displayed span', () => {
  for (const kind of ['file', 'image', 'folder']) {
    const source = 'harbor-' + kind + ':cc12940e-aaf1-4dd3-b3f7-0b39a6a98d0a';
    const text = 'File (' + source.replace('4dd3-', '4dd3-\n  ') + ')';
    const links = sessionMediaLinks(text);
    assert.equal(links.length, 1);
    assert.equal(links[0].source, source);
    assert.equal(text.slice(links[0].start, links[0].end).replace(/\s/g, ''), source);
  }
  assert.deepEqual(sessionMediaLinks('harbor-file:cc12940e-aaf1-4dd3-\n unrelated b3f7-0b39a6a98d0a'), []);
  assert.deepEqual(sessionMediaLinks('https://example.test/harbor-file:cc12940e-aaf1-4dd3-\n  b3f7-0b39a6a98d0a'), []);
});

test('tapping an underlined caption resolves its target and disposal cancels a pending open', async () => {
  const label = 'báo cáo triển khai', cols = 10;
  const cells = [...label].map(char => ({ getChars: () => char, getWidth: () => 1, isUnderline: () => true }));
  const lines = [0, 10].map(offset => ({ isWrapped: offset > 0, getCell: column => cells[offset + column] }));
  const terminal = { cols, rows: 2, element: { querySelector: () => ({ getBoundingClientRect: () => ({ left: 0, top: 0, right: 100, bottom: 40, width: 100, height: 40 }) }) },
    buffer: { active: { viewportY: 0, length: 2, getLine: index => lines[index] } }, registerLinkProvider: () => ({ dispose() {} }) };
  const opened = [], resolved = [];
  const binding = bindTerminalDocuments(terminal, source => opened.push(source), async value => { resolved.push(value); return '/work/report.md'; });
  assert.equal(binding.openAt({ clientX: 25, clientY: 30 }), true);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(resolved, [label]); assert.deepEqual(opened, ['/work/report.md']);
  assert.equal(binding.openAt({ clientX: 101, clientY: 30 }), false);
  binding.openAt({ clientX: 25, clientY: 10 }); binding.dispose();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(opened.length, 1);
});
