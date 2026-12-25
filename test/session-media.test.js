import { sessionMediaSource, sessionMediaLinks, findSessionMedia } from '../common/session-media-links.js';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { randomUUID } from 'node:crypto';
import { attachmentChunk } from '../common/attachment-limits.js';
import { createSessionAttachments } from '../server/modules/workspace/session-attachments.js';
import { createImageStore, isScopedAttachmentFile, promptImages } from '../server/modules/workspace/images.js';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { createSessionMedia, mediaReferences } from '../server/modules/workspace/session-media.js';
import { ensureSessionOutput } from '../server/modules/workspace/session-output.js';
import { workspaceTool } from '../server/modules/agents/api-agent.js';
import { attachmentPrompt } from '../common/attachment-prompt.js';
import { appendMediaReferences } from '../apps/admin/src/features/workspace/session-media.js';

test('media references keep paths with spaces and separate bare names, without duplicated substrings', () => {
  const text = 'Created [Word](<out/My brief.docx>), ' + '\x60out/quick video.mp4\x60 and image.png';
  assert.deepEqual(mediaReferences(text), ['out/My brief.docx', 'out/quick video.mp4', 'image.png']);
});

test('media reference scanning handles long extension-free tokens without dropping valid paths', () => {
  const long = 'z'.repeat(128 * 1024);
  const text = long + ' /tmp/brief.pdf file:///tmp/photo.png ' +
    '[Word](<out/My brief.docx>) ' + '\x60out/quick video.mp4\x60';
  assert.deepEqual(mediaReferences(text), ['out/My brief.docx', 'out/quick video.mp4', '/tmp/brief.pdf', 'file:///tmp/photo.png']);
});

test('code change paths are not collected as media, including links and quoted configuration paths', () => {
  const text = 'Updated src/app.js `src/new file.py` [config](package.json) "tsconfig.json" ' +
    '[schema](schema%2Ejson) Dockerfile src/ `README.md` plans/fix.md [report](report.pdf) demo.png';
  assert.deepEqual(mediaReferences(text).sort(), ['README.md', 'demo.png', 'plans/fix.md', 'report.pdf']);
});

test('repository documents and assets are excluded from discovery and old copies while explicit deliverables remain', async () => {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'harbor-repo-media-')));
  try {
    const cwd = join(base, 'project'), state = join(base, 'state');
    mkdirSync(cwd); mkdirSync(state); mkdirSync(join(cwd, 'docs'));
    execFileSync('git', ['init', '-q', cwd]);
    for (const name of ['README.md', 'docs/session-media.md', 'docs/v1.2.3.md', 'docs/new-plan.md', 'docs/logo.png']) {
      writeFileSync(join(cwd, name), name);
    }
    execFileSync('git', ['-C', cwd, 'add', 'README.md', 'docs/session-media.md', 'docs/v1.2.3.md']);
    const output = ensureSessionOutput(state, 'one');
    writeFileSync(join(output, 'requested-plan.md'), '# Requested plan');
    writeFileSync(join(state, 'session-media', 'one', 'index.json'), JSON.stringify([
      { key: 'README.md', path: join(cwd, 'README.md'), stored: 'artifacts/README.md', version: 'old' },
      { key: 'docs/session-media.md', path: join(cwd, 'docs/session-media.md'), stored: 'artifacts/docs/session-media.md', version: 'old' },
    ]));
    const attachments = createSessionAttachments(state);
    const upload = attachments.stage({ id: randomUUID(), device: 'host', kind: 'file', path: join(cwd, 'README.md') });
    const published = attachments.publish('one', [upload.id]); published.release();
    const expected = ['output:requested-plan.md', published.items[0].source].sort();
    const images = { list: () => ({ images: [{ source: join(cwd, 'docs/logo.png'), kind: 'workspace', name: 'logo.png', version: 'old' }] }) };
    let archived = false;
    const scope = () => ({ key: 'one', cwd, archived,
      output: () => 'README.md docs/session-media.md docs/v1.2.3.md docs/new-plan.md docs/logo.png' });
    const media = createSessionMedia(scope, images, state);
    assert.deepEqual((await media.list('one')).items.map(row => row.key).sort(), expected);
    await assert.rejects(media.read('one', 'README.md', 'old', 'preview', 0), { status: 404 });
    await assert.rejects(media.read('one', join(cwd, 'docs/logo.png'), 'old', 'preview', 0), { status: 404 });
    const subdirectory = createSessionMedia(() => ({ ...scope(), cwd: join(cwd, 'docs') }), images, state);
    assert.deepEqual((await subdirectory.list('one')).items.map(row => row.key).sort(), expected);
    writeFileSync(join(base, 'requested-report.md'), '# Report outside the repository');
    const parent = createSessionMedia(() => ({ key: 'parent', cwd: base, output: () => 'project/README.md requested-report.md' }),
      { list: () => ({ images: [] }) }, state);
    assert.deepEqual((await parent.list('parent')).items.map(row => row.key), ['requested-report.md']);
    // Linked Git worktrees use a .git file rather than a directory.
    rmSync(join(cwd, '.git'), { recursive: true });
    writeFileSync(join(cwd, '.git'), 'gitdir: ../repository/worktrees/project\n');
    const worktree = createSessionMedia(scope, images, state);
    assert.deepEqual((await worktree.list('one')).items.map(row => row.key).sort(), expected);
    archived = true;
    const reopened = createSessionMedia(scope, { list: () => ({ images: [] }) }, state);
    assert.deepEqual((await reopened.list('one')).items.map(row => row.key).sort(), expected);
    const withoutCwd = createSessionMedia(() => ({ key: 'one', archived }), { list: () => ({ images: [] }) }, state);
    assert.deepEqual((await withoutCwd.list('one')).items.map(row => row.key).sort(), expected);
  } finally { rmSync(base, { recursive: true, force: true }); }
});

