import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, mkdirSync, existsSync, readFileSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { openStore } from '../server/infrastructure/store.js';
import { createTerminals } from '../server/modules/terminals/terminals.js';
import { hibernateAfter, removeAfter } from '../server/modules/terminals/terminal-lifecycle.js';
import { activityLaunch, activityRevision, readActivity, writeActivity, createSubmissionDetector } from '../server/modules/terminals/terminal-activity.js';

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

test('Codex submission tracking ignores pasted newlines across any packet boundary until Enter', () => {
  const paste = '\x1b[200~first\r\nTiếng Việt\nlast\x1b[201~';
  for (let split = 1; split < paste.length; split++) {
    const submitted = createSubmissionDetector();
    assert.equal(submitted(paste.slice(0, split)), false);
    assert.equal(submitted(paste.slice(split)), false);
    assert.equal(submitted('\r'), true);
    assert.equal(submitted('next draft'), false);
  }
  const submitted = createSubmissionDetector();
  for (const character of paste) assert.equal(submitted(character), false);
  assert.equal(submitted('\rnext\n'), true);
  assert.equal(submitted(paste + '\r'), true);
  assert.equal(submitted('\r' + paste), true);
  assert.equal(submitted('plain submission\n'), true);
});

test('idle activity revisions ignore status polling but retain busy, session and completed-turn changes', () => {
  const state = { busy: false, ready: true, hasConversation: true, sessionId: 'thread', completedTurns: [{ at: 1 }], updatedAt: 1 };
  const revision = activityRevision(state);
  assert.equal(activityRevision({ ...state, updatedAt: 999, usage: { windows: [{ remainingPercent: 20 }] } }), revision);
  for (const change of [{ busy: true }, { sessionId: 'other' }, { ready: false }, { completedTurns: [{ at: 2 }] }]) assert.notEqual(activityRevision({ ...state, ...change }), revision);
});
async function until(check) {
  for (let i = 0; i < 100; i++) { if (check()) return; await wait(30); }
  assert.fail('Timed out waiting for fixture terminal');
}
function fixture() {
  const directory = realpathSync(mkdtempSync('/tmp/tm-hibernate-')), store = openStore(directory);
  const worker = join(directory, 'worker.js');
  writeFileSync(worker, 'console.log("fixture-ready"); setInterval(() => {}, 1000);');
  const account = { id: 'fixture', provider: 'claude' };
  const accounts = { get: id => id === 'fixture' ? account : null, cliCommand: () => process.execPath, configPath: () => directory, args: () => [worker], environment: () => ({ unset: [], values: {} }) };
  let clock = Date.now();
  let terminals = createTerminals(store, directory, accounts, { now: () => clock });
  const tmux = args => execFileSync(terminals.tmux, [...terminals.baseArgs, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  const create = (provider = 'shell', kind = 'agent') => terminals.create({ name: 'hibernation fixture', provider, cwd: directory, ...(provider === 'shell' ? {} : { accountId: 'fixture' }) }, kind);
  const state = id => store.get('terminalLifecycle')[id];
  return { directory, store, account, tmux, create, state, get terminals() { return terminals; }, advance: ms => { clock += ms; },
    reload() { terminals = createTerminals(store, directory, accounts, { now: () => clock }); },
    close() { for (const row of terminals.list()) terminals.remove(row.id); store.db.close(); rmSync(directory, { recursive: true, force: true }); },
  };
}

test('real tmux hibernates without viewers, frees the pane process, restores cwd and deletes the entire idle session at 24h', async () => {
  const f = fixture();
  try {
    const session = f.create(), sub = join(f.directory, 'work'); mkdirSync(sub);
    f.tmux(['send-keys', '-t', session.id, `export HIBERNATION_MEMORY=lost; cd '${sub}'; echo saved-history-marker`, 'Enter']);
    await until(() => f.tmux(['capture-pane', '-p', '-t', session.id]).includes('saved-history-marker') && f.terminals.list()[0].path === sub);
    await wait(100);
    const pid = f.terminals.list()[0].pid;
    f.terminals.sweepIdle(); f.advance(hibernateAfter - 1);
    assert.deepEqual(f.terminals.sweepIdle(), []);
    f.advance(1); assert.deepEqual(f.terminals.sweepIdle(), [{ id: session.id, action: 'hibernate' }]);
    assert.equal(f.terminals.list()[0].status, 'hibernated');
    assert.equal(f.terminals.list()[0].attachable, false);
    await until(() => { try { process.kill(pid, 0); return false; } catch { return true; } });
    assert.match(f.terminals.history(session.id), /saved-history-marker/);
    f.reload(); assert.equal(f.terminals.list()[0].status, 'hibernated');
    assert.equal(f.terminals.resume(session.id).id, session.id);
    assert.equal(f.terminals.list()[0].createdAt, session.createdAt);
    await until(() => f.terminals.list()[0].path === sub);
    f.tmux(['send-keys', '-t', session.id, 'printf "memory-state:%s:end\\n" "$HIBERNATION_MEMORY"', 'Enter']);
    await until(() => f.tmux(['capture-pane', '-p', '-t', session.id]).includes('memory-state::end'));
    f.terminals.sweepIdle(); f.advance(hibernateAfter); f.terminals.sweepIdle();
    assert.equal(f.terminals.list()[0].status, 'hibernated');
    f.advance(removeAfter - hibernateAfter);
    assert.deepEqual(f.terminals.sweepIdle(), [{ id: session.id, action: 'remove' }]);
    assert.deepEqual(f.terminals.list(), []);
    assert.equal(existsSync(join(f.directory, 'terminal-lifecycle', session.id)), false);
    assert.equal(f.state(session.id), undefined);
  } finally { f.close(); }
});

test('manually pausing a native session releases its CLI and pane processes and resumes the exact conversation', async () => {
  const f = fixture();
  try {
    const pidFile = join(f.directory, 'cli-pid');
    writeFileSync(join(f.directory, 'worker.js'), `require('node:fs').writeFileSync(${JSON.stringify(pidFile)}, String(process.pid)); console.log('fixture-ready'); setInterval(() => {}, 1000);`);
    const session = f.create('claude');
    await until(() => existsSync(pidFile) && f.tmux(['capture-pane', '-p', '-t', session.id]).includes('fixture-ready'));
    const cliPid = Number(readFileSync(pidFile, 'utf8')), panePid = f.terminals.list()[0].pid;
    const conversation = '12345678-1234-4234-8234-123456789abc';
    writeActivity(f.state(session.id).activityFile, { sessionId: conversation, busy: false, ready: true, hasConversation: true });
    assert.equal(f.terminals.hibernate(session.id).status, 'hibernated');
    for (const pid of new Set([cliPid, panePid])) await until(() => { try { process.kill(pid, 0); return false; } catch { return true; } });
    assert.equal(f.terminals.list()[0].attachable, false);
    assert.match(f.terminals.history(session.id), /fixture-ready/);
    assert.throws(() => f.tmux(['has-session', '-t', session.id]));
    f.reload();
    assert.equal(f.terminals.resume(session.id).id, session.id);
    await until(() => Number(readFileSync(pidFile, 'utf8')) !== cliPid);
    const command = f.tmux(['display-message', '-p', '-t', session.id, '#{pane_start_command}']);
    assert.ok(command.includes('--resume') && command.includes(conversation));
    assert.equal(f.terminals.list()[0].createdAt, session.createdAt);
  } finally { f.close(); }
});

test('quiet shell jobs and detached output remain running; input refreshes the idle deadline', async () => {
  const f = fixture();
  try {
    const session = f.create();
    f.tmux(['send-keys', '-t', session.id, 'sleep 60 &', 'Enter']);
    await wait(200); f.terminals.sweepIdle(); f.advance(removeAfter + 1);
    assert.deepEqual(f.terminals.sweepIdle(), []);
    assert.equal(f.terminals.list()[0].status, 'running');
    f.tmux(['send-keys', '-t', session.id, 'kill %1; wait; echo idle-ready', 'Enter']);
    await until(() => f.tmux(['capture-pane', '-p', '-t', session.id]).includes('idle-ready'));
    await wait(150); f.terminals.sweepIdle();
    f.advance(hibernateAfter - 1); f.terminals.touch(session.id, 'a');
    f.advance(1); assert.deepEqual(f.terminals.sweepIdle(), []);
    // Detached pane output must refresh the deadline even with no websocket attached.
    await wait(1100); f.tmux(['send-keys', '-t', session.id, 'echo detached-output', 'Enter']);
    await wait(150); f.advance(hibernateAfter); assert.deepEqual(f.terminals.sweepIdle(), []);
  } finally { f.close(); }
});

test('native busy/unknown states are protected and a completed conversation resumes only its exact ID; Team is untouched', async () => {
  const f = fixture();
  try {
    const session = f.create('claude'), team = f.create('claude', 'team');
    await until(() => f.tmux(['capture-pane', '-p', '-t', session.id]).includes('fixture-ready'));
    const teamPid = f.terminals.list().find(row => row.id === team.id).pid;
    f.terminals.sweepIdle(); f.advance(removeAfter + 1);
    assert.deepEqual(f.terminals.sweepIdle(), []);
    const activityFile = f.state(session.id).activityFile;
    const conversation = '12345678-1234-4234-8234-123456789abc';
    writeActivity(activityFile, { sessionId: conversation, busy: true, hasConversation: true });
    f.terminals.sweepIdle(); f.advance(removeAfter + 1); assert.deepEqual(f.terminals.sweepIdle(), []);
    await wait(2); writeActivity(activityFile, { sessionId: conversation, busy: false, hasConversation: true });
    f.terminals.sweepIdle(); f.advance(hibernateAfter);
    assert.deepEqual(f.terminals.sweepIdle(), [{ id: session.id, action: 'hibernate' }]);
    assert.equal(f.terminals.list().find(row => row.id === team.id).pid, teamPid);
    assert.equal(f.state(team.id), undefined);
    f.account.connectionMode = 'api';
    assert.throws(() => f.terminals.resume(session.id), /Cấu hình hồ sơ đã thay đổi/);
    delete f.account.connectionMode;
    f.terminals.resume(session.id);
    await until(() => f.tmux(['capture-pane', '-p', '-t', session.id]).includes('fixture-ready'));
    const command = f.tmux(['display-message', '-p', '-t', session.id, '#{pane_start_command}']);
    assert.ok(command.includes('--resume') && command.includes(conversation));
    assert.ok(!command.includes('--last'));
    assert.throws(() => f.terminals.resume(team.id));
    assert.throws(() => f.terminals.hibernate(team.id), { status: 404 });
    assert.equal(f.terminals.list().find(row => row.id === team.id).pid, teamPid);
  } finally { f.close(); }
});

test('idle status heartbeats and identical terminal redraws do not postpone automatic hibernation', async () => {
  const f = fixture();
  try {
    writeFileSync(join(f.directory, 'worker.js'), 'console.log("fixture-ready"); setInterval(() => process.stdout.write("\\x1b[?25l\\x1b[?25h"), 80);');
    const session = f.create('claude');
    await until(() => f.tmux(['capture-pane', '-p', '-t', session.id]).includes('fixture-ready'));
    const file = f.state(session.id).activityFile;
    const idle = { sessionId: '12345678-1234-4234-8234-123456789abc', busy: false, ready: true, hasConversation: true };
    writeActivity(file, idle); f.terminals.sweepIdle();
    await wait(1100); f.advance(hibernateAfter);
    writeActivity(file, { ...idle, usage: { windows: [{ remainingPercent: 33 }] } });
    const sampled = await f.terminals.prepareIdle();
    writeActivity(file, { ...idle, usage: { windows: [{ remainingPercent: 32 }] } });
    assert.deepEqual(f.terminals.sweepIdle(sampled), [{ id: session.id, action: 'hibernate' }]);
    assert.equal(f.terminals.list()[0].status, 'hibernated');
  } finally { f.close(); }
});

test('real native output and busy transitions still postpone hibernation after an idle observation', async () => {
  const f = fixture();
  try {
    writeFileSync(join(f.directory, 'worker.js'), 'console.log("fixture-ready"); let n=0; setInterval(() => console.log("native-progress-" + ++n), 100);');
    const session = f.create('claude');
    await until(() => f.tmux(['capture-pane', '-p', '-t', session.id]).includes('fixture-ready'));
    const file = f.state(session.id).activityFile;
    const idle = { sessionId: '12345678-1234-4234-8234-123456789abc', busy: false, ready: true, hasConversation: true };
    writeActivity(file, idle); f.terminals.sweepIdle();
    await wait(250); f.advance(hibernateAfter);
    assert.deepEqual(f.terminals.sweepIdle(), []);
    const sampled = await f.terminals.prepareIdle();
    writeActivity(file, { ...idle, busy: true });
    f.advance(hibernateAfter); assert.deepEqual(f.terminals.sweepIdle(sampled), []);
    assert.equal(f.terminals.list()[0].status, 'running');
    assert.throws(() => f.terminals.hibernate(session.id), { status: 409 });
  } finally { f.close(); }
});

test('activity hooks ignore subagents, record no prompts, preserve notification configuration and exact session IDs', () => {
  const directory = mkdtempSync('/tmp/tm-hooks-');
  try {
    const config = 'notify = ["/usr/bin/true"]\n'; writeFileSync(join(directory, 'config.toml'), config);
    const launch = activityLaunch(join(directory, 'runtime'), 'codex', directory, false);
    assert.equal(readFileSync(join(directory, 'config.toml'), 'utf8'), config);
    assert.deepEqual(readActivity(launch.file + '.notify.json'), ['/usr/bin/true']);
    const hook = new URL('../server/modules/terminals/terminal-activity-hook.js', import.meta.url).pathname;
    const id = '12345678-1234-4234-8234-123456789abc';
    mkdirSync(join(directory, 'sessions'));
    writeFileSync(join(directory, 'sessions', `${id}.jsonl`), JSON.stringify({ type: 'session_meta', payload: { id, source: 'cli' } }) + '\n');
    const send = (provider, data) => execFileSync(process.execPath, [hook, provider, launch.file, ...(provider === 'codex' ? [JSON.stringify(data)] : [])], { input: JSON.stringify(data), encoding: 'utf8', env: { ...process.env, CODEX_HOME: directory } });
    send('claude', { hook_event_name: 'UserPromptSubmit', session_id: id, prompt: 'private test prompt' });
    assert.equal(readActivity(launch.file).busy, true);
    assert.equal(readActivity(launch.file).ready, true);
    send('claude', { hook_event_name: 'Stop', session_id: id, agent_id: 'child' });
    assert.equal(readActivity(launch.file).busy, true);
    send('codex', { type: 'agent-turn-complete', 'thread-id': id, 'last-assistant-message': 'First\nSecond\nThird\nNot in preview' });
    assert.equal(readActivity(launch.file).busy, false);
    assert.equal(readActivity(launch.file).sessionId, id);
    assert.equal(readActivity(launch.file).completedTurns.at(-1).response, 'First\nSecond\nThird...');
    send('claude', { hook_event_name: 'Stop', session_id: id, last_assistant_message: 'Claude reply' });
    assert.equal(readActivity(launch.file).completedTurns.at(-1).response, 'Claude reply');
    const count = readActivity(launch.file).completedTurns.length;
    send('claude', { hook_event_name: 'Stop', session_id: id, agent_id: 'child', last_assistant_message: 'Subagent output' });
    assert.equal(readActivity(launch.file).completedTurns.length, count);
    assert.ok(!readFileSync(launch.file, 'utf8').includes('Not in preview'));
    assert.ok(!readFileSync(launch.file, 'utf8').includes('private test prompt'));
    const api = activityLaunch(join(directory, 'api'), 'claude', directory, true, readActivity(launch.file));
    assert.equal(api.env.HARBOR_API_SESSION_ID, id);
    assert.equal(readActivity(api.file).busy, false);
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

test('Codex completions from subagents and threads without transcripts leave the foreground terminal busy', t => {
  const profile = mkdtempSync('/tmp/tm-codex-subagent-hooks-');
  t.after(() => rmSync(profile, { recursive: true, force: true }));
  const { file } = activityLaunch(join(profile, 'runtime'), 'codex', profile, false);
  const transcriptDir = join(profile, 'sessions', '2026', '12', '20');
  mkdirSync(transcriptDir, { recursive: true });
  const root = '12345678-1234-4234-8234-123456789abc', child = '22345678-1234-4234-8234-123456789abc', other = '32345678-1234-4234-8234-123456789abc', unknown = '42345678-1234-4234-8234-123456789abc';
  const modernChild = '52345678-1234-4234-8234-123456789abc';
  const subagent = { subagent: { thread_spawn: { parent_thread_id: root } } };
  for (const payload of [
    { id: root, source: 'cli', thread_source: 'user' },
    { id: child, source: subagent },
    { id: modernChild, source: 'cli', thread_source: subagent },
    { id: other, source: 'cli' },
  ]) {
    writeFileSync(join(transcriptDir, `rollout-2026-12-20T13-44-47-${payload.id}.jsonl`), JSON.stringify({ type: 'session_meta', payload }) + '\n');
  }
  const hook = new URL('../server/modules/terminals/terminal-activity-hook.js', import.meta.url);
  const notify = id => execFileSync(process.execPath, [hook.pathname, 'codex', file, JSON.stringify({ type: 'agent-turn-complete', 'thread-id': id })], { env: { ...process.env, CODEX_HOME: profile } });
  writeActivity(file, { ...readActivity(file), busy: true, sessionId: child });
  const pending = readActivity(file);
  notify(child);
  assert.deepEqual(readActivity(file), pending, 'an old activity file may already have saved a child thread');
  notify(unknown);
  assert.deepEqual(readActivity(file), pending, 'a completion without a transcript cannot clear busy on the first turn');
  notify(root);
  const finished = readActivity(file);
  assert.equal(finished.busy, false);
  assert.equal(finished.sessionId, root);
  assert.equal(finished.completedTurns.length, 1);
  writeActivity(file, { ...finished, busy: true });
  const working = readActivity(file);
  notify(child);
  notify(modernChild);
  notify(unknown);
  assert.deepEqual(readActivity(file), working);
  notify(other);
  assert.equal(readActivity(file).sessionId, other, 'the user can still switch to another foreground thread');
  assert.equal(readActivity(file).busy, false);
});

test('Antigravity terminals wait for positive conversation activity before hibernating', () => {
  const directory = mkdtempSync('/tmp/tm-agy-hooks-');
  try {
    const launch = activityLaunch(join(directory, 'runtime'), 'gemini', directory, false);
    assert.equal(launch.args[0], '--settings');
    const settings = JSON.parse(readFileSync(launch.args[1], 'utf8'));
    assert.equal(settings.queuedMessages, 'queue');
    assert.ok(settings.statusLine.command.includes('terminal-statusline.js'));
    assert.equal(readActivity(launch.file).sessionId, null);
    assert.equal(readActivity(launch.file).busy, null);
  } finally { rmSync(directory, { recursive: true, force: true }); }
});
