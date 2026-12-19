import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createTeamPrompt, defaultCoordinationPrompt } from '../server/modules/teams/team-prompts.js';

const job = { id: 'session', requestId: 'request', prompt: 'Keep the exact user constraints.', coordinationPrompt: defaultCoordinationPrompt, leaderId: 'leader',
  members: [{ id: 'leader', name: 'Lead', instructions: 'Review evidence carefully.' }, { id: 'worker', name: 'Builder', instructions: 'Implement and verify.' }] };
const make = (configured = job, history = [], harness = null) => createTeamPrompt(configured, configured.members[0], history, 'Review this round.', harness);
const parse = (text, label) => JSON.parse(text.match(new RegExp(label + '[^\\n]*\\n([^\\n]+)'))[1]);

test('acknowledged native context is reused, while new tasks, changed rules and helper settings are sent', () => {
  const initial = make(), first = initial.build({ cursor: 0, seeded: false });
  assert.match(first, /TEAM:.*Implement and verify/); assert.match(first, /USER TASK:\nKeep the exact user constraints/);
  assert.match(first, /consultation_request/); assert.match(first, /Handle privileged_request messages yourself/);
  const saved = { cursor: 0, seeded: true, promptState: initial.promptState };
  const next = make(job, [{ agentId: 'worker', kind: 'reply', text: 'Evidence stays complete.' }]).build(saved);
  assert.doesNotMatch(next, /ROLE INSTRUCTIONS|TEAM:|USER TASK:|SESSION SUBAGENTS/);
  assert.match(next, /Evidence stays complete/); assert.ok(next.length < first.length / 3);
  const task = make({ ...job, requestId: 'next', prompt: 'New exact user request' }).build(saved);
  assert.match(task, /USER TASK:\nNew exact user request/); assert.doesNotMatch(task, /ROLE INSTRUCTIONS/);
  const changed = make({ ...job, coordinationPrompt: 'Updated user coordination rules' }).build(saved);
  assert.match(changed, /COMMON COORDINATION INSTRUCTIONS:\nUpdated user coordination rules/);
  const helpers = make({ ...job, leaderSubagentsEnabled: true, leaderSubagentSettings: { maxConcurrent: 2 } }).build(saved);
  assert.match(helpers, /up to 2 read-only review helpers/); assert.doesNotMatch(helpers, /ROLE INSTRUCTIONS/);
  assert.match(initial.build({ cursor: 0, seeded: true }), /ROLE INSTRUCTIONS/, 'legacy native threads receive the current protocol once');
});

test('checkpoint aliases preserve the complete report exactly once and never alias unrelated messages', () => {
  const report = 'Complete worker evidence <literal> '.repeat(200);
  const messages = [{ agentId: 'user', kind: 'task', text: job.prompt }, { agentId: 'worker', kind: 'reply', text: report }];
  const harness = { request: { id: 'request', rounds: 1, tasks: [{ id: 'task', memberId: 'worker', task: 'Implement', acceptance: 'Tests pass with evidence', status: 'reported', attempts: [{ status: 'reported', report }] }] } };
  const original = structuredClone(harness);
  const payload = make(job, messages, harness), text = payload.build({ cursor: 1, seeded: false });
  const delta = parse(text, 'SHARED CONVERSATION'), checkpoint = parse(text, 'SESSION TASK CHECKPOINT');
  assert.equal(delta[0].text, report);
  assert.deepEqual(checkpoint.tasks[0].latest.report, { sharedMessageIndex: 1 });
  assert.equal(text.split(report).length - 1, 1); assert.deepEqual(harness, original);
  const resumed = parse(payload.build({ cursor: 2, seeded: true, promptState: payload.promptState }), 'SESSION TASK CHECKPOINT');
  assert.equal(resumed.tasks[0].latest.report, report, 'old evidence stays complete when it is outside this delta');
  const foreign = make(job, [{ agentId: 'other', kind: 'reply', text: report }], harness);
  assert.equal(parse(foreign.build({ cursor: 0 }), 'SESSION TASK CHECKPOINT').tasks[0].latest.report, report);
  harness.request.tasks[0].attempts[0].report = 'Later report';
  assert.equal(parse(payload.build({ cursor: 1 }), 'SESSION TASK CHECKPOINT').tasks[0].latest.report.sharedMessageIndex, 1, 'parallel dispatch uses a frozen checkpoint');
});

test('worker bootstrap includes consultation, privilege boundaries and exact criteria without changing its model', () => {
  const member = { ...job.members[1], model: 'unchanged-model', effort: 'high' };
  const before = structuredClone(member);
  const { build } = createTeamPrompt(job, member, [], 'TASK ID: t\nACCEPTANCE CRITERIA: Exact original criteria', null);
  const prompt = build({ cursor: 0 });
  assert.match(prompt, /consult_leader/); assert.match(prompt, /high-risk, hard-to-control, or complex/);
  assert.match(prompt, /not a completion report or permission grant/); assert.match(prompt, /Do not run sudo/);
  assert.match(prompt, /ACCEPTANCE CRITERIA: Exact original criteria/); assert.deepEqual(member, before);
});
