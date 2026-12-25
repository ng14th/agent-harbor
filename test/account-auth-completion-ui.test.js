import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const source = readFileSync(new URL('../apps/admin/src/main.js', import.meta.url), 'utf8');
const refreshSource = source.slice(source.indexOf('async function refresh() {'), source.indexOf('async function switchServer('));
const session = (kind, overrides = {}) => ({ id: 'auth-session', accountId: 'account', kind, status: 'running', ...overrides });

function fixture(previous, current, status = 'logged-in') {
  const requests = [], views = [], notices = [], removed = [];
  const account = { id: 'account', name: 'Private agent', status };
  const context = vm.createContext({
    selectedServer: 'local', serverEpoch: 0, refreshing: null, overview: { sessions: previous },
    selected: 'auth-session', mountedId: 'auth-session', view: 'terminals', usage: [], agentAccounts: [], archivedAccounts: [],
    api: async (path, options) => {
      requests.push([path, options?.method || 'GET']);
      if (path === '/overview') return { sessions: current, hostname: 'Host' };
      if (path === '/accounts') return [account];
      if (path === '/accounts/account/check') return { ...account, status: context.checkedStatus || status };
      return [];
    },
    clearImageScope() {}, renderStats() {}, renderUsage() {}, renderHost() {}, renderAccounts() {}, renderMobileNavigation() {},
    renderSessions() {
      if (!context.overview.sessions.some(row => row.id === context.selected)) {
        context.selected = null; context.mountedId = null;
      }
    },
    disposeTerminal() { context.mountedId = null; },
    terminalStorageKey: () => 'selected-terminal', localStorage: { removeItem: key => removed.push(key) },
    teamsView: { refresh: async () => {} }, document: { querySelector: () => ({}) },
    ui: value => value, esc: value => value, toast: value => notices.push(value),
    changeView: value => { views.push(value); context.view = value; },
  });
  vm.runInContext(refreshSource + source.slice(source.indexOf('async function openAccountSession('), source.indexOf('async function loginAccount(')), context);
  return { context, requests, views, notices, removed, refresh: () => vm.runInContext('refresh()', context) };
}

for (const kind of ['login', 'install']) test(`${kind} completion returns to accounts when the server already removed its terminal`, async () => {
  const f = fixture([session(kind)], []);
  await f.refresh();
  assert.deepEqual(f.views, ['accounts']);
  assert.equal(f.context.selected, null);
  assert.equal(f.context.mountedId, null);
  assert.equal(f.notices.length, 1);
});

for (const kind of ['login', 'install']) test(`successful stopped ${kind} returns to accounts and detaches the completed terminal`, async () => {
  const f = fixture([session(kind)], [session(kind, { status: 'stopped', statusKnown: true, exitCode: 0 })]);
  await f.refresh();
  assert.deepEqual(f.views, ['accounts']);
  assert.equal(f.context.selected, null);
  assert.equal(f.context.mountedId, null);
  assert.deepEqual(f.removed, ['selected-terminal']);
});

test('an installer that succeeds without authentication returns to the account list', async () => {
  const f = fixture([session('install')], [session('install', { status: 'stopped', exitCode: 0 })], 'logged-out');
  await f.refresh();
  assert.deepEqual(f.views, ['accounts']);
  assert.ok(!f.notices.some(text => text.includes('lưu đăng nhập')));
});

test('an unverified successful login is checked again on the next refresh', async () => {
  const f = fixture([session('login')], [session('login', { status: 'stopped', exitCode: 0 })], 'logged-out');
  await f.refresh();
  assert.deepEqual(f.views, []);
  f.context.checkedStatus = 'logged-in';
  await f.refresh();
  assert.deepEqual(f.views, ['accounts']);
});

test('failed, running and uncertain authentication terminals stay available', async () => {
  for (const kind of ['login', 'install']) for (const state of [
    { status: 'stopped', exitCode: 7 }, { status: 'running' }, { status: 'stopped', exitCode: 0, statusKnown: false },
  ]) {
    const f = fixture([session(kind)], [session(kind, state)]);
    await f.refresh();
    assert.deepEqual(f.views, []);
    assert.equal(f.context.selected, 'auth-session');
    assert.ok(!f.requests.some(([path]) => path.endsWith('/check')));
  }
});

test('authentication completion does not interrupt a user who selected another terminal', async () => {
  const f = fixture([session('login')], [session('login', { status: 'stopped', exitCode: 0 })]);
  f.context.teamsView.refresh = async () => { f.context.selected = 'other-terminal'; };
  await f.refresh();
  assert.deepEqual(f.views, []);
  assert.equal(f.context.selected, 'other-terminal');
});

test('a server switch during refresh does not navigate back to the old account', async () => {
  const f = fixture([session('login')], [session('login', { status: 'stopped', exitCode: 0 })]);
  f.context.teamsView.refresh = async () => { f.context.serverEpoch++; };
  await f.refresh();
  assert.deepEqual(f.views, []);
});

test('a login cleaned up before its terminal opens stays on the account list', async () => {
  const f = fixture([], []);
  f.context.view = 'accounts'; f.context.selected = null;
  const api = f.context.api;
  f.context.api = async (path, options) => path === '/accounts/account/login' ? { session: session('login') } : api(path, options);
  f.context.selectSession = () => assert.fail('A completed terminal must not be opened');
  await vm.runInContext('openAccountSession("account", "login")', f.context);
  assert.deepEqual(f.views, ['accounts']);
  assert.equal(f.notices.length, 1);
});
