import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createServer } from 'node:net';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createMonitor } from '../server/index.js';
import { readSetupResponse, setupProgressMediaType } from '../apps/admin/src/components/setup-progress.js';

const headers = { 'Content-Type': setupProgressMediaType };
test('setup progress parser supports split UTF-8, final error, JSON fallback and rejects truncated streams', async () => {
  const bytes = new TextEncoder().encode('{"type":"progress","stage":"prepare-resources"}\n{"type":"result","status":201,"result":{"name":"Tạo hồ sơ"}}\n');
  const body = new ReadableStream({ start(c) { for (let n=0;n<bytes.length;n++) c.enqueue(bytes.subarray(n,n+1)); c.close(); } });
  const steps=[];
  assert.deepEqual(await readSetupResponse(new Response(body,{headers}), step=>steps.push(step.stage)),{status:201,body:{name:'Tạo hồ sơ'}});
  assert.deepEqual(steps,['prepare-resources']);
  assert.deepEqual(await readSetupResponse(new Response('{"type":"error","status":409,"error":"stale"}\n',{headers})),{status:409,body:{error:'stale'}});
  assert.deepEqual(await readSetupResponse(new Response('{"ok":true}',{status:201})),{status:201,body:{ok:true}});
  await assert.rejects(readSetupResponse(new Response('{"type":"progress","stage":"validate"}\n',{headers})), /interrupted|Mất phản hồi/);
});

test('setup progress records are flushed during synchronous work in a separate server process', async t => {
  const script = `import express from 'express';import {sendSetupProgress} from './server/modules/accounts/setup-progress.js';const app=express();app.post('/',(req,res)=>sendSetupProgress(req,res,progress=>{progress('clone-profile');Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,500);progress('prepare-resources');Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,500);return {ok:true}}));const server=app.listen(0,'127.0.0.1',()=>console.log(server.address().port));`;
  const child=spawn(process.execPath,['--input-type=module','-e',script],{cwd: new URL('..',import.meta.url),stdio:['ignore','pipe','inherit']});
  t.after(()=>{child.kill();});
  const [data]=await once(child.stdout,'data'); const port=Number(String(data).trim());
  const response=await fetch(`http://127.0.0.1:${port}`,{method:'POST',headers:{Accept:setupProgressMediaType}});
  assert.equal(response.headers.get('x-accel-buffering'),'no');
  const stamps=[];
  const result=await readSetupResponse(response,event=>stamps.push([event.stage,Date.now()]));
  assert.deepEqual(result,{status:200,body:{ok:true}});
  assert.deepEqual(stamps.map(x=>x[0]),['validate','clone-profile','prepare-resources']);
  assert.ok(stamps.at(-1)[1]-stamps[1][1]>250,'stages must not be buffered until work finishes');
});

test('real authenticated account/team/skills/role operations stream actual steps, legacy JSON stays compatible', async t=>{
  const directory=mkdtempSync(join(tmpdir(),'harbor-setup-progress-'));
  const reserve=createServer();await new Promise(resolve=>reserve.listen(0,'127.0.0.1',resolve));const port=reserve.address().port;await new Promise(resolve=>reserve.close(resolve));
  const base=`http://127.0.0.1:${port}`;
  const monitor=await createMonitor({port,dataDir:directory,usageHome:directory,noVite:true});await new Promise(resolve=>monitor.server.listen(port,'127.0.0.1',resolve));
  t.after(async()=>{for(const session of monitor.terminals.list()) monitor.terminals.remove(session.id);await monitor.close();rmSync(directory,{recursive:true,force:true});});
  const setup=await fetch(base+'/api/setup',{method:'POST',headers:{Origin:base,'Content-Type':'application/json'},body:JSON.stringify({username:'tester',password:'Fixture-progress-password-739'})});
  assert.equal(setup.status,201);const cookie=setup.headers.get('set-cookie').split(';')[0];
  async function request(path,method,body,stream=true,auth=true,origin=base){
    const response=await fetch(base+'/api'+path,{method,headers:{Origin:origin,Cookie:auth?cookie:'','Content-Type':'application/json',...(stream?{Accept:setupProgressMediaType}:{})},...(body===undefined?{}:{body:JSON.stringify(body)})});
    const events=[];const result=await readSetupResponse(response,e=>events.push(e));return {...result,events,contentType:response.headers.get('content-type')};
  }
  assert.equal((await request('/accounts','POST',{name:'no',provider:'codex'},true,false)).status,401);
  assert.equal((await request('/accounts','POST',{name:'no',provider:'codex'},true,true,'https://foreign.test')).status,403);
  const skills=join(directory,'fixture-skills');mkdirSync(join(skills,'sample'),{recursive:true});writeFileSync(join(skills,'sample','SKILL.md'),'# Fixture skill\n');
  const first=await request('/accounts','POST',{name:'First',provider:'codex',resources:{skillsPaths:[skills]}});
  assert.equal(first.status,201);assert.deepEqual(first.events.map(e=>e.stage),['validate','prepare-profile','prepare-resources','apply-config']);
  assert.ok(!JSON.stringify(first.events).includes(directory));
  const second=await request('/accounts','POST',{name:'Second',provider:'codex'},false);assert.equal(second.status,201);assert.deepEqual(second.events,[]);
  const third=await request('/accounts','POST',{name:'Third',provider:'codex'},false);
  const team=await request('/teams','POST',{name:'Fixture',path:join(directory,'team'),accountIds:[first.body.id,second.body.id]});
  assert.equal(team.status,201);assert.ok(team.events.some(e=>e.stage==='clone-profile'&&e.current===1&&e.total===2));
  const added=await request(`/teams/${team.body.id}/members`,'POST',{accountIds:[third.body.id]});assert.equal(added.status,200);assert.deepEqual(added.events.map(e=>e.stage),['validate','clone-profile','agent-role','prepare-resources','apply-config']);
  const duplicate=await request(`/teams/${team.body.id}/members`,'POST',{accountIds:[third.body.id]});assert.equal(duplicate.status,409);assert.deepEqual(duplicate.events.map(e=>e.stage),['validate']);
  const agents=await request(`/agents?teamId=${team.body.id}`,'GET',undefined,false);const member=agents.body.agents[0];
  const personal=await request(`/agents/${member.id}/skills?teamId=${team.body.id}`,'PUT',{paths:[skills],revision:member.skillsRevision});assert.equal(personal.status,200);assert.deepEqual(personal.events.map(e=>e.stage),['validate','apply-config','prepare-resources']);
  const role=await request(`/agents/${member.id}?teamId=${team.body.id}`,'PUT',{revision:personal.body.revision,model:personal.body.model,effort:personal.body.effort,instructions:'# Updated role',accessMode:personal.body.accessMode});
  assert.equal(role.status,200);assert.deepEqual(role.events.map(e=>e.stage),['validate','agent-role','sync-role-resources']);
  const installer=await request(`/accounts/${third.body.id}/install`,'POST',{command:'printf fixture-install'});
  assert.equal(installer.status,201);assert.deepEqual(installer.events.map(e=>e.stage),['validate','prepare-installation','start-installer']);
});
