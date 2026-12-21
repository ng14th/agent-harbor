import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openStore } from '../server/infrastructure/store.js';

test('a reopened store waits for a concurrent runner write before startup writes', { timeout: 5000 }, async () => {
  const root = mkdtempSync(join(tmpdir(), 'harbor-store-lock-'));
  let store, runner;
  try {
    store = openStore(root);
    store.db.close(); store = null;
    runner = spawn(process.execPath, ['--input-type=module', '-e', `
      import { DatabaseSync } from 'node:sqlite';
      const db = new DatabaseSync(process.argv[1]);
      db.exec('BEGIN IMMEDIATE');
      process.stdout.write('locked');
      setTimeout(() => { db.exec('COMMIT'); db.close(); }, 200);
    `, join(root, 'monitor.sqlite')], { stdio: ['ignore', 'pipe', 'pipe'] });
    const exited = once(runner, 'exit');
    assert.equal(String((await once(runner.stdout, 'data'))[0]), 'locked');
    store = openStore(root);
    store.set('terminalSessions', ['resumed']);
    assert.deepEqual(store.get('terminalSessions'), ['resumed']);
    assert.equal((await exited)[0], 0);
  } finally {
    if (runner?.exitCode === null) { runner.kill(); await once(runner, 'exit'); }
    store?.db.close();
    rmSync(root, { recursive: true, force: true });
  }
});
