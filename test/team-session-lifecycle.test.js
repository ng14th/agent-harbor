import { test } from 'node:test';
import { randomUUID } from 'node:crypto';
import { createSessionAttachments, listSessionAttachments } from '../server/modules/workspace/session-attachments.js';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, realpathSync, rmSync, utimesSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { openStore } from '../server/infrastructure/store.js';
import { createTeams, teamIdlePauseAfter } from '../server/modules/teams/teams.js';
import { teamSessionTitle } from '../common/team-session-title.js';

function fixture(t, status = 'idle') {
  const directory = mkdtempSync('/tmp/tm-team-lifecycle-'), store = openStore(directory), started = Date.now();
  let clock = started, sessions = [{ id: 'runtime', status: 'running' }];
  const record = { id: 'run', sessionId: 'original', terminalId: 'runtime', name: 'Custom name', accountIds: ['account'], createdAt: new Date(started).toISOString() };
  const path = join(directory, 'team-runs', record.id); mkdirSync(path, { recursive: true });
  const write = (file, value) => { writeFileSync(join(path, file), JSON.stringify(value)); utimesSync(join(path, file), started / 1000, started / 1000); };
  write('job.json', { prompt: 'First question', cwd: directory, leaderId: 'leader', members: [{ id: 'leader', accountId: 'account', provider: 'codex' }] });
  write('state.json', { status, messages: [{ kind: 'task', text: 'First question' }, { kind: 'result', text: 'Saved result' }, { kind: 'task', text: 'Followup' }], agentSessions: [], diagnosticsVersion: 1 });
  store.set('teamRuns', [record]);
  const removed = [];
  const terminals = {
    list: () => sessions,
    remove(id) { removed.push(id); sessions = sessions.filter(row => row.id !== id); return true; },
    restart(id) { return sessions.find(row => row.id === id); },
    create() { const session = { id: 'new-runtime', status: 'running' }; sessions.push(session); return session; },
  };
  const accounts = { get: () => ({ provider: 'codex' }) };
  const teams = createTeams(store, directory, accounts, terminals, { now: () => clock });
  t.after(() => { store.db.close(); rmSync(directory, { recursive: true, force: true }); });
  return { teams, store, path, write, removed, terminals, advance: time => { clock += time; }, setSessions: value => { sessions = value; } };
}

test('session titles use the current name while preserving the original first question', t => {
  const f = fixture(t);
  assert.equal(f.teams.list()[0].firstQuestion, 'First question');
  assert.equal(teamSessionTitle(f.teams.get('original')), f.teams.get('original').name);
  f.store.set('teamRuns', [{ ...f.store.get('teamRuns')[0], name: 'Renamed', firstQuestion: 'Original request' }]);
  assert.equal(f.teams.list()[0].firstQuestion, 'Original request');
  assert.equal(teamSessionTitle(f.teams.get('original')), 'Renamed');
  f.store.set('teamRuns', [{ ...f.store.get('teamRuns')[0], firstQuestion: undefined }]);
  f.write('state.json', { status: 'idle', messages: [] });
  assert.equal(f.teams.list()[0].firstQuestion, 'First question', 'legacy runs fall back to their job prompt');
});

test('live subagent settings are revisioned and persisted without resetting running work or member instructions', async t => {
  const f = fixture(t, 'running');
  const before = JSON.parse(readFileSync(join(f.path, 'job.json'), 'utf8'));
  assert.equal(f.teams.configuration('original').leaderSubagentsEnabled, false);
  const state = readFileSync(join(f.path, 'state.json'), 'utf8');
  const enabled = await f.teams.setLeaderSubagents('original', { enabled: true, revision: 'initial' });
  assert.equal(enabled.enabled, true);
  const saved = JSON.parse(readFileSync(join(f.path, 'job.json'), 'utf8'));
  assert.deepEqual(saved.members, before.members); assert.equal(saved.configurationRevision, before.configurationRevision);
  assert.equal(saved.leaderSubagentsEnabled, true); assert.ok(saved.leaderSubagentModels.length);
  assert.equal(f.teams.get('original').leaderSubagentsEnabled, true);
  assert.equal(readFileSync(join(f.path, 'state.json'), 'utf8'), state);
  assert.deepEqual(f.removed, []);
  await assert.rejects(f.teams.setLeaderSubagents('original', { enabled: false, revision: 'initial' }), { status: 409 });
  for (const input of [{ enabled: 'on' }, { enabled: true, revision: enabled.revision, leaderId: 'other' }]) await assert.rejects(f.teams.setLeaderSubagents('original', input), /không hợp lệ/);
  await f.teams.setLeaderSubagents('original', { enabled: false, revision: enabled.revision });
  assert.equal(f.teams.configuration('original').leaderSubagentsEnabled, false);
});