test('workspace code and configuration stay out of media and retained copies in active and archived sessions', async () => {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'harbor-code-change-media-')));
  try {
    const cwd = join(base, 'project'), state = join(base, 'state');
    mkdirSync(cwd); mkdirSync(state); mkdirSync(join(cwd, 'src'));
    for (const name of ['src/app.js', 'src/new.py', 'package.json', 'README.md', 'plan.md', 'demo.png']) {
      writeFileSync(join(cwd, name), name);
    }
    const output = ensureSessionOutput(state, 'one'), folder = join(output, '..');
    // A previous app version may already have retained project code.
    writeFileSync(join(folder, 'index.json'), JSON.stringify([
      { key: 'src/app.js', stored: 'artifacts/src/app.js', version: 'old' },
      { key: 'package.json', stored: 'artifacts/package.json', version: 'old' },
    ]));
    let archived = false;
    const media = createSessionMedia(() => ({ key: 'one', cwd, archived,
      output: () => 'src/app.js src/new.py package.json README.md plan.md demo.png src/' }),
    { list: () => ({ images: [] }) }, state);
    const expected = ['README.md', 'demo.png', 'plan.md'];
    assert.deepEqual((await media.list('one')).items.map(row => row.key).sort(), expected);
    assert.equal(existsSync(join(folder, 'artifacts', 'src', 'new.py')), false);
    assert.deepEqual(JSON.parse(readFileSync(join(folder, 'index.json'), 'utf8')).map(row => row.key).sort(), expected);
    await assert.rejects(media.read('one', 'src/app.js', 'old', 'preview', 0), { status: 404 });
    archived = true;
    const reopened = createSessionMedia(() => ({ key: 'one', archived }), { list: () => ({ images: [] }) }, state);
    assert.deepEqual((await reopened.list('one')).items.map(row => row.key).sort(), expected);
  } finally { rmSync(base, { recursive: true, force: true }); }
});

