import { sessionMediaSource, sessionMediaLinks, findSessionMedia } from '../shared/session-media-links.js';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { createSessionMedia, mediaReferences } from '../server/modules/workspace/session-media.js';
import { ensureSessionOutput } from '../server/modules/workspace/session-output.js';

test('media references keep paths with spaces and separate bare names, without duplicated substrings', () => {
  const text = 'Created [Word](<out/My brief.docx>), ' + '\x60out/quick video.mp4\x60 and image.png';
  assert.deepEqual(mediaReferences(text), ['out/My brief.docx', 'out/quick video.mp4', 'image.png']);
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

test('code files and named siblings stay scoped and keep their original basenames in session storage', async () => {
  const base=realpathSync(mkdtempSync(join(tmpdir(),'harbor-code-artifacts-')));
  try {
    const cwd=join(base,'project'), state=join(base,'local');
    mkdirSync(cwd); mkdirSync(state);
    writeFileSync(join(cwd,'agent-profile.json'),'{"name":"sample"}');
    const script='from pathlib import Path\nprint(Path(__file__).with_name("agent-profile.json").read_text())\n';
    writeFileSync(join(cwd,'read_agent_profile.py'),script);
    writeFileSync(join(cwd,'specimen.html'),'<h1>Rendered as literal code</h1>');
    writeFileSync(join(cwd,'.env'),'SECRET=sample');
    const output=ensureSessionOutput(state,'one');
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
    assert.equal(storedPy,join(state,'session-media','one','artifacts','read_agent_profile.py'));
    assert.equal(storedJson,join(state,'session-media','one','artifacts','agent-profile.json'));
    rmSync(join(cwd,'agent-profile.json'));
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
  const { sessionMediaSource } = await import('../shared/session-media-links.js');
  const scope = { cwd: '/Users/dev/project', origin: 'https://harbor.example.com' };
  const path = '/Users/dev/project/xin-chao-nguyen.m4a';
  assert.equal(sessionMediaSource(path, scope), path);
  assert.equal(sessionMediaSource('http://localhost:4310' + path, scope), path);
  assert.equal(sessionMediaSource('http://127.0.0.1:4310' + path, scope), path);
  assert.equal(sessionMediaSource('https://example.com' + path, scope), null);
  assert.equal(sessionMediaSource('http://localhost:4310/Users/dev/elsewhere/test.m4a', scope), null);
});
