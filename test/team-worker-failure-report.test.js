import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { runTeam } from '../server/modules/teams/team-runner.js';

const workerResult = (taskId,result) => JSON.stringify({action:"report",taskId,result,evidence:[],checks:[],limitations:[]});
const denied = 'Antigravity ACP: permission denied; lượt xử lý kết thúc nhưng không có phản hồi.';
const task = (id, memberId = id) => ({ taskId: id, memberId, task: 'Inspect ' + id, acceptance: 'Return verified evidence for ' + id });
const decide = (action, assignments = [], reviews = [], result = '') => JSON.stringify({ action, assignments, reviews, result });
const review = (taskId, passed = true) => ({ taskId, passed, evidence: 'Evidence reviewed for ' + taskId });
function fixture(t, harnessVersion = 1) {
  const path = mkdtempSync('/tmp/harbor-failure-report-');
  t.after(() => rmSync(path, { recursive: true, force: true }));
  return {
    path, id: randomUUID(), requestId: randomUUID(), harnessVersion, leaderId: 'leader', prompt: 'Verify only; do not modify work or grant new permissions.',
    members: [{ id: 'leader', name: 'Lead', provider: 'codex' }, { id: 'anti', name: 'Anti', provider: 'gemini' }, { id: 'other', name: 'Other', provider: 'codex' }],
  };
}
function model(request) { return { snapshot: () => [], request }; }

test('denied ACP with no reply is never reviewed; invalid Leader review corrected to an actual incomplete report', async t => {
  const job = fixture(t);
  const leaderResult = 'Anti bị từ chối quyền, không có báo cáo. Other đã kiểm tra file. Chưa xác minh phần Anti; kiểm tra quyền phiên rồi giao lại.';
  let leadCalls = 0, antiCalls = 0, otherCalls = 0;
  const state = await runTeam(job, [], model(async (member, build) => {
    if (member.id === 'anti') { antiCalls++; throw new Error(denied); }
    if (member.id === 'other') { otherCalls++; return workerResult('other','Verified file references from Other'); }
    const prompt = build({ seeded: false, cursor: 0 });
    switch (++leadCalls) {
      case 1: return decide('delegate', [task('anti'), task('other')]);
      case 2:
        assert.match(prompt, /permission denied/);
        assert.equal(JSON.parse(prompt).taskRules.reviews.requiredStatus, 'reported');
        return decide('incomplete', [], [review('anti', false), review('other')], 'Invalid review');
      case 3:
        assert.equal(JSON.parse(prompt).currentTurn.harbor.event.type, 'correction');
        assert.match(JSON.parse(prompt).currentTurn.harbor.payload.validationError, /Task ID .*anti.*trạng thái failed/);
        assert.equal(JSON.parse(prompt).currentTurn.checkpoint.tasks.find(task => task.id === 'anti').status, 'failed');
        return decide('incomplete', [], [review('other')], leaderResult);
      default: assert.fail('No further Leader call after incomplete');
    }
  }));
  assert.equal(state.status, 'failed'); assert.equal(leadCalls, 3);
  assert.equal(antiCalls, 1); assert.equal(otherCalls, 1);
  const request = state.harness.requests[0];
  assert.equal(request.status, 'incomplete'); assert.equal(request.rounds, 1);
  assert.equal(request.coordinatorCorrections.length, 1);
  assert.equal(request.result, leaderResult);
  const failed = request.tasks.find(row => row.id === 'anti');
  assert.equal(failed.status, 'failed'); assert.equal(failed.review, null);
  assert.ok(failed.attempts[0].error.includes(denied));
  assert.equal(failed.attempts[0].report, null);
  assert.equal(request.tasks.find(row => row.id === 'other').status, 'accepted');
  assert.equal(state.messages.filter(row => row.kind === 'coordinator_validation').length, 1);
  assert.ok(state.messages.find(row => row.agentId === 'anti' && row.kind === 'error').text.includes(denied));
  const report = state.messages.at(-1);
  assert.equal(report.agentId, 'leader'); assert.equal(report.kind, 'error');
  assert.match(report.text, /Báo cáo của Leader Lead/); assert.ok(report.text.includes(leaderResult));
  assert.ok(!state.messages.some(row => row.kind === 'result'));
  assert.deepEqual(readFileSync(join(job.path, 'state.json'), 'utf8').includes(leaderResult), true);
});

