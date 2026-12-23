import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createTeamPrompt } from '../server/modules/teams/team-prompts.js';
import { compactWorkerShape } from '../server/modules/teams/worker-response.js';
import { harborEvent } from '../server/modules/teams/team-json.js';
import { workerReport, appendWorkerDetails, claudeAnswer } from '../server/modules/agents/provider-runs.js';
import { runTeam } from '../server/modules/teams/team-runner.js';

function fixture(t, promptLanguage) {
  const path = mkdtempSync('/tmp/harbor-four-json-');
  t.after(() => rmSync(path, { recursive: true, force: true }));
  return { id: 'session', requestId: 'request', path, cwd: path, promptLanguage, harnessVersion: 1,
    leaderId: 'leader', prompt: 'Inspect assigned source', coordinationPrompt: '# Exact configured rules',
    members: [{ id: 'leader', name: 'Leader', path }, { id: 'worker', name: 'Worker', path, accessMode: 'ask-leader', model: 'configured-model' }] };
}
const instructions = value => Object.entries(value || {}).flatMap(([key, child]) => key === 'instruction' ? [child] : child && typeof child === 'object' ? instructions(child) : []);
const vietnamese = /[ăâđêôơưàảãạắằẳẵặấầẩẫậéèẻẽẹếềểễệíìỉĩịóòỏõọốồổỗộớờởỡợúùủũụứừửữựýỳỷỹỵ]/i;

for (const language of ['en', 'vi']) {
  test(`four JSON formats use ${language} instructions, exact IDs and referenced history`, t => {
    const job = fixture(t, language), assignment = { taskId: 'inspect', memberId: 'worker', task: 'Inspect source', acceptance: 'Cite files and actual checks' };
    const harness = { request: { id: job.requestId, rounds: 1, tasks: [] } };
    const history = [{ agentId: 'user', kind: 'task', text: job.prompt }, { agentId: 'leader', target: 'worker', kind: 'assignment', taskId: 'inspect', text: assignment.task }];
    const first = createTeamPrompt(job, job.members[0], history.slice(0, 1), {}, harness);
    const leader = JSON.parse(first.build({}));
    const worker = JSON.parse(createTeamPrompt(job, job.members[1], history, assignment, harness).build({}));
    const harbor = harborEvent(job, 'leader', 'correction', { validationError: 'Actual diagnostic' });
    for (const data of [leader, worker, harbor]) {
      assert.ok(instructions(data).length);
      for (const instruction of instructions(data)) assert.equal(vietnamese.test(instruction), language === 'vi', instruction);
    }
    assert.deepEqual(worker.assignment.from, { agentId: 'leader' });
    assert.deepEqual(worker.assignment.to, { agentId: 'worker' });
    assert.equal(worker.assignment.sessionId, job.id); assert.equal(worker.assignment.requestId, job.requestId);
    assert.equal(worker.assignment.taskId, 'inspect'); assert.equal(worker.assignment.payload.acceptance, assignment.acceptance);
    assert.equal(worker.currentTurn.accessMode, 'ask-leader'); assert.equal(job.members[1].model, 'configured-model');
    assert.ok(!Object.hasOwn(worker,'rules'));assert.ok(!JSON.stringify(worker).includes(job.coordinationPrompt));
    assert.ok(!Object.hasOwn(worker.assignment,'instruction'));
    assert.ok(worker.messageRouting.instruction);
    assert.ok(!worker.messages.some(row=>Object.hasOwn(row,'instruction')));
    assert.deepEqual(worker.response.shape,compactWorkerShape());
    assert.equal(worker.messages[0].taskId, 'inspect');
    assert.equal(worker.messages[0].payload.text.sharedMessageIndex, 1);
    assert.equal(JSON.parse(readFileSync(worker.sharedConversation.path))[1].text, assignment.task);
    const report = 'Exact long worker evidence '.repeat(300);
    const followup = JSON.parse(createTeamPrompt(job, job.members[0], [...history, { agentId: 'worker', target: 'leader', kind: 'reply', taskId: 'inspect', text: report }], { validationError: 'Actual diagnostic' }, harness).build({ seeded: true, cursor: 1, promptState: first.promptState }));
    assert.ok(!followup.rules && !followup.team && !followup.response && !followup.userTask && !followup.messageRouting);
    assert.equal(followup.currentTurn.harbor.event.type, 'correction');
    assert.equal(followup.currentTurn.harbor.payload.validationError, 'Actual diagnostic');
    assert.equal(followup.messages.at(-1).type, 'report'); assert.equal(followup.messages.at(-1).taskId, 'inspect');
    assert.ok(!JSON.stringify(followup).includes(report));
    assert.equal(JSON.parse(readFileSync(followup.sharedConversation.path))[2].text, report);
  });
}