test('live task edits preserve history and original instructions and reject stale or competing updates', async t => {
  const f = fixture(t, 'running'), state = readFileSync(join(f.path, 'state.json'), 'utf8');
  const before = f.teams.configuration('original');
  assert.equal(before.taskPrompt, 'First question');
  assert.deepEqual(before.taskAttachments, []);
  const save = (taskPrompt, extra = {}) => f.teams.setLeaderSubagents('original', { enabled: false, revision: f.teams.configuration('original').leaderSubagentsRevision, taskRevision: before.taskRevision, taskPrompt, ...extra });
  for (const task of ['', ' '.repeat(2), 'x'.repeat(6001), 4]) await assert.rejects(save(task), /Nhiệm vụ của team/);
  const result = await save('Updated team task');
  assert.equal(result.taskChanged, true); assert.equal(result.taskPrompt, 'Updated team task');
  assert.notEqual(result.taskRevision, before.taskRevision);
  assert.equal(readFileSync(join(f.path, 'state.json'), 'utf8'), state);
  assert.deepEqual(f.removed, []); assert.equal(f.teams.list()[0].firstQuestion, 'First question');
  const job = JSON.parse(readFileSync(join(f.path, 'job.json'), 'utf8'));
  assert.equal(job.prompt, 'First question'); assert.equal(job.configurationRevision, undefined);
  assert.equal(job.taskOverride.prompt, 'Updated team task');
  const marker = JSON.parse(readFileSync(join(f.path, 'steer.json'), 'utf8'));
  assert.equal(marker.replaceTask, true); assert.equal(marker.taskRequestId, job.taskOverride.requestId);
  await assert.rejects(save('Stale task'), { status: 409 });
  await assert.rejects(save('Competing task', { taskRevision: result.taskRevision }), { status: 409 });
  assert.equal((await save(result.taskPrompt, { taskRevision: result.taskRevision })).taskChanged, false);
  rmSync(join(f.path, 'steer.json'));
  f.write('state.json', { status: 'running', requestId: 'next-request', taskPrompt: 'Next request', messages: [] });
  const afterFollowup = f.teams.configuration('original');
  assert.equal(afterFollowup.taskPrompt, 'Updated team task');
  assert.equal(afterFollowup.taskRevision, result.taskRevision);
  const revised = await save('Second explicit mission edit', { taskRevision: afterFollowup.taskRevision });
  assert.equal(revised.taskPrompt, 'Second explicit mission edit');
  assert.notEqual(revised.taskRevision, afterFollowup.taskRevision);
  assert.equal(JSON.parse(readFileSync(join(f.path, 'steer.json'), 'utf8')).taskRequestId, 'next-request');
  await assert.rejects(save('Stale pre-edit revision', { taskRevision: afterFollowup.taskRevision }), { status: 409 });
});

