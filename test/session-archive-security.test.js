
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { access, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { once } from 'node:events';
import { WebSocket } from 'ws';
import { createMonitor } from '../server/index.js';

test('archives protect privileged restores and allow an authenticated Shell restore without sudo', async () => {
  const root = await mkdtemp(join(tmpdir(), 'harbor-archive-http-'));
  const reserve = createServer().listen(0, '127.0.0.1');
  await once(reserve,'listening');
  const { port } = reserve.address();
  await new Promise(resolve => reserve.close(resolve));
  let verifications = 0, ws;
  const origin = 'http://127.0.0.1:' + port;
  const monitor = await createMonitor({
    port, origin, dataDir: root, usageHome: root, noVite: true,
    verifyArchiveSudoPassword: async password => { verifications++; return password === 'fixture-auth-only'; },
  });
  await once(monitor.server.listen(port, '127.0.0.1'), 'listening');
  const cookie = 'tm_session=' + monitor.store.login().token;
  async function api(path, method='GET', body, extra={}, authenticated=true) {
    const response = await fetch(origin + '/api' + path, {
      method, headers: { Origin: origin, ...(authenticated ? { Cookie: cookie } : {}), 'Content-Type': 'application/json', ...extra },
      ...(body === undefined ? {} : { body:JSON.stringify(body) }),
    });
    return { status:response.status, headers:response.headers, body:await response.json() };
  }
  try {
    assert.equal((await api('/session-archives','GET',undefined,{},false)).status,401);
    const created = await api('/sessions','POST',{provider:'shell',name:'Archive fixture shell',cwd:root});
    assert.equal(created.status,201,JSON.stringify(created.body));
    const {id}=created.body;
    ws=new WebSocket(origin.replace('http:','ws:')+'/terminal/'+id,{headers:{Origin:origin,Cookie:cookie}});
    await once(ws,'open');
    // Inject lost agent identity while reusing a real PTY, without CLI credentials.
    monitor.store.db.prepare("UPDATE terminals SET provider='codex' WHERE id=?").run(id);
    const before = monitor.terminals.list().find(row => row.id === id);
    const failed = await api('/sessions/'+id+'/archive','POST',{});
    assert.equal(failed.status, 409, JSON.stringify(failed.body));
    assert.match(failed.body.error, /Không tìm thấy context/);
    assert.equal(ws.readyState, WebSocket.OPEN);
    assert.equal(monitor.terminals.list().find(row => row.id === id).pid, before.pid);
    const marker = 'harbor_socket_' + Date.now();
    let output = '';
    const received = new Promise(resolve => {
      ws.on('message', raw => {
        const message = JSON.parse(raw.toString());
        if (message.type === 'output') output += message.data;
        if (output.includes(marker)) resolve(true);
      });
    });
    ws.send(JSON.stringify({type:'input',data:"printf 'harbor_socket_%s\\n' '" + marker.split('_').at(-1) + "'\r"}));
    assert.equal(await Promise.race([received, new Promise(resolve => setTimeout(() => resolve(false), 1800).unref())]), true);
    monitor.store.db.prepare("UPDATE terminals SET provider='shell' WHERE id=?").run(id);
    const artifact = join(root, 'fixture-output.md');
    await writeFile(artifact, '# Archive me');
    ws.send(JSON.stringify({type:'input',data:"printf '%s\\n' 'fixture-output.md'\r"}));
    for (let attempt = 0; attempt < 20 && !output.includes('fixture-output.md'); attempt++) await new Promise(resolve => setTimeout(resolve, 50));
    assert.match(output, /fixture-output\.md/);
    const closed=once(ws,'close');
    const archive=await api('/sessions/'+id+'/archive','POST',{});
    assert.equal(archive.status,200,JSON.stringify(archive.body));
    assert.equal((await closed)[0],4003);
    const mediaPath = '/session-tools/' + id + '/media';
    assert.equal((await api(mediaPath,'GET',undefined,{},false)).status,401);
    const archivedFiles = await api(mediaPath);
    assert.equal(archivedFiles.status,200,JSON.stringify(archivedFiles.body));
    const savedFile = archivedFiles.body.items.find(item=>item.key==='fixture-output.md');
    assert.ok(savedFile?.retained, JSON.stringify(archivedFiles.body));
    // Archive must make its own copy, even if the gallery was never opened.
    await rm(artifact);
    const fileUrl = mediaPath + '/read?' + new URLSearchParams({key:savedFile.key,version:savedFile.version});
    assert.equal((await api(fileUrl+'&purpose=preview')).body.text,'# Archive me');
    assert.equal((await api(fileUrl+'&purpose=reply')).status,409);

    assert.ok((await api('/session-archives')).body.terminals.some(row=>row.id===id && row.status==='archived'));
    assert.ok(!(await api('/overview')).body.sessions.some(row=>row.id===id));
    assert.equal((await api('/sessions/'+id+'/resume','POST',{})).status,409);
    assert.equal((await api('/sessions/'+id+'/history')).status,409);
    const outputPath = '/session-archives/' + id + '/output';
    assert.equal((await api(outputPath, 'GET', undefined, {}, false)).status,401);
    const archivedScreen = await api(outputPath);
    assert.equal(archivedScreen.status,200);
    assert.equal(archivedScreen.headers.get('cache-control'),'no-store');
    assert.match(archivedScreen.body.output,new RegExp(marker));
    assert.deepEqual(Object.keys(archivedScreen.body).sort(),['before','output']);
    assert.equal(archivedScreen.body.before,null);
    assert.equal((await api(outputPath + '?before=invalid')).status,400);
    assert.equal((await api('/session-archives/unknown/output')).status,404);
    const path='/sessions/'+id+'/restore-archive';
    assert.deepEqual((await api(path)).body,{requiresSudo:false});
    assert.equal((await api(path,'POST',{}, {},false)).status,401);
    assert.equal((await api(path,'POST',{sudoPassword:'should-not-be-forwarded'},{'X-Forwarded-For':'198.51.100.10'})).status,403);
    assert.equal((await api(path,'POST',{}, {'X-Forwarded-For':'198.51.100.10'})).status,200);
    assert.equal(verifications,0);
    assert.equal((await api(fileUrl+'&purpose=preview')).body.text,'# Archive me');
    await writeFile(artifact,'# User-owned workspace file');
    assert.equal((await api('/sessions/'+id,'DELETE')).status,200);
    await assert.rejects(access(join(root,'session-media',id)), {code:'ENOENT'});
    assert.equal(await readFile(artifact, 'utf8'),'# User-owned workspace file');
    assert.equal((await api(mediaPath)).status,404);


    const fixture = join(root,'fake-codex.cjs');
    await writeFile(fixture,'process.stdin.resume();');
    const account = { id:'fixture-codex', provider:'codex' };
    const oldAccountMethods = { ...monitor.accounts };
    Object.assign(monitor.accounts,{
      get: key => key === account.id ? account : oldAccountMethods.get(key),
      cliCommand: () => process.execPath, args: () => [fixture], configPath: () => root,
      environment: () => ({ unset:[], values:{} }), prepareResources: () => ({ args:[] }),
    });
    const elevated = monitor.terminals.create({name:'Privileged archive fixture',cwd:root,provider:'codex',accountId:account.id,fullServerAccess:true});
    const elevatedPath='/sessions/'+elevated.id+'/restore-archive';
    assert.equal((await api('/sessions/'+elevated.id+'/archive','POST',{})).status,200);
    assert.deepEqual((await api(elevatedPath)).body,{requiresSudo:true});
    assert.equal((await api(elevatedPath,'POST',{})).status,400);
    assert.equal((await api(elevatedPath,'POST',{}, {'X-Forwarded-For':'198.51.100.10'})).status,403);
    for(let n=0;n<5;n++) {
      const wrong=await api(elevatedPath,'POST',{sudoPassword:'wrong-password-fixture'});
      assert.equal(wrong.status,403,JSON.stringify(wrong.body));
      assert.doesNotMatch(JSON.stringify(wrong.body),/wrong-password-fixture/);
    }
    assert.equal((await api(elevatedPath,'POST',{sudoPassword:'fixture-auth-only'})).status,429);
    assert.equal(verifications,5);
    assert.ok((await api('/session-archives')).body.terminals.some(row=>row.id===elevated.id));
    assert.equal((await api('/sessions/'+elevated.id,'DELETE')).status,200);
    assert.ok(!(await api('/session-archives')).body.terminals.length);
  } finally {
    ws?.terminate();
    for(const row of [...monitor.terminals.list(),...monitor.terminals.listArchives()]) monitor.terminals.remove(row.id);
    await monitor.close(); await rm(root,{recursive:true,force:true});
  }
});