test('Worker JSON reports preserve evidence and reject wrong task IDs or malformed control requests', () => {
  const report = { action: 'report', taskId: 'inspect', result: 'Read source', evidence: ['file.js:1'], checks: ['Read file'], limitations: ['Tests not run'] };
  assert.deepEqual(workerReport(JSON.stringify(report), 'inspect'), report);
  assert.throws(() => workerReport(JSON.stringify(report), 'other'), /mã nhiệm vụ/);
  for (const invalid of ['{broken', '```json\nbroken\n```', '[]', JSON.stringify({ ...report, checks: 'yes' }), JSON.stringify({ action: 'request_privileged', taskId: 'inspect', command: 'whoami', cwd: 'relative', reason: 'Inspect' }), JSON.stringify({ action: 'consult_leader', taskId: 'inspect', question: '' })]) assert.throws(() => workerReport(invalid, 'inspect'));
  assert.equal(workerReport('Report from an older native thread', 'inspect'), null);
});

test('native generated images and Claude permission diagnostics preserve valid Worker JSON', () => {
  const report = { action: 'report', taskId: 'inspect', result: 'Read source', evidence: ['source.js:1'], checks: [], limitations: [] };
  const image = '![Generated](harbor-image:08f59e6f-6943-4e70-97ad-f15954236cf1)';
  const generated = workerReport(appendWorkerDetails(JSON.stringify(report), 'evidence', [image]), 'inspect');
  assert.deepEqual(generated.evidence, ['source.js:1', image]);
  const denied = workerReport(claudeAnswer({ result: JSON.stringify(report), permission_denials: [{}] }, false), 'inspect');
  assert.equal(denied.limitations.length, 1); assert.match(denied.limitations[0], /từ chối 1/);
  assert.equal(appendWorkerDetails('Legacy answer', 'evidence', [image]), 'Legacy answer\n\n' + image);
});

test('role path moves and helper model or effort changes reach an acknowledged leader', t => {
  const job = fixture(t, 'en');
  job.leaderSubagentsEnabled = true;
  job.leaderSubagentSettings = { maxConcurrent: 2, model: 'first', effort: 'low' };
  const harness = { request: { id: job.requestId, rounds: 0, tasks: [] } };
  const first = createTeamPrompt(job, job.members[0], [], {}, harness);
  const saved = { seeded: true, cursor: 0, promptState: first.promptState };
  const moved = { ...job, members: [job.members[0], { ...job.members[1], path: job.path + '/moved' }] };
  const paths = JSON.parse(createTeamPrompt(moved, moved.members[0], [], {}, harness).build(saved));
  assert.equal(paths.team.member[0].agent_path, job.path + '/moved/agent.md');
  const configured = { ...job, leaderSubagentSettings: { ...job.leaderSubagentSettings, model: 'second', effort: 'high' } };
  const helpers = JSON.parse(createTeamPrompt(configured, job.members[0], [], {}, harness).build(saved));
  assert.equal(helpers.subagents.model, 'second'); assert.equal(helpers.subagents.effort, 'high');
  assert.ok(!helpers.rules && !helpers.team);
});

for (const action of ['report', 'failed']) {
  test(`runtime handles Worker ${action} JSON with the correct acceptance state`, async t => {
    const job = fixture(t, 'en'); let calls = 0;
    const report = { action, taskId: 'inspect', result: action === 'failed' ? 'Could not finish' : 'Read assigned file', evidence: ['source.js:1'], checks: ['Read source'], limitations: action === 'failed' ? ['Missing dependency'] : [] };
    const state = await runTeam(job, [], { snapshot: () => [], async request(member, build) {
      const input = JSON.parse(build({}));
      if (member.id === 'worker') {
        assert.equal(input.assignment.taskId, 'inspect'); return JSON.stringify(report);
      }
      if (!calls++) return JSON.stringify({ action: 'delegate', assignments: [{ taskId: 'inspect', memberId: 'worker', task: 'Read assigned file', acceptance: 'Cite source and actual checks' }], reviews: [], result: '' });
      assert.equal(input.currentTurn.checkpoint.tasks[0].status, action === 'failed' ? 'failed' : 'reported');
      return JSON.stringify({ action: action === 'failed' ? 'incomplete' : 'finish', assignments: [], reviews: action === 'failed' ? [] : [{ taskId: 'inspect', passed: true, evidence: 'Worker cited source and a performed read; no test execution claimed' }], result: action === 'failed' ? 'Missing dependency; work remains incomplete' : 'Read complete' });
    } });
    assert.equal(state.status, action === 'failed' ? 'failed' : 'completed');
    const task = state.harness.requests[0].tasks[0];
    assert.equal(task.status, action === 'failed' ? 'failed' : 'accepted');
    const evidence = action === 'failed' ? task.attempts[0].error : task.attempts[0].report;
    assert.ok(evidence.includes('source.js:1')); assert.ok(evidence.includes('Read source'));
    if (action === 'failed') assert.equal(task.review, null);
  });
}

