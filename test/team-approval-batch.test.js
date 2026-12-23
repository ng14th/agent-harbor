import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync,mkdirSync,rmSync,writeFileSync,realpathSync,symlinkSync,existsSync } from 'node:fs';
import { join } from 'node:path';
import { createLeaderApprover } from '../server/modules/teams/team-approval.js';
import { approvalFingerprint,safeApprovalReuseKey } from '../server/modules/teams/team-approval-scope.js';
import { runTeam } from '../server/modules/teams/team-runner.js';
import { createApiConversation } from '../server/modules/agents/api-agent.js';

const fixture=t=>{
  const path=realpathSync(mkdtempSync('/tmp/harbor-batch-'));t.after(()=>rmSync(path,{recursive:true,force:true}));
  const leader={id:'leader',name:'Leader',provider:'codex',model:'test'},worker={id:'worker',name:'Worker',provider:'codex',accountId:'account',accessMode:'ask-leader'};
  return {path,cwd:path,id:'session',requestId:'request',harnessVersion:1,leaderId:leader.id,members:[leader,worker],prompt:'Inspect source and report evidence',promptLanguage:'en'};
};
test('one concurrent batch has exact requests, individual outcomes, scope and per-item audit; distinct tasks do not share',async t=>{
  const job=fixture(t),worker=job.members[1],calls=[],events=[];
  const pool=createLeaderApprover(job,{approvalBatchMs:5,event:(...args)=>events.push(args),runtimeFactory:reviewJob=>({
    close(){},async request(_member,build,_cursor,_structured,schema){
      const prompt=JSON.parse(build());calls.push({prompt,schema});
      assert.equal(reviewJob.fullServerAccess,false);assert.equal(reviewJob.sudoEnvironment,undefined);
      if(schema.properties.decisions)return JSON.stringify({decisions:prompt.payload.request.requests.map(({requestId,request})=>({requestId,approved:request.path!=='deny',reason:'Reviewed exact '+request.path}))});
      return JSON.stringify({approved:true,reason:'Individual review'});
    }
  })});
  t.after(()=>pool.close());const scope={taskId:'one',task:'Inspect files',acceptance:'Report'};
  const requests=[{method:'write_file',path:'allow',content:'exact'}, {method:'write_file',path:'deny',content:'second'}];
  assert.deepEqual(await Promise.all(requests.map(r=>pool.approve(worker,r,scope))),[true,false]);
  assert.equal(calls.length,1);assert.equal(calls[0].prompt.event.type,'approval-batch');
  assert.equal(calls[0].prompt.payload.taskId,'one');
  assert.deepEqual(calls[0].prompt.payload.request.requests.map(x=>x.request),requests);
  assert.equal(new Set(calls[0].prompt.payload.request.requests.map(x=>x.requestId)).size,2);
  const decisions=events.filter(([kind])=>kind==='decision');
  assert.deepEqual(decisions.map(x=>x[3].approved),[true,false]);assert.deepEqual(decisions.map(x=>x[4].request),requests);
  await Promise.all([pool.approve(worker,requests[0],scope),pool.approve(worker,requests[0],{...scope,taskId:'two'})]);
  assert.equal(calls.length,3);
});
test('malformed batch decisions fail all closed and closing a collection returns no grants',async t=>{
  const job=fixture(t),worker=job.members[1],scope={taskId:'one'},events=[],pool=createLeaderApprover(job,{approvalBatchMs:5,event:(...args)=>events.push(args),runtimeFactory:()=>({close(){},async request(_m,build){const id=JSON.parse(build()).payload.request.requests[0].requestId;return JSON.stringify({decisions:[{requestId:id,approved:true,reason:'partial'},{requestId:id,approved:true,reason:'duplicate'}]});}})});
  const first={method:'write_file',path:'one'},second={method:'write_file',path:'two'};
  assert.deepEqual(await Promise.all([pool.approve(worker,first,scope),pool.approve(worker,second,scope)]),[false,false]);
  assert.ok(events.filter(([kind])=>kind==='decision').every(row=>!row[3].approved&&!row[4].actualDecision));
  const pending=[pool.approve(worker,first,scope),pool.approve(worker,second,scope)];pool.close();
  assert.deepEqual(await Promise.all(pending),[false,false]);
});
test('only action-identical read requests may reuse; changed metadata, authority, path, scope and high-risk requests cannot',t=>{
  const job=fixture(t),worker=job.members[1],path=join(job.cwd,'source.txt');writeFileSync(path,'first');
  const request={method:'item/commandExecution/requestApproval',command:'/bin/cat source.txt',cwd:job.cwd,threadId:'thread',itemId:'first'};
  const key=safeApprovalReuseKey(worker,request,job.cwd);assert.ok(key);
  assert.equal(safeApprovalReuseKey(worker,{...request,itemId:'second',turnId:'next'},job.cwd),key);
  assert.notEqual(safeApprovalReuseKey(worker,{...request,threadId:'different'},job.cwd),key);
  assert.notEqual(safeApprovalReuseKey({...worker,accountId:'other'},request,job.cwd),key);
  assert.notEqual(approvalFingerprint({...request,cwd:'/elsewhere'},job.cwd),approvalFingerprint(request,job.cwd));
  writeFileSync(path,'modified');assert.notEqual(safeApprovalReuseKey(worker,request,job.cwd),key);
  writeFileSync(join(job.cwd,'auth.json'),'private');symlinkSync(path,join(job.cwd,'link.txt'));
  for(const r of [{...request,command:'/bin/cat auth.json'},{...request,command:'/bin/cat link.txt'},{...request,command:'cat source.txt'},{...request,command:'/bin/cat source.txt; rm source.txt'},{...request,command:'sudo /bin/cat source.txt'},{...request,command:'curl example.com'},{...request,cwd:'/tmp'},{...request,permissions:{network:true}},{method:'item/permissions/requestApproval',permissions:{network:true}},{method:'write_file',path:'source.txt',content:'changed'}])assert.equal(safeApprovalReuseKey(worker,r,job.cwd),null,JSON.stringify(r));
  const claude={...worker,provider:'claude'},read={method:'can_use_tool',subtype:'can_use_tool',tool_name:'Read',input:{file_path:path,offset:0,limit:10}};
  assert.ok(safeApprovalReuseKey(claude,read,job.cwd));assert.notEqual(safeApprovalReuseKey(claude,{...read,input:{...read.input,limit:20}},job.cwd),safeApprovalReuseKey(claude,read,job.cwd));
  assert.equal(safeApprovalReuseKey(claude,{...read,input:{...read.input,unknown:true}},job.cwd),null);
});
test('runner reuses exact approved read only within same active assignment, blocks same rejected action and rechecks changed/new task',async t=>{
  const job=fixture(t),worker=job.members[1],path=join(job.cwd,'source.txt');writeFileSync(path,'first');
  const read={method:'item/commandExecution/requestApproval',command:'/bin/cat source.txt',cwd:job.cwd,threadId:'native'};
  const denied={method:'write_file',path:'forbidden.txt',content:'bad'};
  let leaderCalls=0,workerCalls=0,reviewCalls=0;
  const runtime={snapshot:()=>[],createReviewRuntime:()=>({close(){},async request(_member,build){
    reviewCalls++;const prompt=JSON.parse(build());
    const decide=request=>({approved:request.path!=='forbidden.txt',reason:'Reviewed exact operation'});
    return JSON.stringify(prompt.event.type==='approval-batch'?{decisions:prompt.payload.request.requests.map(({requestId,request})=>({requestId,...decide(request)}))}:decide(prompt.payload.request));
  }}),async request(member){
    if(member.id==='leader'){
      if(++leaderCalls===1)return JSON.stringify({action:'delegate',assignments:[{taskId:'one',memberId:worker.id,task:'Inspect source',acceptance:'Report'}],reviews:[],result:''});
      if(leaderCalls===2)return JSON.stringify({action:'delegate',assignments:[{taskId:'two',memberId:worker.id,task:'Verify source again',acceptance:'Report'}],reviews:[{taskId:'one',passed:true,evidence:'Checked first'}],result:'Unrelated write was denied; verified via permitted read instead. Verify source again without repeating denied write.'});
      return JSON.stringify({action:'finish',assignments:[],reviews:[{taskId:'two',passed:true,evidence:'Checked second'}],result:'Done'});
    }
    if(++workerCalls===1){
      assert.deepEqual(await Promise.all([runtime.onApproval(member,{...read,itemId:'one'}),runtime.onApproval(member,denied)]),[true,false]);
      assert.equal(reviewCalls,1);
      assert.equal(await runtime.onApproval(member,{...read,itemId:'again'}),true);assert.equal(reviewCalls,1);
      assert.equal(await runtime.onApproval(member,denied),false);assert.equal(reviewCalls,1);
      writeFileSync(path,'changed');assert.equal(await runtime.onApproval(member,read),true);assert.equal(reviewCalls,2);
    }else{
      assert.equal(await runtime.onApproval(member,read),true);assert.equal(reviewCalls,3);
    }
    return JSON.stringify({action:'report',taskId:workerCalls===1?'one':'two',result:'Evidence report',evidence:[],checks:[],limitations:[]});
  }};
  const state=await runTeam(job,[],runtime);assert.equal(state.status,'completed',state.error);assert.equal(reviewCalls,3);
  assert.equal(state.messages.filter(m=>m.kind==='approval_reused').length,1);
});
test('API preflights all exact writes in one response before any file is created, executing only individually allowed actions',async t=>{
  const job=fixture(t),credentialFile=join(job.path,'credential');writeFileSync(credentialFile,'{"provider":"codex","apiKey":"fixture"}');
  let turn=0;const awaited=[];
  const api=createApiConversation({provider:'codex',model:'fixture',credentialFile,file:join(job.path,'history.json'),sessionId:'session',cwd:job.cwd,
    authorizeWrite:request=>new Promise(resolve=>awaited.push({request,resolve})),
    fetcher:async()=>new Response(JSON.stringify({choices:[{finish_reason:'stop',message:turn++?{content:'Done'}:{content:null,tool_calls:['one','two'].map(id=>({id,function:{name:'write_file',arguments:JSON.stringify({path:id+'.txt',content:id})}}))}}]}),{status:200}),
  });
  t.after(()=>api.close());const running=api.request('Write two files');
  for(let i=0;i<100&&awaited.length<2;i++)await new Promise(r=>setTimeout(r,5));
  assert.equal(awaited.length,2);assert.equal(existsSync(join(job.cwd,'one.txt')),false);
  awaited[0].resolve(true);awaited[1].resolve(false);await running;
  assert.equal(existsSync(join(job.cwd,'one.txt')),true);assert.equal(existsSync(join(job.cwd,'two.txt')),false);
});