test('new attachment text and media replies show named links without storage paths', () => {
  const file = { source: 'harbor-file:' + randomUUID(), name: 'report [1].pdf', path: '/private/harbor/inputs/report.pdf' };
  const prompt = attachmentPrompt('Review', [file]);
  assert.ok(prompt.includes('[report \\[1\\].pdf](' + file.source));
  assert.ok(!prompt.includes(file.path));
  const [link] = sessionMediaLinks(prompt);
  assert.equal(link.source, file.source);
  assert.equal(prompt.slice(link.start, link.end), 'report \\[1\\].pdf');
  const input = { value: 'Review', setSelectionRange() {}, dispatchEvent() {} };
  appendMediaReferences(input, [file, { name: 'my clip.mp4', source: 'output:my clip.mp4', path: '/private/harbor/output/my clip.mp4' }]);
  assert.ok(input.value.includes('[my clip.mp4](output:my%20clip.mp4'));
  assert.ok(!input.value.includes('/private/harbor/'));
  assert.equal(findSessionMedia([{ key: 'output:my clip.mp4' }], 'output:my%20clip.mp4').key, 'output:my clip.mp4');
});
test('session media scopes files to referenced workspace paths, checks revisions and returns complete binary chunks', async () => {
  const base = mkdtempSync(join(tmpdir(), 'harbor-media-test-')), cwd = join(base, 'work');
  try {
    mkdirSync(cwd);
    mkdirSync(join(cwd, '.private')); writeFileSync(join(cwd, '.private', 'local.txt'), 'hidden');
    writeFileSync(join(base, 'outside.md'), 'private'); symlinkSync(join(base,'outside.md'), join(cwd,'alias.md'));
    writeFileSync(join(cwd,'report.md'), '# Scoped report');
    writeFileSync(join(cwd,'not-shared.md'), 'not mentioned');
    writeFileSync(join(cwd,'not-a-pdf.pdf'), '<html>private</html>');
    const mp4 = Buffer.alloc(600000, 0x42); mp4.write('ftyp', 4);
    writeFileSync(join(cwd,'clip.mp4'), mp4);
    let scopes = {
      one: { key: 'one', cwd, output:()=> 'report.md clip.mp4 not-a-pdf.pdf alias.md ../outside.md .private/local.txt https://example.test/not-shared.md' },
      two: { key: 'two', cwd, output:()=> 'not-shared.md' }
    };
    const api = createSessionMedia(id=>scopes[id], { list:()=>({images:[]}) });
    const {items} = await api.list('one');
    assert.deepEqual(items.map(x=>x.key).sort(), ['clip.mp4','not-a-pdf.pdf','report.md']);
    const report=items.find(x=>x.key==='report.md'), clip=items.find(x=>x.key==='clip.mp4'), invalid=items.find(x=>x.key==='not-a-pdf.pdf');
    assert.equal((await api.read('one',report.key,report.version,'preview',0)).text, '# Scoped report');
    assert.equal((await api.read('one',report.key,report.version,'reply',0)).path.endsWith('/report.md'),true);
    assert.equal(clip.tab,'videos');
    const head=await api.read('one',clip.key,clip.version,'preview',0);
    const tail=await api.read('one',clip.key,clip.version,'preview',head.next);
    assert.equal(tail.next,null);
    assert.deepEqual(Buffer.concat([Buffer.from(head.data,'base64'),Buffer.from(tail.data,'base64')]),mp4);
    await assert.rejects(api.read('one',invalid.key,invalid.version,'preview',0), {status:415});
    assert.ok((await api.read('one',invalid.key,invalid.version,'download',0)).data);
    await assert.rejects(api.read('one',clip.key,clip.version,'download',1), {status:400});
    await assert.rejects(api.read('two',report.key,report.version,'preview',0), {status:404});
    writeFileSync(join(cwd,'report.md'), 'new version with a different size');
    await assert.rejects(api.read('one',report.key,report.version,'reply',0), {status:409});
    delete scopes.one;
    await assert.rejects(api.read('one',clip.key,clip.version,'download',0), {status:404});
  } finally {rmSync(base,{recursive:true,force:true});}
});
test('Word preview extracts server-side text without following document relationships', {skip:spawnSync('zip',['-v']).status!==0}, async () => {
  const base=mkdtempSync(join(tmpdir(),'harbor-docx-test-'));
  try {
    mkdirSync(join(base,'word'));
    writeFileSync(join(base,'word','document.xml'), '<w:document xmlns:w="test"><w:p><w:r><w:t>First &amp; second</w:t></w:r></w:p><w:p><w:r><w:t>Next paragraph</w:t></w:r></w:p></w:document>');
    writeFileSync(join(base,'word','private.xml'),'<secret>ignore</secret>');
    execFileSync('zip',['-q','test.docx','word/document.xml','word/private.xml'],{cwd:base});
    const api=createSessionMedia(()=>({key:'fixture',cwd:base,output:()=> 'test.docx'}),{list:()=>({images:[]})});
    const [file]=(await api.list('fixture')).items;
    assert.equal(file.format,'docx');
    assert.equal((await api.read('fixture',file.key,file.version,'preview',0)).text,'First & second\nNext paragraph');
    assert.deepEqual(Buffer.from((await api.read('fixture',file.key,file.version,'download',0)).data,'base64'),readFileSync(join(base,'test.docx')));
  } finally {rmSync(base,{recursive:true,force:true});}
});

