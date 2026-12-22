import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { runTeam } from '../server/modules/teams/team-runner.js';
import { waitForTeamResume } from '../server/modules/teams/team-pause.js';

test('pause finishes the current agent turn and holds its result without replaying the request', async () => {
  const path = mkdtempSync('/tmp/team-pause-');
  let resolveTurn, requested, calls = 0, finished = false;
  const started = new Promise(resolve => { requested = resolve; });
  const runtime = { snapshot: () => [], request() { calls++; requested(); return new Promise(resolve => { resolveTurn = resolve; }); } };
  const job = { path, prompt: 'fixture', coordinationPrompt: 'fixture', leaderId: 'leader', members: [{ id: 'leader', name: 'Leader', path }, { id: 'worker', name: 'Worker', path }] };
  const running = runTeam(job, [], runtime).then(value => { finished = true; return value; });
  try {
    await started;
    writeFileSync(join(path, 'pause.json'), '{}');
    resolveTurn(JSON.stringify({ action: 'finish', result: 'Completed once' }));
    for (let i = 0; i < 100; i++) {
      if (JSON.parse(readFileSync(join(path, 'state.json'))).status === 'paused') break;
      await delay(10);
    }
    assert.equal(JSON.parse(readFileSync(join(path, 'state.json'))).status, 'paused');
    assert.equal(finished, false); assert.equal(calls, 1);
    rmSync(join(path, 'pause.json'));
    const result = await running;
    assert.equal(result.status, 'completed'); assert.equal(result.result, 'Completed once');
    assert.equal(calls, 1); assert.equal(result.messages.filter(message => message.kind === 'leader_result').length, 1);
  } finally { rmSync(join(path, 'pause.json'), { force: true }); await running; rmSync(path, { recursive: true, force: true }); }
});

test('stopping a paused wait exits even while the pause marker remains', async () => {
  const path = mkdtempSync('/tmp/team-pause-stop-');
  let stopped = false;
  try {
    writeFileSync(join(path, 'pause.json'), '{}');
    const state = { status: 'idle' }, saved = [];
    const waiting = waitForTeamResume(path, state, () => saved.push(state.status), () => stopped);
    assert.equal(state.status, 'paused'); stopped = true; await waiting;
    assert.deepEqual(saved, ['paused']);
  } finally { rmSync(path, { recursive: true, force: true }); }
});
