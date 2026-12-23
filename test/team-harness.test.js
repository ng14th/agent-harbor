import { test } from 'node:test';
import harnessFixture from './fixtures/team-harness.cjs';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { createTeamHarness } from '../server/modules/teams/team-harness.js';
import { runTeam } from '../server/modules/teams/team-runner.js';

const assignment = (id = 'backend', extra = {}) => ({ taskId: id, memberId: id, task: 'Inspect ' + id, acceptance: 'Report findings with file references.', ...extra });
const decision = (assignments = [], reviews = [], action = 'delegate') => ({ action, assignments, reviews, result: action === 'delegate' ? '' : 'Reviewed findings' });
const review = id => ({ taskId: id, passed: true, evidence: 'The report cites the relevant source and explains the finding.' });
function fixture(t) {
  const path = mkdtempSync('/tmp/team-harness-');
  t.after(() => rmSync(path, { recursive: true, force: true }));
  return { id: randomUUID(), requestId: randomUUID(), path, harnessVersion: 1, prompt: 'Analyze only; do not edit files.', leaderId: 'leader', members: ['leader', 'backend', 'frontend'].map(id => ({ id, name: id, instructions: id })) };
}
const workerResult = (taskId,result) => JSON.stringify({action:'report',taskId,result,evidence:[],checks:[],limitations:[]});
const runtime = request => ({ snapshot: () => [], request });

test('actual direct Leader result and legacy-shaped finish return unverified result instead of fake worker acceptance', async t => {
  for (const action of ['leader_result', 'finish']) {
    const job = fixture(t); let calls = 0;
    const state = await runTeam(job, [], runtime(async (member, build, cursor, structured, schema) => {
      assert.equal(member.id, 'leader'); calls++;
      assert.ok(schema.properties.action.enum.includes('leader_result'));
      const prompt = JSON.parse(build({ cursor: 0 }));
      assert.deepEqual(prompt.currentTurn.directResult.whenNoTaskHasBeenAssigned.assignments, []);
      assert.deepEqual(prompt.currentTurn.directResult.whenNoTaskHasBeenAssigned.reviews, []);
      return JSON.stringify({ ...decision([], [], action), result: 'Actual Leader work: inspected source directly.' });
    }));
    assert.equal(calls, 1); assert.equal(state.status, 'completed');
    assert.equal(state.result, 'Actual Leader work: inspected source directly.');
    assert.equal(state.resultVerification, 'leader-unverified');
    assert.equal(state.messages.at(-1).kind, 'leader_result'); assert.equal(state.messages.at(-1).agentId, 'leader');
    const req = state.harness.requests[0];
    assert.equal(req.status, 'completed'); assert.equal(req.stopReason, 'leader_result_unverified');
    assert.equal(req.resultVerification, 'leader-unverified'); assert.equal(req.tasks.length, 0);
    assert.throws(() => createTeamHarness(job, state.harness), /đã hoàn tất/);
    assert.ok(!state.messages.some(message => message.kind === 'result'));
  }
});

test('direct Leader summaries ignore stray reviews when no Worker task was dispatched', async t => {
  for (const action of ['finish', 'leader_result']) {
    const job = fixture(t); let calls = 0;
    const result = 'Leader inspected the skill directories directly.';
    const state = await runTeam(job, [], runtime(async member => {
      assert.equal(member.id, 'leader'); calls++;
      return JSON.stringify({ ...decision([], [review('worker-skills')], action), result });
    }));
    assert.equal(calls, 1);
    assert.equal(state.status, 'completed');
    assert.equal(state.result, result);
    assert.equal(state.resultVerification, 'leader-unverified');
    assert.equal(state.messages.at(-1).kind, 'leader_result');
    assert.deepEqual(state.harness.requests[0].tasks, []);
    assert.equal(state.harness.requests[0].rounds, 0);
    assert.equal(state.harness.requests[0].requiresWorkerAcceptance, false);
    assert.ok(!state.messages.some(message => message.kind === 'coordinator_validation'));
  }
});

test('invalid Leader result still rejected atomically', async t => {
  for (const answer of [decision([assignment()], [], 'leader_result'), { ...decision([], [review('backend')], 'finish'), result: '' }]) {
    const job = fixture(t);
    const state = await runTeam(job, [], runtime(async () => JSON.stringify(answer)));
    assert.equal(state.status, 'failed'); assert.equal(state.harness.requests[0].status, 'failed');
    assert.ok(!state.messages.some(message => ['result', 'leader_result'].includes(message.kind)));
  }
});