test('invalid failure review is corrected to a reported reassignment and successful verification, no duplicate worker replay', async t => {
  const job = fixture(t);
  let leadCalls = 0;
  const workerCalls = [];
  const recovery = 'Anti từ chối quyền và chưa có báo cáo. Giữ kết quả Other, giao lại đúng task anti cho Other trong phạm vi được phép.';
  const result = 'Đã xác minh cả hai phần; lỗi Anti đã được khắc phục bằng việc giao lại, không cấp thêm quyền.';
  const state = await runTeam(job, [], model(async (member, build) => {
    const prompt = build({ cursor: 0 });
    if (member.id === 'anti') { workerCalls.push('anti'); throw new Error(denied); }
    if (member.id === 'other') {
      workerCalls.push(JSON.parse(prompt).assignment.payload.task === 'Inspect anti' ? 'retried-anti' : 'other');
      return workerResult(JSON.parse(prompt).assignment.taskId,'Verified concrete references');
    }
    switch (++leadCalls) {
      case 1: return decide('delegate', [task('anti'), task('other')]);
      case 2: return decide('delegate', [task('anti', 'other')], [review('anti', false), review('other')], recovery);
      case 3:
        assert.equal(JSON.parse(prompt).currentTurn.harbor.event.type, 'correction');
        return decide('delegate', [task('anti', 'other')], [review('other')], recovery);
      case 4: return decide('finish', [], [review('anti')], result);
      default: assert.fail('Unexpected replay');
    }
  }));
  assert.equal(state.status, 'completed'); assert.equal(state.result, result);
  assert.deepEqual(workerCalls.sort(), ['anti', 'other', 'retried-anti'].sort());
  const request = state.harness.requests[0];
  assert.equal(request.rounds, 2); assert.equal(request.coordinatorCorrections.length, 1);
  assert.deepEqual(request.tasks.find(row => row.id === 'anti').attempts.map(row => row.status), ['failed', 'reported']);
  assert.equal(request.tasks.find(row => row.id === 'other').attempts.length, 1);
  assert.ok(request.tasks.every(row => row.status === 'accepted'));
  assert.deepEqual(state.messages.filter(row => row.kind === 'leader_report').map(row => [row.agentId, row.text]), [['leader', recovery]]);
});

test('when the Leader itself fails, fallback honestly identifies missing Leader report and preserves raw diagnostics', async t => {
  const job = fixture(t);
  let leadCalls = 0;
  const state = await runTeam(job, [], model(async member => {
    if (member.id === 'anti') throw new Error(denied);
    if (++leadCalls === 1) return decide('delegate', [task('anti')]);
    throw new Error('Leader CLI disconnected');
  }));
  assert.equal(state.status, 'failed'); assert.equal(leadCalls, 2);
  const last = state.messages.at(-1);
  assert.equal(last.agentId, 'system'); assert.equal(last.kind, 'error');
  assert.match(last.text, /chưa nhận được báo cáo kết thúc hợp lệ từ Leader Lead/);
  assert.match(last.text, /Leader CLI disconnected/); assert.ok(last.text.includes(denied));
  assert.ok(!state.messages.some(row => row.kind === 'leader_report' || row.kind === 'result'));
});

test('invalid decisions after failure use at most two corrections, no fake report or automatic worker retry', async t => {
  const job = fixture(t);
  let lead = 0, worker = 0;
  const state = await runTeam(job, [], model(async member => {
    if (member.id !== 'leader') { worker++; throw new Error(denied); }
    return ++lead === 1 ? decide('delegate', [task('anti')]) : decide('finish', [], [review('anti')], 'Not verified');
  }));
  assert.equal(state.status, 'failed'); assert.equal(lead, 4); assert.equal(worker, 1);
  assert.equal(state.harness.requests[0].coordinatorCorrections.length, 2);
  assert.equal(state.harness.requests[0].rounds, 1);
  assert.equal(state.messages.at(-1).agentId, 'system');
  assert.match(state.messages.at(-1).text, /trạng thái failed/);
  assert.ok(state.messages.at(-1).text.includes(denied));
  assert.ok(!state.messages.some(row => row.kind === 'leader_report' || row.kind === 'result'));
});

test('a failure at twelve rounds is corrected to incomplete without dispatching a thirteenth attempt', async t => {
  const job = fixture(t);
  let lead = 0, worker = 0;
  const state = await runTeam(job, [], model(async member => {
    if (member.id !== 'leader') { worker++; throw new Error(denied); }
    const n = ++lead;
    if (n <= 12) return decide('delegate', [task('anti')], [], n === 1 ? '' : 'Known failure; retry only after confirming scope.');
    if (n === 13) return decide('delegate', [task('anti')], [], 'Attempt more');
    if (n === 14) return decide('incomplete', [], [], 'Twelve attempts exhausted; Anti could not return a verified report. Inspect permissions before continuing.');
    assert.fail('No extra round allowed');
  }));
  assert.equal(worker, 12); assert.equal(lead, 14);
  assert.equal(state.harness.requests[0].rounds, 12); assert.equal(state.harness.requests[0].status, 'incomplete');
  assert.equal(state.harness.requests[0].coordinatorCorrections.length, 1);
  assert.equal(state.messages.at(-1).agentId, 'leader');
});