test('closing an active batch before Leader returns cannot grant any operation',async t=>{
  const job=fixture(t),worker=job.members[1],scope={taskId:'one'},events=[];
  let start;const started=new Promise(resolve=>start=resolve);
  const pool=createLeaderApprover(job,{approvalBatchMs:5,event:(...args)=>events.push(args),runtimeFactory:()=>({close(){},request(){start();return new Promise(()=>{});}})});
  const pending=[pool.approve(worker,{method:'write_file',path:'one'},scope),pool.approve(worker,{method:'write_file',path:'two'},scope)];
  await started;pool.close();assert.deepEqual(await Promise.all(pending),[false,false]);assert.equal(events.filter(([kind])=>kind==='decision').length,0);
});
test('API cancellation while preflighting a batch never executes even approved writes',async t=>{
  const job=fixture(t),credentialFile=join(job.path,'credential');writeFileSync(credentialFile,'{"provider":"codex","apiKey":"fixture"}');
  const awaited=[];
  const api=createApiConversation({provider:'codex',model:'fixture',credentialFile,file:join(job.path,'history.json'),sessionId:'session',cwd:job.cwd,authorizeWrite:()=>new Promise(resolve=>awaited.push(resolve)),fetcher:async()=>new Response(JSON.stringify({choices:[{finish_reason:'stop',message:{content:null,tool_calls:['one','two'].map(id=>({id,function:{name:'write_file',arguments:JSON.stringify({path:id+'.txt',content:id})}}))}}]}),{status:200})});
  t.after(()=>api.close());const running=api.request('Write two files');
  for(let i=0;i<100&&awaited.length<2;i++)await new Promise(r=>setTimeout(r,5));
  assert.equal(awaited.length,2);api.cancel();awaited.forEach(resolve=>resolve(true));
  await assert.rejects(running,/đã bị dừng/);assert.equal(existsSync(join(job.cwd,'one.txt')),false);assert.equal(existsSync(join(job.cwd,'two.txt')),false);
});
