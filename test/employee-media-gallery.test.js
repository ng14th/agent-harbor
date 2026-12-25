import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,realpathSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {createServer} from 'node:net';
import {createMonitor} from '../server/index.js';
import {passwordRecord} from '../server/infrastructure/store.js';
import {createSessionAttachments} from '../server/modules/workspace/session-attachments.js';
import {attachmentPrompt} from '../common/attachment-prompt.js';

test('Employee media gallery shares the stored uploads of its task, but never another user’s files',async()=>{
 const root=realpathSync(mkdtempSync('/tmp/harbor-gallery-regression-')),cwd=join(root,'project');mkdirSync(cwd);
 const reserve=createServer();await new Promise(resolve=>reserve.listen(0,'127.0.0.1',resolve));const port=reserve.address().port;await new Promise(resolve=>reserve.close(resolve));
 const monitor=await createMonitor({port,dataDir:root,usageHome:root,noVite:true});
 try{
  const teamId='fixture-team',runId='fixture-run',sessionId='fixture-task',owner='owner',other='other',requestId='fixture-request';
  monitor.store.set('admin',{username:'fixtureadmin',password:passwordRecord('fixture-admin-password')});
  monitor.store.set('teamFolders',[{id:teamId,name:'Fixture',path:cwd,agentsPath:cwd,additionalAccountIds:[]}]);
  const members=[{id:'leader',name:'Leader',provider:'codex',accessMode:'default'}];
  const now=Date.now(),stamp=d=>new Date(now+d).toISOString();
  monitor.store.set('teamRuns',[{id:runId,sessionId,name:'Fixture',teamId,cwd,createdAt:stamp(-60000),lastActiveAt:now,leaderId:'leader',members,accountIds:[],employeeRestricted:true}]);
  const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/WZkAAAAASUVORK5CYII=','base64');
  const wav=Buffer.alloc(46);wav.write('RIFF');wav.writeUInt32LE(38,4);wav.write('WAVEfmt ',8);wav.writeUInt32LE(16,16);wav.writeUInt16LE(1,20);wav.writeUInt16LE(1,22);wav.writeUInt32LE(8000,24);wav.writeUInt32LE(16000,28);wav.writeUInt16LE(2,32);wav.writeUInt16LE(16,34);wav.write('data',36);wav.writeUInt32LE(2,40);
  const attachments=createSessionAttachments(root);
  const names=['sent.png','sent.wav','notes.txt','not-shared.png'];
  const ids=names.map((_,i)=>String(i+1).padStart(8,'0')+'-1111-2222-3333-444444444444');
  for(const [i,bytes] of [png,wav,Buffer.from('fixture'),png].entries())await attachments.stageBinary({id:ids[i],name:names[i],size:bytes.length,offset:0,last:true,bytes});
  const published=attachments.publish(runId,ids);const prompt=attachmentPrompt('Fixture',published.items.slice(0,3));published.release();
  const request={id:requestId,prompt,userText:'Fixture',status:'completed',result:'done',startedAt:stamp(-30000),finishedAt:stamp(-5000),tasks:[],rounds:0};
  const dir=join(root,'team-runs',runId);mkdirSync(dir,{recursive:true});
  writeFileSync(join(dir,'state.json'),JSON.stringify({status:'stopped',requestId,result:'done',harness:{currentRequestId:requestId,requests:[request]},messages:[{kind:'task',agentId:'user',requestId,text:prompt,at:stamp(-30000)}]}));
  const out=join(root,'session-media',runId,'output');mkdirSync(out,{recursive:true});writeFileSync(join(out,'generated.png'),png);writeFileSync(join(out,'private.txt'),'private');
  const db=monitor.store.db;
  for(const name of [owner,other])db.prepare('INSERT INTO employee_users(id,username,password,assignment) VALUES(?,?,?,?)').run(name,name,JSON.stringify(passwordRecord('fixture-password-123')),JSON.stringify([{teamId,cwd,allowExecution:true,roles:{}}]));
  db.prepare('INSERT INTO employee_tasks(id,owner,team_id,name,messages,working_cwd) VALUES(?,?,?,?,?,?)').run(sessionId,owner,teamId,'Fixture',JSON.stringify([{text:'Fixture',requestId}]),cwd);
  await new Promise(resolve=>monitor.server.listen(port,'127.0.0.1',resolve));
  const base='http://127.0.0.1:'+monitor.server.address().port;
  const req=(path,cookie,opts={})=>fetch(base+'/api'+path,{...opts,headers:{Origin:base,Cookie:cookie||'','Content-Type':'application/json',Connection:'close',...opts.headers}});
  const login=async (path,username,password)=>{const res=await req(path,'',{method:'POST',body:JSON.stringify({username,password})});assert.equal(res.status,200);return res.headers.getSetCookie()[0].split(';')[0];};
  const ownCookie=await login('/employee/login',owner,'fixture-password-123'),otherCookie=await login('/employee/login',other,'fixture-password-123'),adminCookie=await login('/login','fixtureadmin','fixture-admin-password');
  const task='/employee/tasks/'+sessionId;
  const ownRes=await req(task,ownCookie);assert.equal(ownRes.status,200);const own=await ownRes.json();
  const adminRes=await req(task,adminCookie);assert.equal(adminRes.status,200);const admin=await adminRes.json();
  assert.deepEqual(own.files.map(f=>f.name).sort(),['generated.png','notes.txt','sent.png','sent.wav']);
  assert.deepEqual(admin.files.map(f=>f.name).sort(),['generated.png','not-shared.png','notes.txt','sent.png','sent.wav']);
  assert.ok(own.files.filter(f=>f.name!=='generated.png').every(f=>f.origin==='user'));
  assert.ok(own.files.every(f=>!('key' in f)&&!('path' in f)));
  assert.ok(own.previewFiles.every(p=>own.files.find(f=>f.id===p.fileId).origin==='agent'));
  for(const [name,bytes] of [['sent.png',png],['sent.wav',wav],['notes.txt',Buffer.from('fixture')]]) {
   const row=own.files.find(f=>f.name===name), url=task+'/files/'+row.id+(name.endsWith('.txt')?'/chunk?offset=0':'/stream');
   const r=await req(url,ownCookie);assert.equal(r.status,200);
   const data=name.endsWith('.txt')?Buffer.from((await r.json()).data,'base64'):Buffer.from(await r.arrayBuffer());assert.deepEqual(data,bytes);
   assert.equal((await req(url,otherCookie)).status,404);
  }
  const notShared=admin.files.find(f=>f.name==='not-shared.png');
  assert.equal((await req(task+'/files/'+notShared.id+'/stream',ownCookie)).status,404);
  assert.equal((await req(task,otherCookie)).status,404);
 }finally{await monitor.close();rmSync(root,{recursive:true,force:true})}
});