test('worker acceptance flag follows actual dispatch, survives resume and resets per request', t => {
  const job = fixture(t), harness = createTeamHarness(job);
  assert.equal(harness.request.requiresWorkerAcceptance, false);
  assert.throws(() => harness.decide(decision([assignment('unknown')]), ['backend']));
  assert.equal(harness.request.requiresWorkerAcceptance, false);
  harness.decide(decision([assignment()]), ['backend']);
  assert.equal(harness.request.requiresWorkerAcceptance, true);
  harness.report('backend', 'failed', 'No report');
  const saved = structuredClone(harness.snapshot);
  saved.requests[0].requiresWorkerAcceptance = false;
  const resumed = createTeamHarness(job, saved);
  assert.equal(resumed.request.requiresWorkerAcceptance, true);
  delete saved.requests[0].requiresWorkerAcceptance;
  assert.equal(createTeamHarness(job, saved).request.requiresWorkerAcceptance, true);
  const followup = createTeamHarness({ ...job, requestId: randomUUID() }, resumed.snapshot);
  assert.equal(followup.request.requiresWorkerAcceptance, false);
  assert.equal(followup.snapshot.requests[0].requiresWorkerAcceptance, true);
});

test('stray reviews remain invalid once a Worker task has been dispatched', async t => {
  const job = fixture(t); let lead = 0;
  const state = await runTeam(job, [], runtime(async member => {
    if (member.id !== 'leader') return workerResult('backend','Actual worker report');
    return JSON.stringify(++lead === 1 ? decision([assignment()]) : decision([], [review('worker-skills')], 'leader_result'));
  }));
  assert.equal(state.status, 'failed');
  assert.equal(state.harness.requests[0].tasks[0].status, 'reported');
  assert.equal(state.harness.requests[0].tasks[0].review, null);
  assert.ok(!state.messages.some(message => message.kind === 'leader_result'));
});

test('Leader direct result preserves valid partial review but never accepts missing failed Worker output', async t => {
  for (const action of ['leader_result', 'finish']) {
    const job = fixture(t); let lead = 0;
    const state = await runTeam(job, [], runtime(async member => {
      if (member.id === 'backend') throw new Error('Worker unreachable');
      if (member.id === 'frontend') return workerResult('frontend','Verified frontend findings');
      if (++lead === 1) return JSON.stringify(decision([assignment(), assignment('frontend')]));
      return JSON.stringify({ ...decision([], [review('frontend')], action), result: 'I inspected backend myself; worker report is missing. Frontend verified.' });
    }));
    assert.equal(state.status, 'completed'); assert.equal(state.resultVerification, 'leader-unverified');
    assert.equal(state.messages.at(-1).kind, 'leader_result'); assert.equal(lead, 2);
    const tasks = state.harness.requests[0].tasks;
    assert.equal(tasks[0].status, 'failed'); assert.equal(tasks[0].review, null);
    assert.equal(tasks[1].status, 'accepted'); assert.equal(tasks[1].review.source, 'leader-review');
  }
});

test('parallel reports require explicit reviews, persist provenance and isolate requests and sessions', async t => {
  const job = fixture(t); let workers = 0, leaderCalls = 0;
  const allStarted = Promise.withResolvers();
  const sessions = runtime(async (member, build, cursor, structured, schema) => {
    const prompt = harnessFixture.readPrompt(build({ seeded: false, cursor: 0 }));
    assert.match(prompt, /SESSION TASK CHECKPOINT/);
    if (structured) {
      assert.ok(schema.properties.reviews);
      return JSON.stringify(++leaderCalls === 1 ? decision([assignment(), assignment('frontend')]) : decision([], [review('backend'), review('frontend')], 'finish'));
    }
    assert.match(prompt, /ACCEPTANCE CRITERIA: Report findings/);
    if (++workers === 2) allStarted.resolve();
    await allStarted.promise;
    return workerResult(member.id, member.id + ' findings in file.js:10; no tests were run.');
  });
  const first = await runTeam(job, [], sessions);
  assert.equal(first.status, 'completed'); assert.equal(first.resultVerification, 'worker-accepted');
  const request = first.harness.requests[0];
  assert.equal(request.rounds, 1); assert.equal(request.tasks.length, 2);
  assert.ok(request.tasks.every(task => task.status === 'accepted' && task.review.source === 'leader-review'));
  assert.match(request.tasks[0].attempts[0].report, /no tests were run/);
  assert.deepEqual(JSON.parse(readFileSync(join(job.path, 'state.json'))).harness, first.harness);
  const previous = structuredClone(first.harness);
  leaderCalls = 0; workers = 0;
  const second = await runTeam({ ...job, requestId: randomUUID(), prompt: 'Another request' }, first.messages, sessions, first.revision, first.harness);
  assert.equal(second.harness.requests.length, 2);
  assert.deepEqual(second.harness.requests[0], previous.requests[0]);
  assert.deepEqual(first.harness, previous);
  const other = createTeamHarness(fixture(t));
  assert.equal(other.snapshot.requests.length, 1); assert.equal(other.request.tasks.length, 0);
  assert.throws(() => createTeamHarness({ ...job, id: randomUUID() }, second.harness), /không khớp/);
  assert.throws(() => createTeamHarness(job, first.harness), /đã hoàn tất/);
});

