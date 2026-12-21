import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { openStore } from '../server/infrastructure/store.js';
import { createTerminals } from '../server/modules/terminals/terminals.js';
import { sessionOutputInstruction } from '../server/modules/workspace/session-output.js';
import { writeActivity } from '../server/modules/terminals/terminal-activity.js';
import { createSudoSession } from '../server/modules/teams/team-sudo.js';
import { terminalSudoBridge, writeTerminalSudoGrant } from '../server/modules/terminals/terminal-sudo.js';
import { execFile } from 'node:child_process';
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
      assert.equal(calls.at(-2).at(-1), '\x1b[200~' + prompt + '\n\n' + sessionOutputInstruction(join(realpathSync(path), 'session-media', 'tm-prompt', 'output')) + '\x1b[201~');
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
