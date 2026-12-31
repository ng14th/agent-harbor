import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { createServer } from 'node:net';
import { createMonitor } from '../server/index.js';
import { accountFamilyIds, accountFamilyBusy } from '../common/account-family.js';
import { apiKeyName } from '../server/modules/accounts/api-credentials.js';

test('logout busy state includes descendant workers, unknown terminal status and local account operations', () => {
  const profiles = [{ id: 'root' }, { id: 'clone', sourceAccountId: 'root' }, { id: 'nested', sourceAccountId: 'clone' }, { id: 'other' }];
  assert.deepEqual([...accountFamilyIds(profiles, 'root')].sort(), ['clone', 'nested', 'root']);
  assert.equal(accountFamilyBusy(profiles[0], profiles, [{ accountId: 'nested', status: 'running' }]), true);
  assert.equal(accountFamilyBusy(profiles[0], profiles, [{ accountId: 'nested', status: 'stopped', statusKnown: false }]), true);
  assert.equal(accountFamilyBusy(profiles[0], [...profiles, { id: 'busy', sourceAccountId: 'root', busy: true }], []), true);
  assert.equal(accountFamilyBusy(profiles[0], profiles, [], new Set(['clone'])), true);
  assert.equal(accountFamilyBusy(profiles[1], profiles, [{ accountId: 'root', status: 'running' }]), false);
  assert.equal(accountFamilyBusy(profiles[0], profiles, [{ accountId: 'other', status: 'running' }, { accountId: 'clone', status: 'stopped' }]), false);
});

async function fixture(provider = 'codex') {
  const root = realpathSync(mkdtempSync('/tmp/tm-account-removal-'));
  const reserve = createServer(); await new Promise(resolve => reserve.listen(0, '127.0.0.1', resolve));
  const port = reserve.address().port; await new Promise(resolve => reserve.close(resolve));
  const f = { root, base: `http://127.0.0.1:${port}` };
  f.open = async () => { f.monitor = await createMonitor({ port, dataDir: root, usageHome: root, noVite: true }); await new Promise(resolve => f.monitor.server.listen(port, '127.0.0.1', resolve)); };
  await f.open(); f.monitor.store.set('admin', { username: 'fixture' }); const cookie = 'tm_session=' + f.monitor.store.login().token;
  f.request = async (path, method = 'GET', body) => { const response = await fetch(f.base + '/api' + path, { method, headers: { Origin: f.base, Cookie: cookie, 'Content-Type': 'application/json', Connection: 'close' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }); return { status: response.status, body: await response.json() }; };
  f.sources = [0, 1].map(i => f.monitor.accounts.create({ name: 'Root ' + i, provider, authMode: 'api-key', connectionMode: 'api', apiKey: 'fixture-' + i, model: 'fixture-model' }));
  f.first = (await f.request('/teams', 'POST', { name: 'First', path: join(root, 'First'), accountIds: f.sources.map(account => account.id) })).body;
  f.clone = f.first.members.find(member => member.sourceAccountId === f.sources[0].id);
  f.second = (await f.request('/teams', 'POST', { name: 'Second', path: join(root, 'Second'), accountIds: [f.clone.accountId, f.sources[1].id] })).body;
  f.nested = f.second.members.find(member => member.sourceAccountId === f.clone.accountId);
  f.close = async () => { await f.monitor.close(); rmSync(root, { recursive: true, force: true }); };
  return f;
}

for (const provider of ['codex', 'claude']) test(`${provider} root logout deletes its profile and descendants and detaches every affected team while preserving history`, async () => {
  const f = await fixture(provider);
  try {
    const account = f.sources[0], ids = [account.id, f.clone.accountId, f.nested.accountId];
    const native = (await f.request('/teams/import', 'POST', { path: f.monitor.accounts.configPath(account) })).body;
    const legacy = join(f.root, 'Legacy'), folder = join(legacy, 'agent'); mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, 'agent.md'), 'Original role'); writeFileSync(join(folder, 'config.json'), JSON.stringify({ accountId: account.id, model: 'fixture-model' }));
    await f.request('/agent-library', 'PUT', { path: legacy });
    const cloneKeys = ids.slice(1).map(id => join(f.monitor.accounts.configPath(f.monitor.accounts.get(id)), apiKeyName));
    const profilePaths = ids.map(id => f.monitor.accounts.configPath(f.monitor.accounts.get(id)));
    const history = [{ id: 'history', sessionId: 'history-session', name: 'Saved history', teamId: f.first.id, accountIds: f.first.members.map(member => member.accountId), members: f.first.members }];
    f.monitor.store.set('teamRuns', history);
    f.monitor.store.set(`usage:account:${account.id}`, { remainingPercent: 21 });
    f.monitor.store.set(`usageSince:${account.id}`, 100);
    assert.equal((await f.request(`/teams/${f.first.id}/leader`, 'PUT', { leaderId: f.clone.id })).status, 200);
    const result = await f.request(`/accounts/${account.id}/logout`, 'POST', { confirmed: true });
    assert.equal(result.status, 200); assert.equal(result.body.removed, true);
    const active = (await f.request('/accounts')).body;
    assert.equal((await f.request('/accounts/archived')).status, 404);
    assert.ok(ids.every(id => !active.some(profile => profile.id === id) && f.monitor.accounts.get(id) === undefined));
    for (const key of ['accountOrigins', 'accountConnections', 'accountResources', 'ownedProfiles', 'completedAccountRemovals']) assert.ok(ids.every(id => !f.monitor.store.get(key)?.[id]), key);
    assert.ok(active.some(profile => profile.id === f.sources[1].id));
    assert.equal(f.monitor.store.get(`usage:account:${account.id}`), null);
    assert.equal(f.monitor.store.get(`usageSince:${account.id}`), null);
    for (const team of [f.first, f.second, native]) assert.ok((await f.request(`/agents?teamId=${team.id}`)).body.agents.every(agent => !ids.includes(agent.accountId)));
    assert.deepEqual((await f.request('/agents')).body.agents, []);
    for (const team of [f.first, f.second]) assert.equal(JSON.parse(readFileSync(join(team.path, 'team.json'))).members.length, 1);
    assert.equal(f.monitor.store.get('teamLeader:' + f.first.id), null);
    for (const path of profilePaths) assert.equal(existsSync(path), false);
    for (const file of cloneKeys) assert.equal(existsSync(file), false);
    assert.ok(existsSync(f.monitor.accounts.configPath(f.sources[1])));
    assert.deepEqual(f.monitor.store.get('teamRuns'), [{ ...history[0], removedSessionMemberKeys: [JSON.stringify([f.clone.id, f.clone.accountId])] }]);
    await f.monitor.close(); await f.open();
    assert.ok(ids.every(id => !(f.monitor.accounts.list()).some(profile => profile.id === id)));
    assert.equal((await f.request('/teams/import', 'POST', { path: f.first.path })).body.members.length, 1);
    assert.ok(!(await f.request(`/agents?teamId=${f.first.id}`)).body.agents.some(agent => ids.includes(agent.accountId)));
    assert.equal((await f.request(`/accounts/${f.clone.accountId}/restore`, 'POST', {})).status, 404);
    await f.monitor.close(); await f.open();
    assert.ok(!(await f.request('/accounts')).body.some(profile => profile.id === f.clone.accountId));
    assert.ok(!(await f.request(`/agents?teamId=${f.first.id}`)).body.agents.some(agent => agent.accountId === f.clone.accountId));
  } finally { await f.close(); }
});