test('revoked Leader sudo policy explicitly replaces the earlier grant without replaying context',t=>{
  const job=fixture(t,'en');job.fullServerAccess=true;job.sudoEnvironment={HARBOR_SUDO_WRAPPER:'/authorized-wrapper'};
  const harness={request:{id:job.requestId,rounds:0,tasks:[]}};
  const first=createTeamPrompt(job,job.members[0],[],{},harness);
  assert.equal(JSON.parse(first.build({})).currentTurn.privileges.wrapper,'/authorized-wrapper');
  const revoked={...job,fullServerAccess:false,sudoEnvironment:undefined};
  const next=JSON.parse(createTeamPrompt(revoked,revoked.members[0],[],{},harness).build({seeded:true,cursor:0,promptState:first.promptState}));
  assert.equal(next.currentTurn.privileges.enabled,false);
  assert.ok(!next.rules&&!next.response&&!next.team);
  assert.doesNotMatch(JSON.stringify(next),/authorized-wrapper/);
});

for(const language of ['en','vi'])test('Worker repeated message routing is data-only, own role/permissions remain and no shared Leader rules are embedded '+language,t=>{
  const job=fixture(t,language), worker=job.members[1], leader=job.members[0];
  job.coordinationPrompt='PRIVATE_LEADER_COORDINATION {{literal}}\n"preserve exact text"';
  const assignment={taskId:'inspect',memberId:worker.id,task:'Inspect {{literal}}',acceptance:'Evidence',scope:['src'],dependencies:['before']};
  const harness={request:{id:job.requestId,rounds:1,tasks:[]}};
  const history=[{agentId:'user',kind:'task',text:job.prompt},...Array.from({length:30},(_,i)=>({
    agentId:i%2?worker.id:leader.id,target:i%2?leader.id:worker.id,kind:i%2?'reply':'assignment',taskId:assignment.taskId,text:'Fixture '+i,
  }))];
  const first=createTeamPrompt(job,worker,history,assignment,harness),raw=first.build({}),data=JSON.parse(raw);
  assert.ok(!Object.hasOwn(data,'rules'));assert.ok(!raw.includes('PRIVATE_LEADER_COORDINATION'));
  assert.ok(data.agent.agent_path.endsWith('agent.md'));assert.equal(data.userTask.content,job.prompt);
  assert.equal(data.currentTurn.accessMode,'ask-leader');assert.equal(data.assignment.payload.task,assignment.task);
  assert.deepEqual(data.assignment.payload.scope,assignment.scope);assert.deepEqual(data.assignment.payload.dependencies,assignment.dependencies);
  assert.ok(!Object.hasOwn(data.assignment,'instruction'));
  assert.equal(data.messages.length,30);assert.ok(data.messageRouting.instruction);
  for(let i=0;i<data.messages.length;i++){
    const row=data.messages[i];assert.ok(!Object.hasOwn(row,'instruction'));
    assert.equal(row.payload.text.sharedMessageIndex,i+1);
    assert.equal(row.sessionId,job.id);assert.equal(row.requestId,job.requestId);assert.equal(row.taskId,assignment.taskId);
  }
  assert.ok(!Object.hasOwn(data.currentTurn.harbor,'instruction')&&!Object.hasOwn(data.currentTurn.harbor,'references'));
  assert.deepEqual(data.response.shape,compactWorkerShape());
  assert.equal(data.currentTurn.expectedTaskId,'inspect');
  assert.deepEqual(data.response.shape.map(x=>x.action),['report','failed','consult_leader','request_privileged']);
  assert.ok(data.response.shape.every(x=>x.taskId==='{{taskId}}'&&!Object.hasOwn(x,'common')&&!Object.hasOwn(x,'actions')));
  const updated={...job,coordinationPrompt:'CHANGED LEADER RULE'};
  const follow=createTeamPrompt(updated,worker,[...history,{agentId:'leader',target:'worker',kind:'assignment',taskId:assignment.taskId,text:'Retry'}],assignment,harness);
  assert.equal(follow.promptState.context,first.promptState.context,'Leader rule change alone does not re-bootstrap Worker');
  const delta=JSON.parse(follow.build({seeded:true,cursor:history.length,promptState:first.promptState}));
  for(const key of ['rules','messageRouting','instruction','response','agent','execution','references'])assert.ok(!Object.hasOwn(delta,key));
  assert.equal(delta.messages.length,1);assert.equal(delta.messages[0].payload.text.sharedMessageIndex,history.length);
  assert.equal(delta.currentTurn.accessMode,'ask-leader');assert.ok(delta.assignment);assert.equal(delta.currentTurn.expectedTaskId,'inspect');assert.ok(delta.currentTurn.response);
  const leaderPrompt=JSON.parse(createTeamPrompt(job,leader,history,{},harness).build({}));
  assert.equal(leaderPrompt.rules.content,job.coordinationPrompt);
  assert.ok(leaderPrompt.messageRouting.instruction);assert.ok(leaderPrompt.messages.every(row=>!Object.hasOwn(row,'instruction')));
});


