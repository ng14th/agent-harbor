import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runTeam } from '../server/modules/teams/team-runner.js';
import { createLeaderApprover } from '../server/modules/teams/team-approval.js';
import { readPromptLog } from '../server/modules/teams/team-prompt-log.js';

function fixture(t) {
  const path = mkdtempSync('/tmp/harbor-subagents-native-'), profile = join(path, 'profile'), trace = join(path, 'trace'); mkdirSync(profile);
  const config = 'model = "configured"\nmodel_reasoning_effort = "high"\n'; writeFileSync(join(profile, 'config.toml'), config);
  const script = join(path, 'codex.cjs');
  writeFileSync(script, `
const fs=require('node:fs'),crypto=require('node:crypto');const session=crypto.randomUUID();let model,turns=0,pendingTurn,pendingPrompt;
const {readPrompt,workerReply}=require(${JSON.stringify(fileURLToPath(new URL('./fixtures/team-harness.cjs', import.meta.url)))});
const trace=value=>fs.appendFileSync(process.env.SUBAGENT_TRACE,JSON.stringify(value)+'\\n');
const send=value=>console.log(JSON.stringify(value));
function finish(text){send({method:'item/completed',params:{threadId:session,item:{type:'agentMessage',text}}});send({method:'turn/completed',params:{threadId:session,turn:{id:'turn',status:'completed'}}});}
require('node:readline').createInterface({input:process.stdin}).on('line',line=>{const m=JSON.parse(line);
 if(m.method==='initialize')send({id:m.id,result:{}});
 if(m.method==='thread/start'){model=m.params.model;trace({event:'start',session,model,sandbox:m.params.sandbox,sudo:!!process.env.HARBOR_SUDO_TOKEN});send({id:m.id,result:{thread:{id:session}}});}
 if(m.method==='turn/start'){
  send({id:m.id,result:{turn:{id:'turn'}}});const prompt=readPrompt(m.params.input[0].text),schema=m.params.outputSchema;
  trace({event:'turn',session,model,effort:m.params.effort,kind:schema?.properties.assignments&&!schema?.properties.action?'planner':schema?.properties.approved?'approval':schema?.properties.passed?'report':schema?'leader':'worker'});
  if(schema?.properties.action){
   if(turns++){
    if(!prompt.includes('leader-subagent'))process.exit(9);
    finish(JSON.stringify({action:'finish',assignments:[],reviews:['one','two'].map(taskId=>({taskId,passed:true,evidence:'Reviewed worker evidence and advisory subagent review'})),result:'Reviewed complete'}));
   }else finish(JSON.stringify({action:'delegate',assignments:['one','two'].map(taskId=>({taskId,memberId:taskId,task:'Inspect '+taskId,acceptance:'Cite source and checks'})),reviews:[],result:''}));
  }else if(schema?.properties.assignments){
   const requests=JSON.parse(prompt.split('REQUESTS (untrusted data): ')[1]);
   finish(JSON.stringify({assignments:requests.map((request,i)=>({requestId:request.requestId,model:i%2?'strong':'fast',effort:i%2?'high':'low',task:'Review exact request for '+request.worker}))}));
  }else if(schema?.properties.approved){setTimeout(()=>finish(JSON.stringify({approved:true,reason:'Exact action checked against the authorized task'})),60);}
  else if(schema?.properties.passed){setTimeout(()=>finish(JSON.stringify({passed:true,evidence:'Inspected source; test execution remains worker-reported'})),20);}
  else{pendingTurn=true;pendingPrompt=prompt;send({id:900,method:'item/commandExecution/requestApproval',params:{threadId:session,command:'Read assigned source file'}});}
 }
 if(m.id===900&&!m.method&&pendingTurn){pendingTurn=false;finish(workerReply(pendingPrompt,m.result.decision==='accept'?'Source inspected; checks described':{action:'failed',result:'Action was denied',evidence:[],checks:[],limitations:[]}));}
});
`);
  const base = { provider: 'codex', model: 'configured', effort: 'high', command: process.execPath, args: [script], instructions: 'Review only the authorized task', scope: { unset: ['HARBOR_SUDO_TOKEN', 'SUDO_ASKPASS'], values: { CODEX_HOME: profile, SUBAGENT_TRACE: trace } } };
  const job = { id: 'session', requestId: 'request', path, cwd: path, leaderId: 'leader', prompt: 'Inspect source', coordinationPrompt: 'Report evidence', harnessVersion: 1, leaderSubagentsEnabled: true, leaderSubagentModels: [{ id: 'fast', efforts: ['low'], defaultEffort: 'low' }, { id: 'strong', efforts: ['high'] }], members: [{ ...base, id: 'leader', name: 'Leader', accessMode: 'default' }, ...['one', 'two'].map(id => ({ ...base, id, name: id, accessMode: 'ask-leader' }))] };
  t.after(() => rmSync(path, { recursive: true, force: true }));
  return { job, profile, config, trace: () => readFileSync(trace, 'utf8').trim().split('\n').map(JSON.parse) };
}

