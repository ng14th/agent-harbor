import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtempSync, readFileSync, readdirSync, writeFileSync, rmSync, existsSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { createSudoSession, verifySudoPassword } from '../server/modules/teams/team-sudo.js';
import { executionAccess } from '../server/modules/teams/team-access.js';
const run = promisify(execFile);

function verifier(valid) {
  let sudoCalls = 0;
  return { get sudoCalls() { return sudoCalls; }, options: {
    platform: 'darwin', uid: 1000,
    spawnPty(command, args, options) {
      assert.equal(command, '/usr/bin/dscl'); assert.ok(!args.includes('fixture-password'));
      assert.ok(!JSON.stringify(options).includes('fixture-password'));
      let exit;
      return {
        onData(cb) { queueMicrotask(() => cb('Password:')); },
        onExit(cb) { exit = cb; },
        write(value) { assert.equal(value, 'fixture-password\r'); queueMicrotask(() => exit({ exitCode: valid ? 0 : 1 })); },
        kill() {},
      };
    },
    spawnProcess(command, args) {
      sudoCalls++;
      assert.equal(command, '/usr/bin/sudo'); assert.deepEqual(args, ['-S', '-k', '-p', '', '--', '/usr/bin/true']);
      const child = new EventEmitter(), stdin = new EventEmitter(); child.stdin = stdin;
      stdin.end = value => { assert.equal(value, 'fixture-password\n'); queueMicrotask(() => child.emit('close', 0)); };
      return child;
    },
  } };
}

test('sudo verification checks the real macOS password before sudo, without putting it in arguments', async () => {
  const valid = verifier(true);
  assert.equal(await verifySudoPassword('fixture-password', valid.options), true); assert.equal(valid.sudoCalls, 1);
  const invalid = verifier(false);
  await assert.rejects(verifySudoPassword('fixture-password', invalid.options), /không đúng/); assert.equal(invalid.sudoCalls, 0);
  await assert.rejects(verifySudoPassword('bad\npassword', valid.options), /Nhập mật khẩu/);
});

test('session sudo uses authenticated askpass, does not persist passwords, and revokes on stop', async () => {
  const root = mkdtempSync('/tmp/sudo-fixture-'), fakeSudo = join(root, 'sudo');
  writeFileSync(fakeSudo, '#!/bin/sh\n[ "$1" = "-A" ] && [ "$2" = "-k" ] || exit 9\nexec "$SUDO_ASKPASS"\n', { mode: 0o700 });
  let active = true;
  const grant = await createSudoSession('fixture-password', { uid: 1000, verify: async value => value === 'fixture-password', isActive: () => active, sudoCommand: fakeSudo });
  const env = { ...process.env, ...grant.environment }, directory = dirname(grant.environment.SUDO_ASKPASS);
  try {
    assert.equal(statSync(directory).mode & 0o777, 0o700);
    for (const name of readdirSync(directory).filter(name => name !== 'auth.sock')) assert.ok(!readFileSync(join(directory, name), 'utf8').includes('fixture-password'));
    assert.ok(!JSON.stringify(grant.environment).includes('fixture-password'));
    assert.equal((await run(grant.environment.HARBOR_SUDO_WRAPPER, ['/usr/bin/id', '-u'], { env })).stdout, 'fixture-password\n');
    await assert.rejects(run(grant.environment.SUDO_ASKPASS, [], { env: { ...env, HARBOR_SUDO_TOKEN: 'wrong' } }));
    await assert.rejects(run(grant.environment.SUDO_ASKPASS, [], { env: { ...env, HARBOR_SUDO_TOKEN: 'ế'.repeat(64) } }));
    active = false;
    await assert.rejects(run(grant.environment.SUDO_ASKPASS, [], { env }));
    grant.close(); assert.equal(existsSync(directory), false);
  } finally { grant.close(); rmSync(root, { recursive: true, force: true }); }
});

test('session privileges belong to the leader while workers retain workspace access', () => {
  for (const accessMode of ['default', 'ask-leader', 'full-access']) {
    const member = { id: 'worker', accessMode };
    assert.equal(executionAccess(member, { fullServerAccess: true, leaderId: 'leader' }, false), 'ask-leader');
    assert.equal(executionAccess(member, { fullServerAccess: true, leaderId: 'leader' }, true), 'default');
    assert.equal(member.accessMode, accessMode);
    assert.equal(executionAccess({ id: 'leader', accessMode }, { fullServerAccess: true, leaderId: 'leader' }, true), 'full-access');
  }
});

for (const uid of [1000, 0]) test(`Linux verifies the executing account password through PAM and handles uid=${uid}`, async () => {
  const commands = [];
  const options = { platform: 'linux', uid, passwordHelper: '/fixture/unix_chkpwd', spawnPty() { throw new Error('Linux must not use macOS Directory Services'); }, spawnProcess(command, args) {
    commands.push(command); assert.ok(!args.includes('fixture-password'));
    const child = new EventEmitter(), stdin = new EventEmitter(); child.stdin = stdin;
    stdin.end = value => {
      if (command === '/fixture/unix_chkpwd') { assert.equal(args[1], 'nonull'); assert.equal(value, 'fixture-password\0'); }
      else { assert.equal(command, '/usr/bin/sudo'); assert.equal(value, 'fixture-password\n'); }
      queueMicrotask(() => child.emit('close', 0));
    };
    return child;
  } };
  assert.equal(await verifySudoPassword('fixture-password', options), true);
  assert.deepEqual(commands, uid === 0 ? ['/fixture/unix_chkpwd'] : ['/fixture/unix_chkpwd', '/usr/bin/sudo']);
  commands.length = 0;
  await assert.rejects(verifySudoPassword('fixture-password', { ...options, spawnProcess(command) {
    commands.push(command);
    const child = new EventEmitter(); child.stdin = new EventEmitter();
    child.stdin.end = () => queueMicrotask(() => child.emit('close', 1));
    return child;
  } }), /không đúng/);
  assert.deepEqual(commands, ['/fixture/unix_chkpwd']);
});

test('Linux does not silently grant access when the password verifier is unavailable', async () => {
  await assert.rejects(verifySudoPassword('fixture-password', { platform: 'linux', passwordHelper: null }), /Linux-PAM/);
});

test('a root execution account uses its existing privileges without storing a sudo password', async () => {
  const grant = await createSudoSession('fixture-password', { uid: 0, verify: async () => true });
  try {
    assert.deepEqual(Object.keys(grant.environment), ['HARBOR_SUDO_WRAPPER']);
    assert.equal((await run(grant.environment.HARBOR_SUDO_WRAPPER, [process.execPath, '-e', 'process.stdout.write("ROOT_WRAPPER_OK")'])).stdout, 'ROOT_WRAPPER_OK');
    assert.ok(!readFileSync(grant.environment.HARBOR_SUDO_WRAPPER, 'utf8').includes('fixture-password'));
  } finally { grant.close(); }
});
