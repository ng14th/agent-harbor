import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { createServer } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';
import { createMonitor } from '../server/index.js';
import { writeActivity } from '../server/modules/terminals/terminal-activity.js';
import { hibernateAfter } from '../server/modules/terminals/terminal-lifecycle.js';

test('native terminal sudo validates passwords, runs through its own broker, renews/revokes live and expires on pause/restart', async () => {
  const path = mkdtempSync('/tmp/harbor-terminal-sudo-api-'), bin = join(path, 'bin'), priorPath = process.env.PATH;
  mkdirSync(bin);
  const trace = join(path, 'launches.jsonl');
  writeFileSync(join(bin, 'claude'), String.raw`#!${process.execPath}
const fs=require('node:fs'),child=require('node:child_process');
fs.appendFileSync(${JSON.stringify(trace)},JSON.stringify({args:process.argv.slice(2),wrapper:process.env.HARBOR_SUDO_WRAPPER})+'\n');
console.log('Fixture ready');require('node:readline').createInterface({input:process.stdin}).on('line',line=>{if(line==='CHECK_SUDO')try{console.log(child.execFileSync(process.env.HARBOR_SUDO_WRAPPER,['fixture-action'],{encoding:'utf8'}));}catch{console.log('SUDO_UNAVAILABLE');}});`, { mode: 0o700 });
  process.env.PATH = bin + ':' + priorPath;
  let monitor, base, cookie = '', clock = Date.now(), closes = 0, grants = 0;
  const sudoPassword = 'fixture-sudo-password';
  const reserve = createServer(); await new Promise(resolve => reserve.listen(0, '127.0.0.1', resolve));
  const port = reserve.address().port; await new Promise(resolve => reserve.close(resolve));
  const start = async () => {
    monitor = await createMonitor({ port, dataDir: path, noVite: true, usageHome: path, terminalClock: () => clock,
      createSudoSession: async (password, { isActive }) => {
        if (password !== sudoPassword) throw new Error('Mật khẩu máy chủ không đúng.');
        const wrapper = join(path, 'grant-' + ++grants);
        writeFileSync(wrapper, '#!/bin/sh\nprintf "SUDO_GRANTED:%s\\n" "$1"\n', { mode: 0o700 });
        return { environment: { HARBOR_SUDO_WRAPPER: wrapper, HARBOR_SUDO_TOKEN: 'revocable-capability-' + grants }, close() { closes++; rmSync(wrapper, { force: true }); }, isActive };
      },
    });
    await new Promise(resolve => monitor.server.listen(port, '127.0.0.1', resolve)); base = `http://127.0.0.1:${port}`;
  };
  const request = async (route, method = 'GET', body, anonymous = false) => {
    const response = await fetch(base + '/api' + route, { method, headers: { Origin: base, Cookie: anonymous ? '' : cookie, 'Content-Type': 'application/json', Connection: 'close' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    return { status: response.status, body: await response.json(), cookie: response.headers.get('set-cookie') };
  };
  const until = async predicate => { for (let n = 0; n < 100; n++) { if (predicate()) return; await delay(25); } assert.fail('Fixture timeout'); };
  try {
    await start();
    cookie = (await request('/setup', 'POST', { username: 'admin', password: 'test-only-admin-password' })).cookie.split(';')[0];
    const account = (await request('/accounts', 'POST', { provider: 'claude', name: 'Sudo fixture' })).body;
    const input = { name: 'Sudo terminal', provider: 'claude', accountId: account.id, cwd: path, fullServerAccess: true, sudoPassword };
    const invalid = await request('/sessions', 'POST', { ...input, sudoPassword: 'wrong' }); assert.equal(invalid.status, 400);
    const created = await request('/sessions', 'POST', input); assert.equal(created.status, 201, JSON.stringify(created.body));
    const id = created.body.id, endpoint = `/sessions/${id}/configuration`, grantFile = join(path, 'terminal-lifecycle', id, 'sudo-grant.json');
    let config = (await request(endpoint)).body;
    assert.equal(config.sudoAuthorized, true); assert.equal(config.fullServerAccess, true); assert.equal(config.sudoBridge, true);
    assert.ok(existsSync(grantFile)); assert.ok(!readFileSync(grantFile, 'utf8').includes(sudoPassword));
    assert.ok(!JSON.stringify(monitor.store.get('terminalLifecycle')).includes(sudoPassword));
    assert.equal((await request(endpoint, 'GET', undefined, true)).status, 401);
    const tmux = args => execFileSync(monitor.terminals.tmux, [...monitor.terminals.baseArgs, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    await until(() => tmux(['capture-pane', '-p', '-t', id]).includes('Fixture ready'));
    tmux(['send-keys', '-t', id, 'CHECK_SUDO', 'Enter']);
    await until(() => tmux(['capture-pane', '-p', '-t', id]).includes('SUDO_GRANTED:fixture-action'));
    const pid = monitor.terminals.list().find(row => row.id === id).pid;
    const values = { enabled: false, settings: config.settings, fullServerAccess: true, revision: config.revision };
    assert.equal((await request(endpoint, 'PUT', { ...values, sudoPassword: 'wrong' })).status, 400);
    assert.equal((await request(endpoint)).body.revision, config.revision);
    const renewed = await request(endpoint, 'PUT', { ...values, sudoPassword }); assert.equal(renewed.status, 200); assert.equal(renewed.body.sudoAuthorized, true);
    assert.equal(monitor.terminals.list().find(row => row.id === id).pid, pid); assert.equal(closes, 1);
    assert.equal((await request(endpoint, 'PUT', values)).status, 409);
    const disabled = await request(endpoint, 'PUT', { ...values, revision: renewed.body.revision, fullServerAccess: false });
    assert.equal(disabled.status, 200); assert.equal(disabled.body.sudoAuthorized, false); assert.equal(existsSync(grantFile), false); assert.equal(closes, 2);
    const enabled = await request(endpoint, 'PUT', { ...values, revision: disabled.body.revision, sudoPassword }); assert.equal(enabled.status, 200);
    const activity = monitor.store.get('terminalLifecycle')[id].activityFile, conversation = '11111111-2222-4333-8444-555555555555';
    writeActivity(activity, { busy: false, hasConversation: true, sessionId: conversation });
    monitor.sweepTerminals(); clock += hibernateAfter; monitor.sweepTerminals();
    assert.equal(monitor.terminals.list().find(row => row.id === id).status, 'hibernated'); assert.equal(existsSync(grantFile), false);
    assert.equal((await request(`/sessions/${id}/resume`, 'POST', {})).status, 409);
    config = (await request(endpoint)).body; assert.equal(config.sudoAuthorized, false);
    const restored = await request(endpoint, 'PUT', { ...values, revision: config.revision, sudoPassword, mediaAttachments: [] }); assert.equal(restored.status, 200, JSON.stringify(restored.body));
    await until(() => readFileSync(trace, 'utf8').includes(conversation));
    await monitor.close(); monitor = null; assert.equal(existsSync(grantFile), false);
    await start(); config = (await request(endpoint)).body; assert.equal(config.fullServerAccess, true); assert.equal(config.sudoAuthorized, false);
    assert.ok(!JSON.stringify(config).includes(sudoPassword));
    assert.equal((await request(endpoint, 'PUT', { ...values, revision: config.revision })).status, 400);
    await request(`/sessions/${id}`, 'DELETE'); assert.equal(existsSync(grantFile), false);
  } finally {
    if (monitor) { for (const session of monitor.terminals.list()) monitor.terminals.remove(session.id); await monitor.close(); }
    process.env.PATH = priorPath; rmSync(path, { recursive: true, force: true });
  }
});