test('recognizes a local SVG link and selects exactly its listed image', () => {
  assert.deepEqual(sessionMediaLinks('Created agent-logo.svg.')[0], { source:'agent-logo.svg',start:8,end:22 });
  assert.equal(sessionMediaSource('https://example.test/logo.svg'),null);
  assert.equal(sessionMediaSource('file://example.test/logo.svg'),null);
  assert.equal(sessionMediaSource('file:///work/agent-logo.svg'),'/work/agent-logo.svg');
  const item={ format:'svg',key:'agent-logo.svg',path:'/work/agent-logo.svg' };
  assert.equal(findSessionMedia([item],'./agent-logo.svg'),item);
  assert.equal(findSessionMedia([item],'/wrong/agent-logo.svg'),null);
});

test('video links match exact listed media while external web URLs stay external', () => {
  const scope = { origin: 'https://harbor.test', cwd: '/work' };
  const item = { key: 'clips/demo two.mp4', path: '/work/clips/demo two.mp4', format: 'video', tab: 'videos' };
  const other = { ...item, key: 'demo two.mp4', path: '/work/demo two.mp4' };
  assert.equal(sessionMediaSource('https://harbor.test/work/clips/demo%20two.mp4', scope), item.path);
  assert.equal(sessionMediaSource('https://harbor.test/workspace/clips/demo.mp4', scope), null);
  assert.equal(sessionMediaSource('https://cdn.test/work/clips/demo.mp4', scope), null);
  assert.equal(sessionMediaSource('file:///work/a.webm'), '/work/a.webm');
  assert.deepEqual(sessionMediaLinks('See [video](<clips/demo two.mp4>)').map(row => row.source), ['clips/demo two.mp4']);
  assert.deepEqual(sessionMediaLinks('See clip.mp4.bad and https://cdn.test/clip.mp4.'), []);
  assert.equal(findSessionMedia([other, item], '/work/clips/demo%20two.mp4'), item);
  assert.equal(findSessionMedia([other, item], './clips/demo%20two.mp4'), item);
  assert.equal(findSessionMedia([other, item], '/different/demo%20two.mp4'), null);
});

