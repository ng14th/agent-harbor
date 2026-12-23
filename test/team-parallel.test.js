import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { runTeam } from '../server/modules/teams/team-runner.js';
import harnessFixture from './fixtures/team-harness.cjs';

const assignments = [{ memberId: 'frontend', task: 'Build UI' }, { memberId: 'backend', task: 'Build storage' }];
const delegate = (items = assignments) => JSON.stringify({ action: 'delegate', assignments: items, result: '' });
const finish = JSON.stringify({ action: 'finish', assignments: [], result: 'Done' });
function fixture() {
  const path = mkdtempSync('/tmp/team-parallel-');
  const members = [{ id: 'leader', name: 'Lead', instructions: 'Coordinate' }, { id: 'frontend', name: 'UI expert', instructions: 'Frontend specialist' }, { id: 'backend', name: 'Storage expert', instructions: 'Database specialist' }];
  return { path, prompt: 'Build app', coordinationPrompt: 'Use specialists', leaderId: 'leader', members };
}

test('a running harness replaces its task and steers the busy Codex worker while retaining evidence', { timeout: 5000 }, async () => {
  const job = { ...fixture(), id: 'session', requestId: 'request', harnessVersion: 1 };
  const started = Promise.withResolvers(), release = Promise.withResolvers(), steered = Promise.withResolvers();
  let leaderCalls = 0, workerCalls = 0;
  const runtime = { snapshot: () => [], steer(id, prompt) { assert.equal(id, 'frontend'); assert.match(prompt, /Updated task/); steered.resolve(); return true; }, async request(member, build) {
    if (member.id === 'leader') {
      if (++leaderCalls === 1) return JSON.stringify({ action: 'delegate', assignments: [{ taskId: 'task', memberId: 'frontend', task: 'Build UI', acceptance: 'UI works' }], reviews: [], result: '' });
      assert.match(build({ seeded: false, cursor: 0 }), /Updated task/);
      return JSON.stringify({ action: 'finish', assignments: [], reviews: [{ taskId: 'task', passed: true, evidence: 'Checked worker output against updated task' }], result: 'Updated task complete' });
    }
    workerCalls++; started.resolve(); await release.promise; return JSON.stringify({action:'report',taskId:'task',result:'Preserved worker output',evidence:[],checks:[],limitations:[]});
  } };
  const running = runTeam(job, [{ kind: 'result', text: 'Earlier history' }], runtime);
  try {
    await started.promise;
    writeFileSync(join(job.path, 'steer.json'), JSON.stringify({ prompt: 'Updated task', replaceTask: true, taskRequestId: 'request' }));
    await steered.promise; release.resolve();
    const state = await running;
    assert.equal(state.status, 'completed'); assert.equal(state.taskPrompt, 'Updated task');
    assert.equal(state.harness.requests[0].prompt, 'Updated task');
    assert.equal(state.messages[0].text, 'Earlier history');
    assert.equal(state.messages.filter(item => item.kind === 'task').length, 1);
    assert.equal(JSON.parse(state.messages.find(item => item.kind === 'reply').text).result, 'Preserved worker output');
    assert.equal(workerCalls, 1); assert.equal(leaderCalls, 2);
  } finally { release.resolve(); await running; rmSync(job.path, { recursive: true, force: true }); }
});

test('a task edit during a leader decision requires reassessment before accepting its old answer', { timeout: 5000 }, async () => {
  const job = { ...fixture(), id: 'session', requestId: 'request' };
  const started = Promise.withResolvers(), steered = Promise.withResolvers(), release = Promise.withResolvers();
  let calls = 0;
  const runtime = { snapshot: () => [], steer() { steered.resolve(); }, async request(member, build) {
    if (member.id !== 'leader') return 'Worker checked updated task';
    if (++calls === 1) { started.resolve(); await release.promise; return finish; }
    assert.match(build({ seeded: false, cursor: 0 }), /Changed task/);
    return calls === 2 ? delegate() : finish;
  } };
  const running = runTeam(job, [], runtime);
  try {
    await started.promise;
    writeFileSync(join(job.path, 'steer.json'), JSON.stringify({ prompt: 'Changed task', replaceTask: true, taskRequestId: 'request' }));
    await steered.promise; release.resolve();
    const state = await running;
    assert.equal(state.status, 'completed'); assert.equal(calls, 3);
    assert.equal(state.messages.filter(message => message.kind === 'result').length, 1);
    assert.equal(state.taskPrompt, 'Changed task');
  } finally { release.resolve(); await running; rmSync(job.path, { recursive: true, force: true }); }
});

test('a ten-agent team delegates to all nine workers in parallel and collects every reply', { timeout: 5000 }, async () => {
  const job = fixture(), started = new Set(), all = Promise.withResolvers();
  job.members = [job.members[0], ...Array.from({ length: 9 }, (_, i) => ({ id: 'worker-' + i, name: 'Worker ' + i, instructions: 'Fixture role' }))];
  let leaderCalls = 0;
  const runtime = { snapshot: () => [], async request(member, build) {
    if (member.id === job.leaderId) {
      if (++leaderCalls === 1) return delegate(job.members.slice(1).map(worker => ({ memberId: worker.id, task: 'Fixture task' })));
      const messages = harnessFixture.messages(build({ seeded: false, cursor: 0 }));
      for (const worker of job.members.slice(1)) assert.ok(messages.some(message => message.text === worker.id + ' done'));
      return finish;
    }
    started.add(member.id); if (started.size === 9) all.resolve();
    await all.promise; return member.id + ' done';
  } };
  try {
    const state = await runTeam(job, [], runtime);
    assert.equal(state.status, 'completed'); assert.equal(started.size, 9);
    assert.equal(state.messages.filter(message => message.kind === 'reply').length, 9);
  } finally { all.resolve(); rmSync(job.path, { recursive: true, force: true }); }
});