test('reported work cannot be accepted without evidence or silently replaced with weaker criteria', t => {
  const harness = createTeamHarness(fixture(t));
  harness.decide(decision([assignment()]), ['backend']);
  harness.report('backend', 'reported', 'Source references');
  const saved = structuredClone(harness.snapshot);
  assert.throws(() => harness.decide(decision([], [{ ...review('backend'), evidence: ' ' }], 'finish'), ['backend']), /bằng chứng/);
  assert.deepEqual(harness.snapshot, saved);
  assert.throws(() => harness.decide(decision([assignment('backend', { acceptance: 'Anything' })], [review('backend')]), ['backend']), /tiêu chí/);
  assert.deepEqual(harness.snapshot, saved);
  assert.throws(() => harness.decide(decision([assignment()]), ['backend']), /Nghiệm thu/);
});

test('invalid batches publish no tasks and start no workers', async t => {
  for (const assignments of [[assignment(), assignment()], [assignment('frontend', { taskId: 'backend' }), assignment()], [assignment('unknown')], [assignment('backend', { taskId: '../unsafe' })]]) {
    let calls = 0; const job = fixture(t);
    const state = await runTeam(job, [], runtime(async member => {
      if (member.id !== 'leader') calls++;
      return JSON.stringify(decision(assignments));
    }));
    assert.equal(state.status, 'failed'); assert.equal(calls, 0); assert.equal(state.harness.requests[0].tasks.length, 0);
  }
});

test('a worker failure preserves successful reports and lets the leader retry only the failed task', async t => {
  const job = fixture(t); let leaders = 0, backend = 0, frontend = 0;
  const state = await runTeam(job, [], runtime(async member => {
    if (member.id === 'leader') {
      leaders++;
      return JSON.stringify(leaders === 1 ? decision([assignment(), assignment('frontend')]) : leaders === 2 ? { ...decision([assignment()], [review('frontend')]), result: 'Backend provider failed temporarily. Retry only backend; frontend evidence was verified.' } : decision([], [review('backend')], 'finish'));
    }
    if (member.id === 'backend' && ++backend === 1) throw new Error('Temporary provider failure');
    if (member.id === 'frontend') frontend++;
    return workerResult(member.id,'Findings in file.js:10');
  }));
  assert.equal(state.status, 'completed'); assert.equal(frontend, 1); assert.equal(backend, 2);
  const tasks = state.harness.requests[0].tasks;
  assert.deepEqual(tasks[0].attempts.map(attempt => attempt.status), ['failed', 'reported']);
  assert.match(tasks[0].attempts[0].error, /Temporary provider failure/);
  assert.equal(tasks[1].attempts.length, 1);
});

test('a privileged request remains blocked until the worker resumes and returns a report', async t => {
  const job = fixture(t); let leaders = 0, workers = 0;
  const state = await runTeam(job, [], runtime(async member => {
    if (member.id === 'leader') return JSON.stringify(++leaders < 3 ? decision([assignment()]) : decision([], [review('backend')], 'finish'));
    if (++workers === 1) return JSON.stringify({ action: 'request_privileged', taskId:'backend', command: 'fixture prerequisite', cwd: job.path, reason: 'Needs leader' });
    return workerResult(member.id,'Findings in file.js:10');
  }));
  assert.equal(state.status, 'completed');
  assert.deepEqual(state.harness.requests[0].tasks[0].attempts.map(attempt => attempt.status), ['blocked', 'reported']);
  assert.equal(state.messages.filter(message => message.kind === 'privileged_request').length, 1);
});