test('Worker retry carries one exact acceptance and current task; relevant previous attempt evidence is referenced, other task ledger stays with Leader', t=>{
  const job=fixture(t,'en'),leader=job.members[0],worker=job.members[1];
  job.members.push({id:'other',name:'Other',path:job.path});
  const criteria='EXACT ORIGINAL ACCEPTANCE "quotes" and newline\nKeep scope.';
  const current='Current safe task', old='Original rejected task', report='Previous consultation evidence '+ 'proof '.repeat(60);
  const assignment={taskId:'same-task',memberId:'worker',task:current,acceptance:criteria,scope:['src'],dependencies:['other-task']};
  const own={id:'same-task',memberId:'worker',task:current,acceptance:criteria,status:'running',review:null,attempts:[
    {memberId:'other',task:old,status:'blocked',report,finishedAt:'2026-12-22T01:00:00Z',review:{passed:false,evidence:'Previous review'}},
    {memberId:'worker',task:current,status:'running',startedAt:'2026-12-22T01:01:00Z',report:null,error:null},
  ],denials:[{memberId:'other',reason:'Denied exact operation',attempt:1}],denialRecoveryRounds:1};
  const other={id:'other-task',memberId:'other',task:'UNRELATED TASK',acceptance:'UNRELATED CRITERIA',status:'running',attempts:[{memberId:'other',task:'UNRELATED TASK',status:'running'}]};
  const harness={request:{id:job.requestId,rounds:2,tasks:[own,other]}};
  const history=[
    {agentId:'user',kind:'task',text:job.prompt},
    {agentId:'leader',target:'other',kind:'assignment',taskId:'same-task',text:old},
    {agentId:'other',target:'leader',kind:'consultation_request',taskId:'same-task',text:report},
    {agentId:'leader',target:'worker',kind:'assignment',taskId:'same-task',text:current},
  ];
  const source=structuredClone(harness.request);
  const first=createTeamPrompt(job,worker,history,assignment,harness),raw=first.build({}),data=JSON.parse(raw),task=data.assignment.payload;
  assert.equal(data.assignment.taskId,'same-task');assert.equal(data.assignment.type,'guidance');
  assert.equal(task.task,current);assert.equal(task.acceptance,criteria);
  assert.equal(raw.split(JSON.stringify(criteria).slice(1,-1)).length-1,1);
  assert.equal(raw.split(current).length-1,1);
  assert.equal(task.status,'running');assert.equal(task.attempts,2);
  assert.equal(task.latest.startedAt,'2026-12-22T01:01:00Z');assert.ok(!Object.hasOwn(task.latest,'task'));
  assert.equal(task.previousAttempt.memberId,'other');assert.equal(task.previousAttempt.status,'blocked');
  assert.deepEqual(task.previousAttempt.task,{sharedMessageIndex:1});assert.deepEqual(task.previousAttempt.report,{sharedMessageIndex:2});
  assert.equal(task.previousAttempt.review.evidence,'Previous review');
  assert.equal(task.permissionDenials[0].reason,'Denied exact operation');assert.equal(task.denialRecoveryRounds,1);assert.equal(task.denialRecoveryLimit,3);
  assert.deepEqual(task.dependencies,['other-task']);assert.deepEqual(task.scope,['src']);
  assert.ok(!Object.hasOwn(data.currentTurn.checkpoint,'tasks'));assert.doesNotMatch(raw,/UNRELATED TASK|UNRELATED CRITERIA/);
  const stored=JSON.parse(readFileSync(data.sharedConversation.path,'utf8'));
  assert.equal(stored[1].text,old);assert.equal(stored[2].text,report);
  assert.deepEqual(harness.request,source,'projection must not mutate the internal ledger');
  const leaderData=JSON.parse(createTeamPrompt(job,leader,history,{},harness).build({}));
  assert.equal(leaderData.currentTurn.checkpoint.tasks.length,2);assert.ok(leaderData.currentTurn.checkpoint.tasks.some(row=>row.acceptance==='UNRELATED CRITERIA'));
  assert.equal(leaderData.currentTurn.checkpoint.tasks[0].acceptance,criteria);
  assert.throws(()=>createTeamPrompt(job,worker,history,{...assignment,acceptance:'changed'},harness).build({}),/acceptance does not match/);
});


