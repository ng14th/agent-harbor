
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { mkdtemp, rm } from 'node:fs/promises';
import { once } from 'node:events';
import { WebSocket } from 'ws';
import { createMonitor } from '../server/index.js';

test('archive closes PTY clients and gates restoration and limits sudo password attempts', async () => {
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
    return { status:response.status, body:await response.json() };
  }
  try {
    assert.equal((await api('/session-archives','GET',undefined,{},false)).status,401);
    const created = await api('/sessions','POST',{provider:'shell',name:'Archive fixture shell',cwd:root});
    assert.equal(created.status,201,JSON.stringify(created.body));
    const {id}=created.body;
    ws=new WebSocket(origin.replace('http:','ws:')+'/terminal/'+id,{headers:{Origin:origin,Cookie:cookie}});
    await once(ws,'open');
    const closed=once(ws,'close');
    const archive=await api('/sessions/'+id+'/archive','POST',{});
    assert.equal(archive.status,200,JSON.stringify(archive.body));
    assert.equal((await closed)[0],4003);
    assert.ok((await api('/session-archives')).body.terminals.some(row=>row.id===id && row.status==='archived'));
    assert.ok(!(await api('/overview')).body.sessions.some(row=>row.id===id));
    assert.equal((await api('/sessions/'+id+'/resume','POST',{})).status,409);
    assert.equal((await api('/sessions/'+id+'/history')).status,409);
    const path='/sessions/'+id+'/restore-archive', data={sudoPassword:'fixture-auth-only'};
    assert.equal((await api(path,'POST',data,{},false)).status,401);
    assert.equal((await api(path,'POST',data,{'X-Forwarded-For':'198.51.100.10'})).status,403);
    assert.equal(verifications,0);
    for(let n=0;n<5;n++) {
      const wrong=await api(path,'POST',{sudoPassword:'wrong-password-fixture'});
      assert.equal(wrong.status,403,JSON.stringify(wrong.body));
      assert.doesNotMatch(JSON.stringify(wrong.body),/wrong-password-fixture/);
    }
    assert.equal((await api(path,'POST',data)).status,429);
    assert.equal(verifications,5);
    assert.ok((await api('/session-archives')).body.terminals.some(row=>row.id===id));
    assert.equal((await api('/sessions/'+id,'DELETE')).status,200);
    assert.ok(!(await api('/session-archives')).body.terminals.length);
  } finally {
    ws?.terminate();
    for(const row of [...monitor.terminals.list(),...monitor.terminals.listArchives()]) monitor.terminals.remove(row.id);
    await monitor.close(); await rm(root,{recursive:true,force:true});
  }
});