test('a worker consultation reaches the leader, stays blocked, and resumes under the original acceptance criteria', async t => {
  const job = fixture(t); let leaders = 0, workers = 0;
  const request = { action: 'consult_leader', taskId:'backend', question: 'How should this risky migration be staged?', reason: 'Rollback is complex', recommendation: 'Inspect dependencies before making changes' };
  const state = await runTeam(job, [], runtime(async (member, build) => {
    if (member.id === 'leader') {
      leaders++;
      if (leaders === 1) return JSON.stringify(decision([assignment()]));
      if (leaders === 2) {
        const prompt = harnessFixture.readPrompt(build({ cursor: 0 }));
        assert.match(prompt, /consultation_request/); assert.match(prompt, /Rollback is complex/);
        return JSON.stringify(decision([assignment('backend', { task: 'Leader guidance: inspect dependencies, then report evidence.' })]));
      }
      return JSON.stringify(decision([], [review('backend')], 'finish'));
    }
    if (++workers === 1) return JSON.stringify(request);
    const raw = build({ cursor: 0 });
    assert.equal(JSON.parse(raw).assignment.type, 'guidance');
    assert.equal(JSON.parse(raw).assignment.taskId, 'backend');
    const prompt = harnessFixture.readPrompt(raw);
    assert.match(prompt, /Leader guidance: inspect dependencies/); assert.match(prompt, /ACCEPTANCE CRITERIA: Report findings with file references/);
    return workerResult('backend','Verified dependencies in schema.js:10; no migration was executed.');
  }));
  assert.equal(state.status, 'completed'); assert.equal(leaders, 3); assert.equal(workers, 2);
  assert.deepEqual(state.harness.requests[0].tasks[0].attempts.map(attempt => attempt.status), ['blocked', 'reported']);
  assert.equal(state.messages.filter(message => message.kind === 'consultation_request').length, 1);
  assert.equal(state.messages.filter(message => message.kind === 'reply').length, 1);
  assert.equal(state.messages.filter(message => message.kind === 'approval_decision').length, 0);
});

test('consultation cannot be accepted as completed work, including malformed consultation requests', async t => {
  for (const consultation of [{ action: 'consult_leader', question: 'Need advice', reason: 'Complex operation' }, { action: 'consult_leader', question: '', reason: 'Complex operation' }]) {
    const job = fixture(t); let leaders = 0;
    const state = await runTeam(job, [], runtime(async member => member.id === 'leader' ? JSON.stringify(++leaders === 1 ? decision([assignment()]) : decision([], [review('backend')], 'finish')) : JSON.stringify(consultation)));
    assert.equal(state.status, 'failed'); assert.ok(!state.messages.some(message => message.kind === 'result'));
    assert.ok(state.harness.requests[0].tasks[0].attempts[0].status !== 'reported');
  }
});

test('interruption checkpoints parallel progress and continuation keeps the request ID without replaying accepted work', async t => {
  const job = fixture(t); let calls = 0;
  const started = Promise.withResolvers(), cancelled = Promise.withResolvers();
  const sessions = runtime(async member => {
    if (member.id === 'leader') return JSON.stringify(decision([assignment(), assignment('frontend')]));
    if (++calls === 2) started.resolve();
    if (member.id === 'frontend') return workerResult('frontend','Frontend findings in ui.js:1');
    await cancelled.promise; throw new Error('Interrupted');
  });
  sessions.interrupt = () => cancelled.resolve();
  const running = runTeam(job, [], sessions);
  await started.promise;
  writeFileSync(join(job.path, 'interrupt.json'), '{}');
  const paused = await running;
  assert.equal(paused.status, 'paused'); assert.equal(paused.harness.requests[0].status, 'paused');
  assert.equal(paused.harness.requests[0].tasks.find(task => task.id === 'frontend').status, 'reported');
  let leaders = 0; const executed = [];
  const resumed = await runTeam({ ...job, prompt: 'Continue from where you stopped.' }, paused.messages, runtime(async (member, build) => {
    assert.match(build({ seeded: true, cursor: 0 }), /Analyze only; do not edit files/);
    if (member.id === 'leader') return JSON.stringify(++leaders === 1 ? { ...decision([assignment()], [review('frontend')]), result: 'Backend was interrupted; resume only that task using existing frontend evidence.' } : decision([], [review('backend')], 'finish'));
    executed.push(member.id); return workerResult('backend','Backend findings in api.js:2');
  }), paused.revision, paused.harness);
  assert.equal(resumed.status, 'completed'); assert.deepEqual(executed, ['backend']);
  assert.equal(resumed.harness.requests.length, 1); assert.equal(resumed.harness.requests[0].id, job.requestId);
});

