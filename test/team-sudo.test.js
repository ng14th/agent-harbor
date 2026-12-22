import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter, once } from 'node:events';
import { execFile, fork } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtempSync, readFileSync, readdirSync, writeFileSync, rmSync, existsSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { createSudoSession, verifySudoPassword } from '../server/modules/teams/team-sudo.js';
import { executionAccess } from '../server/modules/teams/team-access.js';
import { createConnection } from 'node:net';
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

test('session sudo belongs to the leader while ordinary worker access remains independently configured', () => {
  for (const accessMode of ['default', 'ask-leader', 'full-access']) {
    const member = { id: 'worker', accessMode };
    assert.equal(executionAccess(member, { fullServerAccess: true, leaderId: 'leader' }, false), accessMode === 'full-access' ? 'full-access' : 'ask-leader');
    assert.equal(executionAccess(member, { fullServerAccess: true, leaderId: 'leader' }, true), accessMode === 'full-access' ? 'full-access' : 'default');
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

// Real kernel-peer binding with dummy password only. The sibling Worker is
// deliberately given the test token to prove that possession alone is denied.
test('team sudo broker accepts only a bound Leader descendant, not the Worker or unbound token', { skip: process.platform === 'win32', timeout: 15000 }, async () => {
  const root = mkdtempSync('/tmp/team-sudo-peer-'), fakeSudo = join(root, 'sudo'), script = join(root,'worker.cjs');
  writeFileSync(fakeSudo, '#!/bin/sh\n[ "$1" = "-A" ] && [ "$2" = "-k" ] || exit 9\nexec "$SUDO_ASKPASS"\n', { mode: 0o700 });
  writeFileSync(script, `
    const {execFile}=require('node:child_process'),net=require('node:net');
    process.on('message', request=>{
      if(request.bind){
        const s=net.connect(process.env.HARBOR_SUDO_SOCKET);let text='';
        s.on('connect',()=>s.write(JSON.stringify({token:process.env.HARBOR_SUDO_TOKEN,action:'bind_leader',pid:process.pid})+'\\n'));
        s.on('data',b=>text+=b);s.on('error',()=>{});s.on('close',()=>process.send({bind:text.includes('"ok":true')}));
      } else execFile(process.env.HARBOR_SUDO_WRAPPER,['fixture-only'],(err,stdout)=>process.send({allowed:!err&&stdout==='fixture-password\\n'}));
    }); process.send({ready:true});
  `);
  const grant=await createSudoSession('fixture-password',{uid:1000,verify:async()=>true,isActive:()=>true,sudoCommand:fakeSudo,teamRunnerPid:()=>process.pid,peerBinary:process.env.HARBOR_PEER_TEST_BINARY});
  const env={...process.env,...grant.environment};
  const leader=fork(script,[],{env,execArgv:[],stdio:['ignore','ignore','inherit','ipc']}),worker=fork(script,[],{env,execArgv:[],stdio:['ignore','ignore','inherit','ipc']});
  const next=child=>new Promise((resolve,reject)=>{const timer=setTimeout(()=>{cleanup();reject(new Error('Fixture child timeout'));},3500);const cleanup=()=>{clearTimeout(timer);child.off('message',message);child.off('exit',exit);};const message=value=>{cleanup();resolve(value);};const exit=code=>{cleanup();reject(new Error('Fixture child exited: '+code));};child.once('message',message);child.once('exit',exit);});
  const call=async (child, message)=>{const answer=next(child);child.send(message);return answer;};
  const bind=pid=>new Promise(resolve=>{
    const socket=createConnection(env.HARBOR_SUDO_SOCKET);let text='';
    socket.on('connect',()=>socket.write(JSON.stringify({token:env.HARBOR_SUDO_TOKEN,action:'bind_leader',pid})+'\n'));
    socket.on('data',chunk=>text+=chunk);socket.on('error',()=>{});socket.on('close',()=>resolve(text.includes('"ok":true')));
  });
  try {
    await Promise.all([next(leader),next(worker)]);
    assert.equal((await call(worker,{run:true})).allowed,false,'unbound token must fail');
    assert.equal(await bind(leader.pid),true,'kernel verifies the actual runner');
    assert.equal((await call(worker,{bind:true})).bind,false,'worker cannot impersonate runner');
    assert.equal((await call(worker,{run:true})).allowed,false,'worker cannot use copied token');
    assert.equal((await call(leader,{run:true})).allowed,true,'actual Leader descendant may authenticate');
    await assert.rejects(run(env.SUDO_ASKPASS,[],{env}),'runner itself is not Leader child');
    grant.close();
    assert.equal((await call(leader,{run:true})).allowed,false,'revocation applies to Leader');
  } finally {leader.kill();worker.kill();grant.close();rmSync(root,{recursive:true,force:true});}
});
