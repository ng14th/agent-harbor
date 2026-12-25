import { teamSessionPaused } from '../apps/admin/src/components/session-pause-notice.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { isTeamStatusQuery, readTeamProgress, renderTeamProgress } from '../apps/admin/src/features/teams/team-harness.js';
import { setLanguage } from '../apps/admin/src/app/i18n.js';

const source = readFileSync(new URL('../apps/admin/src/features/teams/teams.js', import.meta.url), 'utf8');
const start = source.indexOf('    form.onsubmit = async event => {');
const submit = source.slice(start, source.indexOf('    updateTeamSend();\n  }', start));
const esc = value => String(value ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
const run = () => ({ sessionId: 'team/one', status: 'running', members: [{ id: 'worker', name: 'Backend' }], agentSessions: [{ id: 'worker', status: 'running' }], harness: { currentRequestId: 'request', requests: [{ id: 'request', status: 'running', rounds: 2, tasks: [{ task: 'Inspect <source>', memberId: 'worker', status: 'running', attempts: [{}] }] }] } });

test('only the explicit status command bypasses normal task submission', () => {
  for (const value of ['/status', ' /STATUS\n']) assert.equal(isTeamStatusQuery(value), true);
  for (const value of ['', 'Add /status to the documentation', '/status and fix the backend', '/status\nContinue coding']) assert.equal(isTeamStatusQuery(value), false);
});

test('status submitted while the queue is busy makes one GET and never submits, resumes or interrupts work', async () => {
  const value = run(), calls = [], textarea = { value: '/status' }, form = { isConnected: true };
  const context = vm.createContext({
    teamSessionPaused,
    form, textarea, run: value, currentRun: value, activeRun: value.sessionId, disposed: false, deletedRuns: new Set(), busy: true,
    sending: new Set(), progressReplies: new Map(), drafts: new Map([[value.sessionId, '/status']]), reading: new Map(),
    promptQueue: { checking: true, busy: true, supported: false, submit() { throw new Error('Must not queue a progress question'); } },
    images: { pending: true, prepare() { throw new Error('Must not upload attachments'); } },
    voice: { stop() {} }, updateTeamSend() {}, runVersion: 'same-version', renderRun: latest => assert.equal(latest, value),
    api: async (...args) => { calls.push(args); return value; }, isTeamStatusQuery, readTeamProgress,
  });
  vm.runInContext(submit, context);
  await form.onsubmit({ preventDefault() {} });
  assert.deepEqual(calls, [['/team-runs/team%2Fone']]);
  assert.equal(textarea.value, ''); assert.equal(context.sending.size, 0); assert.equal(context.drafts.size, 0);
  const report = context.progressReplies.get(value.sessionId)[0].progress;
  assert.deepEqual(report.active, ['Backend']); assert.equal(report.tasks[0].status, 'running');
  assert.equal(report.rounds, 2); assert.equal(value.harness.requests[0].rounds, 2);
  value.messages = [{ kind: 'task', text: 'test' }, { kind: 'assignment', text: 'Work' }];
  textarea.value = '/status';
  await form.onsubmit({ preventDefault() {} });
  const history = context.progressReplies.get(value.sessionId);
  assert.equal(history.length, 2); assert.equal(history[0].progress, report);
  assert.equal(history[0].after, 0); assert.equal(history[1].after, 2);
});

test('a failed progress read retains the draft and reports the error without queueing a retry', async () => {
  const value = run(), textarea = { value: '/status' }, error = {}, form = { isConnected: true, querySelector: () => error };
  const context = vm.createContext({
    teamSessionPaused,
    form, textarea, run: value, currentRun: value, activeRun: value.sessionId, sending: new Set(), voice: { stop() {} }, updateTeamSend() {},
    api: async () => { throw new Error('Snapshot unavailable'); }, isTeamStatusQuery, readTeamProgress,
  });
  vm.runInContext(submit, context); await form.onsubmit({ preventDefault() {} });
  assert.equal(textarea.value, '/status'); assert.equal(error.textContent, 'Snapshot unavailable'); assert.equal(context.sending.size, 0);
});

test('status remains sendable while work or queue controls are busy', () => {
  const textarea = { value: '/status' }, options = [];
  const context = vm.createContext({
    teamSessionPaused,
    root: { querySelector: () => ({ querySelector: selector => selector === 'textarea' ? textarea : {} }) },
    currentRun: run(), sending: new Set(), images: { hasImages: false }, mediaReplies: { get: () => [] }, isTeamStatusQuery,
    promptQueue: { supported: false, checking: true, busy: true }, renderComposerAction: (_button, value) => options.push(value),
  });
  const from = source.indexOf('  function updateTeamSend() {');
  vm.runInContext(source.slice(from, source.indexOf('  promptQueue =', from)) + '\nupdateTeamSend();', context);
  assert.equal(options[0].disabled, false);
  textarea.value = 'Continue coding'; vm.runInContext('updateTeamSend();', context);
  assert.equal(options[1].disabled, true);
});

test('late progress responses cannot restore a deleted session or overwrite another session', async () => {
  for (const deleted of [false, true]) {
    const value = run(), textarea = { value: '/status' }, gate = Promise.withResolvers(), form = { isConnected: false };
    let rendered = false;
    const context = vm.createContext({
      teamSessionPaused,
      form, textarea, run: value, currentRun: value, activeRun: value.sessionId, disposed: false,
      deletedRuns: new Set(), sending: new Set(), progressReplies: new Map(), drafts: new Map(), reading: new Map(),
      voice: { stop() {} }, updateTeamSend() {}, renderRun: () => { rendered = true; },
      api: () => gate.promise, isTeamStatusQuery, readTeamProgress,
    });
    vm.runInContext(submit, context);
    const pending = form.onsubmit({ preventDefault() {} });
    context.currentRun = { sessionId: 'other' }; context.activeRun = 'other';
    if (deleted) context.deletedRuns.add(value.sessionId);
    gate.resolve(value); await pending;
    assert.equal(rendered, false); assert.equal(textarea.value, '/status');
    assert.equal(context.progressReplies.has(value.sessionId), !deleted);
    assert.equal(context.progressReplies.has('other'), false);
  }
});

test('progress renders a stopped snapshot accurately and escapes task and error text', async () => {
  setLanguage('en');
  const value = run(); value.status = 'stopped'; value.error = '<script>error</script>';
  const report = await readTeamProgress(async () => value, value.sessionId);
  assert.deepEqual(report.active, []); assert.equal(report.tasks[0].status, 'interrupted');
  const html = renderTeamProgress(report, esc);
  assert.match(html, /Current progress/); assert.match(html, /Interrupted/); assert.match(html, /Inspect &lt;source&gt;/);
  assert.match(html, /no request was queued/); assert.doesNotMatch(html, /<script>/);
});

test('legacy sessions still provide runtime progress without claiming task completion', async () => {
  const value = run(); delete value.harness;
  const report = await readTeamProgress(async () => value, value.sessionId);
  assert.equal(report.rounds, null); assert.deepEqual(report.active, ['Backend']); assert.deepEqual(report.tasks, []);
  assert.match(renderTeamProgress(report, esc), /No task list has been saved/);
});
