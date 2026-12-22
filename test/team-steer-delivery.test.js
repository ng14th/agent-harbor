import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync, rmSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { randomUUID } from 'node:crypto';
import { runTeam } from '../server/modules/teams/team-runner.js';

const delegate = ids => JSON.stringify({ action: 'delegate', assignments: ids.map(memberId => ({ memberId, task: 'Work on ' + memberId })), result: '' });
const finish = JSON.stringify({ action: 'finish', assignments: [], result: 'Done' });
function fixture(providers = ['gemini']) {
  const path = mkdtempSync('/tmp/team-steer-delivery-');
  const members = [{ id: 'leader', name: 'Lead', provider: 'codex', connectionMode: 'cli' }, ...providers.map((provider, i) => ({ id: 'worker-' + i, name: 'Worker ' + i, provider, connectionMode: 'cli' }))];
  return { path, id: 'session', requestId: 'current-request', prompt: 'Original task', coordinationPrompt: 'Coordinate', leaderId: 'leader', members };
}
const readState = job => JSON.parse(readFileSync(join(job.path, 'state.json'), 'utf8'));
async function until(fn) {
  for (let n = 0; n < 100; n++) { const value = fn(); if (value) return value; await delay(20); }
  assert.fail('Session did not persist expected steer state');
}
const requestText = 'What is the current status?';
function marker(job, id) {
  writeFileSync(join(job.path, 'steer.json'), JSON.stringify({ id, text: requestText, prompt: requestText }));
}
for (const scenario of [
  { name: 'busy Antigravity worker defers steer and shows live status immediately', providers: ['gemini'], target: null },
  { name: 'busy Claude worker defers steer without cancelling its turn', providers: ['claude'], target: null },
  { name: 'sole busy Codex worker receives steer and leader also gets steering context', providers: ['codex'], target: 'worker-0', accepted: true },
  { name: 'Codex steer false is visible and retains context', providers: ['codex'], target: 'worker-0', accepted: false },
  { name: 'RPC steer rejection is visible and retains context', providers: ['codex'], target: 'worker-0', reject: true },
  { name: 'multiple busy workers never receive broadcast steering', providers: ['codex', 'gemini'], target: null },
]) test(scenario.name, { timeout: 10000 }, async () => {
  const job = fixture(scenario.providers), started = Promise.withResolvers(), release = Promise.withResolvers();
  const active = new Set(), dispatches = [], steers = [];
  let leaderCalls = 0;
  const runtime = {
    snapshot: () => job.members.map(member => ({ id: member.id, provider: member.provider, status: active.has(member.id) ? 'running' : 'ready' })),
    async request(member, build) {
      dispatches.push(member.id);
      active.add(member.id);
      try {
        if (member.id === job.leaderId) {
          if (++leaderCalls === 1) return delegate(job.members.slice(1).map(worker => worker.id));
          assert.match(build({ seeded: false, cursor: 0 }), /What is the current status\?/);
          return finish;
        }
        if (active.size === scenario.providers.length) started.resolve();
        await release.promise; return member.id + ' done';
      } finally { active.delete(member.id); }
    },
    async steer(id, prompt) {
      steers.push(id);
      assert.equal(id, scenario.target);
      assert.match(prompt, /What is the current status\?/);
      // Verify the updated task and visible receiver status already survived
      // an atomic state write before any potentially slow CLI operation.
      const state = readState(job);
      assert.match(state.taskPrompt, /What is the current status\?/);
      assert.ok(state.messages.some(item => item.kind === 'steer_status'));
      assert.equal(existsSync(join(job.path, 'steer.json')), false);
      if (scenario.reject) throw new Error('turn ended just before steer');
      return scenario.accepted;
    },
    interrupt() { assert.fail('A status steer must not interrupt existing work'); },
  };
  const running = runTeam(job, [], runtime);
  try {
    await started.promise;
    const id = randomUUID(); marker(job, id);
    const saved = await until(() => {
      const state = readState(job);
      const messages = state.messages.filter(message => message.kind === 'steer_status');
      return messages.length >= (scenario.target ? 2 : 1) ? state : null;
    });
    assert.equal(saved.status, 'running');
    assert.equal(saved.messages.filter(message => message.kind === 'steer').length, 1);
    assert.match(saved.messages.find(message => message.kind === 'steer_status').text, /Đã lưu yêu cầu steer/);
    assert.match(saved.messages.find(message => message.kind === 'steer_status').text, /Worker 0/);
    if (!scenario.target) {
      const notice = saved.messages.find(message => message.kind === 'steer_status').text;
      assert.match(notice, /Đợi lượt hiện tại kết thúc; Leader sẽ nhận khi điều phối tiếp/);
      if (scenario.providers[0] === 'gemini') assert.match(notice, /Antigravity không hỗ trợ steer trực tiếp/);
      if (scenario.providers[0] === 'claude') assert.match(notice, /Claude không hỗ trợ steer trực tiếp/);
    }
    else assert.match(saved.messages.filter(message => message.kind === 'steer_status').at(-1).text, scenario.accepted ? /Đã chuyển steer trực tiếp/ : /Không (chuyển trực tiếp được|xác nhận được).*Leader sẽ nhận/);
    assert.deepEqual(steers, scenario.target ? [scenario.target] : []);
    // Simulate interrupted acknowledgement cleanup: the same durable marker
    // must not append or send a second copy.
    marker(job, id); await until(() => !existsSync(join(job.path, 'steer.json')));
    assert.equal(readState(job).messages.filter(message => message.kind === 'steer').length, 1);
    assert.deepEqual(steers, scenario.target ? [scenario.target] : []);
    assert.equal(leaderCalls, 1);
    release.resolve();
    const final = await running;
    assert.equal(final.status, 'completed');
    assert.equal(leaderCalls, 2);
    assert.equal(final.messages.filter(message => message.kind === 'reply').length, scenario.providers.length);
    assert.equal(final.messages.filter(message => message.kind === 'steer').length, 1);
    assert.equal(dispatches.length, 2 + scenario.providers.length);
  } finally { release.resolve(); await running; rmSync(job.path, { recursive: true, force: true }); }
});

test('steer reaches a busy Codex leader but requires reassessment of its old decision', { timeout: 5000 }, async () => {
  const job = fixture(['gemini']), started = Promise.withResolvers(), release = Promise.withResolvers();
  let calls = 0, active = false, target;
  const runtime = {
    snapshot: () => [{ id: 'leader', provider: 'codex', status: active ? 'running' : 'ready' }],
    async request(member, build) {
      assert.equal(member.id, 'leader'); calls++;
      if (calls === 1) { active = true; started.resolve(); await release.promise; active = false; return finish; }
      assert.match(build({ seeded: false, cursor: 0 }), /What is the current status\?/); return finish;
    },
    async steer(id) { target = id; return true; },
  };
  const running = runTeam(job, [], runtime);
  try {
    await started.promise; marker(job, randomUUID());
    await until(() => readState(job).messages.filter(message => message.kind === 'steer_status').length === 2);
    assert.equal(target, 'leader'); release.resolve();
    const final = await running; assert.equal(final.status, 'completed'); assert.equal(calls, 2);
    assert.equal(final.messages.filter(message => message.kind === 'leader_result').length, 1);
    assert.equal(final.resultVerification, 'leader-unverified');
  } finally { release.resolve(); await running; rmSync(job.path, { recursive: true, force: true }); }
});
