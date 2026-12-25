import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { createServer } from 'node:net';
import { request as httpRequest } from 'node:http';
import { setTimeout as delay } from 'node:timers/promises';
import { createMonitor } from '../server/index.js';
import { writeActivity } from '../server/modules/terminals/terminal-activity.js';
import { hibernateAfter } from '../server/modules/terminals/terminal-lifecycle.js';

test('server sudo is authenticated once per host, grants separately to CLI and Shell and renews on password-free reopen', async () => {
  const path = mkdtempSync('/tmp/harbor-terminal-sudo-api-'), bin = join(path, 'bin'), priorPath = process.env.PATH;
  mkdirSync(bin);
  const trace = join(path, 'launches.jsonl');
  writeFileSync(join(bin, 'claude'), String.raw`#!${process.execPath}
const fs=require('node:fs'),child=require('node:child_process');
fs.appendFileSync(${JSON.stringify(trace)},JSON.stringify({args:process.argv.slice(2),wrapper:process.env.HARBOR_SUDO_WRAPPER})+'\n');
console.log('Fixture ready');require('node:readline').createInterface({input:process.stdin}).on('line',line=>{if(line==='CHECK_SUDO')try{console.log(child.execFileSync(process.env.HARBOR_SUDO_WRAPPER,['fixture-action'],{encoding:'utf8'}));}catch{console.log('SUDO_UNAVAILABLE');}});`, { mode: 0o700 });
  process.env.PATH = bin + ':' + priorPath;
  let monitor, base, cookie = '', clock = Date.now(), closes = 0, grants = 0, verifications = 0;
  const grantCallbacks = [];
  const sudoPassword = 'fixture-sudo-password';
  const reserve = createServer(); await new Promise(resolve => reserve.listen(0, '127.0.0.1', resolve));
  const port = reserve.address().port; await new Promise(resolve => reserve.close(resolve));
  const start = async (trustLoopbackHttpsProxy=false) => {
    monitor = await createMonitor({ port, dataDir: path, noVite: true, usageHome: path, terminalClock: () => clock, origin:'https://terminal.fixture.test', trustLoopbackHttpsProxy,
      verifyServerSudoPassword: async password => { verifications++; return password === sudoPassword; },
      createSudoSession: async (password, { isActive, terminalPid, verify }) => {
        assert.equal(password, sudoPassword);
        assert.equal(typeof terminalPid, 'function');
        assert.equal(await verify(password), true);
        grantCallbacks.push(terminalPid);
        const wrapper = join(path, 'grant-' + ++grants);
        writeFileSync(wrapper, '#!/bin/sh\nprintf "SUDO_GRANTED:%s\\n" "$1"\n', { mode: 0o700 });
        return { environment: { HARBOR_SUDO_WRAPPER: wrapper, HARBOR_SUDO_TOKEN: 'revocable-capability-' + grants }, close() { closes++; rmSync(wrapper, { force: true }); }, isActive };
      },
    });
    await new Promise(resolve => monitor.server.listen(port, '127.0.0.1', resolve)); base = `http://127.0.0.1:${port}`;
  };
  const request = async (route, method = 'GET', body, anonymous = false, headers={}) => {
    if(headers.Host) return new Promise((resolve,reject)=>{
      const payload=body===undefined?'':JSON.stringify(body);
      const req=httpRequest({hostname:'127.0.0.1',port,path:'/api'+route,method,headers:{Origin:base,Cookie:anonymous?'':cookie,'Content-Type':'application/json','Content-Length':Buffer.byteLength(payload),Connection:'close',...headers}},res=>{
        let response='';res.setEncoding('utf8');res.on('data',data=>response+=data);res.on('end',()=>resolve({status:res.statusCode,body:JSON.parse(response)}));
      });req.on('error',reject);req.end(payload);
    });
    const response = await fetch(base + '/api' + route, { method, headers: { Origin: base, Cookie: anonymous ? '' : cookie, 'Content-Type': 'application/json', Connection: 'close', ...headers }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    return { status: response.status, body: await response.json(), cookie: response.headers.get('set-cookie') };
  };
  const until = async predicate => { for (let n = 0; n < 100; n++) { if (predicate()) return; await delay(25); } assert.fail('Fixture timeout'); };
  try {
    await start();
    cookie = (await request('/setup', 'POST', { username: 'admin', password: 'test-only-admin-password' })).cookie.split(';')[0];
    const account = (await request('/accounts', 'POST', { provider: 'claude', name: 'Sudo fixture' })).body;
    const input = { name: 'Sudo terminal', provider: 'claude', accountId: account.id, cwd: path };
    const proxy = { Host: 'terminal.fixture.test', Origin: 'https://terminal.fixture.test', 'X-Forwarded-Proto': 'https', 'X-Forwarded-For': '198.51.100.3' };
    const policy = () => request('/server-access');
    const toggle = (enabled, password, anonymous = false, headers = {}) => request('/server-access', 'PUT', { enabled, ...(password === undefined ? {} : { sudoPassword: password }) }, anonymous, headers);
    const initial = (await policy()).body;
    assert.equal(initial.supported, true); assert.equal(initial.enabled, false); assert.equal(initial.requested, false);
    assert.equal((await request('/server-access', 'GET', undefined, true)).status, 401);
    assert.equal((await toggle(true, sudoPassword, true)).status, 401);
    // Legacy session routes cannot authorize privileges outside the host policy.
    assert.ok((await request('/sessions', 'POST', { ...input, fullServerAccess: true, sudoPassword })).status >= 400);
    assert.ok((await request('/sessions', 'POST', { ...input, fullServerAccess: true })).status >= 400);
    assert.equal(grants, 0); assert.equal(verifications, 0);
    assert.equal((await toggle(true, sudoPassword, false, { Origin: 'https://bad.test' })).status, 403);
    const blockedProxy = await toggle(true, sudoPassword, false, proxy);
    assert.equal(blockedProxy.status, 403); assert.equal(blockedProxy.body.code, 'SUDO_TRANSPORT_REQUIRED');
    assert.equal(verifications, 0);
    const invalid = await toggle(true, 'wrong'); assert.equal(invalid.status, 403); assert.equal(invalid.body.code, 'SUDO_PASSWORD_INVALID');
    assert.equal((await policy()).body.enabled, false); assert.equal(grants, 0);
    const enabled = await toggle(true, sudoPassword); assert.equal(enabled.status, 200, JSON.stringify(enabled.body));
    assert.equal(enabled.body.enabled, true); assert.equal(enabled.body.requested, true); assert.equal(enabled.body.needsAuthorization, false);
    assert.equal(verifications, 2);
    // Idempotent enable while authenticated does not validate or allocate another secret.
    assert.equal((await toggle(true)).status, 200); assert.equal(verifications, 2);

    const created = await request('/sessions', 'POST', input); assert.equal(created.status, 201, JSON.stringify(created.body));
    const id = created.body.id, endpoint = `/sessions/${id}/configuration`, grantFile = join(path, 'terminal-lifecycle', id, 'sudo-grant.json');
    let config = (await request(endpoint)).body;
    assert.equal(config.sudoAuthorized, true); assert.equal(config.fullServerAccess, true); assert.equal(config.sudoBridge, true);
    assert.equal(grants, 1); assert.equal(verifications, 2);
    assert.ok(existsSync(grantFile)); assert.ok(!readFileSync(grantFile, 'utf8').includes(sudoPassword));
    assert.ok(!JSON.stringify(monitor.store.get('terminalLifecycle')).includes(sudoPassword));
    assert.equal(monitor.store.get('server-full-access-requested'), true);
    assert.equal((await request(endpoint, 'GET', undefined, true)).status, 401);
    const tmux = args => execFileSync(monitor.terminals.tmux, [...monitor.terminals.baseArgs, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    await until(() => tmux(['capture-pane', '-p', '-t', id]).includes('Fixture ready'));
    tmux(['send-keys', '-t', id, 'CHECK_SUDO', 'Enter']);
    await until(() => tmux(['capture-pane', '-p', '-t', id]).includes('SUDO_GRANTED:fixture-action'));
    const pid = monitor.terminals.list().find(row => row.id === id).pid;
    assert.equal(grantCallbacks[0](), pid);
    const values = { enabled: false, settings: config.settings, revision: config.revision };
    const oldSecret = await request(endpoint, 'PUT', { ...values, sudoPassword });
    assert.equal(oldSecret.status, 409); assert.equal(oldSecret.body.code, 'SUDO_SERVER_AUTH_REQUIRED');
    assert.equal((await request(endpoint)).body.revision, config.revision);
    // Old clients cannot opt a single session out of host-level access.
    const edit = await request(endpoint, 'PUT', { ...values, fullServerAccess: false });
    assert.equal(edit.status, 200, JSON.stringify(edit.body)); assert.equal(edit.body.fullServerAccess, true); assert.equal(edit.body.sudoAuthorized, true);
    assert.equal(grants, 1); assert.equal(verifications, 2);

    const disabled = await toggle(false); assert.equal(disabled.status, 200);
    assert.equal(disabled.body.enabled, false); assert.equal(disabled.body.requested, false);
    assert.equal((await request(endpoint)).body.sudoAuthorized, false); assert.equal(existsSync(grantFile), false); assert.equal(closes, 1);
    assert.equal(monitor.terminals.list().find(row => row.id === id).pid, pid, 'Revoking grant must not terminate the active pane');
    assert.equal(monitor.terminals.serverAccess(id).pending, true, 'Native full-access flags remain until reopen');
    const revision = (await request(endpoint)).body.revision;
    assert.equal((await request(endpoint, 'PUT', { ...values, revision, fullServerAccess: true })).status, 409);

    const conversation = '11111111-2222-4333-8444-555555555555', resumeRoute = `/sessions/${id}/resume`;
    const hibernate = async () => {
      const file = monitor.store.get('terminalLifecycle')[id].activityFile;
      writeActivity(file, { busy: false, ready: true, hasConversation: true, sessionId: conversation });
      monitor.sweepTerminals(); clock += hibernateAfter; monitor.sweepTerminals();
      assert.equal(monitor.terminals.list().find(row => row.id === id).status, 'hibernated');
      assert.equal(existsSync(grantFile), false);
    };
    await hibernate();
    assert.equal((await request(resumeRoute, 'POST', {})).status, 200);
    assert.equal((await request(endpoint)).body.sudoAuthorized, false);
    assert.equal((await request(endpoint)).body.fullServerAccess, false);
    assert.equal(grants, 1);
    await until(() => {
      const args = JSON.parse(readFileSync(trace, 'utf8').trim().split('\n').at(-1)).args;
      return args.includes(conversation) && !args.includes('--dangerously-skip-permissions');
    });
    assert.equal((await toggle(true, sudoPassword)).status, 200);
    assert.equal(verifications, 3); assert.equal(grants, 2);
    assert.equal((await request(endpoint)).body.sudoAuthorized, true);
    assert.equal(monitor.terminals.serverAccess(id).pending, true);
    await hibernate();
    const oldGrants = grants, originalResume = monitor.terminals.resume;
    monitor.terminals.resume = () => { throw new Error('Fixture launch failure'); };
    const failed = await request(resumeRoute, 'POST', {}); assert.equal(failed.status, 400);
    assert.equal(existsSync(grantFile), false); assert.equal((await request(endpoint)).body.sudoAuthorized, false);
    monitor.terminals.resume = originalResume;
    assert.equal((await request(resumeRoute, 'POST', {})).status, 200);
    assert.equal(grants, oldGrants + 2); assert.equal(verifications, 3, 'Reopen needs a fresh broker but no password reauthentication');
    await until(() => {
      const args = JSON.parse(readFileSync(trace, 'utf8').trim().split('\n').at(-1)).args;
      return args.includes(conversation) && args.includes('--dangerously-skip-permissions');
    });
    assert.equal(monitor.terminals.serverAccess(id).pending, false);

    // New CLI/Shell sessions inherit the enabled host policy, even with an old
    // client supplying a false per-session flag. Each receives a separate grant.
    const another = await request('/sessions', 'POST', { ...input, name: 'Another CLI', fullServerAccess: false });
    assert.equal(another.status, 201, JSON.stringify(another.body));
    assert.equal((await request('/sessions/' + another.body.id + '/configuration')).body.fullServerAccess, true);
    const shell = await request('/sessions', 'POST', { name: 'Global Shell', provider: 'shell', cwd: path });
    assert.equal(shell.status, 201, JSON.stringify(shell.body));
    assert.equal(monitor.terminals.serverAccess(shell.body.id).grantConfigured, true);
    const shellGrantFile = join(path, 'terminal-lifecycle', shell.body.id, 'sudo-grant.json');
    assert.notEqual(JSON.parse(readFileSync(shellGrantFile)).HARBOR_SUDO_TOKEN, JSON.parse(readFileSync(grantFile)).HARBOR_SUDO_TOKEN);
    assert.equal(verifications, 3);
    await request('/sessions/' + another.body.id, 'DELETE');
    await request('/sessions/' + shell.body.id, 'DELETE');

    await hibernate();
    await monitor.close(); monitor = null; assert.equal(existsSync(grantFile), false);
    await start(true);
    const restarted = (await policy()).body;
    assert.equal(restarted.requested, true); assert.equal(restarted.enabled, false); assert.equal(restarted.needsAuthorization, true);
    const challenge = await request(resumeRoute, 'POST', {});
    assert.equal(challenge.status, 409); assert.equal(challenge.body.code, 'SUDO_SERVER_AUTH_REQUIRED');
    const oldResume = await request(resumeRoute, 'POST', { sudoPassword }, false, proxy);
    assert.equal(oldResume.status, 409); assert.equal(oldResume.body.code, 'SUDO_SERVER_AUTH_REQUIRED');
    const priorVerifications = verifications, priorGrants = grants;
    for (const headers of [{ ...proxy, 'X-Forwarded-Proto': 'https,http' }, { ...proxy, Forwarded: 'proto=https' }, { ...proxy, 'X-Forwarded-Proto': 'http' }]) {
      const rejected = await toggle(true, sudoPassword, false, headers);
      assert.equal(rejected.status, 403); assert.equal(rejected.body.code, 'SUDO_TRANSPORT_REQUIRED');
    }
    assert.equal(grants, priorGrants); assert.equal(verifications, priorVerifications);
    const renewed = await toggle(true, sudoPassword, false, proxy);
    assert.equal(renewed.status, 200, JSON.stringify(renewed.body)); assert.equal(renewed.body.needsAuthorization, false);
    assert.equal(verifications, priorVerifications + 1);
    assert.equal((await request(resumeRoute, 'POST', {}, false, proxy)).status, 200);
    assert.equal((await request(endpoint)).body.sudoAuthorized, true);
    assert.equal(grants, priorGrants + 1); assert.equal(verifications, priorVerifications + 1);
    assert.equal((await request(resumeRoute, 'POST', {})).status, 409);
    assert.ok(!JSON.stringify((await policy()).body).includes(sudoPassword));
    assert.ok(!JSON.stringify((await request(endpoint)).body).includes(sudoPassword));
    await request('/sessions/' + id, 'DELETE'); assert.equal(existsSync(grantFile), false);

  } finally {
    if (monitor) { for (const session of monitor.terminals.list()) monitor.terminals.remove(session.id); await monitor.close(); }
    process.env.PATH = priorPath; rmSync(path, { recursive: true, force: true });
  }
});