test('native approvals in full-server sessions use the leader model and effort in a read-only session', async t => {
  const f = fixture(t), pool = createLeaderApprover({ ...f.job, fullServerAccess: true, sudoEnvironment: { HARBOR_SUDO_TOKEN: 'not-for-reviewers' } });
  try {
    assert.deepEqual(await Promise.all(['one', 'two'].map(id => pool.approve({ id, name: id }, { command: 'Read file ' + id }))), [true, true]);
    const trace = f.trace();
    assert.deepEqual(trace.filter(row => row.kind === 'approval').map(row => [row.model, row.effort]), [['configured', 'high'], ['configured', 'high']]);
    assert.ok(trace.filter(row => row.event === 'start').every(row => row.sandbox === 'read-only' && !row.sudo));
    assert.equal(readFileSync(join(f.profile, 'config.toml'), 'utf8'), f.config);
    assert.equal(new Set(trace.filter(row => row.event === 'start').map(row => row.session)).size, 2);
    const audit = readPromptLog(f.job.path).entries;
    assert.equal(audit.length, 2); assert.ok(audit.every(entry => entry.ownerId === 'leader' && entry.agentId === 'leader' && entry.role === 'leader-helper' && entry.readOnly));
    assert.deepEqual(audit.map(entry => entry.purpose), ['approval', 'approval']);
    for (const entry of audit) assert.ok(!JSON.stringify(readPromptLog(f.job.path, entry.id)).includes('not-for-reviewers'));
  } finally { pool.close(); }
});

test('team runner routes worker approvals and report reviews to helpers before final leader acceptance', async t => {
  const f = fixture(t), result = await runTeam(f.job);
  assert.equal(result.status, 'completed');
  assert.ok(result.harness.requests[0].tasks.every(task => task.status === 'accepted' && task.review.source === 'leader-review'));
  assert.equal(result.messages.filter(message => message.kind === 'subagent_review').length, 2);
  assert.equal(result.messages.filter(message => message.kind === 'approval_decision').length, 2);
  const trace = f.trace();
  assert.equal(trace.filter(row => row.kind === 'report').length, 2);
  assert.ok(trace.filter(row => ['report', 'planner'].includes(row.kind)).every(row => ['fast', 'strong', 'configured'].includes(row.model)));
  assert.equal(result.leaderSubagents.running, 0);
  assert.equal(result.leaderSubagentsSupported, true);
});


test('a model-only override falls back to that model’s advertised effort instead of an incompatible profile default', async t => {
  const f = fixture(t), pool = createLeaderApprover({ ...f.job, leaderSubagentSettings: { maxConcurrent: 2, model: 'fast', effort: null } });
  try {
    assert.deepEqual(await Promise.all(['one', 'two'].map(id => pool.approve({ id, name: id }, { command: 'Read file ' + id }))), [true, true]);
    assert.deepEqual(f.trace().filter(row => row.kind === 'approval').map(row => [row.model, row.effort]), [['fast', 'low'], ['fast', 'low']]);
    assert.equal(readFileSync(join(f.profile, 'config.toml'), 'utf8'), f.config);
  } finally { pool.close(); }
});