test('a checkpoint from a lost process marks in-flight tasks interrupted without executing them', t => {
  const job = fixture(t), harness = createTeamHarness(job);
  harness.decide(decision([assignment()]), ['backend']);
  const checkpoint = JSON.parse(JSON.stringify(harness.snapshot));
  const recovered = createTeamHarness(job, checkpoint);
  assert.equal(recovered.request.tasks[0].status, 'interrupted');
  assert.equal(recovered.request.tasks[0].attempts.length, 1);
  assert.equal(checkpoint.requests[0].tasks[0].status, 'running');
});

test('rejected reports require a new attempt and the round budget survives checkpoints', t => {
  const job = fixture(t); let harness = createTeamHarness(job);
  for (let round = 0; round < 12; round++) {
    harness.decide(decision([assignment()], round ? [{ ...review('backend'), passed: false, evidence: 'Missing source references.' }] : []), ['backend']);
    harness.report('backend', 'reported', 'Insufficient report');
    harness = createTeamHarness(job, harness.snapshot);
  }
  assert.equal(harness.request.rounds, 12);
  const checkpoint = structuredClone(harness.snapshot);
  assert.throws(() => harness.decide(decision([assignment()], [review('backend')]), ['backend']), /12/);
  assert.deepEqual(harness.snapshot, checkpoint);
  harness.decide(decision([], [], 'incomplete'), ['backend']);
  assert.equal(harness.request.status, 'incomplete'); assert.equal(harness.request.stopReason, 'round_limit');
});

test('incomplete work never emits a successful team result', async t => {
  const job = fixture(t);
  const state = await runTeam(job, [], runtime(async () => JSON.stringify(decision([], [], 'incomplete'))));
  assert.equal(state.status, 'failed'); assert.equal(state.harness.requests[0].status, 'incomplete');
  assert.ok(state.messages.some(message => message.kind === 'error'));
  assert.ok(!state.messages.some(message => message.kind === 'result'));
});

test('runner tags user tasks with exact request IDs and saves original request text without sending duplicate metadata to the model', async t => {
  const job={...fixture(t),requestText:'Original UI request\nsecond line',prompt:'Enriched task prompt'};
  const provider=runtime(async(member,build)=>{
    const prompt=build({cursor:0});
    assert.doesNotMatch(prompt,/userText|Original UI request/);
    return JSON.stringify({...decision([],[],'leader_result'),result:'Fixture result'});
  });
  const first=await runTeam(job,[],provider);
  const request=first.harness.requests[0], task=first.messages.find(row=>row.kind==='task');
  assert.equal(request.id,job.requestId);assert.equal(request.userText,job.requestText);assert.equal(task.requestId,job.requestId);assert.equal(task.text,job.prompt);
  assert.equal(Object.hasOwn(task,'requestText'),false);
  const checkpoint=structuredClone(first.harness);checkpoint.requests[0].status='paused';
  const resumed=await runTeam({...job,prompt:'Continue existing task',requestText:'Do not label this as original',requestContinuation:true},first.messages,provider,first.revision,checkpoint);
  assert.equal(resumed.harness.requests[0].userText,job.requestText);
  assert.equal(resumed.messages.filter(row=>row.kind==='task').at(-1).requestContinuation,true);
  assert.equal(resumed.messages.filter(row=>row.kind==='task').at(-1).requestId,job.requestId);
  const saved=JSON.parse(readFileSync(join(job.path,'state.json'),'utf8'));
  assert.equal(saved.harness.requests[0].userText,job.requestText);
});

test('legacy wrapped Worker consultation is blocked, then valid report accepted with no duplicate execution',async t=>{
 const job=fixture(t);let leader=0,worker=0;
 const state=await runTeam(job,[],runtime(async member=>{
  if(member.id==='leader')return JSON.stringify(++leader<3?decision([assignment()]):decision([],[review('backend')],'finish'));
  if(++worker===1)return JSON.stringify({common:{taskId:'backend'},actions:[{action:'consult_leader',question:'Which safe source?',reason:'Risk',recommendation:'Read local docs'}]});
  return workerResult('backend','Read local docs');
 }));
 assert.equal(state.status,'completed');assert.equal(worker,2);assert.equal(leader,3);
 assert.deepEqual(state.harness.requests[0].tasks[0].attempts.map(row=>row.status),['blocked','reported']);
 assert.equal(state.messages.filter(row=>row.kind==='consultation_request').length,1);
 assert.equal(state.messages.filter(row=>row.kind==='reply').length,1);
});
test('modern Worker plain text or ambiguous IDs cannot become accepted reports',async t=>{
 for(const answer of ['Plain report',JSON.stringify({common:{taskId:'backend'},actions:[{action:'report',taskId:'backend',result:'x',evidence:[],checks:[],limitations:[]}]})]){
  const job=fixture(t);let leader=0,worker=0;
  const state=await runTeam(job,[],runtime(async member=>{
   if(member.id==='leader')return JSON.stringify(++leader===1?decision([assignment()]):{...decision([],[],'incomplete'),result:'Worker response invalid'});
   worker++;return answer;
  }));
  assert.equal(state.status,'failed');assert.equal(worker,1);assert.equal(leader,2);
  assert.equal(state.harness.requests[0].tasks[0].status,'failed');assert.ok(!state.messages.some(row=>row.kind==='reply'||row.kind==='result'));
 }
});

