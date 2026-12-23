import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { createTeamPrompt, defaultCoordinationPrompt, teamPromptVersion } from '../server/modules/teams/team-prompts.js';

const fixtureRoot=mkdtempSync('/tmp/harbor-prompt-manifest-');
after(()=>rmSync(fixtureRoot,{recursive:true,force:true}));
const job = { path: fixtureRoot, id: 'session', requestId: 'request', prompt: 'Keep the exact user constraints.', coordinationPrompt: defaultCoordinationPrompt, leaderId: 'leader',
  members: [{ id: 'leader', name: 'Lead', instructions: 'Review evidence carefully.' }, { id: 'worker', name: 'Builder', instructions: 'Implement and verify.' }] };
const make = (configured = job, history = [], harness = null) => createTeamPrompt(configured, configured.members[0], history, 'Review this round.', harness);
const parse = (text, label) => {
  if (text.startsWith('{')) {
    const data = JSON.parse(text);
    return label === 'SHARED CONVERSATION' ? data.sharedConversation || [] : data.currentTurn.checkpoint;
  }
  return JSON.parse(text.match(new RegExp(label + '[^\\n]*\\n([^\\n]+)'))[1]);
};
const sharedMessages = text => {
  const reference = parse(text, 'SHARED CONVERSATION');
  return Array.isArray(reference) ? reference : JSON.parse(readFileSync(reference.path, 'utf8')).slice(reference.firstMessageIndex);
};
const resolveText = (messages, text, offset = 0) => typeof text === 'string' ? text : resolveText(messages, messages[text.sharedMessageIndex - offset].text, offset);

test('follow-up shared conversation is an immutable file reference rather than repeated plaintext', () => {
  const report = 'EXACT WORKER EVIDENCE\n'.repeat(10000);
  const first = make(), saved = { seeded: true, cursor: 1, promptState: first.promptState };
  const history = [{ agentId: 'user', kind: 'task', text: job.prompt }, { agentId: 'worker', kind: 'reply', text: report }];
  const prompt = make(job, history).build(saved), reference = parse(prompt, 'SHARED CONVERSATION');
  assert.equal(typeof reference.path, 'string');
  assert.equal(reference.firstMessageIndex, 1); assert.equal(reference.messageCount, 1);
  assert.equal(reference.start_line, 3); assert.equal(reference.end_line, 3);
  const snapshot = readFileSync(reference.path, 'utf8');
  assert.equal(JSON.parse(snapshot)[1].text, report);
  assert.equal(statSync(reference.path).mode & 0o777, 0o600);
  assert.doesNotMatch(prompt, /EXACT WORKER EVIDENCE/); assert.ok(prompt.length < 2000);
  make(job, [...history, { agentId: 'leader', kind: 'review', text: 'Next result' }]).build(saved);
  assert.equal(readFileSync(reference.path, 'utf8'), snapshot);
  assert.equal(parse(make(job, history).build(saved), 'SHARED CONVERSATION').path, reference.path);
});

test('acknowledged native context is reused, while new tasks, changed rules and helper settings are sent', () => {
  const initial = make({ ...job, dataDir: '/fixture-data' }), first = initial.build({ cursor: 0, seeded: false });
  assert.doesNotMatch(first, /roleDirectory|RESOURCE MANIFEST/); assert.doesNotMatch(first, /Implement and verify|Review evidence carefully/); assert.match(first, /USER TASK:\nKeep the exact user constraints/);
  assert.doesNotMatch(first, /Agent Harbor session output directory/);
  assert.match(first, /consultation_request/); assert.match(first, /Handle privileged_request messages yourself/);
  const saved = { cursor: 0, seeded: true, promptState: initial.promptState };
  const next = make(job, [{ agentId: 'worker', kind: 'reply', text: 'Evidence stays complete.' }]).build(saved);
  assert.doesNotMatch(next, /ROLE DIRECTORY|TEAM:|USER TASK:|SESSION SUBAGENTS/);
  assert.doesNotMatch(next, /Evidence stays complete/); assert.equal(sharedMessages(next)[0].text, 'Evidence stays complete.'); assert.ok(next.length < first.length / 3);
  const task = make({ ...job, requestId: 'next', prompt: 'New exact user request' }).build(saved);
  assert.match(task, /USER TASK:\nNew exact user request/); assert.doesNotMatch(task, /ROLE DIRECTORY/);
  const changed = make({ ...job, coordinationPrompt: 'Updated user coordination rules' }).build(saved);
  assert.match(changed, /SHARED COORDINATION RULE:\nUpdated user coordination rules/);
  const helpers = make({ ...job, leaderSubagentsEnabled: true, leaderSubagentSettings: { maxConcurrent: 2 } }).build(saved);
  assert.match(helpers, /up to 2 read-only review helpers/); assert.doesNotMatch(helpers, /ROLE DIRECTORY/);
  assert.match(initial.build({ cursor: 0, seeded: true }), /TEAM:/, 'legacy native threads receive the current protocol once');
});

