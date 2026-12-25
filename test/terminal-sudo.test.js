import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, rmSync, existsSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { openStore } from '../server/infrastructure/store.js';
import { createTerminals, providers } from '../server/modules/terminals/terminals.js';
import { writeActivity } from '../server/modules/terminals/terminal-activity.js';
import { createSudoSession } from '../server/modules/teams/team-sudo.js';
import { terminalSudoBridge, writeTerminalSudoGrant } from '../server/modules/terminals/terminal-sudo.js';
import { execFile, execFileSync } from 'node:child_process';
import { promisify } from 'node:util';

test('sudo-enabled terminal prompts preserve user text without adding a repeated notice', async () => {
  const path = mkdtempSync('/tmp/harbor-sudo-prompt-'), store = openStore(path), priorPath = process.env.PATH;
  const trace = join(path, 'input.jsonl');
  writeFileSync(join(path, 'tmux'), `#!${process.execPath}\nrequire('node:fs').appendFileSync(${JSON.stringify(trace)}, JSON.stringify(process.argv.slice(2)) + '\\n');\n`, { mode: 0o700 });
  process.env.PATH = path + ':' + priorPath;
  store.set('terminalLifecycle', { 'tm-prompt': { fullServerAccess: true, phase: 'running' } });
  const terminals = createTerminals(store, path, { get: () => ({ connectionMode: 'cli' }) });
  try {
    for (const provider of ['codex', 'claude', 'gemini']) for (const steer of [false, true]) {
      const prompt = `Yêu cầu ${provider}\nGiữ nguyên nội dung.`;
      await terminals.submitPrompt({ id: 'tm-prompt', provider, accountId: 'account' }, prompt, steer);
      const calls = readFileSync(trace, 'utf8').trim().split('\n').map(JSON.parse);
      assert.equal(calls.at(-2).at(-1), '\x1b[200~' + prompt + '\x1b[201~');
      assert.equal(calls.at(-1).at(-1), !steer || provider === 'codex' ? '\r' : provider === 'claude' ? '\x18\x13' : '\x1bm');
      assert.equal(store.get('terminalLifecycle')['tm-prompt'].fullServerAccess, true);
    }
  } finally { process.env.PATH = priorPath; store.db.close(); rmSync(path, { recursive: true, force: true }); }
});

test('the terminal wrapper reaches the authenticated askpass broker without persisting its password', async () => {
  const path = mkdtempSync('/tmp/harbor-terminal-broker-'), fakeSudo = join(path, 'fake-sudo');
  writeFileSync(fakeSudo, '#!/bin/sh\n[ "$1" = "-A" ] && [ "$2" = "-k" ] || exit 9\nexec "$SUDO_ASKPASS"\n', { mode: 0o700 });
  const grant = await createSudoSession('fixture-only-password', { verify: async () => true, uid: 1000, sudoCommand: fakeSudo });
  const env = { ...process.env, ...terminalSudoBridge(path, process.env.PATH) }, run = promisify(execFile);
  try {
    writeTerminalSudoGrant(path, grant.environment);
    assert.ok(!readFileSync(join(path, 'sudo-grant.json'), 'utf8').includes('fixture-only-password'));
    assert.equal((await run(env.HARBOR_SUDO_WRAPPER, ['/usr/bin/true'], { env })).stdout, 'fixture-only-password\n');
    assert.equal((await run(env.SUDO_ASKPASS, [], { env })).stdout, 'fixture-only-password\n');
    grant.close();
    await assert.rejects(run(env.HARBOR_SUDO_WRAPPER, ['/usr/bin/true'], { env }));
  } finally { grant.close(); rmSync(path, { recursive: true, force: true }); }
});

