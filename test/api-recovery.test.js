import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { ui, setLanguage } from '../apps/admin/src/app/i18n.js';

const source = readFileSync(new URL('../apps/admin/src/main.js', import.meta.url), 'utf8');
const section = (start, end) => source.slice(source.indexOf(start), source.indexOf(end, source.indexOf(start)));
const response = (body, status = 200) => ({ status, ok: status < 400, json: async () => body });
function fixture(fetch) {
  setLanguage('vi');
  const nodes = { '#host-status': {}, '.connection-tag': {} }, expired = [];
  const context = vm.createContext({ ui, fetch, serverEpoch: 0, selectedServer: 'local', auth: { authenticated: true }, AbortController, setTimeout, clearTimeout, clearInterval, poll: null,
    localizeMetadata: value => value, localizeError: value => value, document: { querySelector: selector => nodes[selector] }, disposeTerminal() { expired.push('terminal'); }, renderAuth() { expired.push('auth'); } });
  vm.runInContext(section('async function api(', 'const date ='), context);
  return { context, nodes, expired };
}

test('network failure preserves the exact POST, reports reconnection and does not automatically send it again', async () => {
  const calls = [];
  const f = fixture(async (path, options) => { calls.push([path, options]); throw new TypeError('Failed to fetch'); });
  await assert.rejects(vm.runInContext(`api("/team-runs/one/prompts", { method: "POST", body: JSON.stringify({ id: "same-request", prompt: "kept draft" }) })`, f.context), error => error.code === 'NETWORK_ERROR' && /Kiểm tra mạng\/VPN/.test(error.message));
  assert.equal(calls.length, 1); assert.equal(calls[0][1].method, 'POST'); assert.equal(JSON.parse(calls[0][1].body).id, 'same-request');
  assert.equal(f.nodes['#host-status'].textContent, 'Mất kết nối'); assert.equal(f.nodes['.connection-tag'].textContent, 'Đang kết nối lại…');
});

test('HTTP validation and authentication errors retain their status and never become network errors', async () => {
  const f = fixture(async path => path === '/api/auth' ? response({ authenticated: false }) : response({ error: 'Denied' }, path === '/api/denied' ? 409 : 401));
  await assert.rejects(vm.runInContext('api("/denied")', f.context), error => error.status === 409 && error.code !== 'NETWORK_ERROR');
  await assert.rejects(vm.runInContext('api("/private")', f.context), error => error.status === 401 && error.code !== 'NETWORK_ERROR');
  assert.equal(f.context.auth.authenticated, false);
  assert.deepEqual(f.expired, ['terminal', 'auth']);
});

test('a 401 from one operation leaves a valid workspace session mounted', async () => {
  const f = fixture(async path => path === '/api/auth' ? response({ authenticated: true }) : response({ error: 'Denied' }, 401));
  await assert.rejects(vm.runInContext('api("/private")', f.context), { status: 401 });
  assert.equal(f.context.auth.authenticated, true);
  assert.deepEqual(f.expired, []);
});

test('a 401 at the auth endpoint ends the check without retrying', async () => {
  const calls = [];
  const f = fixture(async path => { calls.push(path); return response(null, 401); });
  await assert.rejects(vm.runInContext('api("/private")', f.context), { status: 401 });
  assert.deepEqual(calls, ['/api/private', '/api/auth']);
  assert.deepEqual(f.expired, []);
});

test('an old server network failure cannot mark the newly selected server disconnected', async () => {
  let fail;
  const f = fixture(() => new Promise((_resolve, reject) => { fail = reject; }));
  const pending = vm.runInContext('api("/overview")', f.context); f.context.serverEpoch++;
  fail(new TypeError('Failed to fetch'));
  await assert.rejects(pending, /Đã đổi máy chủ/); assert.equal(f.nodes['#host-status'].textContent, undefined);
});

test('a failed background poll cannot prevent a later workspace refresh after a successful action', async () => {
  let rejectPoll, first = true;
  const calls = [], nodes = { '#host-status': {}, '.connection-tag': {} };
  const context = vm.createContext({
    selectedServer: 'local', serverEpoch: 0, refreshing: null, overview: { sessions: [] }, mountedId: null, selected: null, view: 'teams', ui, esc: value => value,
    api: path => { calls.push(path); if (path === '/overview' && first) { first = false; return new Promise((_resolve, reject) => { rejectPoll = reject; }); } return Promise.resolve(path === '/overview' ? { sessions: [], hostname: 'host' } : []); },
    renderStats() {}, renderSessions() {}, renderUsage() {}, renderHost() {}, renderAccounts() {}, renderMobileNavigation() {}, teamsView: { async refresh() {} },
    document: { querySelector: selector => nodes[selector] },
  });
  vm.runInContext(section('async function refresh()', 'async function switchServer('), context);
  const firstPoll = vm.runInContext('refresh()', context), afterAction = vm.runInContext('refresh()', context);
  rejectPoll(new TypeError('offline'));
  await assert.rejects(firstPoll, /offline/); await afterAction;
  assert.equal(calls.filter(path => path === '/overview').length, 2);
  assert.equal(nodes['#host-status'].textContent, 'Đã kết nối'); assert.equal(context.refreshing, null);
});