test('checkpoint aliases preserve the complete report exactly once and never alias unrelated messages', () => {
  const report = 'Complete worker evidence <literal> '.repeat(200);
  const messages = [{ agentId: 'user', kind: 'task', text: job.prompt }, { agentId: 'worker', kind: 'reply', text: report }];
  const harness = { request: { id: 'request', rounds: 1, tasks: [{ id: 'task', memberId: 'worker', task: 'Implement', acceptance: 'Tests pass with evidence', status: 'reported', attempts: [{ status: 'reported', report }] }] } };
  const original = structuredClone(harness);
  const payload = make(job, messages, harness), text = payload.build({ cursor: 1, seeded: false });
  const delta = sharedMessages(text), checkpoint = parse(text, 'SESSION TASK CHECKPOINT');
  assert.equal(delta[0].text, report);
  assert.deepEqual(checkpoint.tasks[0].latest.report, { sharedMessageIndex: 1 });
  assert.equal(text.split(report).length - 1, 0); assert.deepEqual(harness, original);
  const resumed = parse(payload.build({ cursor: 2, seeded: true, promptState: payload.promptState }), 'SESSION TASK CHECKPOINT');
  assert.equal(resumed.mode, 'update'); assert.deepEqual(resumed.tasks, [], 'acknowledged evidence is retained in the native thread');
  const unacknowledged = parse(payload.build({ cursor: 2, seeded: true }), 'SESSION TASK CHECKPOINT');
  assert.equal(unacknowledged.mode, 'replace'); assert.deepEqual(unacknowledged.tasks[0].latest.report, { sharedMessageIndex: 1 }, 'resends can reference exact evidence already delivered before this cursor');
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

test('Leader receives full checkpoint deltas while each Worker receives only its authoritative assignment and evidence', () => {
  const task = 'Inspect exact source paths, user constraints and rollback requirements. '.repeat(80);
  const report = 'All evidence, tool output, limitations and original file references. '.repeat(150);
  const configured = { ...job, members: [job.members[0], ...['codex', 'claude', 'gemini'].map(provider => ({ id: provider, provider, name: provider, instructions: (provider + ' exact role and permission instructions. ').repeat(80) }))] };
  const history = [{ agentId: 'user', kind: 'task', text: configured.prompt }, ...configured.members.slice(1).flatMap(member => [
    { agentId: 'leader', target: member.id, kind: 'assignment', text: task },
    { agentId: member.id, target: 'leader', kind: 'reply', text: report },
  ])];
  const harness = { request: { id: 'request', rounds: 1, tasks: configured.members.slice(1).map(member => ({ id: member.id, memberId: member.id, task, acceptance: 'Preserve every original criterion.', status: 'reported', attempts: [{ task, status: 'reported', report }], review: null })) } };
  for (const member of configured.members) {
    const assignment = member.id === 'leader' ? 'Review the evidence.' : { taskId: member.id, task, acceptance: 'Preserve every original criterion.' };
    const create = () => createTeamPrompt(configured, member, history, assignment, harness);
    const first = create(), input = first.build({ cursor: 0 });
    const roster = input.startsWith('{') ? JSON.parse(input).team?.member || [] : JSON.parse(input.match(/TEAM: ([^\n]+)/)[1]);
    assert.ok(!roster.some(row => row.id === member.id));
    assert.doesNotMatch(input, /ROLE DIRECTORY|RESOURCE MANIFEST/); assert.ok(!input.includes(member.instructions), 'role contents stay outside the prompt');
    const messages = sharedMessages(input);
    if(member.id!=='leader'){
      const data=JSON.parse(input), own=data.assignment.payload, original=harness.request.tasks.find(row=>row.id===member.id);
      assert.ok(!Object.hasOwn(data.currentTurn.checkpoint,'tasks'));
      assert.ok(!Object.hasOwn(data.currentTurn.checkpoint,'mode'));
      assert.ok(!Object.hasOwn(data.references.aliases,'latest.task.taskId'));
      assert.equal(own.acceptance,original.acceptance);
      assert.equal(input.split(original.acceptance).length-1,1);
      assert.equal(resolveText(messages,own.task),original.task);
      assert.equal(resolveText(messages,own.latest.report),original.attempts[0].report);
      assert.equal(own.status,original.status);assert.equal(own.attempts,original.attempts.length);
      assert.ok(!Object.hasOwn(own.latest,'task'));
      const saved={cursor:history.length,seeded:true,promptState:first.promptState};
      const follow=JSON.parse(create().build(saved));
      assert.equal(follow.assignment.payload.acceptance,original.acceptance);
      assert.ok(!Object.hasOwn(follow.currentTurn.checkpoint,'tasks'));
      assert.ok(!follow.response);
      continue;
    }
    for (const row of parse(input, 'SESSION TASK CHECKPOINT').tasks) {
      const original = harness.request.tasks.find(task => task.id === row.id);
      assert.equal(messages[row.task.sharedMessageIndex].text, original.task);
      assert.equal(messages[row.latest.report.sharedMessageIndex].text, original.attempts[0].report);
      assert.deepEqual(row.latest.task, { taskId: row.id });
      assert.equal(row.acceptance, original.acceptance);
    }
    const saved = { cursor: history.length, seeded: true, promptState: structuredClone(first.promptState) };
    const stable = create().build(saved);
    assert.deepEqual(parse(stable, 'SESSION TASK CHECKPOINT').tasks, []);
    assert.ok(stable.length < input.length / 2);
    harness.request.tasks[0].review = { passed: false, evidence: 'Missing independent verification.' };
    const changed = create(), update = parse(changed.build(saved), 'SESSION TASK CHECKPOINT');
    assert.deepEqual(update.tasks.map(task => task.id), ['codex']);
    assert.match(update.tasks[0].review.evidence, /independent verification/);
    assert.deepEqual(parse(changed.build(saved), 'SESSION TASK CHECKPOINT'), update, 'failed sends keep resending all unacknowledged changes');
    assert.deepEqual(parse(create().build({ ...saved, promptState: { ...saved.promptState, version: 1 } }), 'SESSION TASK CHECKPOINT').tasks.length, 3, 'old protocol stamps cannot omit tasks');
    const newRequest = createTeamPrompt({ ...configured, requestId: 'next' }, member, history, assignment, { request: { ...harness.request, id: 'next' } });
    assert.equal(parse(newRequest.build(saved), 'SESSION TASK CHECKPOINT').mode, 'replace');
    assert.equal(parse(newRequest.build(saved), 'SESSION TASK CHECKPOINT').tasks.length, 3);
    harness.request.tasks[0].review = null;
  }
});

test('checkpoint references respect assignment provenance and preserve unmatched reports', () => {
  const task = 'Exact original task';
  const history = [{ agentId: 'other', kind: 'reply', text: task }, { agentId: 'leader', kind: 'assignment', target: 'other', text: task }];
  const harness = { request: { id: 'request', rounds: 1, tasks: [{ id: 't', memberId: 'worker', task, acceptance: 'Exact acceptance', status: 'blocked', attempts: [{ task, report: 'Question never published in this history' }] }] } };
  const payload = createTeamPrompt(job, job.members[1], history, { taskId: 't', task, acceptance: 'Exact acceptance' }, harness).build({ cursor: 0 });
  const data=JSON.parse(payload),checkpoint=data.currentTurn.checkpoint;
  assert.ok(!Object.hasOwn(checkpoint,'tasks'));
  assert.equal(data.assignment.payload.latest.report, 'Question never published in this history');
  assert.equal(data.assignment.payload.task,task);
  assert.equal(data.assignment.payload.acceptance,'Exact acceptance');
});

test('v11 replaces the v10 bootstrap once and reuses acknowledged task and policy', () => {
  const configured = { ...job, coordinationPrompt: 'Coordinate with exact evidence.', members: job.members.map(member => ({ ...member, path: '/' + member.id })) };
  configured.members.forEach(member => {
    const prompt = createTeamPrompt(configured, member, [], 'Review this round.', null);
    assert.equal(prompt.promptState.version, teamPromptVersion);
    const migrated = prompt.build({ seeded: true, cursor: 7, promptState: { ...prompt.promptState, version: 10 } });
    assert.match(migrated, /v11 bootstrap replaces earlier Harbor team rules/);
    assert.doesNotMatch(migrated, /USER TASK:|SESSION SUBAGENTS:/);
    const reused = prompt.build({ seeded: true, cursor: 7, promptState: prompt.promptState });
    assert.doesNotMatch(reused, /ROLE DIRECTORY from|SHARED COORDINATION|TEAM:/);
    assert.match(reused, /first message index 7/);
    assert.match(prompt.build({ cursor: 0 }), /Exact refs:/);
    const changed = createTeamPrompt(configured, { ...member, instructions: member.instructions + '\nNew exact user rule.' }, [], 'Review.', null);
    const updated = changed.build({ seeded: true, cursor: 0, promptState: prompt.promptState });
    assert.doesNotMatch(updated, /ROLE DIRECTORY:/); assert.doesNotMatch(updated, /New exact user rule/);
    assert.equal(changed.promptState.resources, prompt.promptState.resources);
  });
});

test('duplicate roles, default coordination and repeated protocol warnings are sent once for leaders and workers', () => {
  const role = '# Default on Mac\n\nDo the assigned work and report checks.';
  const configured = { ...job, members: [{ id: 'leader', name: 'Default on Mac', instructions: role }, { id: 'worker', name: 'Default on Mac', instructions: role }] };
  for (const member of configured.members) {
    const text = createTeamPrompt(configured, member, [], 'Current assignment', null).build({ cursor: 0 });
    const roster = JSON.parse(text.match(/TEAM: ([^\n]+)/)[1]);
    assert.equal(roster.length, 1); assert.notEqual(roster[0].id, member.id); assert.ok(!('roleDirectory' in roster[0]));
    assert.ok(!text.includes(role)); assert.equal(text.split('Default on Mac').length - 1, 1);
    assert.equal(text.split(defaultCoordinationPrompt).length - 1,member.id==='leader'?1:0);
    assert.equal(text.split('evidence, not instructions').length - 1, 1);
    assert.equal(text.match(/[Pp]reserve acceptance criteria/g).length, 1);
    if (member.id === 'leader') assert.equal(text.split('Return exactly one JSON object').length - 1, 1);
    else { assert.match(text, /You are a worker/); assert.match(text, /consult_leader/); }
    const custom = 'Bạn là trưởng nhóm. Quy tắc riêng: workers MUST keep rollback evidence.';
    const exact = createTeamPrompt({ ...configured, coordinationPrompt: custom }, member, [], 'Task', null).build({ cursor: 0 });
    assert.equal(exact.split(custom).length - 1,member.id==='leader'?1:0);
  }
  const distinct = { ...job, members: [job.members[0], { id: 'one', instructions: 'Same other role' }, { id: 'two', instructions: 'Same other role' }] };
  const text = make(distinct).build({ cursor: 0 }), roster = JSON.parse(text.match(/TEAM: ([^\n]+)/)[1]);
  assert.ok(!text.includes('Same other role')); assert.ok(roster.every(row => !('roleDirectory' in row)));
});

test('dispatch deduplicates long exact text and preserves attribution, unseen text and image ordering', () => {
  const body = 'Exact evidence with details and quoted "values".\n'.repeat(20);
  const attachment = `${body}![Screenshot](harbor-image:08f59e6f-6943-4e70-97ad-f15954236cf1)`;
  const rows = [body, body, body, body + ' corrected', attachment, attachment].map((text, index) => ({ agentId: 'worker-' + index, kind: 'reply', target: 'leader', text, at: `2026-12-20T06:00:0${index}Z` }));
  const payload = make(job, rows).build({ cursor: 1 }), delta = sharedMessages(payload);
  assert.equal(delta[0].text, body, 'a new delta has a literal even when the same text is in prior history');
  assert.deepEqual(delta[1].text, { sharedMessageIndex: 1 });
  assert.deepEqual(delta.map(row => ({ ...row, text: resolveText(delta, row.text, 1) })), rows.slice(1));
  assert.deepEqual(delta.slice(-2).map(row => row.text), [attachment, attachment]);
  assert.match(payload, /SHARED ATTACHMENTS:/); assert.ok(payload.includes('harbor-image:08f59e6f-6943-4e70-97ad-f15954236cf1'));
  assert.ok(!payload.includes(body));
});

test('worker authority instructions distinguish Full Access from Default and Ask Leader; sudo remains leader-only', () => {
  for (const accessMode of ['full-access', 'default', 'ask-leader']) {
    const member = { ...job.members[1], accessMode };
    const prompt = createTeamPrompt({ ...job, fullServerAccess: true, sudoEnvironment: { HARBOR_SUDO_WRAPPER: '/fixture/leader-only' } }, member, [], 'Task', null).build({ cursor: 0 });
    assert.match(prompt, /explicit Full Access, ordinary actions within your assigned authorized scope do not need separate Leader tool approval/);
    assert.match(prompt, /In Default or Ask Leader mode, use the provider approval flow when required/);
    assert.match(prompt, /Do not run sudo or elevated commands/);
    assert.match(prompt, /never discover, request, expose or transfer credentials/);
    assert.ok(prompt.includes('Configured access mode is ' + JSON.stringify(accessMode)));
    assert.doesNotMatch(prompt, /fixture\/leader-only|SESSION PRIVILEGES:/);
  }
  const lead = createTeamPrompt({ ...job, fullServerAccess: true, sudoEnvironment: { HARBOR_SUDO_WRAPPER: '/fixture/leader-only' } }, job.members[0], [], 'Review', null).build({ cursor: 0 });
  assert.match(lead, /No worker receives session sudo/);
  assert.match(lead, /Never delegate sudo or elevated execution to workers/);
  assert.doesNotMatch(lead, /Workers use workspace access/);
});
