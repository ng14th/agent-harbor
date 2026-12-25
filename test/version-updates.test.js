import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import vm from 'node:vm';
import { appVersion, releaseVersion, isNewerVersion } from '../common/app-version.js';
import { createVersionStatus } from '../server/modules/releases/versions.js';
import { createMonitor } from '../server/index.js';
import { ui, setLanguage } from '../apps/admin/src/app/i18n.js';

test('app, lockfile and CLI share one stable version and numeric ordering', () => {
  assert.ok(releaseVersion(appVersion));
  const lock = JSON.parse(readFileSync(new URL('../package-lock.json', import.meta.url)));
  assert.equal(lock.version, appVersion); assert.equal(lock.packages[''].version, appVersion);
  assert.equal(execFileSync(process.execPath, ['bin/agent-harbor.js', '--version'], { encoding: 'utf8' }).trim(), `Agent Harbor ${appVersion}`);
  assert.equal(isNewerVersion('1.0.10', '1.0.9'), true);
  assert.equal(isNewerVersion('2.0.0', '1.99.99'), true);
  assert.equal(isNewerVersion('1.0.0', '1.0.0'), false);
  assert.equal(isNewerVersion('0.9.0', '1.0.0'), false);
  for (const invalid of ['01.0.0', '1.0', 'v1.0.0', '1.0.0-beta', '<script>', null]) assert.equal(isNewerVersion(invalid, '1.0.0'), false);
});

test('release checks coalesce, cache and retain the last valid release during outages', async () => {
  let clock = 1000, calls = 0, fail = false;
  const newer = `${Number(appVersion.split('.')[0]) + 1}.0.0`;
  const read = createVersionStatus({ now: () => clock, fetchRelease: async (url, options) => {
    calls++;
    assert.equal(url, 'https://raw.githubusercontent.com/ng14th/agent-harbor/main/package.json');
    assert.equal(options.headers, undefined);
    if (fail) throw new Error('offline');
    return { ok: true, json: async () => ({ version: newer }) };
  } });
  const results = await Promise.all([read(), read(), read()]);
  assert.equal(calls, 1);
  assert.equal(results[0].version, appVersion);
  assert.equal(results[0].latestVersion, newer);
  assert.equal(results[0].updateAvailable, true);
  fail = true; clock += 300_000;
  assert.equal((await read()).latestVersion, newer);
  await read(); assert.equal(calls, 2);
  const unavailable = createVersionStatus({ fetchRelease: async () => { throw new Error('offline'); } });
  assert.equal((await unavailable()).latestVersion, null);
  const invalid = createVersionStatus({ fetchRelease: async () => ({ ok: true, json: async () => ({ version: 'https://invalid.example/' }) }) });
  assert.equal((await invalid()).latestVersion, null);
});

test('version API requires login and never forwards user credentials to the release source', async () => {
  const directory = mkdtempSync('/tmp/harbor-version-api-');
  const reserve = createServer(); await new Promise(resolve => reserve.listen(0, '127.0.0.1', resolve));
  const port = reserve.address().port; await new Promise(resolve => reserve.close(resolve));
  let calls = 0;
  const monitor = await createMonitor({ port, dataDir: directory, usageHome: directory, noVite: true, releaseFetch: async () => {
    calls++; return { ok: true, json: async () => ({ version: appVersion }) };
  } });
  await new Promise(resolve => monitor.server.listen(port, '127.0.0.1', resolve));
  try {
    const url = `http://localhost:${port}/api/version`;
    assert.equal((await fetch(url, { headers: { Connection: 'close' } })).status, 401);
    assert.equal(calls, 0);
    const cookie = 'tm_session=' + monitor.store.login().token;
    const response = await fetch(url, { headers: { Cookie: cookie, Connection: 'close' } });
    const status = await response.json();
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.equal(status.version, appVersion);
    assert.equal(status.updateAvailable, false);
    assert.equal(calls, 1);
  } finally { await monitor.close(); rmSync(directory, { recursive: true, force: true }); }
});