test('an older terminal acquires the sudo bridge only while idle and resumes its exact conversation', async () => {
  const path = mkdtempSync('/tmp/harbor-terminal-sudo-legacy-'), store = openStore(path), script = join(path, 'cli.cjs'), trace = join(path, 'args.json');
  writeFileSync(script, `require('node:fs').writeFileSync(${JSON.stringify(trace)},JSON.stringify(process.argv.slice(2)));console.log('Legacy fixture ready');setInterval(()=>{},1000);`);
  const accounts = { get: () => ({ id: 'account', provider: 'claude' }), configPath: () => path, cliCommand: () => process.execPath, args: () => [script], environment: () => ({ unset: [], values: {} }) };
  let terminals = createTerminals(store, path, accounts);
  const until = async predicate => { for (let n = 0; n < 100; n++) { if (predicate()) return; await delay(25); } assert.fail('Legacy fixture did not start'); };
  try {
    const session = terminals.create({ name: 'Legacy', provider: 'claude', accountId: 'account', cwd: path });
    await until(() => { try { return JSON.parse(readFileSync(trace)).includes('--settings'); } catch { return false; } });
    const saved = store.get('terminalLifecycle'); saved[session.id].sudoBridge = false; store.set('terminalLifecycle', saved);
    terminals = createTerminals(store, path, accounts);
    const file = saved[session.id].activityFile, pid = terminals.list()[0].pid;
    writeActivity(file, { busy: true, hasConversation: true, sessionId: '11111111-2222-4333-8444-555555555555' });
    assert.throws(() => terminals.ensureSudoBridge(session.id), { status: 409 });
    assert.equal(terminals.list()[0].pid, pid);
    writeActivity(file, { busy: false, hasConversation: false });
    assert.throws(() => terminals.ensureSudoBridge(session.id), { status: 409 });
    const conversation = '11111111-2222-4333-8444-555555555555';
    writeActivity(file, { busy: false, hasConversation: true, sessionId: conversation });
    terminals.ensureSudoBridge(session.id);
    await until(() => readFileSync(trace, 'utf8').includes(conversation));
    const args = JSON.parse(readFileSync(trace));
    assert.equal(args[args.indexOf('--resume') + 1], conversation);
    assert.equal(terminals.configuration(session.id).sudoBridge, true);
    assert.match(terminals.history(session.id), /Legacy fixture ready/);
  } finally { for (const session of terminals.list()) terminals.remove(session.id); store.db.close(); rmSync(path, { recursive: true, force: true }); }
});

test('server-managed native Terminal access updates hot grants without restarting and applies launch flags only on reopen', async () => {
  const path = realpathSync(mkdtempSync('/tmp/harbor-global-cli-')), store = openStore(path), worker = join(path, 'cli.cjs'), trace = join(path, 'args.json'), wrapper = join(path, 'fake-sudo');
  const account = { id: 'account', provider: 'claude', connectionMode: 'cli' };
  writeFileSync(worker, `require('node:fs').writeFileSync(${JSON.stringify(trace)},JSON.stringify(process.argv.slice(2)));console.log('Fixture global CLI ready');setInterval(()=>{},1000);`);
  writeFileSync(wrapper, '#!/bin/sh\nprintf "SERVER_SCOPE:%s\\n" "$1"\n', { mode: 0o700 });
  const environment = { HARBOR_SUDO_WRAPPER: wrapper, HARBOR_SUDO_TOKEN: 'fixture-revocable-token' };
  const accounts = { get: () => account, configPath: () => path, cliCommand: () => process.execPath, args: () => [worker], environment: () => ({ unset: [], values: {} }) };
  const terminals = createTerminals(store, path, accounts);
  const until = async predicate => { for (let n = 0; n < 100; n++) { try { if (predicate()) return; } catch {} await delay(25); } assert.fail('Fixture timeout'); };
  const conversation = '11111111-2222-4333-8444-555555555555';
  try {
    const row = terminals.create({ name: 'Managed terminal', provider: 'claude', accountId: 'account', cwd: path, fullServerAccess: true, serverAccess: false });
    const grantFile = join(path, 'terminal-lifecycle', row.id, 'sudo-grant.json');
    await until(() => JSON.parse(readFileSync(trace)).includes('--settings'));
    assert.ok(!JSON.parse(readFileSync(trace)).includes('--dangerously-skip-permissions'));
    assert.equal(terminals.serverAccess(row.id).enabled, false);
    assert.equal(terminals.serverAccess(row.id).pending, false);
    const pid = terminals.list().find(item => item.id === row.id).pid;
    assert.throws(() => terminals.applyServerAccess(row.id, true), /xác thực/);
    assert.equal(terminals.serverAccess(row.id).enabled, false);
    const hot = terminals.applyServerAccess(row.id, true, environment);
    assert.equal(hot.enabled, true); assert.equal(hot.bridge, true); assert.equal(hot.grantConfigured, true); assert.equal(hot.pending, true);
    assert.equal(terminals.list().find(item => item.id === row.id).pid, pid);
    assert.equal(JSON.parse(readFileSync(grantFile)).HARBOR_SUDO_TOKEN, environment.HARBOR_SUDO_TOKEN);
    writeActivity(store.get('terminalLifecycle')[row.id].activityFile, { busy: false, ready: true, hasConversation: true, sessionId: conversation });
    assert.equal(terminals.hibernate(row.id).status, 'hibernated');
    assert.equal(existsSync(grantFile), false);
    assert.throws(() => terminals.resume(row.id, { serverAccess: true }), /xác thực/);
    assert.equal(terminals.resume(row.id, { serverAccess: true, sudoEnvironment: environment }).id, row.id);
    await until(() => readFileSync(trace, 'utf8').includes(conversation));
    const args = JSON.parse(readFileSync(trace));
    assert.ok(args.includes('--dangerously-skip-permissions')); assert.equal(args[args.indexOf('--resume') + 1], conversation);
    assert.equal(terminals.serverAccess(row.id).pending, false);
    const resumedPid = terminals.list().find(item => item.id === row.id).pid;
    assert.equal(terminals.applyServerAccess(row.id, false).pending, true);
    assert.equal(existsSync(grantFile), false); assert.equal(terminals.list().find(item => item.id === row.id).pid, resumedPid);
    writeActivity(store.get('terminalLifecycle')[row.id].activityFile, { busy: false, ready: true, hasConversation: true, sessionId: conversation });
    terminals.hibernate(row.id);
    terminals.resume(row.id, { serverAccess: false });
    await until(() => JSON.parse(readFileSync(trace)).includes('--resume') && !JSON.parse(readFileSync(trace)).includes('--dangerously-skip-permissions'));
    assert.equal(terminals.serverAccess(row.id).pending, false);
    account.connectionMode = 'api';
    assert.throws(() => terminals.create({ name: 'API terminal', provider: 'claude', accountId: 'account', cwd: path, serverAccess: true }), { code: 'SUDO_UNSUPPORTED' });
    assert.equal(terminals.serverAccess(row.id).supported, false);
    account.connectionMode = 'cli';
  } finally { for (const row of terminals.list()) terminals.remove(row.id); store.db.close(); rmSync(path, { recursive: true, force: true }); }
});