test('valid Leader estimate is bound to accepted plan; scope change and restart invalidate stale data without mutating work',t=>{
 const job=fixture(t), h=createTeamHarness(job);
 const initial={...decision([assignment()]),estimate:{lowSeconds:30,highSeconds:90}};
 h.decide(initial,['backend','frontend']);
 assert.equal(h.request.estimate.lowSeconds,30);assert.equal(h.request.estimate.highSeconds,90);
 assert.equal(h.request.estimate.source,'leader');assert.equal(typeof h.request.estimate.planSignature,'string');
 const original=structuredClone(h.request.estimate);
 h.report('backend','reported','Evidence');
 assert.deepEqual(h.request.estimate,original);
 const invalid={...decision([assignment('unknown')]),estimate:{lowSeconds:1,highSeconds:5}};
 assert.throws(()=>h.decide(invalid,['backend','frontend']));assert.deepEqual(h.request.estimate,original);
 h.decide({...decision([assignment('frontend')],[review('backend')]),estimate:{lowSeconds:90,highSeconds:200}},['backend','frontend']);
 assert.equal(h.request.estimate.lowSeconds,90);assert.notEqual(h.request.estimate.planSignature,original.planSignature);
 assert.equal(h.request.estimateScopeChanged,true);
 const resumed=createTeamHarness(job,h.snapshot);
 assert.equal(resumed.request.estimate,undefined);assert.equal(resumed.request.tasks.find(task=>task.id==='frontend').status,'interrupted');
 h.invalidateEstimate();
 assert.equal(h.request.estimate,undefined);assert.equal(h.request.tasks[0].status,'accepted');
});
test('malformed and missing estimates do not block work or preserve an old plan estimate when expanding scope',t=>{
 const job=fixture(t), h=createTeamHarness(job);
 h.decide({...decision([assignment()]),estimate:{lowSeconds:10,highSeconds:20}},['backend','frontend']);
 h.report('backend','reported','Evidence');
 h.decide({...decision([assignment('frontend')],[review('backend')]),estimate:{lowSeconds:999999,highSeconds:10}},['backend','frontend']);
 assert.equal(h.request.estimate,undefined);
 h.report('frontend','reported','Evidence');
 h.decide(decision([],[review('frontend')],'finish'),['backend','frontend']);
 assert.equal(h.request.status,'completed');
});

test('no-history first Leader delegation persists actual estimate before Worker runs and no extra model call',async t=>{
 const job=fixture(t);let leaderCalls=0,workerCalls=0;
 const state=await runTeam(job,[],runtime(async(member,build,cursor,structured,schema)=>{
  const prompt=JSON.parse(build({}));
  if(member.id==='leader'){
   assert.ok(schema.required.includes('estimate'));
   assert.ok(prompt.currentTurn.timing.elapsedSeconds>=0);
   if(++leaderCalls===1)return JSON.stringify({...decision([assignment()]),estimate:{lowSeconds:60,highSeconds:120}});
   return JSON.stringify({...decision([],[review('backend')],'finish'),estimate:null});
  }
  workerCalls++;
  const running=JSON.parse(readFileSync(join(job.path,'state.json')));
  assert.deepEqual(running.harness.requests[0].estimate.lowSeconds,60);
  assert.equal(running.harness.requests[0].estimate.highSeconds,120);
  assert.equal(running.harness.requests.length,1);
  assert.ok(!prompt.currentTurn.timing);
  return workerResult('backend','Verified');
 }));
 assert.equal(state.status,'completed');assert.equal(leaderCalls,2);assert.equal(workerCalls,1);
});
