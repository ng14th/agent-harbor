import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, realpathSync, existsSync, mkdirSync, renameSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { gunzipSync, gzipSync } from 'node:zlib';
import { DatabaseSync } from 'node:sqlite';
import { openStore } from '../server/infrastructure/store.js';
import { createTerminals } from '../server/modules/terminals/terminals.js';
import { writeActivity } from '../server/modules/terminals/terminal-activity.js';
import { createMonitor } from '../server/index.js';
import { removeAfter } from '../server/modules/terminals/terminal-lifecycle.js';

test('shell archive retains scrollback and current directory, excludes idle expiry, and cannot resume without archive restore', { skip: process.platform === 'win32' }, async () => {
  const directory = realpathSync(mkdtempSync('/tmp/harbor-archive-'));
  const work = join(directory, 'work'); mkdirSync(work);
  const moved = work + '-gone';
  let clock = Date.now();
  const monitor = await createMonitor({ port: 0, dataDir: directory, usageHome: directory, noVite: true, terminalClock: () => clock });
  const terminals = monitor.terminals;
  function tmux(...args) { return execFileSync(terminals.tmux, [...terminals.baseArgs, ...args], { stdio: ['ignore','pipe','pipe'], encoding: 'utf8' }); }
  try {
    const { id } = terminals.create({ name: 'Archived shell fixture', provider: 'shell', cwd: directory });
    await new Promise(resolve => setTimeout(resolve, 200));
    tmux('send-keys', '-t', id, `cd '${work}'; echo harbor-archive-marker`, 'Enter');
    for (let attempt = 0; attempt < 20 && !tmux('list-panes', '-t', id, '-F', '#{pane_current_path}').includes(work); attempt++) await new Promise(resolve => setTimeout(resolve, 100));
    const saved = await terminals.archive(id);
    assert.equal(saved.status, 'archived');
    assert.equal(saved.cwd, work);
    assert.ok(existsSync(join(directory, 'terminal-lifecycle', id, 'archive.json.gz')));
    assert.equal(terminals.list().length, 0);
    assert.equal((await terminals.overview()).sessions.length, 0);
    assert.equal(terminals.history(id), '');
    const archivePath = join(directory, 'terminal-lifecycle', id, 'archive.json.gz');
    const original = readFileSync(archivePath);
    const payload = JSON.parse(gunzipSync(original));
    const full = 'start' + 'x'.repeat(260 * 1024) + '🟠 end';
    writeFileSync(archivePath, gzipSync(JSON.stringify({ ...payload, history: '\x1b[31m' + full + '\x1b[0m', context: { data: 'private-provider-context' } })));
    const chunk = terminals.archivedOutput(id);
    const older = terminals.archivedOutput(id, chunk.before);
    assert.deepEqual(Object.keys(chunk).sort(), ['before', 'output']);
    assert.equal(older.before, null);
    assert.equal(older.output + chunk.output, full);
    writeFileSync(archivePath, original);
    assert.throws(() => terminals.attachArgs(id), { status: 409 });
    assert.throws(() => terminals.resume(id));
    assert.throws(() => tmux('has-session', '-t', id));
    clock += removeAfter + 1;
    assert.deepEqual(terminals.sweepIdle(), []);
    renameSync(work, moved);
    await assert.rejects(() => terminals.restoreArchive(id));
    assert.equal(terminals.listArchives()[0]?.id, id);
    renameSync(moved, work);
    assert.equal((await terminals.restoreArchive(id)).id, id);
    assert.match(terminals.history(id), /harbor-archive-marker/);
    assert.equal(terminals.list()[0].cwd, work);
    assert.equal(terminals.listArchives().length, 0);
    assert.equal((await terminals.archive(id)).id, id);
    assert.equal(terminals.remove(id), true);
    assert.equal(existsSync(join(directory, 'terminal-lifecycle', id)), false);
  } finally {
    for (const row of [...terminals.list(), ...terminals.listArchives()]) { try { terminals.remove(row.id); } catch {} }
    await monitor.close(); rmSync(directory, { recursive: true, force: true });
  }
});