test('live task edit commits folder metadata only after validating the task revision', async t => {
  const f = fixture(t, 'running');
  const root = realpathSync(resolve(f.path, '..', '..'));
  const attachments = createSessionAttachments(root);
  const { id } = attachments.stage({ id: randomUUID(), device: 'client', kind: 'folder', name: 'Draft folder' });
  const before = f.teams.configuration('original');
  const update = { enabled: false, revision: before.leaderSubagentsRevision, taskPrompt: 'Review', mediaAttachments: [id] };
  await assert.rejects(f.teams.setLeaderSubagents('original', { ...update, taskRevision: 'stale' }), { status: 409 });
  assert.deepEqual(listSessionAttachments(root, 'run'), []);
  const result = await f.teams.setLeaderSubagents('original', { ...update, taskRevision: before.taskRevision });
  assert.equal(result.taskChanged, true);
  assert.equal(result.taskPrompt, 'Review');
  assert.deepEqual(result.taskAttachments, [{ source: 'harbor-folder:' + id, name: 'Draft folder', folder: true, mime: 'inode/directory', size: 0 }]);
  const marker = JSON.parse(readFileSync(join(f.path, 'steer.json'), 'utf8'));
  assert.match(marker.prompt, /\[Draft folder\]\(harbor-folder:/);
  assert.deepEqual(marker.attachments, [{ source: 'harbor-folder:' + id, name: 'Draft folder', path: '' }]);
  assert.equal(listSessionAttachments(root, 'run')[0].name, 'Draft folder');
});

test('stop resolves runtime aliases, keeps history and queue, and can resume without replaying the first request', t => {
  const f = fixture(t, 'running'), queue = f.teams.promptQueue('original');
  queue.add({ text: 'Queued request', prompt: 'Queued request' });
  const history = readFileSync(join(f.path, 'state.json'), 'utf8');
  assert.equal(f.teams.stop('runtime').run.status, 'stopped');
  assert.deepEqual(f.removed, ['runtime']);
  assert.equal(readFileSync(join(f.path, 'state.json'), 'utf8'), history);
  assert.equal(queue.read().items.length, 1); assert.equal(queue.read().paused, true); assert.equal(queue.read().needsContinuation, true);
  assert.equal(f.teams.get('original').canContinue, true);
  f.teams.resume('original');
  assert.equal(f.teams.get('original').sessionId, 'original');
  assert.equal(f.teams.get('original').terminalId, 'new-runtime');
  assert.equal(readFileSync(join(f.path, 'state.json'), 'utf8'), history);
  assert.equal(queue.read().items.length, 1);
  assert.throws(() => f.teams.stop('missing'), error => error.status === 404);
});

test('idle sessions pause directly after one hour, retain history, and reopen', t => {
  assert.equal(teamIdlePauseAfter, 60 * 60_000);
  const f = fixture(t);
  f.advance(teamIdlePauseAfter - 1); assert.deepEqual(f.teams.sweepIdle(), []);
  f.advance(1); assert.deepEqual(f.teams.sweepIdle(), [{ id: 'runtime', action: 'stop' }]);
  assert.equal(f.teams.get('original').status, 'stopped');
  assert.equal(f.teams.get('original').canContinue, true);
  f.advance(48 * teamIdlePauseAfter); assert.deepEqual(f.teams.sweepIdle(), []);
  assert.equal(f.store.get('teamRuns').length, 1); assert.equal(existsSync(join(f.path, 'job.json')), true);
  f.teams.reopen('original');
  assert.equal(f.teams.promptQueue('original').read().waiting, true);
  assert.equal(f.teams.promptQueue('original').read().paused, false);
  assert.equal(f.store.get('teamRuns')[0].phase, 'running');
  assert.deepEqual(f.teams.sweepIdle(), []);
});

test('completed processing becomes idle and follows the one-hour pause deadline', t => {
  const f = fixture(t, 'completed');
  assert.equal(f.teams.get('original').status, 'idle');
  f.advance(teamIdlePauseAfter - 1); assert.deepEqual(f.teams.sweepIdle(), []);
  f.advance(1); assert.equal(f.teams.sweepIdle()[0].action, 'stop');
  assert.equal(f.teams.get('original').status, 'stopped');
});

test('the one-hour idle timer starts after the latest processing finishes', t => {
  const f = fixture(t, 'running');
  f.advance(2 * teamIdlePauseAfter);
  assert.deepEqual(f.teams.sweepIdle(), []);
  const finishedAt = Date.parse(f.store.get('teamRuns')[0].createdAt) + 2 * teamIdlePauseAfter;
  f.write('state.json', { status: 'idle', messages: [{ kind: 'result', text: 'Done' }] });
  utimesSync(join(f.path, 'state.json'), finishedAt / 1000, finishedAt / 1000);
  f.advance(teamIdlePauseAfter - 1); assert.deepEqual(f.teams.sweepIdle(), []);
  f.advance(1); assert.deepEqual(f.teams.sweepIdle(), [{ id: 'runtime', action: 'stop' }]);
});

test('mutations reset idle inactivity, reads do not, and stopped sessions stay stopped', t => {
  const f = fixture(t);
  f.advance(teamIdlePauseAfter - 1); f.teams.touch('runtime');
  f.advance(teamIdlePauseAfter - 1); f.teams.get('original'); f.teams.list();
  assert.deepEqual(f.teams.sweepIdle(), []);
  f.advance(1); assert.equal(f.teams.sweepIdle().length, 1);
  f.teams.stop('original'); assert.equal(f.teams.get('original').status, 'stopped');
  f.advance(teamIdlePauseAfter); assert.equal(f.teams.sweepIdle().length, 0);
});

for (const status of ['running', 'pausing', 'paused']) test(`${status} lifecycle respects active work and paused inactivity`, t => {
  const f = fixture(t, status); f.advance(teamIdlePauseAfter + 1);
  assert.equal(f.teams.sweepIdle().length, 0);
});

test('pending prompts and unknown terminal status prevent hibernation', t => {
  const f = fixture(t); f.advance(teamIdlePauseAfter + 1);
  f.write('next-prompt.json', { prompt: 'Pending' }); assert.deepEqual(f.teams.sweepIdle(), []);
  rmSync(join(f.path, 'next-prompt.json'));
  const queue = f.teams.promptQueue('original'); queue.add({ text: 'Queued', prompt: 'Queued' });
  assert.deepEqual(f.teams.sweepIdle(), []); queue.clear();
  f.setSessions([{ id: 'runtime', status: 'stopped', statusKnown: false }]);
  assert.deepEqual(f.teams.sweepIdle(), []);
});

test('a failed terminal stop retains the lifecycle and queue', t => {
  const f = fixture(t);
  f.terminals.remove = () => { throw new Error('Cannot stop runner'); };
  const before = f.store.get('teamRuns');
  assert.throws(() => f.teams.stop('original'), /Cannot stop runner/);
  assert.deepEqual(f.store.get('teamRuns'), before);
  assert.equal(f.teams.promptQueue('original').read().paused, false);
});

test('held queue items and saved pending requests remain resumable after automatic pause', t => {
  const f = fixture(t); f.advance(teamIdlePauseAfter + 1);
  const queue = f.teams.promptQueue('original'); queue.add({ text: 'Held', prompt: 'Held' }); queue.pause();
  assert.equal(f.teams.sweepIdle().length, 1);
  assert.equal(queue.read().items.length, 1);
  f.write('next-prompt.json', { prompt: 'Saved pending' });
  f.advance(teamIdlePauseAfter); assert.equal(f.teams.sweepIdle().length, 0);
  assert.equal(f.teams.get('original').status, 'stopped');
  assert.equal(existsSync(join(f.path, 'next-prompt.json')), true);
});


test('deleting a resumed session removes all app conversation files, queue and metadata while preserving other sessions', async t => {
  const f = fixture(t), other = { id: 'other', sessionId: 'other-session', name: 'Other' };
  const otherPath = join(f.path, '..', 'other'); mkdirSync(otherPath); writeFileSync(join(otherPath, 'job.json'), '{}');
  f.store.set('teamRuns', [...f.store.get('teamRuns'), other]);
  for (const file of ['agent-sessions.json', 'api-private.json', 'pause.json', 'next-prompt.json']) f.write(file, { memory: 'private context' });
  f.teams.promptQueue('original').add({ text: 'Pending', prompt: 'Pending' });
  for (const id of ['run', 'original', 'runtime', 'other-session']) {
    f.store.set('workspaceReview:' + id, { note: 'private' }); f.store.set('workspaceReviewBaseline:' + id, { tree: 'snapshot' });
  }
  const result = await f.teams.remove('runtime');
  assert.deepEqual(result.imageScopeIds, ['run', 'original', 'runtime']);
  assert.deepEqual(f.removed, ['runtime']); assert.equal(existsSync(f.path), false);
  assert.equal(f.teams.get('original'), null); assert.equal(f.teams.get('runtime'), null);
  assert.deepEqual(f.store.get('teamRuns'), [other]); assert.equal(existsSync(join(otherPath, 'job.json')), true);
  assert.equal(f.store.get('prompt-queue:team:run'), null);
  for (const id of result.imageScopeIds) {
    assert.equal(f.store.get('workspaceReview:' + id), null); assert.equal(f.store.get('workspaceReviewBaseline:' + id), null);
  }
  assert.ok(f.store.get('workspaceReview:other-session'));
  await assert.rejects(f.teams.remove('original'), error => error.status === 404);
});

test('deleting a hibernated or incomplete saved session works without a runtime or job file', async t => {
  const f = fixture(t); f.teams.stop('original'); f.advance(teamIdlePauseAfter); f.teams.sweepIdle();
  rmSync(join(f.path, 'job.json'));
  await f.teams.remove('original');
  assert.deepEqual(f.store.get('teamRuns'), []); assert.equal(existsSync(f.path), false);
});

test('failed deletion preserves history, queue and the ability to retry', async t => {
  const f = fixture(t), remove = f.terminals.remove;
  f.teams.promptQueue('original').add({ text: 'Pending', prompt: 'Pending' });
  f.terminals.remove = () => { throw new Error('Cannot stop runner'); };
  await assert.rejects(f.teams.remove('original'), /Cannot stop runner/);
  assert.equal(existsSync(join(f.path, 'state.json')), true); assert.ok(f.teams.get('original'));
  assert.equal(f.teams.promptQueue('original').read().items.length, 1);
  f.terminals.remove = remove; await f.teams.remove('original'); assert.equal(f.teams.get('original'), null);
});


test('a session cannot be resumed or mutated while its runner is exiting for deletion', async t => {
  const f = fixture(t, 'running'); f.write('state.json', { status: 'running', runnerPid: 123456, messages: [] });
  let calls = 0;
  t.mock.method(process, 'kill', pid => { assert.equal(pid, 123456); if (calls++ > 0) throw Object.assign(new Error('Exited'), { code: 'ESRCH' }); });
  const pending = f.teams.remove('original');
  assert.throws(() => f.teams.resume('original'), error => error.status === 409);
  await assert.rejects(f.teams.remove('runtime'), error => error.status === 409);
  f.advance(teamIdlePauseAfter); assert.deepEqual(f.teams.sweepIdle(), []);
  await pending; assert.equal(f.teams.get('original'), null);
});


test('configuration remains editable after stop and hibernation even with preserved pause and inbox markers', t => {
  const f = fixture(t, 'paused'); f.write('pause.json', {}); f.write('next-prompt.json', { prompt: 'Held request' });
  assert.equal(f.teams.get('original').configurationLocked, false);
  f.teams.stop('original');
  const stopped = f.teams.get('original');
  assert.equal(stopped.status, 'stopped'); assert.equal(stopped.pending, true); assert.equal(stopped.pauseRequested, true); assert.equal(stopped.configurationLocked, false);
  f.store.set('teamRuns', [{ ...f.store.get('teamRuns')[0], phase: 'hibernated', phaseChangedAt: Date.now() }]);
  const asleep = f.teams.get('original');
  assert.equal(asleep.status, 'stopped'); assert.equal(asleep.configurationLocked, false); assert.equal(asleep.pending, true); assert.equal(asleep.pauseRequested, true);
});


test('reopening stopped sessions clears pause state and holds retained requests without replaying work', t => {
  const f = fixture(t, 'paused');
  f.write('pause.json', {}); f.write('interrupt.json', {}); f.write('next-prompt.json', { prompt: 'Held inbox request' });
  f.teams.stop('original');
  const history = readFileSync(join(f.path, 'state.json'), 'utf8');
  f.teams.reopen('original');
  const queue = f.teams.promptQueue('original');
  assert.equal(queue.read().paused, false); assert.equal(queue.read().needsContinuation, false); assert.equal(queue.read().waiting, true);
  assert.equal(queue.read().items[0].prompt, 'Held inbox request'); assert.equal(queue.take(), null);
  for (const file of ['pause.json', 'interrupt.json', 'next-prompt.json']) assert.equal(existsSync(join(f.path, file)), false);
  assert.equal(readFileSync(join(f.path, 'state.json'), 'utf8'), history);
});

test('waiting requests do not prevent automatic pause and viewing a paused session does not restart it', t => {
  const f = fixture(t), queue = f.teams.promptQueue('original');
  queue.add({ text: 'Held', prompt: 'Held' }); queue.wait();
  f.advance(teamIdlePauseAfter); assert.equal(f.teams.sweepIdle().length, 1);
  f.advance(teamIdlePauseAfter - 1); f.teams.get('original'); f.teams.list(); assert.equal(f.teams.sweepIdle().length, 0);
  f.advance(1); assert.deepEqual(f.teams.sweepIdle(), []); assert.equal(queue.read().items.length, 1);
});

test('reopening an already paused session clears old controls and holds its queued requests', t => {
  const f = fixture(t, 'paused'), queue = f.teams.promptQueue('original');
  queue.add({ text: 'Held request', prompt: 'Held request' }); queue.pause(true);
  f.write('pause.json', {}); f.write('interrupt.json', {});
  assert.equal(f.teams.get('original').configurationLocked, false);
  assert.equal(f.teams.reopen('original').session.id, 'runtime');
  assert.equal(queue.read().paused, false); assert.equal(queue.read().waiting, true);
  assert.equal(queue.read().needsContinuation, false); assert.equal(queue.read().items.length, 1);
  assert.equal(queue.take(), null);
  for (const name of ['pause.json', 'interrupt.json']) assert.equal(existsSync(join(f.path, name)), false);
});

test('paused sessions cannot configure while their active task is still stopping', t => {
  const f = fixture(t, 'paused'), queue = f.teams.promptQueue('original');
  queue.add({ text: 'Active', prompt: 'Active' }); queue.take(); queue.pause(true);
  assert.equal(f.teams.get('original').configurationLocked, true);
});

test('direct Leader result is a processing completion with unverified provenance', t => {
  const f = fixture(t), at = new Date().toISOString();
  f.write('state.json', { status: 'idle', messages: [{ kind: 'leader_result', agentId: 'leader', at, text: 'Actual direct result' }] });
  const [completion] = f.teams.completions(0);
  assert.equal(completion.id, 'original');
  assert.equal(completion.resultVerification, 'leader-unverified');
  assert.equal(completion.response, 'Actual direct result');
});