test('leader receives role references and starts both workers before either finishes, then receives both replies', { timeout: 5000 }, async () => {
  const job = fixture(), started = new Map(), both = Promise.withResolvers();
  let leaderCalls = 0;
  const runtime = { snapshot: () => [], async request(member, build, cursor, structured, schema) {
    const prompt = harnessFixture.readPrompt(build({ seeded: false, cursor: 0 }));
    if (member.id === 'leader') {
      assert.deepEqual(JSON.parse(prompt.match(/TEAM: ([^\n]+)/)[1]).map(({ id, name }) => ({ id, name })), job.members.filter(member => member.id !== job.leaderId).map(member => ({ id: member.id, name: member.name })));
      assert.doesNotMatch(prompt, /Frontend specialist|Database specialist/);
      assert.ok(schema.properties.assignments);
      if (++leaderCalls === 1) return delegate();
      assert.match(prompt, /frontend done/); assert.match(prompt, /backend done/);
      assert.equal(started.size, 2);
      return finish;
    }
    const gate = Promise.withResolvers(); started.set(member.id, gate);
    if (started.size === 2) both.resolve();
    await gate.promise;
    // Simulate a provider building its prompt only after its connection is ready.
    assert.equal(harnessFixture.messages(build({ seeded: true, cursor: 0 })).length, cursor);
    return member.id + ' done';
  } };
  const running = runTeam(job, [], runtime);
  try {
    await both.promise;
    assert.equal(leaderCalls, 1);
    started.get('frontend').resolve();
    await delay(0);
    assert.equal(leaderCalls, 1);
    assert.equal(JSON.parse(readFileSync(join(job.path, 'state.json'))).activity.agentId, 'backend');
    started.get('backend').resolve();
    const state = await running;
    assert.equal(state.status, 'completed'); assert.equal(state.result, 'Done');
    assert.equal(state.messages.filter(item => item.kind === 'reply').length, 2);
  } finally { for (const gate of started.values()) gate.resolve(); await running; rmSync(job.path, { recursive: true, force: true }); }
});

test('invalid batches never start any worker', async () => {
  for (const items of [[], [...assignments, assignments[0]], [...assignments, { memberId: 'unknown', task: 'Bad' }], [{ memberId: 'leader', task: 'Bad' }], [{ memberId: 'frontend', task: ' ' }]]) {
    const job = fixture(); let workerCalls = 0;
    const runtime = { snapshot: () => [], async request(member) { if (member.id !== 'leader') workerCalls++; return delegate(items); } };
    try {
      const state = await runTeam(job, [], runtime);
      assert.equal(state.status, 'failed'); assert.equal(workerCalls, 0);
      assert.equal(state.messages.filter(item => item.kind === 'assignment').length, 0);
    } finally { rmSync(job.path, { recursive: true, force: true }); }
  }
});

test('a worker failure drains the other worker before returning the failed round', { timeout: 5000 }, async () => {
  const job = fixture(), other = Promise.withResolvers(), failed = Promise.withResolvers();
  let settled = false;
  const runtime = { snapshot: () => [], async request(member) {
    if (member.id === 'leader') return delegate();
    if (member.id === 'frontend') { failed.resolve(); throw new Error('Worker failed'); }
    await other.promise; return 'Backend completed';
  } };
  const running = runTeam(job, [], runtime).then(state => { settled = true; return state; });
  try {
    await failed.promise; await delay(0); assert.equal(settled, false);
    other.resolve(); const state = await running;
    assert.equal(state.status, 'failed'); assert.match(state.error, /Worker failed/);
    assert.ok(state.messages.some(item => item.kind === 'reply' && item.agentId === 'backend'));
  } finally { other.resolve(); await running; rmSync(job.path, { recursive: true, force: true }); }
});

test('parallel workers share a pause barrier and resume without replaying their work', { timeout: 5000 }, async () => {
  const job = fixture(), workers = Promise.withResolvers(); let count = 0, leaderCalls = 0;
  const runtime = { snapshot: () => [], async request(member) {
    if (member.id === 'leader') return ++leaderCalls === 1 ? delegate() : finish;
    if (++count === 2) { writeFileSync(join(job.path, 'pause.json'), '{}'); workers.resolve(); }
    await workers.promise; return member.id + ' done';
  } };
  const running = runTeam(job, [], runtime);
  try {
    await workers.promise;
    for (let i = 0; i < 100; i++) {
      if (JSON.parse(readFileSync(join(job.path, 'state.json'))).status === 'paused') break;
      await delay(10);
    }
    assert.equal(JSON.parse(readFileSync(join(job.path, 'state.json'))).status, 'paused');
    assert.equal(leaderCalls, 1);
    rmSync(join(job.path, 'pause.json'));
    assert.equal((await running).status, 'completed'); assert.equal(count, 2); assert.equal(leaderCalls, 2);
  } finally { rmSync(join(job.path, 'pause.json'), { force: true }); await running; rmSync(job.path, { recursive: true, force: true }); }
});

test('parallel delegation is limited to twelve rounds', async () => {
  const job = fixture(); let leaderCalls = 0, workerCalls = 0;
  const runtime = { snapshot: () => [], async request(member) {
    if (member.id === 'leader') { leaderCalls++; return delegate(); }
    workerCalls++; return 'Done';
  } };
  try {
    const state = await runTeam(job, [], runtime);
    assert.equal(state.status, 'failed'); assert.match(state.error, /12/);
    assert.equal(leaderCalls, 13); assert.equal(workerCalls, 24);
  } finally { rmSync(job.path, { recursive: true, force: true }); }
});