const client = readFileSync(new URL('../apps/admin/src/app/version-updates.js', import.meta.url), 'utf8').replace(/^import .*\n/gm, '').replace(/^export /gm, '');
function fixture(status, customNotify = true, clientEntry = null, remoteEntry = null) {
  setLanguage('en');
  let tick, banner, reloads = 0, cleared = false;
  const notices = [], copied = [], listeners = new Map(), storage = new Map();
  const element = () => ({ hidden: false, textContent: '', children: [], setAttribute() {}, append(...nodes) { this.children.push(...nodes); }, remove() { this.removed = true; } });
  const context = vm.createContext({
    ui, appVersion: '1.0.0', releaseVersion, isNewerVersion, state: { status, remoteEntry }, clientEntry,
    api: async path => { assert.equal(path, '/version'); return context.state.status; },
    anchor: { after(node) { banner = node; } }, document: { createElement: element },
    location: { reload() { reloads++; } },
    navigator: { clipboard: { writeText: async value => copied.push(value) }, serviceWorker: { getRegistration: async () => ({ showNotification: async (...args) => notices.push(args) }) } },
    Notification: { permission: 'granted', requestPermission() { assert.fail('version checks must not request permission'); } },
    localStorage: { getItem: key => storage.get(key), setItem: (key, value) => storage.set(key, value) },
    setInterval: handler => { tick = handler; return 1; }, clearInterval: () => { cleared = true; },
    addEventListener: (name, handler) => listeners.set(name, handler), removeEventListener: name => listeners.delete(name),
    deliver: async version => { notices.push(version); return true; }, readEntry: async () => context.state.remoteEntry,
  });
  vm.runInContext(client + `\nglobalThis.dispose = watchVersionUpdates({api, anchor, clientEntry, readEntry${customNotify ? ', notify: deliver' : ''}});`, context);
  return { context, notices, copied, storage, listeners, get banner() { return banner; }, get reloads() { return reloads; }, get cleared() { return cleared; }, async tick() { await tick(); }, ready: () => new Promise(setImmediate) };
}

test('old clients get an explicit reload action; old servers get a copyable update command', async () => {
  const f = fixture({ version: '1.0.0', latestVersion: '1.0.0' });
  await f.ready(); assert.equal(f.banner.hidden, true);
  f.context.state.status = { version: '1.0.1', latestVersion: '1.0.1' };
  await f.tick();
  const [message, reload, command, copy] = f.banner.children;
  assert.equal(f.banner.hidden, false); assert.equal(reload.hidden, false); assert.equal(command.hidden, true);
  assert.match(message.textContent, /1\.0\.0.*1\.0\.1/);
  assert.equal(f.reloads, 0);
  await f.tick(); assert.deepEqual(f.notices, ['1.0.1']);
  reload.onclick(); assert.equal(f.reloads, 1);
  f.context.state.status = { version: '1.0.0', latestVersion: '1.1.0', updateCommand: 'agent-harbor update' };
  await f.tick(); assert.equal(reload.hidden, true); assert.equal(command.hidden, false);
  assert.equal(command.textContent, 'agent-harbor update');
  await copy.onclick(); assert.deepEqual(f.copied, ['agent-harbor update']);
  f.context.dispose(); assert.equal(f.cleared, true); assert.equal(f.banner.removed, true); assert.equal(f.listeners.size, 0);
  await f.tick(); assert.deepEqual(f.notices, ['1.0.1', '1.1.0']);
});

test('up-to-date, invalid and older server versions do not ask a client to downgrade', async () => {
  for (const version of ['1.0.0', '0.9.0', 'not-a-version']) {
    const f = fixture({ version, latestVersion: version });
    await f.ready(); assert.equal(f.banner.hidden, true); assert.equal(f.notices.length, 0); f.context.dispose();
  }
});

test('disposing an old screen suppresses a late version response', async () => {
  const f = fixture({ version: '1.0.1', latestVersion: '1.0.1' });
  f.context.dispose(); await f.ready();
  assert.equal(f.banner.removed, true);
  assert.equal(f.notices.length, 0);
});

test('system update notifications respect opt-in, deduplicate and request no permissions', async () => {
  const f = fixture({ version: '1.0.1', latestVersion: '1.0.1' }, false);
  await f.ready(); assert.equal(f.notices.length, 0);
  f.storage.set('harbor-completion-notifications', 'push');
  await f.tick(); assert.equal(f.notices.length, 1);
  assert.equal(f.notices[0][1].data.kind, 'update');
  assert.equal(f.notices[0][1].icon, '/icons/agent-harbor-192.png');
  await f.tick(); assert.equal(f.notices.length, 1);
  f.context.dispose();
});

test('same-release frontend deployment shows a manual reload without a system notification', async () => {
  const oldEntry = '/assets/index-oldBuild.js', newEntry = '/assets/index-newBuild.js';
  const f = fixture({ version: '1.0.0', latestVersion: '1.0.0' }, true, oldEntry, oldEntry);
  await f.ready(); assert.equal(f.banner.hidden, true);
  f.context.state.remoteEntry = newEntry;
  await f.tick();
  assert.equal(f.banner.hidden, false);
  const [message, reload, command, copy] = f.banner.children;
  assert.match(message.textContent, /interface has been updated/);
  assert.equal(reload.hidden, false);
  assert.equal(command.hidden, true);
  assert.equal(copy.hidden, true);
  assert.equal(f.notices.length, 0); assert.equal(f.reloads, 0);
  f.context.state.remoteEntry = null;
  await f.tick(); assert.equal(f.banner.hidden, false);
  reload.onclick(); assert.equal(f.reloads, 1);
  f.context.state.remoteEntry = oldEntry;
  await f.tick(); assert.equal(f.banner.hidden, true);
  f.context.dispose();
});