for(const lang of ['vi','en'])test('source '+lang+' templates show nested shapes while actual prompt and Harbor event have no descriptor metadata',t=>{
  const suffix=lang==='en'?'.en':'';
  const load=kind=>JSON.parse(readFileSync(new URL('../conversation-team/'+kind+suffix+'.json',import.meta.url),'utf8'));
  const leader=load('leader-first-request'),worker=load('worker'),message=load('agent-to-agent'),harbor=load('harbor');
  for(const descriptor of [leader.team.member,leader.currentTurn.checkpoint.tasks,leader.currentTurn.failures.items,leader.currentTurn.permissionDenials.items,leader.messages,worker.messages,message.references]){
    assert.equal(descriptor.$template,'value');assert.equal(descriptor.type,'array');assert.ok(descriptor.items);
  }
  for(const descriptor of [leader.response,worker.response,worker.assignment,worker.currentTurn.checkpoint,worker.references,message.payload,harbor.payload,harbor.response,worker.sharedConversation,leader.sharedAttachments]){
    assert.equal(descriptor.$template,'value');assert.equal(descriptor.type,'object');assert.ok(descriptor.object);
  }
  assert.equal(leader.messages.items.sessionId,'{{sessionId}}');assert.equal(worker.assignment.object.payload.acceptance,'{{acceptance}}');
  assert.ok(harbor.payload.variants['approvalOrReview']);assert.ok(message.payload.variants.assignmentOrGuidance);
  const job=fixture(t,lang),harness={request:{id:job.requestId,rounds:0,tasks:[]}},history=[{agentId:'user',kind:'task',text:job.prompt},{agentId:'leader',target:'worker',kind:'assignment',taskId:'t',text:'Inspect'}];
  const leaderPrompt=JSON.parse(createTeamPrompt(job,job.members[0],history,{},harness).build({}));
  const workerPrompt=JSON.parse(createTeamPrompt(job,job.members[1],history,{taskId:'t',task:'Inspect',acceptance:'Evidence'},harness).build({}));
  const event=harborEvent(job,'leader','approval',{requestId:'r',request:{method:'read_file',path:'source.js'},customExtra:{keep:true}}, {type:'object'});
  for(const data of [leaderPrompt,workerPrompt,event]){
    const projected = structuredClone(data);
    if(data===workerPrompt)delete projected.response; // literal examples intentionally contain placeholders
    assert.doesNotMatch(JSON.stringify(projected),/\$template|\{\{[^{}]+\}\}|optionalFields|itemType/);
  }
  assert.ok(Array.isArray(leaderPrompt.team.member)&&Array.isArray(workerPrompt.messages));
  assert.equal(workerPrompt.assignment.payload.acceptance,'Evidence');
  assert.deepEqual(event.payload.customExtra,{keep:true});assert.deepEqual(event.response.schema,{type:'object'});
});

