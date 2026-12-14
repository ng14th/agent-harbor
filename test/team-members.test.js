import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, existsSync, rmSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { createServer } from 'node:net';
import { createMonitor } from '../server/index.js';

async function fixture() {
  const root = realpathSync(mkdtempSync('/tmp/tm-team-members-'));
  const reserve = createServer(); await new Promise(resolve => reserve.listen(0, '127.0.0.1', resolve));
  const port = reserve.address().port; await new Promise(resolve => reserve.close(resolve));
  const f = { root, base: `http://127.0.0.1:${port}` };
  f.open = async () => { f.monitor = await createMonitor({ port, dataDir: root, usageHome: root, noVite: true }); await new Promise(resolve => f.monitor.server.listen(port, '127.0.0.1', resolve)); };
  await f.open(); f.monitor.store.set('admin', { username: 'fixture' }); const cookie = 'tm_session=' + f.monitor.store.login().token;
  f.request = async (path, method = 'GET', body, headers = {}) => {
    const response = await fetch(f.base + '/api' + path, { method, headers: { Origin: f.base, Cookie: cookie, 'Content-Type': 'application/json', Connection: 'close', ...headers }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    return { status: response.status, body: await response.json() };
  };
  f.sources = [0, 1, 2].map(i => f.monitor.accounts.create({ name: 'Source ' + i, provider: 'codex' }));
  f.skill = join(root, 'skills'); mkdirSync(f.skill);
  f.close = async () => { await f.monitor.close(); rmSync(root, { recursive: true, force: true }); };
  return f;
}

test('ten-member teams can be created, imported and selected for a session; eleven are rejected without mutation', async () => {
  const f = await fixture();
  try {
    const sources = [...f.sources, ...Array.from({ length: 8 }, (_, i) => f.monitor.accounts.create({ name: 'Capacity ' + i, provider: 'codex' }))];
    const input = { name: 'Capacity', path: join(f.root, 'Capacity'), accountIds: sources.slice(0, 10).map(source => source.id) };
    const created = await f.request('/teams', 'POST', input);
    assert.equal(created.status, 201); assert.equal(created.body.members.length, 10);
    const team = created.body, manifest = readFileSync(join(team.path, 'team.json'));
    assert.equal((await f.request('/teams/import', 'POST', { path: team.path })).status, 200);
    const catalog = (await f.request(`/agents?teamId=${team.id}`)).body;
    assert.equal(catalog.agents.length, 10);
    assert.equal((await f.request('/teams', 'POST', { ...input, path: join(f.root, 'Too many'), accountIds: sources.map(source => source.id) })).status, 400);
    assert.equal(existsSync(join(f.root, 'Too many', 'team.json')), false);
    assert.equal((await f.request(`/teams/${team.id}/members`, 'POST', { accountIds: [sources[10].id] })).status, 400);
    assert.deepEqual(readFileSync(join(team.path, 'team.json')), manifest);
    f.monitor.accounts.cliCommand = () => process.execPath;
    f.monitor.terminals.create = () => ({ id: 'capacity-session', status: 'running', createdAt: new Date().toISOString() });
    const payload = { teamId: team.id, name: 'Ten participants', cwd: f.root, prompt: 'Fixture', coordinationPrompt: 'Coordinate', agentIds: catalog.agents.map(agent => agent.id), leaderId: catalog.agents[0].id };
    assert.equal((await f.request('/team-runs', 'POST', { ...payload, agentIds: [...payload.agentIds, 'eleventh'] })).status, 400);
    const run = await f.request('/team-runs', 'POST', payload);
    assert.equal(run.status, 201); assert.equal(run.body.run.members.length, 10);
    const config = (await f.request(`/team-runs/${run.body.session.id}/configuration`)).body;
    assert.equal(config.agentIds.length, 10);
    assert.equal((await f.request(`/team-runs/${run.body.session.id}/configuration`, 'PUT', { ...config, agentIds: [...config.agentIds, 'eleventh'] })).status, 400);
    assert.equal((await f.request(`/team-runs/${run.body.session.id}/configuration`, 'PUT', config)).status, 200);
    const manifestFile = join(team.path, 'team.json');
    writeFileSync(manifestFile, JSON.stringify({ ...JSON.parse(manifest), members: [...team.members, team.members[0]] }));
    assert.equal((await f.request('/teams/import', 'POST', { path: team.path })).status, 400);
  } finally { await f.close(); }
});

test('adding eight members fills a two-member team to ten and rejects the eleventh', async () => {
  const f = await fixture();
  try {
    const sources = [...f.sources, ...Array.from({ length: 8 }, (_, i) => f.monitor.accounts.create({ name: 'Additional ' + i, provider: 'codex' }))];
    const team = (await f.request('/teams', 'POST', { name: 'Grow', path: join(f.root, 'Grow'), accountIds: sources.slice(0, 2).map(source => source.id) })).body;
    const added = await f.request(`/teams/${team.id}/members`, 'POST', { accountIds: sources.slice(2, 10).map(source => source.id) });
    assert.equal(added.status, 200); assert.equal(added.body.members.length, 10);
    const original = readFileSync(join(team.path, 'team.json'));
    assert.equal((await f.request(`/teams/${team.id}/members`, 'POST', { accountIds: [sources[10].id] })).status, 400);
    assert.deepEqual(readFileSync(join(team.path, 'team.json')), original);
    await f.monitor.close(); await f.open();
    const imported = await f.request('/teams/import', 'POST', { path: team.path });
    assert.equal(imported.status, 200); assert.equal(imported.body.members.length, 10);
  } finally { await f.close(); }
});

test('removing owned members deletes clone accounts and folders, preserves originals and history, and permits new clones', async () => {
  const f = await fixture();
  try {
    const team = (await f.request('/teams', 'POST', { name: 'Fixture', path: join(f.root, 'Team'), accountIds: f.sources.slice(0, 2).map(source => source.id) })).body;
    await f.request(`/agent-library/skills?teamId=${team.id}`, 'PUT', { paths: [f.skill] });
    const catalog = (await f.request(`/agents?teamId=${team.id}`)).body;
    const profiles = catalog.agents.map(agent => ({ path: agent.path, config: readFileSync(join(agent.path, 'config.json')), accountId: agent.accountId }));
    const accounts = (await f.request('/accounts')).body.map(account => account.id);
    // Capture a real job snapshot without launching any model or native process.
    f.monitor.accounts.cliCommand = () => process.execPath;
    f.monitor.terminals.create = () => ({ id: 'fixture-session', status: 'running', createdAt: new Date().toISOString() });
    const run = (await f.request('/team-runs', 'POST', { teamId: team.id, name: 'Saved run', cwd: f.root, prompt: 'Fixture', coordinationPrompt: 'Coordinate', agentIds: catalog.agents.map(agent => agent.id), leaderId: catalog.agents[0].id })).body;
    const jobPath = join(f.root, 'team-runs', run.run.id, 'job.json'), job = readFileSync(jobPath);
    const endpoint = agent => `/teams/${team.id}/members/${encodeURIComponent(agent.id)}`;
    assert.equal((await f.request(endpoint(catalog.agents[0]), 'DELETE', undefined, { Cookie: '' })).status, 401);
    assert.equal((await f.request(endpoint(catalog.agents[0]), 'DELETE', undefined, { Origin: 'https://foreign.test' })).status, 403);
    assert.equal((await f.request('/teams/missing/members/member', 'DELETE')).status, 404);
    assert.equal((await f.request(`/teams/${team.id}/members/missing`, 'DELETE')).status, 404);
    assert.equal((await f.request(endpoint(catalog.agents[0]), 'DELETE')).status, 200);
    assert.equal((await f.request(endpoint(catalog.agents[0]), 'DELETE')).status, 404);
    assert.equal((await f.request(`/agents?teamId=${team.id}`)).body.agents.length, 1);
    assert.equal((await f.request(`/agents/${catalog.agents[0].id}?teamId=${team.id}`, 'PUT', {})).status, 404);
    assert.deepEqual((await f.request('/accounts')).body.map(account => account.id), accounts.filter(id => id !== profiles[0].accountId));
    assert.ok(!existsSync(profiles[0].path));
    for (const source of f.sources) assert.ok(existsSync(f.monitor.accounts.configPath(source)));
    assert.deepEqual(readFileSync(jobPath), job);
    assert.equal((await f.request(`/team-runs/${run.session.id}`)).body.members.length, 2);
    await f.monitor.close(); await f.open();
    assert.equal((await f.request('/teams/import', 'POST', { path: team.path })).status, 200);
    assert.equal((await f.request(`/agents?teamId=${team.id}`)).body.agents.length, 1);
    assert.equal((await f.request(endpoint(catalog.agents[1]), 'DELETE')).status, 200);
    assert.equal((await f.request('/teams/import', 'POST', { path: team.path })).status, 200);
    const empty = (await f.request(`/agents?teamId=${team.id}`)).body;
    assert.deepEqual(empty.agents, []); assert.deepEqual(empty.skillsPaths, [f.skill]);
    for (const profile of profiles) { assert.ok(!existsSync(profile.path)); assert.equal(f.monitor.accounts.get(profile.accountId), undefined); }
    assert.equal((await f.request(`/teams/${team.id}/members`, 'POST', { accountIds: [f.sources[0].id] })).status, 200);
    let added = (await f.request(`/agents?teamId=${team.id}`)).body.agents;
    assert.equal(added.length, 1); assert.ok(!profiles.some(profile => profile.path === added[0].path));
    assert.equal((await f.request(`/teams/${team.id}/members`, 'POST', { accountIds: [f.sources[1].id] })).status, 200);
    added = (await f.request(`/agents?teamId=${team.id}`)).body.agents;
    assert.equal(added.length, 2); assert.ok(added.every(agent => agent.skillsPaths.includes(f.skill)));
    assert.deepEqual(readFileSync(jobPath), job);
    assert.ok(!readdirSync(team.path).some(name => name.startsWith('.team-')));
  } finally { await f.close(); }
});

test('removing native and linked profiles affects only that team, preserves files, and restores without duplicates', async () => {
  const f = await fixture();
  try {
    const path = f.monitor.accounts.configPath(f.sources[0]);
    const first = (await f.request('/teams/import', 'POST', { path })).body;
    const second = (await f.request('/teams/import', 'POST', { path: f.monitor.accounts.configPath(f.sources[1]) })).body;
    await f.request(`/agent-library/skills?teamId=${first.id}`, 'PUT', { paths: [f.skill] });
    await f.request(`/teams/${first.id}/members`, 'POST', { accountIds: [f.sources[2].id] });
    await f.request(`/teams/${second.id}/members`, 'POST', { accountIds: [f.sources[2].id] });
    let catalog = (await f.request(`/agents?teamId=${first.id}`)).body;
    const original = catalog.agents.find(agent => agent.accountId === f.sources[0].id), linked = catalog.agents.find(agent => agent.accountId === f.sources[2].id);
    const files = readdirSync(path), snapshots = files.map(file => readFileSync(join(path, file)));
    assert.equal((await f.request(`/teams/${first.id}/members/${encodeURIComponent(original.id)}`, 'DELETE')).status, 200);
    await f.monitor.close(); await f.open();
    await f.request('/teams/import', 'POST', { path });
    assert.deepEqual((await f.request(`/agents?teamId=${first.id}`)).body.agents.map(agent => agent.accountId), [f.sources[2].id]);
    assert.equal((await f.request(`/teams/${first.id}/members/${encodeURIComponent(linked.id)}`, 'DELETE')).status, 200);
    assert.equal((await f.request(`/agents?teamId=${first.id}`)).body.agents.length, 0);
    assert.ok((await f.request(`/agents?teamId=${second.id}`)).body.agents.some(agent => agent.accountId === f.sources[2].id));
    for (const account of [f.sources[0], f.sources[2]]) assert.equal((await f.request(`/teams/${first.id}/members`, 'POST', { accountIds: [account.id] })).status, 200);
    catalog = (await f.request(`/agents?teamId=${first.id}`)).body;
    assert.equal(catalog.agents.length, 2); assert.equal(new Set(catalog.agents.map(agent => agent.accountId)).size, 2);
    assert.deepEqual(catalog.skillsPaths, [f.skill]);
    files.forEach((file, index) => assert.deepEqual(readFileSync(join(path, file)), snapshots[index]));
    assert.deepEqual(readdirSync(path), files);
    const legacy = join(f.root, 'Legacy'); mkdirSync(legacy); const folder = join(legacy, 'agent'); mkdirSync(folder);
    writeFileSync(join(folder, 'agent.md'), 'Original role'); writeFileSync(join(folder, 'config.json'), JSON.stringify({ accountId: f.sources[2].id, model: 'default' }));
    await f.request('/agent-library', 'PUT', { path: legacy });
    assert.equal((await f.request('/teams/legacy/members/agent', 'DELETE')).status, 200);
    assert.equal((await f.request('/agents')).body.agents.length, 0);
    assert.equal((await f.request('/teams/legacy/members', 'POST', { accountIds: [f.sources[2].id] })).status, 200);
    assert.equal((await f.request('/agents')).body.agents.length, 1);
  } finally { await f.close(); }
});

test('a failed or stale member removal leaves the saved manifest and membership unchanged', async () => {
  const f = await fixture();
  try {
    const team = (await f.request('/teams', 'POST', { name: 'Rollback', path: join(f.root, 'Team'), accountIds: f.sources.slice(0, 2).map(source => source.id) })).body;
    const agent = (await f.request(`/agents?teamId=${team.id}`)).body.agents[0];
    const file = join(team.path, 'team.json'), original = readFileSync(file), set = f.monitor.store.set;
    f.monitor.store.set = (key, value) => { if (key.startsWith('teamExcludedAgents:')) throw new Error('Fixture save failure'); return set(key, value); };
    assert.equal((await f.request(`/teams/${team.id}/members/${agent.id}`, 'DELETE')).status, 400);
    f.monitor.store.set = set;
    assert.deepEqual(readFileSync(file), original);
    assert.ok(existsSync(join(agent.path, 'auth'))); assert.ok(f.monitor.accounts.get(agent.accountId));
    assert.equal((await f.request(`/agents?teamId=${team.id}`)).body.agents.length, 2);
    assert.ok(!readdirSync(team.path).some(name => name.startsWith('.team-')));
    writeFileSync(file, JSON.stringify({ ...JSON.parse(original), members: [] }));
    assert.equal((await f.request(`/teams/${team.id}/members/${agent.id}`, 'DELETE')).status, 409);
    assert.equal((await f.request('/teams')).body.find(row => row.id === team.id).members.length, 2);
  } finally { await f.close(); }
});

test('adding members rejects clone sources, and deleting an in-use clone leaves files and accounts intact', async () => {
  const f = await fixture();
  try {
    const team = (await f.request('/teams', 'POST', { name: 'Busy', path: join(f.root, 'Busy'), accountIds: f.sources.slice(0, 2).map(source => source.id) })).body;
    const other = (await f.request('/teams', 'POST', { name: 'Other', path: join(f.root, 'Other'), accountIds: f.sources.slice(1).map(source => source.id) })).body;
    const agent = (await f.request(`/agents?teamId=${team.id}`)).body.agents[0];
    assert.equal((await f.request(`/teams/${other.id}/members`, 'POST', { accountIds: [agent.accountId] })).status, 400);
    const list = f.monitor.terminals.list;
    f.monitor.terminals.list = () => [{ id: 'busy', accountId: agent.accountId, status: 'running' }];
    assert.equal((await f.request(`/teams/${team.id}/members/${agent.id}`, 'DELETE')).status, 409);
    f.monitor.terminals.list = list;
    assert.ok(existsSync(agent.path)); assert.ok(f.monitor.accounts.get(agent.accountId));
    assert.equal((await f.request(`/agents?teamId=${team.id}`)).body.agents.length, 2);
    assert.equal((await f.request(`/teams/${team.id}/members/${agent.id}`, 'DELETE')).status, 200);
    assert.ok(!existsSync(agent.path)); assert.equal(f.monitor.accounts.get(agent.accountId), undefined);
    assert.ok(existsSync(f.monitor.accounts.configPath(f.sources[0])));
  } finally { await f.close(); }
});

test('previously excluded team-owned clones can be permanently cleaned up without touching the source', async () => {
  const f = await fixture();
  try {
    const team = (await f.request('/teams', 'POST', { name: 'Old removal', path: join(f.root, 'Old'), accountIds: f.sources.slice(0, 2).map(source => source.id) })).body;
    const agent = (await f.request(`/agents?teamId=${team.id}`)).body.agents[0];
    const updated = { ...team, members: team.members.filter(row => row.accountId !== agent.accountId) };
    const manifest = join(team.path, 'team.json');
    writeFileSync(manifest, JSON.stringify({ ...JSON.parse(readFileSync(manifest, 'utf8')), members: updated.members, excludedMemberIds: [agent.id] }));
    f.monitor.store.set('teamFolders', [updated]);
    f.monitor.store.set('teamExcludedAgents:' + team.agentsPath, [{ path: agent.path, accountId: agent.accountId }]);
    assert.ok(existsSync(agent.path));
    assert.equal((await f.request(`/teams/${team.id}/members/${agent.id}`, 'DELETE')).status, 200);
    assert.ok(!existsSync(agent.path)); assert.equal(f.monitor.accounts.get(agent.accountId), undefined);
    assert.ok(existsSync(f.monitor.accounts.configPath(f.sources[0])));
    assert.equal((await f.request(`/teams/${team.id}/members/${agent.id}`, 'DELETE')).status, 404);
  } finally { await f.close(); }
});