test('managed artifacts survive app recreation, archive and missing originals, and clear only the deleted session', async () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'harbor-media-persist-')));
  const cwd = join(root, 'project'), stateDir = join(root, 'state');
  try {
    mkdirSync(cwd); mkdirSync(stateDir);
    const original = join(cwd, 'report.md'), other = join(cwd, 'other.txt');
    writeFileSync(original, '# Original'); writeFileSync(other, 'other workspace file');
    const scopes = {
      one: { key: 'one', cwd, output: () => 'report.md' },
      two: { key: 'two', cwd, output: () => 'other.txt' },
    };
    const open = () => createSessionMedia(id => scopes[id], { list: () => ({ images: [] }) }, stateDir);
    const first = open();
    const [one, two] = await Promise.all([first.list('one'), first.list('two')]);
    const [report] = one.items;
    assert.equal(report.retained, true);
    assert.equal(Object.hasOwn(report, 'stored'), false);
    assert.equal((await first.read('one', report.key, report.version, 'reply', 0)).path.startsWith(join(stateDir, 'session-media', 'one')), true);
    assert.equal(readFileSync(original, 'utf8'), '# Original');
    rmSync(original);
    scopes.one = { key: 'one', archived: true };
    const reopened = open();
    assert.deepEqual((await reopened.list('one')).items, [report]);
    assert.equal((await reopened.read('one', report.key, report.version, 'preview', 0)).text, '# Original');
    await assert.rejects(reopened.read('one', report.key, report.version, 'reply', 0), { status: 409 });
    assert.equal((await reopened.list('two')).items[0].key, two.items[0].key);
    writeFileSync(original, '# Separate workspace copy');
    delete scopes.one;
    await reopened.clear('one');
    assert.equal(existsSync(join(stateDir, 'session-media', 'one')), false);
    assert.equal(existsSync(join(stateDir, 'session-media', 'two')), true);
    assert.equal(readFileSync(original, 'utf8'), '# Separate workspace copy');
    await assert.rejects(reopened.list('one'), { status: 404 });
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('explicit code deliverables and named siblings keep their basenames in the session output directory', async () => {
  const base=realpathSync(mkdtempSync(join(tmpdir(),'harbor-code-artifacts-')));
  try {
    const cwd=join(base,'project'), state=join(base,'local');
    mkdirSync(cwd); mkdirSync(state);
    const output=ensureSessionOutput(state,'one');
    writeFileSync(join(output,'agent-profile.json'),'{"name":"sample"}');
    const script='from pathlib import Path\nprint(Path(__file__).with_name("agent-profile.json").read_text())\n';
    writeFileSync(join(output,'read_agent_profile.py'),script);
    writeFileSync(join(output,'specimen.html'),'<h1>Rendered as literal code</h1>');
    writeFileSync(join(cwd,'read_agent_profile.py'),'project edit');
    writeFileSync(join(cwd,'.env'),'SECRET=sample');
    writeFileSync(join(output,'Dockerfile'),'FROM scratch');
    writeFileSync(join(output,'artifact.blob'),Buffer.from([1,2,3,4]));
    symlinkSync(join(cwd,'.env'),join(output,'outside.txt'));
    let archived=false;
    const api=createSessionMedia(id=>id==='one'?{key:id,cwd,archived,output:()=> 'Files: agent-profile.json read_agent_profile.py specimen.html .env'}:null,
      { list:()=>({images:[]}) },state);
    const list=(await api.list('one')).items;
    assert.deepEqual(list.map(row=>row.name).sort(),['Dockerfile','agent-profile.json','artifact.blob','read_agent_profile.py','specimen.html']);
    const row=Object.fromEntries(list.map(item=>[item.name,item]));
    assert.equal(row['read_agent_profile.py'].tab,'other');
    assert.equal(row['read_agent_profile.py'].format,'code');
    const read=(name,purpose='preview')=>api.read('one',row[name].key,row[name].version,purpose,0);
    assert.equal((await read('read_agent_profile.py')).text,script);
    assert.equal((await read('specimen.html')).text,'<h1>Rendered as literal code</h1>');
    assert.equal((await read('Dockerfile')).text,'FROM scratch');
    assert.deepEqual(Buffer.from((await read('artifact.blob','download')).data,'base64'),Buffer.from([1,2,3,4]));
    const storedPy=(await read('read_agent_profile.py','reply')).path;
    const storedJson=(await read('agent-profile.json','reply')).path;
    assert.equal(storedPy,join(output,'read_agent_profile.py'));
    assert.equal(storedJson,join(output,'agent-profile.json'));
    assert.equal(readFileSync(storedJson,'utf8'),'{"name":"sample"}');
    archived=true;
    assert.equal((await api.list('one')).items.length,5);
    await api.clear('one');
    assert.equal(existsSync(output),false);
    assert.equal(existsSync(join(cwd,'read_agent_profile.py')),true);
  } finally {rmSync(base,{recursive:true,force:true});}
});

test('M4A and WAV have a dedicated Audio category and reject impostor previews', async () => {
  const cwd = realpathSync(mkdtempSync(join(tmpdir(), 'harbor-audio-media-')));
  try {
    const m4a = Buffer.from([0,0,0,24,0x66,0x74,0x79,0x70,0x4d,0x34,0x41,0x20,0,0,0,0,0,0,0,0,0,0,0,0]);
    writeFileSync(join(cwd, 'hello.m4a'), m4a);
    writeFileSync(join(cwd, 'hello.wav'), Buffer.from('RIFF0000WAVEfmt '));
    writeFileSync(join(cwd, 'impostor.mp3'), '<html>not audio</html>');
    writeFileSync(join(cwd, 'unreferenced.m4a'), m4a);
    const media=createSessionMedia(id=>id==='test' ? {key:'test',cwd,output:()=> 'hello.m4a hello.wav impostor.mp3'} : null, {list:()=>({images:[]})});
    const files = (await media.list('test')).items;
    assert.equal(files.length, 3);
    assert.ok(files.every(item => item.tab === 'audio' && item.format === 'audio'));
    const [good, invalid] = ['hello.m4a','impostor.mp3'].map(name => files.find(item => item.name === name));
    assert.equal(good.mime, 'audio/mp4');
    assert.deepEqual(Buffer.from((await media.read('test',good.key,good.version,'preview',0)).data,'base64'),m4a);
    await assert.rejects(media.read('test',invalid.key,invalid.version,'preview',0), {status:415});
    assert.equal(findSessionMedia(files, './hello.m4a'), good);
    assert.equal(sessionMediaSource('https://cdn.test/hello.m4a'), null);
  } finally { rmSync(cwd,{recursive:true,force:true}); }
});

test('a loopback URL for a workspace audio file resolves locally on mobile without trusting other sites', async () => {
  const { sessionMediaSource } = await import('../common/session-media-links.js');
  const scope = { cwd: '/Users/dev/project', origin: 'https://harbor.example.com' };
  const path = '/Users/dev/project/xin-chao-nguyen.m4a';
  assert.equal(sessionMediaSource(path, scope), path);
  assert.equal(sessionMediaSource('http://localhost:4310' + path, scope), path);
  assert.equal(sessionMediaSource('http://127.0.0.1:4310' + path, scope), path);
  assert.equal(sessionMediaSource('https://example.com' + path, scope), null);
  assert.equal(sessionMediaSource('http://localhost:4310/Users/dev/elsewhere/test.m4a', scope), null);
});


test('client and host attachments persist by session and folders retain metadata only', async () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'harbor-attachments-')));
  try {
    const scope = { key: 'one', cwd: root, active: true, output: () => '' };
    const scopes = { one: scope, two: { ...scope, key: 'two' } };
    const images = createImageStore(root, id => scopes[id]);
    const media = createSessionMedia(id => scopes[id], images, root);
    const attachments = createSessionAttachments(root);
    const video = Buffer.alloc(attachmentChunk + 4, 0x42); video.write('ftyp', 4);
    const clip = { id: randomUUID(), device: 'client', kind: 'file', name: 'Demo clip.mp4', size: video.length };
    attachments.stage({ ...clip, offset: 0, last: false, data: video.subarray(0, attachmentChunk).toString('base64') });
    assert.throws(() => attachments.publish('one', [clip.id]), /Đính kèm/);
    attachments.stage({ ...clip, offset: attachmentChunk, last: true, data: video.subarray(attachmentChunk).toString('base64') });
    const folderPath = join(root, 'host.folder');
    mkdirSync(folderPath); writeFileSync(join(folderPath, 'private.txt'), 'keep it on the host');
    const filePath = join(root, 'Notes.txt'); writeFileSync(filePath, 'original');
    const file = attachments.stage({ id: randomUUID(), device: 'host', kind: 'file', path: filePath });
    const folder = attachments.stage({ id: randomUUID(), device: 'host', kind: 'folder', path: folderPath });
    const emptyFolder = attachments.stage({ id: randomUUID(), device: 'client', kind: 'folder', name: 'Empty' });
    assert.throws(() => attachments.publish('one', [clip.id, randomUUID()]), { code: 'ENOENT' });
    assert.deepEqual((await media.list('one')).items, []);
    const ids = [clip.id, file.id, folder.id, emptyFolder.id];
    const saved = attachments.publish('one', ids);
    saved.release();
    assert.deepEqual(attachments.publish('one', ids).items, saved.items);
    assert.deepEqual(images.attachments('one', saved.items), saved.items);
    assert.throws(() => images.attachments('two', saved.items));
    assert.equal(isScopedAttachmentFile(join(root, 'images'), 'one', saved.items[1].path), true);
    assert.equal(isScopedAttachmentFile(join(root, 'images'), 'two', saved.items[1].path), false);
    const attachmentScope = { root: join(root, 'images'), scope: 'one' };
    assert.equal(workspaceTool('read_file', { path: saved.items[1].source }, root, [], false, [], attachmentScope), 'original');
    assert.match(workspaceTool('read_file', { path: saved.items[1].source }, root, [], false, [], { ...attachmentScope, scope: 'two' }), /denied/);
    assert.match(workspaceTool('write_file', { path: saved.items[1].source, content: 'changed' }, root, [], false, [], attachmentScope), /denied/);
    rmSync(filePath);
    const rows = (await media.list('one')).items;
    assert.equal(rows.length, 4);
    const notes = rows.find(row => row.name === 'Notes.txt');
    assert.equal((await media.read('one', notes.key, notes.version, 'preview', 0)).text, 'original');
    const clipRow = rows.find(row => row.key === saved.items[0].source);
    assert.equal(clipRow.tab, 'videos');
    const head = await media.read('one', clipRow.key, clipRow.version, 'preview', 0);
    const tail = await media.read('one', clipRow.key, clipRow.version, 'preview', head.next);
    assert.deepEqual(Buffer.concat([Buffer.from(head.data, 'base64'), Buffer.from(tail.data, 'base64')]), video);
    const folderRow = rows.find(row => row.name === 'host.folder');
    assert.equal(folderRow.path, '');
    assert.equal(folderRow.format, 'folder');
    assert.deepEqual(await media.read('one', folderRow.key, folderRow.version, 'preview', 0), { folder: true });
    await assert.rejects(media.read('one', folderRow.key, folderRow.version, 'download', 0), { status: 415 });
    await assert.rejects(media.read('two', clipRow.key, clipRow.version, 'download', 0), { status: 404 });
    assert.equal(JSON.stringify(rows).includes('private.txt'), false);
    const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/WZkAAAAASUVORK5CYII=';
    const image = attachments.stage({ id: randomUUID(), device: 'client', kind: 'file', name: 'pasted.png', offset: 0, last: true, data: png, size: Buffer.from(png, 'base64').length });
    const published = attachments.publish('one', [image.id]); published.release();
    const [reference] = published.items;
    assert.deepEqual(promptImages(reference.source, join(root, 'images'), 'one').map(row => row.path), [reference.path]);
    assert.deepEqual(promptImages(reference.source, join(root, 'images'), 'two'), []);
    scopes.one = { key: 'one', archived: true };
    assert.equal((await media.list('one')).items.length, 5);
    await media.clear('one');
    assert.equal(existsSync(join(root, 'session-media', 'one')), false);
    assert.equal(existsSync(join(folderPath, 'private.txt')), true);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('the original host forwards selected files and folder names into an SSH session', async () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'harbor-host-attachments-')));
  try {
    const local = createSessionAttachments(root);
    const destination = join(root, 'ssh');
    mkdirSync(destination);
    const remote = createSessionAttachments(destination);
    const bytes = Buffer.alloc(attachmentChunk + 12, 0x42);
    const file = join(root, 'from-host.dat');
    writeFileSync(file, bytes);
    const send = async body => ({ status: 201, body: remote.stage(body) });
    const fileResult = await local.forwardHost({ id: randomUUID(), device: 'host', kind: 'file', path: file }, send);
    const folderResult = await local.forwardHost({ id: randomUUID(), device: 'host', kind: 'folder', path: destination }, send);
    const saved = remote.publish('one', [fileResult.body.id, folderResult.body.id]);
    saved.release();
    assert.equal(saved.items[0].name, 'from-host.dat');
    assert.deepEqual(readFileSync(saved.items[0].path), bytes);
    assert.equal(saved.items[1].name, 'ssh');
    assert.equal(saved.items[1].path, '');
    assert.equal(existsSync(join(root, 'attachment-staging', fileResult.body.id)), false);

    const cancelledId = randomUUID();
    let acknowledge;
    const forwarding = local.forwardHost({ id: cancelledId, device: 'host', kind: 'file', path: file }, async chunk => {
      try {
        const response = await send(chunk);
        if (chunk.offset === 0) await new Promise(resolve => { acknowledge = resolve; });
        return response;
      } catch (error) { return { status: error.status }; }
    });
    await new Promise(resolve => setImmediate(resolve));
    remote.discard(cancelledId);
    acknowledge();
    assert.equal((await forwarding).status, 409);
    assert.equal(existsSync(join(destination, 'attachment-staging', cancelledId)), false);
    assert.equal(existsSync(join(root, 'attachment-staging', cancelledId)), false);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('session staging publishes ten attachments but rejects eleven', async () => {
  const root=realpathSync(mkdtempSync(join(tmpdir(),'harbor-attachments-ten-')));
  try {
    const attachments=createSessionAttachments(root), ids=[];
    for(let i=0;i<11;i++){
      const id=randomUUID();ids.push(id);
      attachments.stage({device:'client',kind:'folder',name:'folder-'+i,id});
    }
    assert.throws(()=>attachments.publish('test-session',ids),/Đính kèm không hợp lệ/);
    const result=attachments.publish('test-session',ids.slice(0,10));
    assert.equal(result.items.length,10);
    result.release();
  } finally { rmSync(root,{recursive:true,force:true}); }
});