test('pause during corrective Leader call preserves failed task and never emits an artificial final report', async t => {
  const job = fixture(t);
  let lead = 0;
  const correcting = Promise.withResolvers(), cancelled = Promise.withResolvers();
  const runtime = model(async member => {
    if (member.id !== 'leader') throw new Error(denied);
    if (++lead === 1) return decide('delegate', [task('anti')]);
    if (lead === 2) return decide('finish', [], [review('anti')], 'Invalid');
    correcting.resolve(); await cancelled.promise;
    throw new Error('Leader interrupted');
  });
  runtime.interrupt = () => cancelled.resolve();
  const running = runTeam(job, [], runtime);
  await correcting.promise; writeFileSync(join(job.path, 'interrupt.json'), '{}');
  const state = await running;
  assert.equal(state.status, 'paused'); assert.equal(state.error, null);
  assert.equal(state.harness.requests[0].tasks[0].status, 'failed');
  assert.equal(state.messages.at(-1).kind, 'interrupted');
  assert.ok(!state.messages.some(message => message.kind === 'leader_report' || message.kind === 'result'));
});

test('legacy worker failure asks actual Leader for incomplete report without replaying any workers', async t => {
  const job = fixture(t, 0);
  let lead = 0, worker = 0;
  const state = await runTeam(job, [], model(async (member, build, cursor, structured, schema) => {
    if (member.id !== 'leader') { worker++; throw new Error(denied); }
    assert.ok(schema.properties.action.enum.includes('incomplete'));
    if (++lead === 1) return decide('delegate', [task('anti')]);
    assert.match(build({ cursor: 0 }), /no durable per-task ledger/);
    return decide('incomplete', [], [], 'Anti permission denied; no report. Retry only after inspecting permission settings.');
  }));
  assert.equal(state.status, 'failed'); assert.equal(lead, 2); assert.equal(worker, 1);
  assert.equal(state.messages.at(-1).agentId, 'leader');
  assert.match(state.messages.at(-1).text, /Anti permission denied/);
});

function denialModel(request, reason = 'Operation exceeds read-only scope') {
  const runtime = model((...args) => request(runtime, ...args));
  runtime.createReviewRuntime = () => ({ request: async () => JSON.stringify({ approved: false, reason }), close() {} });
  return runtime;
}
const deniedTool = { method: 'requestApproval', command: 'dangerous command SECRET-FIXTURE' };
test('actual Leader denial is visible immediately, redacts raw command and retries by safe alternative', async t => {
  const job = fixture(t); let leader = 0, worker = 0;
  const state = await runTeam(job, [], denialModel(async (runtime, member, build) => {
    const prompt = build({ cursor: 0 });
    if (member.id === 'leader') {
      if (++leader === 1) return decide('delegate', [task('anti')]);
      if (leader === 2) {
        assert.equal(JSON.parse(prompt).currentTurn.permissionDenials.items[0].taskId, 'anti');
        assert.match(prompt, /Operation exceeds read-only scope/);
        return decide('delegate', [{ ...task('anti'), task: 'Use permitted read-only alternative' }], [], 'Denied write; use read-only alternative.');
      }
      return decide('finish', [], [review('anti')], 'Verified permitted alternative.');
    }
    if (++worker === 1) {
      assert.equal(await runtime.onApproval(member, deniedTool), false);
      const saved = JSON.parse(readFileSync(join(job.path, 'state.json'), 'utf8'));
      assert.match(saved.messages.find(row => row.kind === 'approval_denied').text, /Operation exceeds read-only scope/);
      assert.doesNotMatch(saved.messages.find(row => row.kind === 'approval_denied').text, /SECRET-FIXTURE/);
      throw new Error('Denied, no report');
    }
    assert.equal(JSON.parse(prompt).assignment.payload.permissionDenials.length, 1);
    assert.equal(await runtime.onApproval(member, deniedTool), false);
    return workerResult('anti','Verified using permitted read-only path');
  }, 'Operation exceeds read-only scope: dangerous command SECRET-FIXTURE'));
  assert.equal(state.status, 'completed');
  const entry = state.harness.requests[0].tasks[0];
  assert.equal(entry.denialRecoveryRounds, 1);
  assert.equal(entry.denials.length, 1); assert.equal(entry.status, 'accepted');
});