test('a running or uncertain descendant team disables and rejects root logout before touching credentials', async () => {
  const f = await fixture();
  try {
    const path = join(f.root, 'team-runs', 'busy-run'); mkdirSync(path, { recursive: true });
    const worker = f.first.members.find(member => member.sourceAccountId === f.sources[0].id), leader = f.first.members.find(member => member.sourceAccountId === f.sources[1].id);
    f.monitor.store.set('teamRuns', [{ id: 'busy-run', sessionId: 'busy-session', name: 'Busy', members: f.first.members, accountIds: f.first.members.map(member => member.accountId), leaderId: leader.id }]);
    const key = join(f.monitor.accounts.configPath(f.sources[0]), apiKeyName), original = readFileSync(key);
    let session = { id: 'busy-session', kind: 'team', accountId: leader.accountId, status: 'running' };
    f.monitor.terminals.list = () => [session];
    for (const status of ['running', 'idle', 'paused']) {
      writeFileSync(join(path, 'state.json'), JSON.stringify({ status, messages: [] }));
      assert.equal((await f.request('/accounts')).body.find(profile => profile.id === f.sources[0].id).busy, true);
      assert.equal((await f.request(`/accounts/${f.sources[0].id}/logout`, 'POST', { confirmed: true })).status, 409);
      assert.deepEqual(readFileSync(key), original);
    }
    session = { ...session, status: 'stopped', statusKnown: false };
    assert.equal((await f.request('/accounts')).body.find(profile => profile.id === f.sources[0].id).busy, true);
    assert.equal((await f.request(`/accounts/${f.sources[0].id}/logout`, 'POST', { confirmed: true })).status, 409);
    assert.equal(f.monitor.accounts.get(worker.accountId).archivedAt, null);
  } finally { await f.close(); }
});