test('actual old common/actions Worker response normalizes deterministically and retains action, task ID and provider diagnostics',()=>{
  const taskId='chicken-jump-rope-5s', report={action:'report',result:'Video encoded',evidence:['out.mp4'],checks:[],limitations:[]};
  const envelope={common:{taskId},actions:[report]};
  assert.deepEqual(workerReport(JSON.stringify(envelope),taskId,{strict:true}),{taskId,...report});
  const denials=claudeAnswer({result:JSON.stringify(envelope),permission_denials:[{}]},false);
  assert.match(workerReport(denials,taskId,{strict:true}).limitations[0],/từ chối 1/);
  const generated=appendWorkerDetails(JSON.stringify(envelope),'evidence',['harbor-image:fixture']);
  assert.deepEqual(workerReport(generated,taskId,{strict:true}).evidence,['out.mp4','harbor-image:fixture']);
  for (const action of ['failed','consult_leader','request_privileged']) {
    const payload=action==='failed'?{...report,action}:action==='consult_leader'?{action,question:'Clarify',reason:'Risk',recommendation:''}:{action,command:'whoami',cwd:'/fixture',reason:'Need review'};
    const old=JSON.stringify({common:{taskId},actions:[payload]});
    const normalized=workerReport(old,taskId,{strict:true});
    assert.equal(normalized.action,action);assert.equal(normalized.taskId,taskId);
    const withDetails=workerReport(appendWorkerDetails(old,'limitations',['Fixture runtime fact']),taskId,{strict:true});
    assert.equal(withDetails.action,action);
    if(action!=='failed')assert.match(withDetails.reason,/Fixture runtime fact/);
  }
  for (const bad of [
    {common:{taskId:'wrong'},actions:[report]}, {common:{taskId},actions:[report,report]},
    {common:{taskId,extra:true},actions:[report]}, {common:{taskId},actions:[{...report,taskId}]},
    {common:{taskId},actions:[{...report,approved:true}]}, {common:{taskId},actions:[report],extra:true},
    {...report,taskId,action:['report']}, {...report,taskId,question:'Unexpected'},
    {action:'consult_leader',taskId,question:'Advice',reason:'Risk'}, {action:'request_privileged',command:'whoami',cwd:'/fixture',reason:'Review'}
  ]) assert.throws(()=>workerReport(JSON.stringify(bad),taskId,{strict:true}));
  assert.throws(()=>workerReport('{"action":"report","taskId":"wrong","taskId":"chicken-jump-rope-5s","result":"x","evidence":[],"checks":[],"limitations":[]}',taskId,{strict:true}));
  assert.throws(()=>workerReport('{"action":"report","taskId":"wrong","task\\u0049d":"chicken-jump-rope-5s","result":"x","evidence":[],"checks":[],"limitations":[]}',taskId,{strict:true}));
  assert.throws(()=>workerReport('Plain unstructured response',taskId,{strict:true}));
});

for(const language of ['en','vi'])test('Leader final result guidance and ETA bootstrap apply to native and fallback, not Worker or repetitive updates '+language,t=>{
 for(const provider of ['codex','gemini']){
  const job=fixture(t,language); job.members[0].provider=provider;
  const harness={request:{id:job.requestId,rounds:0,tasks:[],startedAt:new Date(Date.now()-4000).toISOString()}};
  const leader=createTeamPrompt(job,job.members[0],[],{},harness),data=JSON.parse(leader.build({}));
  const instruction=data.taskRules.finalResult.instruction;
  assert.match(instruction,language==='vi'?/giấy phép/:/license/);
  assert.match(instruction,language==='vi'?/xem trước.*dòng riêng đầu tiên.*mô tả ngắn.*kết quả hoặc kết luận/:/preview.*separate lines.*description.*outcome or conclusion/);
  assert.match(instruction,/fps/);
  assert.match(instruction,language==='vi'?/chỉ gửi link/:/link only/);
  assert.ok(data.currentTurn.timing.elapsedSeconds>=4);assert.equal(data.currentTurn.timing.previousEstimate,null);
  assert.ok(data.currentTurn.timing.instruction);
  const next=JSON.parse(leader.build({seeded:true,promptState:leader.promptState,cursor:0}));
  assert.equal(next.taskRules,undefined);assert.equal(next.currentTurn.timing.instruction,undefined);
  assert.ok(next.currentTurn.timing.elapsedSeconds>=4);
  const worker=JSON.parse(createTeamPrompt(job,job.members[1],[],{taskId:'t',task:'Fixture',acceptance:'Proof'},harness).build({}));
  assert.equal(worker.taskRules,undefined);assert.equal(worker.currentTurn.timing,undefined);assert.ok(!JSON.stringify(worker).includes(instruction));
 }
});
