import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { readTeamRequestTokens } from '../server/modules/teams/team-request-tokens.js';
const at=n=>new Date(Date.UTC(2026,11,22,6,0,n)).toISOString();
const write=(path,value)=>{mkdirSync(join(path,'..'),{recursive:true});writeFileSync(path,JSON.stringify(value));};
const jsonl=(path,values)=>{mkdirSync(join(path,'..'),{recursive:true});writeFileSync(path,values.map(value=>JSON.stringify(value)).join('\n')+'\n');};
test('request tokens separate native sessions, cumulative duplicates, streamed calls, API child calls and follow-up boundaries', async t=>{
 const root=mkdtempSync('/tmp/harbor-request-tokens-');t.after(()=>rmSync(root,{recursive:true,force:true}));
 const path=join(root,'run'), members=[{id:'c',name:'Codex',provider:'codex',scope:{values:{CODEX_HOME:join(root,'codex')}}},{id:'a',name:'Claude',provider:'claude',scope:{values:{CLAUDE_CONFIG_DIR:join(root,'claude')}}},{id:'g',name:'Anti',provider:'gemini',scope:{values:{HOME:join(root,'gemini')}}},{id:'api',name:'API',provider:'codex',connectionMode:'api'},{id:'missing',name:'Unknown',provider:'codex',scope:{values:{CODEX_HOME:join(root,'missing')}}}];
 write(join(path,'agent-sessions.json'),Object.fromEntries(members.map(m=>[m.id,{provider:m.provider,connectionMode:m.connectionMode,sessionId:m.id+'-native',cursor:0}])));
 const dispatch=(id,agentId,from,to,extra={})=>({id,agentId,agentName:members.find(m=>m.id===agentId).name,provider:members.find(m=>m.id===agentId).provider,sessionId:agentId+'-native',connectionMode:'cli',purpose:'turn',status:'completed',at:at(from),endedAt:at(to),...extra});
 jsonl(join(path,'prompt-log','timeline.jsonl'),[
  dispatch('c1','c',11,16,{role:'leader',ownerId:'c'}),dispatch('a1','a',12,16,{role:'worker'}),dispatch('g1','g',15,18,{role:'worker'}),
  dispatch('api1','api',11,19,{connectionMode:'api'}),dispatch('api-a','api',12,13,{connectionMode:'api',purpose:'api-call',parentId:'api1',status:'responded',usage:{prompt_tokens:50,completion_tokens:10}}),
  dispatch('api-b','api',14,15,{connectionMode:'api',purpose:'api-call',parentId:'api1',status:'responded',usage:{prompt_tokens:70,completion_tokens:15}}),
  dispatch('api-c','api',16,17,{connectionMode:'api',purpose:'api-call',parentId:'api1',status:'failed'}),
  dispatch('missing1','missing',12,15),dispatch('c2','c',31,35),
 ]);
 const token=(sec,i,o,li,lo)=>({timestamp:at(sec),type:'event_msg',payload:{type:'token_count',info:{total_token_usage:{input_tokens:i,output_tokens:o},last_token_usage:{input_tokens:li,output_tokens:lo}}}});
 jsonl(join(root,'codex','sessions','2026','12','22','rollout-c-native.jsonl'),[
  {type:'session_meta',payload:{id:'c-native'}},token(1,100,5,100,5),token(12,200,10,100,5),token(13,300,20,100,10),token(15,300,20,100,10),token(32,420,24,120,4),token(40,500,30,80,6)
 ]);
 const claude=(id,sec,input,output)=>({timestamp:at(sec),type:'assistant',sessionId:'a-native',message:{id,usage:{input_tokens:input,output_tokens:output,cache_read_input_tokens:30,cache_creation_input_tokens:5}}});
 jsonl(join(root,'claude','projects','project','a-native.jsonl'),[claude('old',3,100,100),claude('new',13,10,3),claude('new',14,10,7)]);
 jsonl(join(root,'gemini','.gemini','antigravity-cli','brain','g-native','.system_generated','logs','transcript.jsonl'),[
 {source:'MODEL',step_index:1,created_at:at(4),input_tokens:500,output_tokens:500},{source:'MODEL',step_index:2,created_at:at(16),input_tokens:30,cache_read_tokens:40,output_tokens:5},{source:'MODEL',step_index:2,created_at:at(17),input_tokens:30,cache_read_tokens:40,output_tokens:8}
 ]);
 const msg=(kind,sec,id='c',target)=>({kind,agentId:id,target,at:at(sec)});
 const {reports,statistics}=await readTeamRequestTokens({path,members},[msg('task',10,'user'),msg('assignment',11,'c','a'),msg('result',20),msg('task',30,'user'),msg('result',36)]);
 const one=Object.fromEntries(reports[2].map(row=>[row.id,row]));
 assert.deepEqual([one.c.inputTokens,one.c.outputTokens,one.c.totalTokens],[200,15,215]);
 assert.equal(one.c.category,'agent');assert.equal(one.c.leader,true);assert.equal(one.a.category,'agent');
 assert.equal(statistics[2].totalMs,10000);assert.equal(statistics[2].harborMs,2000);
 assert.equal(statistics[2].agentTimes.find(row=>row.id==='api').durationMs,8000);
 assert.equal(statistics[2].agentTimes.find(row=>row.id==='a').durationMs,4000);
 assert.deepEqual([one.a.inputTokens,one.a.outputTokens],[45,7]);
 assert.deepEqual([one.g.inputTokens,one.g.outputTokens],[70,8]);
 assert.deepEqual([one.api.inputTokens,one.api.outputTokens,one.api.partial],[120,25,true]);
 assert.equal(one.missing.totalTokens,null);
 assert.deepEqual(reports[4].map(r=>[r.id,r.inputTokens,r.outputTokens]),[['c',120,4]]);
});
test('out-of-order dispatches preserve log order and shared endpoints are ambiguous', async t => {
 const path=mkdtempSync('/tmp/harbor-window-');t.after(()=>rmSync(path,{recursive:true,force:true}));
 const members=[{id:'c',name:'C',provider:'codex',scope:{values:{CODEX_HOME:path}}}];
 write(join(path,'agent-sessions.json'),{c:{provider:'codex',sessionId:'native'}});
 const entry=(id,start,end)=>({id,agentId:'c',agentName:'C',provider:'codex',sessionId:'native',role:'leader',at:at(start),endedAt:at(end)});
 jsonl(join(path,'prompt-log','timeline.jsonl'),[
   entry('next',30,35),entry('b',15,20),entry('a',10,15),{...entry('invalid',1,2),at:'invalid'}
 ]);
 jsonl(join(path,'sessions','native.jsonl'),[{type:'session_meta',payload:{id:'native'}},...[10,15,20,35].map((sec,i)=>({
   type:'event_msg',timestamp:at(sec),payload:{type:'token_count',info:{total_token_usage:{input_tokens:(i+1)*10,output_tokens:0},last_token_usage:{input_tokens:10,output_tokens:0}}}
 }))]);
 const turns=[10,30].flatMap(start=>[{kind:'task',at:at(start)},{kind:'result',agentId:'c',at:at(start+10)}]);
 const {reports}=await readTeamRequestTokens({path,members},turns);
 assert.equal(reports[1][0].inputTokens,20);
 assert.equal(reports[3][0].inputTokens,10);
});