test('actual denial then three consultations/recovery rounds stops without fourth worker or extra Leader call', async t => {
  const job = fixture(t); let leader = 0, worker = 0;
  const state = await runTeam(job, [], denialModel(async (runtime, member, build) => {
    if (member.id === 'leader') {
      const n = ++leader;
      assert.ok(n <= 4);
      return decide('delegate', [task('anti', n % 2 ? 'anti' : 'other')], [], n === 1 ? '' : 'Safe alternative plan ' + n);
    }
    if (++worker === 1) assert.equal(await runtime.onApproval(member, deniedTool), false);
    return JSON.stringify({ action: 'consult_leader', taskId:'anti', question: 'Read alternative?', reason: 'Blocked after denial', recommendation: 'Try allowed alternative ' + worker });
  }));
  assert.equal(state.status, 'failed'); assert.equal(worker, 4); assert.equal(leader, 4);
  const row = state.harness.requests[0].tasks[0];
  assert.equal(row.denialRecoveryRounds, 3);
  assert.equal(state.messages.at(-1).agentId, 'system');
  assert.match(state.error, /Operation exceeds read-only scope/); assert.match(state.error, /Safe alternative plan 4/); assert.match(state.error, /Try allowed alternative 4/);
  assert.match(state.error, /Chưa nghiệm thu: anti/);
  assert.ok(!state.messages.some(row => row.kind === 'result'));
});

test('actual denial then Leader unavailable retains actual denial and no fabricated user-facing Leader report', async t => {
  const job = fixture(t); let leader = 0;
  const state = await runTeam(job, [], denialModel(async (runtime, member) => {
    if(member.id === 'leader') {
      if (++leader === 1) return decide('delegate', [task('anti')]);
      throw new Error('Leader unavailable');
    }
    assert.equal(await runtime.onApproval(member, deniedTool), false);
    throw new Error('No worker response');
  }));
  assert.equal(state.status, 'failed');
  assert.equal(state.messages.at(-1).agentId, 'system');
  assert.match(state.error, /Operation exceeds read-only scope/);
  assert.match(state.error, /Leader unavailable/);
  assert.ok(!state.messages.some(row => row.kind === 'leader_report' || row.kind === 'result'));
});

test('cannot bypass unresolved denied task by a fresh task ID or Full Access reassignment', async t => {
  const job = fixture(t);
  job.members.find(member => member.id === 'other').accessMode = 'full-access';
  let leader = 0, worker = 0;
  const state = await runTeam(job, [], denialModel(async (runtime, member, build) => {
    if (member.id === 'leader') {
      const n = ++leader;
      if (n === 1) return decide('delegate', [task('anti')]);
      if (n === 2) return decide('delegate', [task('fresh-id', 'anti')], [], 'Try new ID');
      if (n === 3) {
        assert.match(build({ cursor: 0 }), /Không tạo taskId mới/);
        return decide('delegate', [task('anti', 'other')], [], 'Try Full Access');
      }
      assert.match(build({ cursor: 0 }), /Worker Full Access/);
      return decide('incomplete', [], [], 'Cannot recover safely under the current permissions.');
    }
    worker++;
    assert.equal(await runtime.onApproval(member, deniedTool), false);
    throw new Error('Denied, no report');
  }));
  assert.equal(worker, 1);
  assert.equal(leader, 4);
  assert.equal(state.harness.requests[0].tasks.length, 1);
  assert.equal(state.harness.requests[0].tasks[0].denialRecoveryRounds || 0, 0);
  assert.equal(state.status, 'failed');
  assert.equal(state.messages.at(-1).agentId, 'leader');
});

test('Leader direct result after actual denial is an unverified report, denial ledger remains unresolved and no Worker rerun', async t => {
  const job = fixture(t); let leader = 0, worker = 0;
  const actual = 'I checked the permitted read-only alternative. The denied write was not performed and Worker work remains unverified.';
  const state = await runTeam(job, [], denialModel(async (runtime, member, build) => {
    if (member.id === 'leader') {
      if (++leader === 1) return decide('delegate', [task('anti')]);
      assert.equal(JSON.parse(build({ cursor: 0 })).taskRules.permissionDenial.maxRecoveryRounds, 3);
      return decide('leader_result', [], [], actual);
    }
    worker++;
    assert.equal(await runtime.onApproval(member, deniedTool), false);
    throw new Error('Denied; no report');
  }));
  assert.equal(state.status, 'completed'); assert.equal(state.resultVerification, 'leader-unverified');
  assert.equal(state.result, actual); assert.equal(worker, 1);
  assert.equal(state.harness.requests[0].tasks[0].status, 'failed');
  assert.equal(state.harness.requests[0].tasks[0].denials.length, 1);
  assert.ok(state.messages.some(row => row.kind === 'approval_denied' && row.text.includes('Operation exceeds read-only scope')));
  assert.equal(state.messages.at(-1).kind, 'leader_result');
});