test('previously archived originals are reconciled once and a failed cascade rolls back membership and archive metadata', async () => {
  const f = await fixture();
  try {
    const file = join(f.first.path, 'team.json'), original = readFileSync(file), set = f.monitor.store.set;
    const clonePath = f.monitor.accounts.configPath(f.monitor.accounts.get(f.clone.accountId));
    f.monitor.store.set = (key, value) => { if (key === 'completedAccountRemovals') throw new Error('Fixture save failure'); return set(key, value); };
    assert.equal((await f.request(`/accounts/${f.sources[0].id}/logout`, 'POST', { confirmed: true })).status, 400);
    f.monitor.store.set = set;
    assert.deepEqual(readFileSync(file), original);
    assert.ok(existsSync(join(clonePath, apiKeyName)));
    assert.equal(f.monitor.accounts.get(f.sources[0].id).archivedAt, null);
    assert.equal(f.monitor.accounts.get(f.clone.accountId).archivedAt, null);
    f.monitor.accounts.archive(f.sources[0]);
    await f.monitor.close(); await f.open();
    assert.ok(!(await f.request('/accounts')).body.some(profile => profile.id === f.clone.accountId));
    assert.equal(f.monitor.accounts.get(f.sources[0].id), undefined);
    assert.equal((await f.request(`/agents?teamId=${f.first.id}`)).body.agents.length, 1);
    assert.equal(existsSync(clonePath), false);
    assert.equal(f.monitor.accounts.get(f.clone.accountId), undefined);
  } finally { await f.close(); }
});

test('logout locks descendants against starting sessions or cloning until removal completes', async () => {
  const f = await fixture();
  let release;
  try {
    const gate = new Promise(resolve => { release = resolve; });
    let started;
    const ready = new Promise(resolve => { started = resolve; });
    const logout = f.monitor.accounts.logout;
    f.monitor.accounts.logout = async account => { started(); await gate; return logout(account); };
    const removal = f.request(`/accounts/${f.sources[0].id}/logout`, 'POST', { confirmed: true });
    await ready;
    try {
      assert.equal((await f.request('/sessions', 'POST', { accountId: f.nested.accountId, provider: 'codex', name: 'Blocked', cwd: f.root })).status, 409);
      assert.equal((await f.request('/teams', 'POST', { name: 'Blocked', path: join(f.root, 'Blocked'), accountIds: [f.clone.accountId, f.sources[1].id] })).status, 409);
      assert.equal((await f.request(`/teams/${f.first.id}/members`, 'POST', { accountIds: [f.nested.accountId] })).status, 409);
      const catalog = (await f.request(`/agents?teamId=${f.first.id}`)).body;
      assert.equal((await f.request('/team-runs', 'POST', { name: 'Blocked', teamId: f.first.id, agentIds: catalog.agents.map(agent => agent.id), leaderId: catalog.agents[0].id, prompt: 'Fixture prompt', coordinationPrompt: catalog.coordinationPrompt, cwd: f.root })).status, 409);
    } finally { release(); await removal; }
    assert.equal(f.monitor.accounts.get(f.nested.accountId), undefined);
  } finally { release?.(); await f.close(); }
});

for (const provider of ['codex', 'claude']) test(`${provider} clone logout removes its folder and team membership while keeping the source`, async () => {
  const f = await fixture();
  try {
    const source = f.monitor.accounts.create({ name: 'Private ' + provider, provider, authMode: 'api-key', connectionMode: 'api', apiKey: 'fixture-key', model: 'fixture-model' });
    const team = (await f.request('/teams', 'POST', { name: 'Logout clone', path: join(f.root, 'Logout clone'), accountIds: [source.id, f.sources[1].id] })).body;
    const member = team.members.find(row => row.sourceAccountId === source.id), folder = join(team.agentsPath, member.id);
    const original = f.monitor.accounts.configPath(source);
    assert.equal((await f.request(`/accounts/${member.accountId}/logout`, 'POST', { confirmed: true })).status, 200);
    assert.equal(existsSync(folder), false);
    assert.ok(existsSync(original));
    assert.equal(f.monitor.accounts.get(source.id).archivedAt, null);
    assert.equal(f.monitor.accounts.get(member.accountId), undefined);
    assert.ok(!(await f.request(`/agents?teamId=${team.id}`)).body.agents.some(row => row.id === member.id));
    assert.ok(!JSON.parse(readFileSync(join(team.path, 'team.json'))).members.some(row => row.id === member.id));
    await f.monitor.close(); await f.open();
    assert.ok(!(await f.request('/teams/import', 'POST', { path: team.path })).body.members.some(row => row.id === member.id));
  } finally { await f.close(); }
});
