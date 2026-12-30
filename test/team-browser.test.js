import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,realpathSync,mkdirSync,writeFileSync,readFileSync,rmSync,existsSync} from 'node:fs';
import {join} from 'node:path';
import {randomBytes} from 'node:crypto';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {publicAddress,isPublicIPv4} from '../runtime/team-browser/egress.mjs';
import {browserAction} from '../runtime/team-browser/actions.mjs';
import {createTeamBrowser} from '../server/modules/workspace/team-browser.js';

test('browser network allowlist pins public IPv4 and rejects private or mixed DNS, metadata, IPv6 and custom ports',async()=>{
 for(const address of ['127.0.0.1','10.0.0.1','172.16.1.1','192.168.1.1','169.254.169.254','100.100.100.100','198.18.1.1','0.0.0.0','224.1.2.3','::1','::ffff:127.0.0.1'])assert.equal(isPublicIPv4(address),false,address);
 assert.equal(isPublicIPv4('8.8.8.8'),true);
 assert.equal(await publicAddress('site.example',async()=>[{address:'8.8.8.8'}]),'8.8.8.8');
 await assert.rejects(publicAddress('site.example',async()=>[{address:'8.8.8.8'},{address:'10.0.0.1'}]),/Blocked/);
 for(const url of ['file:///etc/passwd','javascript:alert(1)','http://user:pass@host.test/','https://example.com:8443/'])assert.throws(()=>browserAction({action:'navigate',url}));
 assert.equal(browserAction({action:'navigate',url:'https://example.com/'}).url,'https://example.com/');
 assert.throws(()=>browserAction({action:'evaluate',text:'arbitrary JS'}));assert.throws(()=>browserAction({action:'click',x:-1,y:3}));
});
test('controller uses isolated runtime IDs, blocks missing/paused runs, bridge token is per-task, no cookie/CDP projection',async()=>{
 const root=realpathSync(mkdtempSync('/tmp/hbr-browser-'));const token=randomBytes(32).toString('hex');
 const runs=new Map([['A',{id:'A',status:'idle',canContinue:true}],['B',{id:'B',status:'idle',canContinue:true}],['paused',{id:'paused',status:'paused',canContinue:true}]]);
 for(const r of runs.values())mkdirSync(join(root,'team-runs',r.id),{recursive:true});
 writeFileSync(join(root,'team-browser-runtime.json'),JSON.stringify({port:4387,token}),{mode:0o600});
 const calls=[];const controller=createTeamBrowser({dataDir:root,findRun:id=>runs.get(id),fetcher:async(url,options)=>{
  calls.push({url,action:JSON.parse(options.body),auth:options.headers.Authorization});
  return{ok:true,json:async()=>({opened:true,title:'Fixture',url:'https://example.com/',tree:'button "Next"',screenshot:'AAAA',cookies:['secret'],cdp:'secret'})};
 }});
 try{
  const a=await controller.run('A',{action:'open'}),b=await controller.run('B',{action:'open'});assert.equal(a.opened,true);assert.equal(b.opened,true);
  assert.notEqual(calls[0].url,calls[1].url);assert.equal(calls[0].auth,'Bearer '+token);
  assert.equal('cookies'in a,false);assert.equal('cdp'in a,false);
  await assert.rejects(controller.run('missing',{action:'open'}),e=>e.status===404);await assert.rejects(controller.run('paused',{action:'open'}),e=>e.status===403);
  const file=join(root,'team-runs/A/team-browser-capability.json'),cap=JSON.parse(readFileSync(file,'utf8')),capB=JSON.parse(readFileSync(join(root,'team-runs/B/team-browser-capability.json'),'utf8'));
  assert.notEqual(cap.token,capB.token);assert.notEqual(cap.token,token);
  const helper=new URL('../server/modules/workspace/team-browser-agent.js',import.meta.url).pathname;
  const res=await promisify(execFile)(process.execPath,[helper,file,'snapshot']);
  const output=JSON.parse(res.stdout);assert.equal(output.ok,true);assert.equal(output.tree,'button "Next"');assert.equal('screenshot'in output,false);assert.equal(res.stdout.includes(cap.token),false);
  await controller.run('A',{action:'close'});assert.equal(existsSync(file),false);
 }finally{await controller.close();rmSync(root,{recursive:true,force:true})}
});

test('runtime migration keeps legacy capability until explicit close, then opens on realtime runtime',async()=>{
 const root=realpathSync(mkdtempSync('/tmp/hbr-browser-migration-'));
 const oldToken=randomBytes(32).toString('hex'),newToken=randomBytes(32).toString('hex');
 const file=join(root,'team-browser-runtime.json'),run={id:'A',status:'idle',canContinue:true};
 mkdirSync(join(root,'team-runs/A'),{recursive:true});
 writeFileSync(file,JSON.stringify({port:4387,token:oldToken}),{mode:0o600});
 const calls=[];
 const controller=createTeamBrowser({dataDir:root,findRun:id=>id==='A'?run:null,fetcher:async(url,options)=>{
  calls.push({port:new URL(url).port,action:JSON.parse(options.body).action});return{ok:true,json:async()=>({opened:true})};
 }});
 try{
  await controller.run('A',{action:'open'});
  writeFileSync(file,JSON.stringify({version:2,port:4388,token:newToken,legacy:{port:4387,token:oldToken}}));
  assert.equal((await controller.run('A',{action:'open'})).legacyRuntime,true);
  await controller.run('A',{action:'close'});
  assert.equal((await controller.run('A',{action:'open'})).legacyRuntime,false);
  assert.deepEqual(calls.map(c=>[c.port,c.action]),[['4387','open'],['4387','open'],['4387','close'],['4388','open']]);
 }finally{await controller.close();rmSync(root,{recursive:true,force:true})}
});

test('HD runtime migration preserves an existing realtime capability and closes it on the correct port',async()=>{
 const root=realpathSync(mkdtempSync('/tmp/hbr-browser-hd-')),token=()=>randomBytes(32).toString('hex');
 const file=join(root,'team-browser-runtime.json'),run={id:'A',status:'idle',canContinue:true};
 const legacy={port:4387,token:token()},v2={port:4388,token:token()},v3={port:4389,token:token()};
 mkdirSync(join(root,'team-runs/A'),{recursive:true});
 writeFileSync(file,JSON.stringify({version:2,...v2,legacy}),{mode:0o600});
 const calls=[];
 const controller=createTeamBrowser({dataDir:root,findRun:id=>id==='A'?run:null,fetcher:async(url,options)=>{calls.push(new URL(url).port);return{ok:true,json:async()=>({opened:true})};}});
 try{
  await controller.run('A',{action:'open'});
  writeFileSync(file,JSON.stringify({version:3,...v3,legacy,previous:{2:v2}}));
  const old=await controller.run('A',{action:'open'});assert.equal(old.qualityUpgradeAvailable,true);assert.equal(old.legacyRuntime,false);
  await controller.run('A',{action:'close'});
  const fresh=await controller.run('A',{action:'open'});assert.equal(fresh.qualityUpgradeAvailable,false);
  assert.deepEqual(calls,['4388','4388','4388','4389']);
 }finally{await controller.close();rmSync(root,{recursive:true,force:true})}
});
