import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createTeamPrompt } from '../server/modules/teams/team-prompts.js';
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
    for (const data of [leader, worker, worker.assignment, harbor]) {
      assert.ok(instructions(data).length);
      for (const instruction of instructions(data)) assert.equal(vietnamese.test(instruction), language === 'vi', instruction);
    }
    assert.deepEqual(worker.assignment.from, { agentId: 'leader' });
    assert.deepEqual(worker.assignment.to, { agentId: 'worker' });
    assert.equal(worker.assignment.sessionId, job.id); assert.equal(worker.assignment.requestId, job.requestId);
    assert.equal(worker.assignment.taskId, 'inspect'); assert.equal(worker.assignment.payload.acceptance, assignment.acceptance);
    assert.equal(worker.currentTurn.accessMode, 'ask-leader'); assert.equal(job.members[1].model, 'configured-model');
    assert.equal(worker.rules.content, job.coordinationPrompt);
    assert.equal(worker.messages[0].taskId, 'inspect');
    assert.equal(worker.messages[0].payload.text.sharedMessageIndex, 1);
    assert.equal(JSON.parse(readFileSync(worker.sharedConversation.path))[1].text, assignment.task);
    const report = 'Exact long worker evidence '.repeat(300);
    const followup = JSON.parse(createTeamPrompt(job, job.members[0], [...history, { agentId: 'worker', target: 'leader', kind: 'reply', taskId: 'inspect', text: report }], { validationError: 'Actual diagnostic' }, harness).build({ seeded: true, cursor: 1, promptState: first.promptState }));
    assert.ok(!followup.rules && !followup.team && !followup.response && !followup.userTask);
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
