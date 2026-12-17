import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { setImmediate as yieldLoop, setTimeout as delay } from 'node:timers/promises';
import { createMonitor } from '../server/index.js';
import { openStore } from '../server/infrastructure/store.js';
import { createTerminals } from '../server/modules/terminals/terminals.js';
import { hibernateAfter } from '../server/modules/terminals/terminal-lifecycle.js';
import { captureSessionReview, createWorkspaceReview } from '../server/modules/workspace/workspace-review.js';

function fixture(t) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'harbor-io-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}

test('overlapping overview reads share a single pane/process sample and never cache later reads', async t => {
  const root = fixture(t), store = openStore(root), path = process.env.PATH;
  try {
    const log = join(root, 'calls');
    writeFileSync(join(root, 'tmux'), `#!/bin/sh
echo tmux >> "$(dirname "$0")/calls"
printf 'fixture\\t101\\tzsh\\t0\\t1\\t42\\t/tmp\\tready\\n'
`, { mode: 0o700 });
    writeFileSync(join(root, 'ps'), `#!/bin/sh
echo ps >> "$(dirname "$0")/calls"
printf '101 1 ttys001 codex\\n202 1 ttys002 claude\\n'
`, { mode: 0o700 });
    process.env.PATH = root + ':' + path;
    const terminals = createTerminals(store, root);
    store.db.prepare('INSERT INTO terminals (id, name, provider, cwd, createdAt, kind) VALUES (?,?,?,?,?,?)')
      .run('fixture', 'Test', 'shell', root, new Date().toISOString(), 'agent');
    const results = await Promise.all(Array.from({ length: 8 }, () => terminals.overview()));
    assert.deepEqual(readFileSync(log, 'utf8').trim().split('\n').sort(), ['ps', 'tmux']);
    for (const result of results) {
      assert.equal(result.sessions[0].status, 'running');
      assert.equal(result.sessions[0].pid, 101);
      assert.deepEqual(result.external, [{ pid: 202, tty: 'ttys002', provider: 'claude' }]);
    }
    writeFileSync(join(root, 'tmux'), '#!/bin/sh\nexit 2\n');
    const refreshed = await terminals.overview();
    assert.equal(refreshed.sessions[0].statusKnown, false);
  } finally { process.env.PATH = path; store.db.close(); }
});

test('automatic idle sampling coalesces scans, respects concurrent input, then hibernates when due', async t => {
  const root = fixture(t);
  let clock = Date.now();
  const monitor = await createMonitor({ dataDir: root, usageHome: root, noVite: true, terminalClock: () => clock });
  try {
    const { id } = monitor.terminals.create({ name: 'Idle fixture', provider: 'shell', cwd: root });
    await delay(200);
    await monitor.scanIdle();
    clock += hibernateAfter;
    const first = monitor.scanIdle();
    assert.equal(monitor.scanIdle(), first);
    monitor.terminals.touch(id, 'x');
    assert.deepEqual(await first, []);
    assert.equal(monitor.terminals.list()[0].status, 'running');
    clock += hibernateAfter;
    assert.deepEqual(await monitor.scanIdle(), [{ id, action: 'hibernate' }]);
    assert.equal(monitor.terminals.list()[0].status, 'hibernated');
  } finally {
    for (const row of monitor.terminals.list()) monitor.terminals.remove(row.id);
    await monitor.close();
  }
});

test('a Git review yields to the event loop and cannot approve a workspace shared while running', async t => {
  const cwd = fixture(t);
  execFileSync('git', ['-C', cwd, 'init', '-q']);
  const saved = new Map(), store = { get: key => saved.get(key), set: (key, value) => saved.set(key, value) };
  const session = { key: 'a', cwd };
  captureSessionReview(store, session);
  writeFileSync(join(cwd, 'file.txt'), 'new\n');
  const review = createWorkspaceReview(store, () => session);
  const snapshot = await review.snapshot('a');
  assert.match(snapshot.diff, /\+new/);
  const decision = review.decide('a', { decision: 'approved', revision: snapshot.revision });
  await yieldLoop();
  session.sharedWorkspace = true;
  await assert.rejects(decision, { status: 409 });
  assert.equal(saved.has('workspaceReview:a'), false);
});

test('review queue is bounded and revalidates a session removed while queued', async t => {
  const cwd = fixture(t);
  const store = { get: () => ({ cwd, tree: 'placeholder', at: 1 }) };
  let session = { key: 'old', cwd };
  const review = createWorkspaceReview(store, () => session);
  const requests = Array.from({ length: 18 }, () => review.snapshot('old'));
  session = null;
  const results = await Promise.allSettled(requests);
  assert.deepEqual(results.map(result => result.reason?.status), [...Array(17).fill(404), 429]);
});