for (const provider of ['codex', 'claude', 'gemini']) test(`busy ${provider} fixture saves only its bound conversation, stops the process, and rehydrates the exact UUID`, { skip: process.platform === 'win32' }, async () => {
  const root = realpathSync(mkdtempSync('/tmp/harbor-native-archive-'));
  const store = openStore(root);
  const profile = join(root, 'profile'), workspace = join(root, 'workspace');
  const project = provider === 'gemini' ? join(profile, '.gemini', 'antigravity-cli', 'conversations') : provider === 'codex' ? join(profile, 'sessions', 'fixture') : join(profile, 'projects', 'fixture');
  const conversation = '12345678-1234-4234-8234-123456789abc';
  const checkpoint = join(project, (provider === 'codex' ? 'rollout-fixture-' : '') + conversation + (provider === 'gemini' ? '.db' : '.jsonl')), fixture = join(root, 'fixture.cjs');
  mkdirSync(project, { recursive: true }); mkdirSync(workspace);
  let db;
  if (provider === 'gemini') {
    db = new DatabaseSync(checkpoint);
    db.exec("PRAGMA journal_mode=WAL; CREATE TABLE messages (content TEXT); INSERT INTO messages VALUES ('fixture checkpoint');");
    assert.ok(existsSync(checkpoint + '-wal'));
  } else writeFileSync(checkpoint, '{"type":"assistant","text":"fixture checkpoint"}\n');
  writeFileSync(join(profile, '.credentials.json'), 'must-not-back-up-profile-secret');
  writeFileSync(fixture, 'console.log("native fixture ready"); setInterval(() => {}, 1000);');
  const account = { id: 'fixture', provider };
  const accounts = {
    get: id => id === account.id ? account : null, cliCommand: () => process.execPath, configPath: () => profile,
    args: () => [fixture], environment: () => ({ unset: [], values: {} }),
  };
  let terminals = createTerminals(store, root, accounts);
  const cli = (...args) => execFileSync(terminals.tmux, [...terminals.baseArgs, ...args], { stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8' });
  try {
    const { id } = terminals.create({ name: 'Native archive', provider, cwd: workspace, accountId: account.id });
    for (let attempt = 0; attempt < 20 && !cli('capture-pane', '-p', '-t', id).includes('native fixture ready'); attempt++) await new Promise(resolve => setTimeout(resolve, 100));
    writeActivity(store.get('terminalLifecycle')[id].activityFile, { sessionId: conversation, busy: true, ready: true, hasConversation: true });
    const pid = terminals.list()[0].pid;
    assert.equal((await terminals.archive(id)).accountId, account.id);
    assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' });
    const snapshot = gunzipSync(readFileSync(join(root, 'terminal-lifecycle', id, 'archive.json.gz'))).toString();
    assert.ok(!snapshot.includes('must-not-back-up-profile-secret'));
    assert.equal(JSON.parse(snapshot).checkpoint.busy, false);
    db?.close(); db = null;
    rmSync(checkpoint);
    terminals = createTerminals(store, root, accounts);
    await assert.rejects(() => terminals.restoreArchive(id, { accountLocks: new Set([account.id]) }), { status: 409 });
    assert.equal(terminals.listArchives()[0].id, id);
    assert.equal((await terminals.restoreArchive(id)).id, id);
    if (provider === 'gemini') {
      db = new DatabaseSync(checkpoint, { readOnly: true });
      assert.equal(db.prepare('SELECT content FROM messages').get().content, 'fixture checkpoint');
    } else assert.match(readFileSync(checkpoint, 'utf8'), /fixture checkpoint/);
    const command = cli('display-message', '-p', '-t', id, '#{pane_start_command}');
    assert.match(command, new RegExp((provider === 'gemini' ? '--conversation ' : provider === 'codex' ? 'resume ' : '--resume ') + conversation));
  } finally {
    for (const row of [...terminals.list(), ...terminals.listArchives()]) { try { terminals.remove(row.id); } catch {} }
    db?.close();
    store.db.close();
    rmSync(root, { recursive: true, force: true });
  }
});

for (const provider of ['codex', 'claude', 'gemini']) test(`new ${provider} archives without a transcript but refuses an untracked turn`, { skip: process.platform === 'win32' }, async () => {
  const root = realpathSync(mkdtempSync('/tmp/harbor-empty-archive-'));
  const store = openStore(root);
  const profile = join(root, 'profile'), fixture = join(root, 'fixture.cjs');
  mkdirSync(profile);
  writeFileSync(fixture, 'console.log("empty fixture"); process.stdin.resume();');
  const account = { id: 'fixture', provider };
  const terminals = createTerminals(store, root, {
    get: () => account, cliCommand: () => process.execPath, configPath: () => profile,
    args: () => [fixture], environment: () => ({ unset: [], values: {} }),
  });
  try {
    const { id } = terminals.create({ name:'New agent', provider, accountId:account.id, cwd:root });
    terminals.touch(id, '\x1b[I');
    assert.equal((await terminals.archive(id)).status, 'archived');
    const data = JSON.parse(gunzipSync(readFileSync(join(root, 'terminal-lifecycle', id, 'archive.json.gz'))));
    assert.equal(data.empty, true);
    assert.equal(data.checkpoint, null);
    assert.equal(data.context, null);
    assert.equal((await terminals.restoreArchive(id)).id, id);
    terminals.touch(id, 'work\r');
    const pid = terminals.list()[0].pid;
    await assert.rejects(() => terminals.archive(id), { status:409, message:/Không tìm thấy context/ });
    assert.equal(terminals.list()[0].pid, pid);
    assert.equal(terminals.listArchives().length, 0);
  } finally {
    for (const row of [...terminals.list(), ...terminals.listArchives()]) { try { terminals.remove(row.id); } catch {} }
    store.db.close();
    rmSync(root, { recursive: true, force: true });
  }
});