test('unlogged legacy requests show unknown instead of session-wide token totals',async t=>{
 const root=mkdtempSync('/tmp/harbor-request-legacy-');t.after(()=>rmSync(root,{recursive:true,force:true}));
 const {reports}=await readTeamRequestTokens({path:root,members:[{id:'a',name:'A',provider:'codex'}]},[{kind:'task',at:at(10)},{kind:'result',agentId:'a',at:at(20)}]);
 assert.equal(reports[1][0].totalTokens,null);
});

test('harness API calls and helper calls group under Leader with no double-counting or overlapping time',async t=>{
 const root=mkdtempSync('/tmp/harbor-stats-harness-');t.after(()=>rmSync(root,{recursive:true,force:true}));
 const members=[{id:'lead',name:'Leader',provider:'codex'},{id:'worker',name:'Worker',provider:'codex'}];
 const e=(id,agentId,role,start,end,extras={})=>({id,agentId,role,agentName:agentId,provider:'codex',ownerId:role==='leader-helper'?'lead':agentId,connectionMode:'api',at:at(start),endedAt:at(end),purpose:'turn',status:'completed',...extras});
 jsonl(join(root,'prompt-log','timeline.jsonl'),[
 e('lead','lead','leader',1,6),e('child1','lead','leader',2,3,{purpose:'api-call',parentId:'lead',status:'responded',usage:{prompt_tokens:100,completion_tokens:10}}),
 e('helper','review','leader-helper',4,7),e('child2','review','leader-helper',5,6,{purpose:'api-call',parentId:'helper',status:'responded',usage:{prompt_tokens:40,completion_tokens:5}}),
 e('worker','worker','worker',5,9),e('child3','worker','worker',6,8,{purpose:'api-call',parentId:'worker',status:'responded',usage:{prompt_tokens:200,completion_tokens:20}})]);
 const {reports,statistics}=await readTeamRequestTokens({path:root,members},[{kind:'task',at:at(0)},{kind:'assignment',agentId:'lead',target:'worker',at:at(1)},{kind:'result',agentId:'lead',at:at(10)}]);
 assert.deepEqual(reports[2].map(row=>[row.id,row.category,row.totalTokens]),[['lead','agent',110],['lead','harness',45],['worker','agent',220]]);
 assert.deepEqual(statistics[2].agentTimes.map(row=>[row.id,row.durationMs]),[['lead',6000],['worker',4000]]);
 assert.equal(statistics[2].harborMs,2000);
 assert.equal(statistics[2].harnessSeparateCallsKnownAbsent,false);
});

test('audit with only a Leader and a Worker allows explicit zero independent harness usage',async t=>{
 const root=mkdtempSync('/tmp/harbor-no-harness-');t.after(()=>rmSync(root,{recursive:true,force:true}));
 const members=[{id:'lead',name:'Leader',provider:'codex'},{id:'worker',name:'Worker',provider:'codex'}];
 const calls=members.map((m,i)=>({id:m.id,agentId:m.id,role:i?'worker':'leader',agentName:m.name,ownerId:m.id,provider:'codex',connectionMode:'api',purpose:'turn',status:'completed',at:at(1+i*3),endedAt:at(3+i*3)}));
 const entries=calls.flatMap(e=>[e,{...e,id:e.id+'-api',purpose:'api-call',parentId:e.id,status:'responded',usage:{prompt_tokens:399,completion_tokens:1}}]);
 jsonl(join(root,'prompt-log','timeline.jsonl'),entries);
 const {reports,statistics}=await readTeamRequestTokens({path:root,members},[{kind:'task',at:at(0)},{kind:'assignment',agentId:'lead',target:'worker',at:at(1)},{kind:'result',agentId:'lead',at:at(9)}]);
 assert.deepEqual(reports[2].map(r=>[r.id,r.category,r.leader,r.totalTokens]),[['lead','agent',true,400],['worker','agent',false,400]]);
 assert.equal(statistics[2].harnessSeparateCallsKnownAbsent,true);
});
