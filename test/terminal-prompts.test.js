import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, mkdirSync, writeFileSync } from 'node:fs';
import { openStore } from '../server/infrastructure/store.js';
import { createTerminalPrompts } from '../server/modules/terminals/terminal-prompts.js';
import { activityLaunch, readActivity, writeActivity } from '../server/modules/terminals/terminal-activity.js';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { createWorkspaceReview, captureSessionReview, clearSessionReviews } from '../server/modules/workspace/workspace-review.js';
import { questionReviews } from '../server/modules/workspace/question-reviews.js';

for (const provider of ['claude', 'gemini']) test(`${provider} retains prompts until startup menus finish and then delivers once`, async t => {
  let tick;
  t.mock.method(globalThis, 'setInterval', callback => { tick = callback; return { unref() {} }; });
  t.mock.method(globalThis, 'clearInterval', () => {});
  const directory = mkdtempSync('/tmp/harbor-startup-'), store = openStore(directory);
  const row = { id: 'tm-startup', kind: 'agent', provider, status: 'running' };
  const launch = activityLaunch(directory + '/activity', provider, directory, false);
  const sent = [];
  const terminals = {
    list: () => [row], activity: () => readActivity(launch.file),
    async submitPrompt(_row, prompt) { sent.push(prompt); writeActivity(launch.file, { ...readActivity(launch.file), busy: true }); },
  };
  const prompts = createTerminalPrompts(store, terminals, { get: () => ({}) });
  try {
    const state = await prompts.add(row.id, { text: 'first', prompt: 'first', attachments: [] });
    assert.deepEqual(sent, []);
    assert.equal(state.ready, false);
    assert.equal(state.canSteer, false);
    assert.equal(state.items.length, 1);
    assert.equal(state.active, null);
    await assert.rejects(prompts.steer(row.id, state.items[0].id, 1), /chưa hỗ trợ/);
    writeActivity(launch.file, { ...readActivity(launch.file), ready: true, busy: false });
    tick(); await new Promise(resolve => setImmediate(resolve));
    tick(); await new Promise(resolve => setImmediate(resolve));
    const drained = prompts.get(row.id);
    assert.deepEqual(sent, ['first']);
    assert.equal(drained.ready, true);
    assert.equal(drained.active.prompt, 'first');
    assert.equal(drained.items.length, 0);
  } finally { await prompts.close(); store.db.close(); rmSync(directory, { recursive: true, force: true }); }
});

test('terminal prompt delivery captures Git before execution and seals its diff on completion', async t => {
  let tick;
  t.mock.method(globalThis, 'setInterval', callback => { tick = callback; return { unref() {} }; });
  t.mock.method(globalThis, 'clearInterval', () => {});
  const root = mkdtempSync('/tmp/harbor-prompt-review-'), cwd = join(root, 'repo'); mkdirSync(cwd);
  const git = (...args) => execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8' });
  git('init', '-q'); git('config', 'user.name', 'Fixture'); git('config', 'user.email', 'fixture@example.test');
  writeFileSync(join(cwd, 'file.txt'), 'before\n'); git('add', '.'); git('commit', '-qm', 'Initial');
  const store = openStore(join(root, 'data')), row = { id: 'tm-question', kind: 'agent', provider: 'codex', cwd, status: 'running' };
  captureSessionReview(store, { key: row.id, cwd });
  let activity = { busy: false, ready: true, updatedAt: Date.now() };
  const terminals = { list: () => [row], activity: () => activity, async submitPrompt() {
    assert.equal(questionReviews(store, row.id)[0].status, 'running');
    writeFileSync(join(cwd, 'file.txt'), 'after execution\n'); activity = { ...activity, busy: true, updatedAt: Date.now() };
  } };
  const prompts = createTerminalPrompts(store, terminals, { get: () => ({}) });
  try {
    await prompts.add(row.id, { text: 'Change this file', prompt: 'Change this file', attachments: [] });
    activity = { ...activity, busy: false, updatedAt: Date.now() + 10 }; tick();
    for (let n = 0; n < 100 && questionReviews(store, row.id)[0].status !== 'completed'; n++) await new Promise(resolve => setTimeout(resolve, 20));
    assert.equal(questionReviews(store, row.id)[0].status, 'completed');
    const review = createWorkspaceReview(store, () => ({ key: row.id, cwd }));
    const result = await review.snapshot(row.id, { mode: 'question' });
    assert.match(result.diff, /-before/); assert.match(result.diff, /\+after execution/);
  } finally { await prompts.close(); store.db.close(); rmSync(root, { recursive: true, force: true }); }
});

for (const phase of ['before', 'pause']) test(`deleting a terminal during its ${phase} snapshot waits for cleanup`, async t => {
  t.mock.method(globalThis, 'setInterval', () => ({ unref() {} }));
  t.mock.method(globalThis, 'clearInterval', () => {});
  const root = mkdtempSync('/tmp/harbor-prompt-delete-'), cwd = join(root, 'repo'); mkdirSync(cwd);
  const git = (...args) => execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8' });
  git('init', '-q'); git('config', 'user.name', 'Fixture'); git('config', 'user.email', 'fixture@example.test');
  writeFileSync(join(cwd, 'file.txt'), 'before\n'); git('add', '.'); git('commit', '-qm', 'Initial');
  const store = openStore(join(root, 'data')), row = { id: 'tm-delete-question', kind: 'agent', provider: 'codex', cwd, status: 'running' };
  let removed = false, busy = false, submitted = false;
  const terminals = { list: () => removed ? [] : [row], activity: () => ({ ready: true, busy }), markBusy(_id, value) { busy = value; }, async submitPrompt() { submitted = true; }, async interruptPrompt() { busy = false; } };
  const prompts = createTerminalPrompts(store, terminals, { get: () => ({}) });
  try {
    const delivery = prompts.add(row.id, { text: 'Do not dispatch', prompt: 'Do not dispatch', attachments: [] });
    assert.equal(busy, true);
    let pause;
    if (phase === 'pause') { await delivery; pause = prompts.pause(row.id); await new Promise(resolve => setImmediate(resolve)); }
    const deletion = prompts.removeSession(row.id, () => {
      assert.equal(questionReviews(store, row.id).length, 1);
      clearSessionReviews(store, [row.id]); removed = true; return true;
    });
    assert.throws(() => prompts.get(row.id), { status: 409 });
    await delivery; await pause; assert.equal(await deletion, true);
    assert.equal(submitted, phase === 'pause'); assert.equal(busy, false);
    assert.deepEqual(questionReviews(store, row.id), []);
    assert.equal(store.get('prompt-queue:' + row.id), null);
    assert.equal(git('for-each-ref', '--format=%(refname)', 'refs/harbor/reviews').trim(), '');
  } finally { await prompts.close(); store.db.close(); rmSync(root, { recursive: true, force: true }); }
});
