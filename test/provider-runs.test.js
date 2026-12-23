import { test } from 'node:test';
import assert from 'node:assert/strict';
import { claudeAnswer, coordinatorDecision, workerPrivilegeRequest, workerConsultation } from '../server/modules/agents/provider-runs.js';

test('native result envelopes and Gemini JSON fences normalize to coordinator decisions', () => {
  const decision = { action: 'finish', memberId: '', task: '', result: 'Done' };
  assert.deepEqual(coordinatorDecision(claudeAnswer({ structured_output: decision }, true)), decision);
  assert.deepEqual(coordinatorDecision('```json\n' + JSON.stringify(decision) + '\n```'), decision);
  assert.match(claudeAnswer({ result: 'Partial', permission_denials: [{}] }, false), /từ chối 1/);
  assert.equal(claudeAnswer({ result: 'Answer' }, false), 'Answer');
});

test('CLI errors, malformed results and invalid coordinator JSON fail without exposing error secrets', () => {
  assert.throws(() => claudeAnswer({ is_error: true, result: 'PRIVATE_SECRET' }, false), error => !error.message.includes('PRIVATE_SECRET'));
  assert.throws(() => claudeAnswer({ error: { message: 'PRIVATE_SECRET' } }, false), error => !error.message.includes('PRIVATE_SECRET'));
  assert.throws(() => claudeAnswer({ result: null }, false), /không có phản hồi/);
  assert.throws(() => coordinatorDecision('not json'), /JSON/);
  assert.throws(() => coordinatorDecision('{"action":"unknown"}'), /không hợp lệ/);
});

test('worker privileged requests require an exact command, absolute cwd and reason', () => {
  const request = { action: 'request_privileged', command: 'npm run deploy', cwd: '/workspace', reason: 'Needs system service access' };
  assert.deepEqual(workerPrivilegeRequest(JSON.stringify(request)), request);
  assert.deepEqual(workerPrivilegeRequest('```json\n' + JSON.stringify(request) + '\n```'), request);
  for (const value of ['normal reply', '{}', JSON.stringify({ ...request, command: '' }), JSON.stringify({ ...request, cwd: 'relative' }), JSON.stringify({ ...request, reason: '' })]) assert.equal(workerPrivilegeRequest(value), null);
});

test('worker consultation requires a specific question and reason without granting permissions', () => {
  const request = { action: 'consult_leader', question: 'Which rollback plan?', reason: 'High risk', recommendation: 'Stage changes first' };
  assert.deepEqual(workerConsultation(JSON.stringify({ ...request, approved: true })), request);
  assert.equal(workerConsultation('Ordinary report'), null);
  assert.equal(workerConsultation('{"action":"request_privileged"}'), null);
  for (const invalid of [{ ...request, question: '' }, { ...request, reason: null }, { ...request, recommendation: {} }]) assert.throws(() => workerConsultation(JSON.stringify(invalid)), /tham khảo leader/);
});

test('strict Leader rejects duplicate keys, malformed fields and wrappers; valid flat schema remains valid', () => {
  const valid={action:'delegate',assignments:[{taskId:'task',memberId:'worker',task:'Read',acceptance:'Cite'}],reviews:[],result:''};
  assert.deepEqual(coordinatorDecision(JSON.stringify(valid),{strict:true}),valid);
  for(const bad of [
    {...valid,memberId:'foreign'}, {...valid, assignments:[{...valid.assignments[0],approved:true}]},
    {...valid,reviews:[{taskId:'task',passed:'true',evidence:'Proof'}]},
    {...valid,assignments:{}}, {decision:valid}
  ]) assert.throws(()=>coordinatorDecision(JSON.stringify(bad),{strict:true}));
  assert.throws(()=>coordinatorDecision('{"action":"delegate","action":"finish","assignments":[],"reviews":[],"result":"x"}',{strict:true}));
  assert.throws(()=>coordinatorDecision('{"action":"delegate","assignments":[{"taskId":"one","taskId":"two","memberId":"worker","task":"Read","acceptance":"Cite"}],"reviews":[],"result":""}',{strict:true}));
});

test('optional Leader estimate never rejects an otherwise valid old or malformed estimate decision',()=>{
 const valid={action:'delegate',assignments:[{taskId:'task',memberId:'worker',task:'Read',acceptance:'Cite'}],reviews:[],result:''};
 assert.deepEqual(coordinatorDecision(JSON.stringify(valid),{strict:true}),valid);
 for(const estimate of [null,{},[],{lowSeconds:0,highSeconds:10},{lowSeconds:20,highSeconds:10},{lowSeconds:1,highSeconds:86401},{lowSeconds:2.5,highSeconds:20},{lowSeconds:'1',highSeconds:20}]){
  assert.deepEqual(coordinatorDecision(JSON.stringify({...valid,estimate}),{strict:true}),{...valid,estimate:null});
 }
 assert.deepEqual(coordinatorDecision(JSON.stringify({...valid,estimate:{lowSeconds:30,highSeconds:90}}),{strict:true}).estimate,{lowSeconds:30,highSeconds:90});
 assert.throws(()=>coordinatorDecision(JSON.stringify({...valid,estimate:{lowSeconds:30,highSeconds:90},approval:true}),{strict:true}));
});