test('legacy running Shell is not interrupted by server access; reopen installs its sudo bridge and grant', async () => {
  const path = realpathSync(mkdtempSync('/tmp/harbor-global-shell-')), store = openStore(path), wrapper = join(path, 'fake-sudo');
  writeFileSync(wrapper, '#!/bin/sh\nprintf "SERVER_SCOPE:%s\\n" "$1"\n', { mode: 0o700 });
  const environment = { HARBOR_SUDO_WRAPPER: wrapper };
  const terminals = createTerminals(store, path, { get: () => null });
  const tmux = args => execFileSync(terminals.tmux, [...terminals.baseArgs, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  const capture = id => tmux(['capture-pane', '-p', '-J', '-t', id]);
  const until = async predicate => { for (let n = 0; n < 100; n++) { try { if (predicate()) return; } catch {} await delay(25); } assert.fail('Fixture timeout'); };
  try {
    const row = terminals.create({ name: 'Legacy Shell', provider: 'shell', cwd: path });
    const pid = terminals.list().find(item => item.id === row.id).pid;
    assert.equal(terminals.serverAccess(row.id).bridge, false);
    const pending = terminals.applyServerAccess(row.id, true);
    assert.equal(pending.enabled, true); assert.equal(pending.pending, true); assert.equal(pending.grantConfigured, false);
    assert.equal(terminals.list().find(item => item.id === row.id).pid, pid);
    tmux(['send-keys', '-t', row.id, 'echo LEGACY_READY', 'Enter']);
    await until(() => capture(row.id).includes('LEGACY_READY'));
    await delay(150);
    terminals.hibernate(row.id);
    const grantFile = join(path, 'terminal-lifecycle', row.id, 'sudo-grant.json');
    terminals.resume(row.id, { serverAccess: true, sudoEnvironment: environment });
    assert.equal(terminals.serverAccess(row.id).pending, false); assert.equal(existsSync(grantFile), true);
    tmux(['send-keys', '-t', row.id, '"$HARBOR_SUDO_WRAPPER" fixture-shell', 'Enter']);
    await until(() => capture(row.id).includes('SERVER_SCOPE:fixture-shell'));
    tmux(['send-keys', '-t', row.id, 'printf "SUDO_LOOKUP:%s\\n" "$(command -v sudo)"', 'Enter']);
    await until(() => capture(row.id).split('\n').some(line => line.startsWith('SUDO_LOOKUP:')));
    const lookup = capture(row.id).split('\n').find(line => line.startsWith('SUDO_LOOKUP:'));
    assert.ok(lookup?.includes('sudo-bin/sudo'), lookup);
    assert.equal(terminals.applyServerAccess(row.id, false).pending, false); assert.equal(existsSync(grantFile), false);
  } finally { for (const row of terminals.list()) terminals.remove(row.id); store.db.close(); rmSync(path, { recursive: true, force: true }); }
});

test('managed Bash Shell preserves login mode and intercepts ordinary sudo through the revocable bridge', async t => {
  if (!existsSync('/bin/bash')) { t.skip('Bash unavailable'); return; }
  const path = realpathSync(mkdtempSync('/tmp/harbor-global-bash-')), store = openStore(path), wrapper = join(path, 'fake-sudo'), originalShell = providers.shell.command;
  providers.shell.command = '/bin/bash';
  writeFileSync(wrapper, '#!/bin/sh\nprintf "BASH_SCOPE:%s\\n" "$1"\n', { mode: 0o700 });
  const terminals = createTerminals(store, path, { get: () => null });
  const tmux = args => execFileSync(terminals.tmux, [...terminals.baseArgs, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  const until = async predicate => { for (let n = 0; n < 100; n++) { try { if (predicate()) return; } catch {} await delay(25); } assert.fail('Fixture timeout'); };
  try {
    const row = terminals.create({ name: 'Managed Bash', provider: 'shell', cwd: path, serverAccess: false });
    assert.equal(terminals.serverAccess(row.id).bridge, true);
    assert.equal(terminals.applyServerAccess(row.id, true, { HARBOR_SUDO_WRAPPER: wrapper }).pending, false);
    // Do not run system sudo if wrapper import is missing.
    tmux(['send-keys', '-t', row.id, 'if shopt -q login_shell && [ "$(type -t sudo)" = function ]; then sudo fixture-bash; else echo NO_MANAGED_WRAPPER; fi', 'Enter']);
    await until(() => tmux(['capture-pane', '-p', '-J', '-t', row.id]).split('\n').some(line => line === 'BASH_SCOPE:fixture-bash' || line === 'NO_MANAGED_WRAPPER'));
    assert.match(tmux(['capture-pane', '-p', '-J', '-t', row.id]), /^BASH_SCOPE:fixture-bash$/m);
  } finally { providers.shell.command = originalShell; for (const row of terminals.list()) terminals.remove(row.id); store.db.close(); rmSync(path, { recursive: true, force: true }); }
});

// The attacker gets the exact revocable token/socket (same UID can read
// capability files). Only descendants of the actual managed pane may use it.
test('central Terminal broker checks native peer ancestry and denies copied credentials from another process', { skip: process.platform === 'win32', timeout: 15000 }, async () => {
  const path = realpathSync(mkdtempSync('/tmp/harbor-bound-terminal-')), store = openStore(path), fakeSudo = join(path, 'fake-sudo');
  writeFileSync(fakeSudo, '#!/bin/sh\n[ "$1" = "-A" ] && [ "$2" = "-k" ] || exit 9\n[ "$("$SUDO_ASKPASS")" = fixture-only-secret ] || exit 1\nprintf "BOUND_TERMINAL_OK\\n"\n', { mode: 0o700 });
  const terminals = createTerminals(store, path, { get: () => null }), tmux = args => execFileSync(terminals.tmux, [...terminals.baseArgs, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  const until = async predicate => { for (let n = 0; n < 160; n++) { try { if (predicate()) return; } catch {} await delay(25); } assert.fail('Fixture timeout'); };
  let grant, bound = true;
  try {
    const row = terminals.create({ name: 'Peer-bound Shell', provider: 'shell', cwd: path, serverAccess: false });
    grant = await createSudoSession('fixture-only-secret', { uid: 1000, verify: async value => value === 'fixture-only-secret', isActive: () => true,
      terminalPid: () => bound ? terminals.list().find(item => item.id === row.id && item.status === 'running')?.pid : null,
      sudoCommand: fakeSudo, peerBinary: process.env.HARBOR_PEER_TEST_BINARY });
    terminals.applyServerAccess(row.id, true, grant.environment);
    const copied = { ...process.env, ...grant.environment };
    await assert.rejects(promisify(execFile)(grant.environment.SUDO_ASKPASS, [], { env: copied }), 'Outside process must not authenticate with copied token');
    tmux(['send-keys', '-t', row.id, '"$HARBOR_SUDO_WRAPPER" fixture || echo BOUND_TERMINAL_DENIED', 'Enter']);
    await until(() => tmux(['capture-pane', '-p', '-J', '-t', row.id]).split('\n').some(line => line === 'BOUND_TERMINAL_OK' || line === 'BOUND_TERMINAL_DENIED'));
    const captured = tmux(['capture-pane', '-p', '-J', '-t', row.id]);
    assert.match(captured, /^BOUND_TERMINAL_OK$/m); assert.doesNotMatch(captured, /fixture-only-secret/);
    bound = false;
    tmux(['send-keys', '-t', row.id, '"$HARBOR_SUDO_WRAPPER" fixture || echo UNBOUND_TERMINAL_DENIED', 'Enter']);
    await until(() => tmux(['capture-pane', '-p', '-J', '-t', row.id]).split('\n').some(line => line === 'UNBOUND_TERMINAL_DENIED'));
    bound = true;
    grant.close();
    await assert.rejects(promisify(execFile)(grant.environment.SUDO_ASKPASS, [], { env: copied }), 'Closed broker must reject every peer');
    terminals.applyServerAccess(row.id, false);
  } finally { grant?.close(); for (const row of terminals.list()) terminals.remove(row.id); store.db.close(); rmSync(path, { recursive: true, force: true }); }
});
