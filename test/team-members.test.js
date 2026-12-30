import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, existsSync, rmSync, realpathSync, cpSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { createServer } from 'node:net';
import { createMonitor } from '../server/index.js';
import { apiKeyName } from '../server/modules/accounts/api-credentials.js';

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

for (const provider of ['codex', 'claude']) for (const connectionMode of ['cli', 'api']) test(`${provider} ${connectionMode} clones keep their entire profile directly in the member folder`, async () => {
  const f = await fixture();
  try {
    const credential = connectionMode === 'api' ? apiKeyName : provider === 'codex' ? 'auth.json' : '.credentials.json';
    const sources = [0, 1].map(index => {
      const account = f.monitor.accounts.create({ name: `${provider} ${connectionMode} ${index}`, provider, ...(connectionMode === 'api' ? { authMode: 'api-key', connectionMode, apiKey: 'fixture-key-' + index, model: 'fixture-model' } : {}) });
      if (connectionMode === 'cli') writeFileSync(join(f.monitor.accounts.configPath(account), credential), JSON.stringify({ fixture: index }));
      return account;
    });
    const created = await f.request('/teams', 'POST', { name: 'Flat profiles', path: join(f.root, 'Flat profiles'), accountIds: [sources[0].id, f.sources[0].id] });
    assert.equal(created.status, 201);
    const added = await f.request(`/teams/${created.body.id}/members`, 'POST', { accountIds: [sources[1].id] });
    assert.equal(added.status, 200);
    const team = added.body;
    const verify = () => {
      for (const source of sources) {
        const member = team.members.find(row => row.sourceAccountId === source.id), folder = join(team.agentsPath, member.id);
        const account = f.monitor.accounts.get(member.accountId), env = f.monitor.accounts.environment(account).values;
        assert.equal(f.monitor.accounts.configPath(account), folder);
        assert.equal(env[provider === 'codex' ? 'CODEX_HOME' : 'CLAUDE_CONFIG_DIR'], folder);
        assert.deepEqual(readFileSync(join(folder, credential)), readFileSync(join(f.monitor.accounts.configPath(source), credential)));
        for (const name of ['agent.md', 'config.json', 'skills', 'rules', 'agents']) assert.ok(existsSync(join(folder, name)), name);
        assert.equal(existsSync(join(folder, 'auth')), false);
        if (connectionMode === 'api') assert.equal(env.HARBOR_API_KEY_FILE, join(folder, credential));
      }
    };
    verify();
    await f.monitor.close(); await f.open();
    assert.equal((await f.request('/teams/import', 'POST', { path: team.path })).status, 200);
    verify();
  } finally { await f.close(); }
});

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
    const changedRun = (await f.request(`/team-runs/${run.session.id}`)).body;
    assert.equal(changedRun.members.length, 1);
    assert.equal(changedRun.historicalMembers.length, 1);
    assert.equal(changedRun.requiresMemberConfiguration, true);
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
    const privateGuide = 'Private account instructions\n';
    writeFileSync(join(path, 'AGENTS.md'), privateGuide);
    writeFileSync(join(path, 'auth.json'), '{"fixture":"preserve-original-auth"}');
    mkdirSync(join(path, 'notes')); writeFileSync(join(path, 'notes', 'private.txt'), 'Private notes');
    const first = (await f.request('/teams/import', 'POST', { path })).body;
    const second = (await f.request('/teams/import', 'POST', { path: f.monitor.accounts.configPath(f.sources[1]) })).body;
    await f.request(`/agent-library/skills?teamId=${first.id}`, 'PUT', { paths: [f.skill] });
    await f.request(`/teams/${first.id}/members`, 'POST', { accountIds: [f.sources[2].id] });
    await f.request(`/teams/${second.id}/members`, 'POST', { accountIds: [f.sources[2].id] });
    let catalog = (await f.request(`/agents?teamId=${first.id}`)).body;
    const original = catalog.agents.find(agent => agent.accountId === f.sources[0].id), linked = catalog.agents.find(agent => agent.accountId === f.sources[2].id);
    // Generated guide blocks and their ledger change when the team role is removed.
    const snapshot = () => readdirSync(path, { recursive: true }).filter(file => !['AGENTS.md', '.agent-harbor-shared.json'].includes(file)).sort().map(file => [file, statSync(join(path, file)).isFile() ? readFileSync(join(path, file)) : null]);
    const originalFiles = snapshot();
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
    assert.deepEqual(snapshot(), originalFiles);
    assert.equal(readFileSync(join(path, 'AGENTS.md'), 'utf8'), privateGuide);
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
    assert.ok(existsSync(f.monitor.accounts.configPath(f.monitor.accounts.get(agent.accountId)))); assert.ok(f.monitor.accounts.get(agent.accountId));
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

for (const provider of ['codex', 'claude']) test(`removing a ${provider} clone recovers missing origin metadata from its team folder`, async () => {
  const f = await fixture();
  try {
    const source = f.monitor.accounts.create({ name: 'Original ' + provider, provider });
    const team = (await f.request('/teams', 'POST', { name: 'Missing origin', path: join(f.root, 'Missing origin'), accountIds: [source.id, f.sources[0].id] })).body;
    const member = team.members.find(row => row.sourceAccountId === source.id), folder = join(team.agentsPath, member.id);
    const origins = f.monitor.store.get('accountOrigins'); delete origins[member.accountId]; f.monitor.store.set('accountOrigins', origins);
    assert.equal((await f.request(`/teams/${team.id}/members/${member.id}`, 'DELETE')).status, 200);
    assert.equal(existsSync(folder), false);
    assert.equal(f.monitor.accounts.get(member.accountId), undefined);
    assert.ok(existsSync(f.monitor.accounts.configPath(source)));
    assert.ok(f.monitor.accounts.get(source.id));
  } finally { await f.close(); }
});

test('deleting a team removes all Codex and Claude member folders and leftover agent directories', async () => {
  const f = await fixture();
  try {
    const claude = f.monitor.accounts.create({ name: 'Claude original', provider: 'claude' });
    const sources = [f.sources[0], claude], originals = sources.map(account => f.monitor.accounts.configPath(account));
    const team = (await f.request('/teams', 'POST', { name: 'Delete team', path: join(f.root, 'Delete team'), accountIds: sources.map(account => account.id) })).body;
    const leftover = join(team.agentsPath, 'old-agent'); mkdirSync(leftover); writeFileSync(join(leftover, 'agent.md'), 'Old role');
    assert.equal((await f.request(`/teams/${team.id}`, 'DELETE')).status, 200);
    assert.equal(existsSync(team.agentsPath), false);
    assert.equal(existsSync(team.path), false);
    for (const path of originals) assert.ok(existsSync(path));
    for (const member of team.members) assert.equal(f.monitor.accounts.get(member.accountId), undefined);
    await f.monitor.close(); await f.open();
    assert.ok(!(await f.request('/teams')).body.some(row => row.id === team.id));
    for (const source of sources) assert.equal(f.monitor.accounts.get(source.id).archivedAt, null);
  } finally { await f.close(); }
});


test('Antigravity team members use the original profile and default model without cloning credentials', async () => {
  const f = await fixture();
  try {
    const source = f.monitor.accounts.create({ name: 'Original Antigravity', provider: 'gemini' });
    const home = f.monitor.accounts.configPath(source), before = f.monitor.accounts.list().length;
    const token = join(home, '.gemini/antigravity-cli/antigravity-oauth-token'); writeFileSync(token, 'fixture-original-token');
    const result = await f.request('/teams', 'POST', { name: 'Shared original', path: join(f.root, 'Shared'), accountIds: [source.id, f.sources[0].id] });
    assert.equal(result.status, 201); const team = result.body;
    const agent = (await f.request(`/agents?teamId=${team.id}`)).body.agents.find(row => row.provider === 'gemini');
    assert.equal(agent.accountId, source.id); assert.equal(agent.sharedProfile, true); assert.equal(agent.profilePath, home);
    assert.equal(agent.model, 'default'); assert.equal(agent.effort, null);
    assert.equal(f.monitor.accounts.list().length, before + 1);
    assert.equal(existsSync(join(agent.path, 'auth')), false);
    assert.equal(readFileSync(token, 'utf8'), 'fixture-original-token');
    const edit = { revision: agent.revision, model: 'default', effort: null, instructions: agent.instructions };
    assert.equal((await f.request(`/agents/${agent.id}?teamId=${team.id}`, 'PUT', edit)).status, 200);
    assert.equal((await f.request('/teams/import', 'POST', { path: team.path })).status, 200);
  } finally { await f.close(); }
});

test('an Antigravity original belongs to one team across create, add and import until its link is removed', async () => {
  const f = await fixture();
  try {
    const source = f.monitor.accounts.create({ name: 'Exclusive Antigravity', provider: 'gemini' });
    const first = (await f.request('/teams', 'POST', { name: 'First', path: join(f.root, 'First'), accountIds: [source.id, f.sources[0].id] })).body;
    const second = (await f.request('/teams', 'POST', { name: 'Second', path: join(f.root, 'Second'), accountIds: f.sources.slice(1).map(row => row.id) })).body;
    const rejected = await f.request('/teams', 'POST', { name: 'Conflict', path: join(f.root, 'Conflict'), accountIds: [source.id, f.sources[1].id] });
    assert.equal(rejected.status, 409); assert.match(rejected.body.error, /First/); assert.equal(existsSync(join(f.root, 'Conflict')), false);
    assert.equal((await f.request(`/teams/${second.id}/members`, 'POST', { accountIds: [source.id] })).status, 409);
    const imported = join(f.root, 'Imported'); cpSync(first.path, imported, { recursive: true });
    const file = join(imported, 'team.json'), manifest = JSON.parse(readFileSync(file));
    manifest.id = 'team-11111111-2222-4333-8444-555555555555'; manifest.members = manifest.members.filter(member => member.accountId === source.id); writeFileSync(file, JSON.stringify(manifest));
    assert.equal((await f.request('/teams/import', 'POST', { path: imported })).status, 409);
    const agent = (await f.request(`/agents?teamId=${first.id}`)).body.agents.find(row => row.provider === 'gemini');
    assert.equal((await f.request(`/teams/${first.id}/members/${agent.id}`, 'DELETE')).status, 200);
    assert.ok(f.monitor.accounts.get(source.id)); assert.ok(existsSync(f.monitor.accounts.configPath(source)));
    assert.equal((await f.request(`/teams/${second.id}/members`, 'POST', { accountIds: [source.id] })).status, 200);
    assert.equal((await f.request(`/teams/${second.id}`, 'DELETE')).status, 200);
    assert.equal((await f.request('/teams', 'POST', { name: 'Third', path: join(f.root, 'Third'), accountIds: [source.id, f.sources[1].id] })).status, 201);
  } finally { await f.close(); }
});

test('existing Antigravity clones resolve to their original without rewriting or deleting the saved profile', async () => {
  const f = await fixture();
  try {
    const source = f.monitor.accounts.create({ name: 'Original', provider: 'gemini' });
    const team = (await f.request('/teams', 'POST', { name: 'Older team', path: join(f.root, 'Older'), accountIds: f.sources.slice(0, 2).map(row => row.id) })).body;
    const folder = join(team.agentsPath, '3-old-antigravity'); mkdirSync(folder);
    const clone = f.monitor.accounts.copyProfile(source, 'Legacy copy', join(folder, 'auth'));
    f.monitor.accounts.setOrigin(clone, { sourceAccountId: source.id, teamId: team.id, teamName: team.name });
    const config = { provider: 'gemini', accountId: clone.id, sourceAccountId: source.id, model: 'old-model', effort: 'high' };
    writeFileSync(join(folder, 'config.json'), JSON.stringify(config)); writeFileSync(join(folder, 'agent.md'), 'Existing role');
    team.members.push({ id: '3-old-antigravity', accountId: clone.id, sourceAccountId: source.id });
    writeFileSync(join(team.path, 'team.json'), JSON.stringify(team)); f.monitor.store.set('teamFolders', [team]);
    const agent = (await f.request(`/agents?teamId=${team.id}`)).body.agents.find(row => row.provider === 'gemini');
    assert.equal(agent.accountId, source.id); assert.equal(agent.model, 'default'); assert.equal(agent.effort, null); assert.equal(agent.instructions, 'Existing role');
    assert.deepEqual(JSON.parse(readFileSync(join(folder, 'config.json'))), config); assert.ok(existsSync(join(folder, 'auth')));
    assert.equal((await f.request('/teams', 'POST', { name: 'Other', path: join(f.root, 'Other'), accountIds: [source.id, f.sources[2].id] })).status, 409);
    await f.monitor.close(); await f.open();
    const restored = (await f.request(`/agents?teamId=${team.id}`)).body.agents.find(row => row.provider === 'gemini');
    assert.equal(restored.accountId, source.id);
    f.monitor.accounts.archive(f.monitor.accounts.get(clone.id));
    assert.equal((await f.request('/teams/import', 'POST', { path: team.path })).status, 200, 'unused archived Antigravity copies are not needed to reopen the team');
    const jobPath = join(f.root, 'team-runs', 'old-clone-run'); mkdirSync(jobPath, { recursive: true });
    writeFileSync(join(jobPath, 'job.json'), '{}');
    f.monitor.store.set('teamRuns', [{ id: 'old-clone-run', sessionId: 'tm-old-clone', teamId: team.id, accountIds: [clone.id], members: [{ id: 'old', provider: 'gemini', accountId: clone.id }] }]);
    const oldRun = await f.request('/team-runs/tm-old-clone/resume', 'POST', {});
    assert.equal(oldRun.status, 409); assert.match(oldRun.body.error, /clone Antigravity cũ/);
  } finally { await f.close(); }
});


test('running Antigravity members cannot be released and saved runs cannot reclaim a profile assigned elsewhere', async () => {
  const f = await fixture();
  try {
    const source = f.monitor.accounts.create({ name: 'Busy original', provider: 'gemini' });
    const team = (await f.request('/teams', 'POST', { name: 'Busy team', path: join(f.root, 'Busy'), accountIds: [source.id, f.sources[0].id] })).body;
    const agents = (await f.request(`/agents?teamId=${team.id}`)).body.agents;
    const agent = agents.find(row => row.provider === 'gemini');
    const session = { id: 'tm-busy-original', status: 'running', kind: 'team', createdAt: new Date().toISOString() };
    f.monitor.accounts.cliCommand = () => process.execPath;
    f.monitor.terminals.create = () => session;
    f.monitor.terminals.list = () => [session];
    const run = await f.request('/team-runs', 'POST', { name: 'Original run', teamId: team.id, cwd: f.root, prompt: 'Fixture', coordinationPrompt: 'Coordinate', agentIds: agents.map(row => row.id), leaderId: agents[0].id });
    assert.equal(run.status, 201);
    const job = JSON.parse(readFileSync(join(f.root, 'team-runs', run.body.run.id, 'job.json')));
    const member = job.members.find(row => row.provider === 'gemini');
    assert.equal(member.accountId, source.id); assert.equal(member.scope.values.HOME, f.monitor.accounts.configPath(source));
    assert.equal(member.model, 'default'); assert.equal(member.effort, null);
    assert.equal((await f.request(`/teams/${team.id}/members/${agent.id}`, 'DELETE')).status, 409);
    assert.equal((await f.request(`/teams/${team.id}`, 'DELETE')).status, 409);
    writeFileSync(join(f.root, 'team-runs', run.body.run.id, 'state.json'), JSON.stringify({ status: 'failed', messages: [] }));
    assert.equal((await f.request(`/teams/${team.id}/members/${agent.id}`, 'DELETE')).status, 409, 'a failed but live runner still holds the original profile');
    f.monitor.terminals.list = () => [{ ...session, status: 'stopped', statusKnown: false }];
    assert.equal((await f.request(`/teams/${team.id}/members/${agent.id}`, 'DELETE')).status, 409, 'unknown runner status cannot release the original');
    f.monitor.terminals.list = () => [];
    assert.equal((await f.request(`/teams/${team.id}/members/${agent.id}`, 'DELETE')).status, 200);
    const other = await f.request('/teams', 'POST', { name: 'New owner', path: join(f.root, 'New owner'), accountIds: [source.id, f.sources[1].id] });
    assert.equal(other.status, 201);
    assert.equal((await f.request(`/team-runs/${session.id}/resume`, 'POST', {})).status, 409);
    assert.equal((await f.request(`/team-runs/${session.id}/prompts`, 'POST', { text: 'Again', prompt: 'Again', attachments: [] })).status, 409);
  } finally { await f.close(); }
});

test('native profile imports and the legacy library cannot bypass Antigravity exclusivity', async () => {
  const f = await fixture();
  try {
    const source = f.monitor.accounts.create({ name: 'Reserved source', provider: 'gemini' });
    const team = (await f.request('/teams', 'POST', { name: 'Owner', path: join(f.root, 'Owner'), accountIds: [source.id, f.sources[0].id] })).body;
    const home = f.monitor.accounts.configPath(source);
    assert.equal((await f.request('/teams/import', 'POST', { path: home })).status, 409);
    const old = f.monitor.store.get('agentLibrary');
    const library = join(f.root, 'Legacy'); mkdirSync(library);
    const agent = join(library, 'antigravity'); mkdirSync(agent);
    writeFileSync(join(agent, 'agent.md'), 'Role'); writeFileSync(join(agent, 'config.json'), JSON.stringify({ provider: 'gemini', accountId: source.id, model: 'default' }));
    assert.equal((await f.request('/agent-library', 'PUT', { path: library })).status, 409);
    assert.deepEqual(f.monitor.store.get('agentLibrary'), old);
    const teams = (await f.request('/teams')).body;
    assert.ok(teams.find(row => row.id === team.id).sharedAccountIds.includes(source.id));
  } finally { await f.close(); }
});


test('Antigravity API members inherit model changes from the original API profile', async () => {
  const f = await fixture();
  try {
    const source = f.monitor.accounts.create({ name: 'API original', provider: 'gemini', authMode: 'api-key', connectionMode: 'api', apiKey: 'fixture-private-key', model: 'original-model' });
    const team = (await f.request('/teams', 'POST', { name: 'API team', path: join(f.root, 'API team'), accountIds: [source.id, f.sources[0].id] })).body;
    const get = async () => (await f.request(`/agents?teamId=${team.id}`)).body.agents.find(row => row.provider === 'gemini');
    const member = await get(); assert.equal(member.accountId, source.id); assert.equal(member.model, 'original-model');
    assert.equal((await f.request(`/agents/${member.id}/models?teamId=${team.id}`)).body.custom, true);
    f.monitor.accounts.configureConnection(source, { model: 'updated-original-model' });
    assert.equal((await get()).model, 'updated-original-model');
  } finally { await f.close(); }
});


test('team leader preference is scoped, persisted and grants full access only for that role', async () => {
  const f = await fixture();
  try {
    const create = async name => (await f.request('/teams', 'POST', { name, path: join(f.root, name), accountIds: f.sources.map(source => source.id) })).body;
    const one = await create('Leader rotation');
    const two = await create('Other team');
    const [a, b, c] = one.members.map(member => member.id);
    const catalog = team => f.request('/agents?teamId=' + team.id);
    const set = (team, leaderId) => f.request('/teams/' + team.id + '/leader', 'PUT', { leaderId });
    assert.equal((await catalog(one)).body.leaderId, null);
    assert.equal((await set(one, 'not-a-member')).status, 404);
    assert.equal((await set(one, '')).status, 400);
    assert.deepEqual((await set(one, b)).body, { leaderId: b });
    assert.equal((await catalog(two)).body.leaderId, null);
    assert.equal((await f.request('/teams/import', 'POST', { path: one.path })).status, 200);
    const roster = (await catalog(one)).body;
    assert.equal(roster.leaderId, b);
    assert.equal(roster.agents.find(agent => agent.id === b).accessMode, 'default');
    f.monitor.accounts.cliCommand = () => process.execPath;
    f.monitor.terminals.create = () => ({ id: 'role-test-session', status: 'running', createdAt: new Date().toISOString() });
    const payload = { teamId: one.id, name: 'Role only', cwd: f.root, prompt: 'Fixture', coordinationPrompt: 'Coordinate', agentIds: [a, b], fullServerAccess: false };
    assert.equal((await f.request('/team-runs', 'POST', { ...payload, leaderId: a })).status, 409);
    assert.equal((await f.request('/team-runs', 'POST', { ...payload, agentIds: [a, c] })).status, 400);
    const result = await f.request('/team-runs', 'POST', payload);
    assert.equal(result.status, 201);
    assert.equal(result.body.run.leaderId, b);
    assert.equal(result.body.run.fullServerAccess, false);
    assert.equal(result.body.run.members.find(agent => agent.id === b).accessMode, 'full-access');
    assert.equal(result.body.run.members.find(agent => agent.id === a).accessMode, 'default');
    assert.deepEqual((await set(one, a)).body, { leaderId: a });
    const endpoint = '/team-runs/' + result.body.session.id + '/configuration';
    const saved = (await f.request(endpoint)).body;
    assert.equal(saved.leaderId, b, 'existing run remains unchanged until explicitly updated');
    const revised = await f.request(endpoint, 'PUT', { ...saved, leaderId: a });
    assert.equal(revised.status, 200);
    assert.equal(revised.body.leaderId, a);
    const migrated = (await f.request('/team-runs/' + result.body.session.id)).body;
    assert.equal(migrated.members.find(agent => agent.id === a).accessMode, 'full-access');
    assert.equal(migrated.members.find(agent => agent.id === b).accessMode, 'default');
    assert.deepEqual((await set(one, c)).body, { leaderId: c });
    assert.equal((await f.request('/teams/' + one.id + '/members/' + c, 'DELETE')).status, 200);
    assert.equal((await catalog(one)).body.leaderId, null);
    assert.deepEqual((await set(one, null)).body, { leaderId: null });
  } finally { await f.close(); }
});

test('session member policy validates seconds, stays local to the run and defers live removal until a task boundary', async () => {
  const f = await fixture();
  try {
    const team = (await f.request('/teams','POST',{ name:'Session policies',path:join(f.root,'policies'),accountIds:f.sources.map(source=>source.id) })).body;
    const [leader,worker,removed] = team.members.map(member=>member.id);
    await f.request('/teams/'+team.id+'/leader','PUT',{leaderId:leader});
    f.monitor.accounts.cliCommand=()=>process.execPath;
    f.monitor.terminals.create=()=>({id:'policy-session',status:'running',createdAt:new Date().toISOString()});
    f.monitor.terminals.list=()=>[{id:'policy-session',status:'running'}];
    const make={teamId:team.id,name:'Session policy',cwd:f.root,prompt:'Fixture',coordinationPrompt:'Coordinate',agentIds:[leader,worker,removed],leaderId:leader};
    for(const timeoutSeconds of [0,-1,1.25,86401,'30',null]){
      const invalid=await f.request('/team-runs','POST',{...make,memberSettings:{[worker]:{timeoutSeconds}}});
      assert.equal(invalid.status,400,JSON.stringify(invalid.body));
    }
    const created=await f.request('/team-runs','POST',{...make,memberSettings:{[leader]:{timeoutSeconds:12,accessMode:'ask-leader'},[worker]:{timeoutSeconds:42,accessMode:'ask-leader'}}});
    assert.equal(created.status,201,JSON.stringify(created.body));
    const id=created.body.session.id, dir=join(f.root,'team-runs',created.body.run.id), endpoint='/team-runs/'+id+'/configuration', live='/team-runs/'+id+'/leader-subagents';
    const base=(await f.request(endpoint)).body;
    assert.equal(base.members.find(m=>m.id===leader).accessMode,'full-access');
    assert.equal(base.members.find(m=>m.id===worker).timeoutSeconds,42);
    assert.equal(base.members.find(m=>m.id===removed).timeoutSeconds,1800);
    writeFileSync(join(dir,'state.json'),JSON.stringify({status:'running',messages:[],activity:{agentId:removed,phase:'working'}}));
    const update={enabled:false,revision:base.leaderSubagentsRevision,memberRevision:base.revision,agentIds:[leader,worker],memberSettings:{[worker]:{timeoutSeconds:9,accessMode:'default'},[leader]:{timeoutSeconds:12,accessMode:'full-access'}}};
    assert.equal((await f.request(live,'PUT',{...update,agentIds:[worker,removed],memberSettings:{}})).status,400);
    assert.equal((await f.request(live,'PUT',{...update,agentIds:[leader],memberSettings:{}})).status,400);
    assert.equal((await f.request(live,'PUT',{...update,memberRevision:'stale'})).status,409);
    assert.equal((await f.request(live,'PUT',update)).status,200);
    const config=(await f.request(endpoint)).body;
    assert.deepEqual(config.agentIds,[leader,worker]);
    assert.equal(config.members.find(m=>m.id===worker).timeoutSeconds,9);
    assert.notEqual(config.revision,base.revision);
    assert.equal((await f.request('/team-runs/'+id)).body.members.length,3,'running roster remains visible');
    const library=(await f.request('/agents?teamId='+team.id)).body;
    assert.equal(library.agents.length,3,'removal only affects this session');
    assert.equal(library.agents.find(m=>m.id===worker).accessMode,'default','library permission unchanged');
    const changedRule=await f.request(live,'PUT',{enabled:false,revision:config.leaderSubagentsRevision,memberRevision:config.revision,coordinationPrompt:'# Pending roster update rule'});
    assert.equal(changedRule.status,200,JSON.stringify(changedRule.body));
    assert.equal((await f.request('/team-runs/'+id)).body.members.length,3,'rule-only change must retain the pending roster until the new revision applies');
    writeFileSync(join(dir,'state.json'),JSON.stringify({status:'running',configurationRevision:changedRule.body.memberRevision,messages:[]}));
    assert.equal((await f.request('/team-runs/'+id)).body.members.length,2);
  } finally {await f.close();}
});

test('authenticated Markdown import reads the host file only; normal agent save is still revision checked', async () => {
  const f=await fixture();
  try {
    const team=(await f.request('/teams','POST',{name:'MD fixture',path:join(f.root,'mdteam'),accountIds:f.sources.slice(0,2).map(s=>s.id)})).body;
    const catalog=(await f.request('/agents?teamId='+team.id)).body, agent=catalog.agents[0];
    const path=join(f.root,'import.md'), original=readFileSync(join(agent.path,'agent.md'),'utf8'), content='# Imported\n\nXin chào\n';
    writeFileSync(path,content);
    const route='/agents/'+encodeURIComponent(agent.id)+'/import-markdown?teamId='+team.id;
    assert.equal((await f.request(route,'POST',{path},{Cookie:''})).status,401);
    assert.equal((await f.request(route,'POST',{path},{Origin:'https://untrusted.invalid'})).status,403);
    assert.equal((await f.request('/agents/missing/import-markdown?teamId='+team.id,'POST',{path})).status,404);
    const imported=await f.request(route,'POST',{path});
    assert.equal(imported.status,200);assert.deepEqual(imported.body,{name:'import.md',instructions:content});
    assert.equal(readFileSync(join(agent.path,'agent.md'),'utf8'),original);
    const saved=await f.request('/agents/'+encodeURIComponent(agent.id)+'?teamId='+team.id,'PUT',{revision:agent.revision,name:agent.name,model:agent.model,effort:agent.effort,accessMode:agent.accessMode,instructions:imported.body.instructions});
    assert.equal(saved.status,200,JSON.stringify(saved.body));
    assert.equal(readFileSync(join(agent.path,'agent.md'),'utf8'),content);
    assert.equal(readFileSync(path,'utf8'),content);
  } finally {await f.close();}
});


test('Team coordination Markdown imports are read-only; each run stores its own exact rule and live updates are revisioned', async () => {
  const f=await fixture();
  try {
    const team=(await f.request('/teams','POST',{name:'Rules fixture',path:join(f.root,'rules-team'),accountIds:f.sources.slice(0,2).map(s=>s.id)})).body;
    const catalog=(await f.request('/agents?teamId='+team.id)).body;
    for (const lang of ['en','vi']) assert.equal(catalog.coordinationRules[lang],readFileSync(new URL('../server/modules/teams/rules/agent-Team-coordination-guidelines-'+lang+'.md',import.meta.url),'utf8'));
    const manifest=readFileSync(join(team.path,'team.json'),'utf8');
    const source=join(f.root,'coordination.md'), rule='# Coordination\n\nVerify result before handoff.\n';
    writeFileSync(source,rule);
    const route='/agent-library/import-markdown?teamId='+team.id;
    assert.equal((await f.request(route,'POST',{path:source},{Cookie:''})).status,401);
    assert.equal((await f.request(route,'POST',{path:source},{Origin:'https://untrusted.invalid'})).status,403);
    assert.equal((await f.request(route,'POST',{path:source})).body.instructions,rule);
    assert.equal((await f.request(route,'POST',{path:'relative.md'})).status,400);
    f.monitor.accounts.cliCommand=()=>process.execPath;
    let serial=0;
    f.monitor.terminals.create=()=>({id:'rule-session-'+(++serial),status:'running',createdAt:new Date().toISOString()});
    const payload={teamId:team.id,name:'Rule test',cwd:f.root,prompt:'Fixture',agentIds:catalog.agents.map(agent=>agent.id),leaderId:catalog.agents[0].id};
    const first=await f.request('/team-runs','POST',{...payload,coordinationPrompt:rule});
    const second=await f.request('/team-runs','POST',{...payload,coordinationPrompt:catalog.coordinationRules.en});
    assert.equal(first.status,201);assert.equal(second.status,201);
    const id=first.body.session.id, endpoint='/team-runs/'+id+'/configuration', live='/team-runs/'+id+'/leader-subagents';
    const base=(await f.request(endpoint)).body;
    assert.equal(base.coordinationPrompt,rule);
    const firstDir=join(f.root,'team-runs',first.body.run.id);
    assert.equal(JSON.parse(readFileSync(join(firstDir,'job.json'),'utf8')).coordinationPrompt,rule);
    f.monitor.terminals.list=()=>[{id,status:'running'}];
    writeFileSync(join(firstDir,'state.json'),JSON.stringify({status:'running',messages:[],configurationRevision:base.revision}));
    const update={enabled:false,revision:base.leaderSubagentsRevision,memberRevision:base.revision,coordinationPrompt:'# Updated live rule\n'};
    assert.equal((await f.request(live,'PUT',{...update,memberRevision:'stale'})).status,409);
    for(const invalid of ['', '   ', 'a'.repeat(65537), 'é'.repeat(32769), 'bad\0rule']) {
      assert.equal((await f.request(live,'PUT',{...update,coordinationPrompt:invalid})).status,400);
    }
    const saved=await f.request(live,'PUT',update);
    assert.equal(saved.status,200,JSON.stringify(saved.body));assert.equal(saved.body.ruleChanged,true);
    const next=(await f.request(endpoint)).body;
    assert.equal(next.coordinationPrompt,update.coordinationPrompt);assert.notEqual(next.revision,base.revision);
    assert.equal((await f.request('/team-runs/'+second.body.session.id+'/configuration')).body.coordinationPrompt,catalog.coordinationRules.en);
    assert.equal(readFileSync(join(team.path,'team.json'),'utf8'),manifest);
    assert.equal(readFileSync(source,'utf8'),rule);
    // A valid maximum-byte rule survives JSON request envelopes and job-file replacement.
    const max='é'.repeat(32768), result=await f.request(live,'PUT',{...update,revision:next.leaderSubagentsRevision,memberRevision:next.revision,coordinationPrompt:max});
    assert.equal(result.status,200,JSON.stringify(result.body));assert.equal((await f.request(endpoint)).body.coordinationPrompt,max);
    const maxConfig=(await f.request(endpoint)).body;
    const reduced=await f.request(live,'PUT',{...update,revision:maxConfig.leaderSubagentsRevision,memberRevision:maxConfig.revision,coordinationPrompt:rule});
    assert.equal(reduced.status,200,JSON.stringify(reduced.body));assert.equal((await f.request(endpoint)).body.coordinationPrompt,rule);
  } finally {await f.close();}
});

test('generated clone names follow owner-team rename for both catalogs and preserve originals, custom names, and profile data across restart', async () => {
  const f=await fixture();
  try {
    const old='Old team', firstName='Video Creator', next='New name';
    const original=f.monitor.accounts.create({name:'Old team · Original label',provider:'codex'});
    const source=f.sources[0], longName='x'.repeat(65);
    const long=f.monitor.accounts.create({name:longName,provider:'codex'});
    const create=async(name,path,accountIds)=>(await f.request('/teams','POST',{name,path:join(f.root,path),accountIds})).body;
    const first=await create(old,'first',[source.id,original.id,long.id]);
    const other=await create(old,'other',[source.id,f.sources[1].id]);
    const [legacy, custom, truncated]=first.members;
    const raw=id=>f.monitor.store.db.prepare('SELECT name FROM accounts WHERE id=?').get(id).name;
    const path=f.monitor.accounts.configPath(f.monitor.accounts.get(legacy.accountId));
    writeFileSync(join(path,'auth.json'),'{"fixture":"unchanged"}');
    const role=readFileSync(join(first.agentsPath,legacy.id,'agent.md'));
    const config=readFileSync(join(first.agentsPath,legacy.id,'config.json'));
    const before=raw(legacy.accountId), beforeLong=raw(truncated.accountId);
    // Simulate the existing database: the old generated prefix survives in
    // accounts.name, but origin.teamName was already updated by old startup.
    const origins=f.monitor.store.get('accountOrigins');delete origins[legacy.accountId].generatedName;
    origins[legacy.accountId].teamName=firstName; f.monitor.store.set('accountOrigins',origins);
    // Deliberately match the legacy generated suffix: explicit name provenance must win.
    const customName='Explicit custom · '+original.name;
    const customPath=f.monitor.accounts.configPath(f.monitor.accounts.get(custom.accountId));
    const changed=await f.request('/accounts','POST',{name:customName,provider:'codex',path:customPath});
    assert.equal(changed.status,201);assert.equal(changed.body.name,customName);
    assert.equal((await f.request('/teams/'+first.id,'PUT',{name:firstName})).status,200);
    async function check(name) {
      const accounts=(await f.request('/accounts')).body;
      const catalog=(await f.request('/agents?teamId='+first.id)).body;
      const otherCatalog=(await f.request('/agents?teamId='+other.id)).body;
      const expected=[[legacy.accountId,name+' · '+source.name],[custom.accountId,customName],[truncated.accountId,(name+' · '+longName).slice(0,80)]];
      for (const [id,label] of expected) {
        assert.equal(accounts.find(row=>row.id===id).name,label);
        assert.equal(catalog.agents.find(row=>row.accountId===id).accountName,label);
        assert.equal(f.monitor.accounts.get(id).name,label);
      }
      assert.equal(accounts.find(row=>row.id===original.id).name,original.name);
      assert.equal(otherCatalog.agents.find(row=>row.accountId===other.members[0].accountId).accountName,old+' · '+source.name);
      assert.equal(raw(legacy.accountId),before);assert.equal(raw(truncated.accountId),beforeLong);
      assert.equal(readFileSync(join(path,'auth.json'),'utf8'),'{"fixture":"unchanged"}');
      assert.deepEqual(readFileSync(join(first.agentsPath,legacy.id,'agent.md')),role);
      assert.deepEqual(readFileSync(join(first.agentsPath,legacy.id,'config.json')),config);
    }
    await check(firstName);
    await f.monitor.close();await f.open();
    await check(firstName);
    assert.equal((await f.request('/teams/'+first.id,'PUT',{name:next})).status,200);
    await f.monitor.close();await f.open();
    await check(next);
    assert.equal(f.monitor.store.get('accountOrigins')[custom.accountId].customName,true);
    assert.equal(f.monitor.store.get('accountOrigins')[truncated.accountId].generatedName,beforeLong);
  } finally { await f.close(); }
});

test('removing legacy Antigravity deletes the stale clone while keeping the original and busy copies', async () => {
 const f=await fixture();
 try {
  const source=f.monitor.accounts.create({name:'Original anti',provider:'gemini'});
  const team=(await f.request('/teams','POST',{name:'Old team',path:join(f.root,'Old team'),accountIds:f.sources.slice(0,2).map(a=>a.id)})).body;
  const folder=join(team.agentsPath,'3-old-antigravity');mkdirSync(folder);
  const clone=f.monitor.accounts.copyProfile(source,'Old team · legacy copy',join(folder,'auth'));
  f.monitor.accounts.setOrigin(clone,{sourceAccountId:source.id,teamId:team.id,teamName:team.name});
  const config={provider:'gemini',accountId:clone.id,sourceAccountId:source.id,model:'old-model',effort:'high'};
  writeFileSync(join(folder,'config.json'),JSON.stringify(config));writeFileSync(join(folder,'agent.md'),'Keep this role');
  team.members.push({id:'3-old-antigravity',accountId:clone.id,sourceAccountId:source.id});
  writeFileSync(join(team.path,'team.json'),JSON.stringify(team));f.monitor.store.set('teamFolders',[team]);
  assert.equal((await f.request('/teams/'+team.id,'PUT',{name:'New team'})).status,200);
  assert.equal(f.monitor.accounts.snapshot(clone).cloneTeam.name,'New team');
  const agent=(await f.request('/agents?teamId='+team.id)).body.agents.find(a=>a.provider==='gemini');
  assert.equal(agent.accountId,source.id);
  assert.equal((await f.request('/teams/'+team.id+'/members/'+agent.id,'DELETE')).status,200);
  assert.equal(f.monitor.accounts.get(clone.id),undefined);
  assert.equal(existsSync(folder),false);
  assert.ok(existsSync(f.monitor.accounts.configPath(source)));
  assert.equal((await f.request('/agents?teamId='+team.id)).body.agents.length,2);
  // An excluded copy from an older installation is retired only when it is idle.
  mkdirSync(folder);
  const stale=f.monitor.accounts.copyProfile(source,'Legacy excluded copy',join(folder,'auth'));
  f.monitor.accounts.setOrigin(stale,{sourceAccountId:source.id,teamId:team.id,teamName:'New team'});
  writeFileSync(join(folder,'config.json'),JSON.stringify({...config,accountId:stale.id}));
  writeFileSync(join(folder,'agent.md'),'Old excluded role');
  const before=f.monitor.accounts.get(stale.id);
  f.monitor.accounts.archiveDetachedAntigravityClones(a=>a.id===stale.id);
  assert.deepEqual(f.monitor.accounts.get(stale.id),before);
  await f.monitor.close();await f.open();
  assert.equal(f.monitor.accounts.get(stale.id),undefined);
  assert.equal(existsSync(folder),false);
  assert.ok(existsSync(f.monitor.accounts.configPath(source)));
 }finally{await f.close();}
});

test('removing a managed Claude clone deletes only its team-owned member folder and retains the original', async ()=>{
 const f=await fixture();
 try {
  const source=f.monitor.accounts.create({name:'Claude source',provider:'claude'});
  const original=f.monitor.accounts.configPath(source);
  const team=(await f.request('/teams','POST',{name:'Claude clone team',path:join(f.root,'Claude clones'),accountIds:[source.id,f.sources[0].id]})).body;
  const member=(await f.request('/agents?teamId='+team.id)).body.agents.find(a=>a.provider==='claude');
  assert.ok(member);assert.ok(existsSync(member.path));assert.ok(existsSync(original));
  assert.equal((await f.request('/teams/'+team.id+'/members/'+member.id,'DELETE')).status,200);
  assert.equal(existsSync(member.path),false);assert.ok(existsSync(original));
  assert.ok(f.monitor.accounts.get(source.id));assert.equal(f.monitor.accounts.get(member.accountId),undefined);
 }finally{await f.close();}
});

test('deleting a Leader removes it from every stopped session roster and requires an explicit replacement without losing history', async () => {
  const f=await fixture();
  try {
    const team=(await f.request('/teams','POST',{name:'Roster repair',path:join(f.root,'roster-repair'),accountIds:f.sources.map(source=>source.id)})).body;
    const [leader,worker,other]=team.members.map(member=>member.id);
    assert.equal((await f.request('/teams/'+team.id+'/leader','PUT',{leaderId:leader})).status,200);
    f.monitor.accounts.cliCommand=()=>process.execPath;
    let ordinal=0;f.monitor.terminals.create=()=>({id:'repair-'+(++ordinal),status:'running',createdAt:new Date().toISOString()});
    const made=[];
    for (let i=0;i<2;i++) {
      const result=await f.request('/team-runs','POST',{teamId:team.id,name:'Saved '+i,cwd:f.root,prompt:'Fixture question',coordinationPrompt:'Coordinate',agentIds:[leader,worker,other],leaderId:leader});
      assert.equal(result.status,201,JSON.stringify(result.body));
      const file=join(f.root,'team-runs',result.body.run.id,'state.json');
      const snapshot=JSON.stringify({status:'stopped',messages:[{kind:'task',agentId:'user',text:'History'},{kind:'result',agentId:leader,text:'Old result'}],harness:{requests:[]}});
      writeFileSync(file,snapshot); made.push({id:result.body.session.id,file,snapshot});
    }
    assert.equal((await f.request('/teams/'+team.id+'/members/'+leader,'DELETE')).status,200);
    for(const {id,file,snapshot} of made) {
      const endpoint='/team-runs/'+id;
      const view=(await f.request(endpoint)).body;
      assert.equal(view.requiresMemberConfiguration,true);
      assert.equal(view.leaderId,null);
      assert.deepEqual(view.members.map(m=>m.id),[worker,other]);
      assert.ok(view.historicalMembers.some(m=>m.id===leader));
      assert.equal(readFileSync(file,'utf8'),snapshot);
      const config=(await f.request(endpoint+'/configuration')).body;
      assert.equal(config.requiresMemberConfiguration,true);
      assert.equal(config.leaderId,null);
      assert.deepEqual(config.agentIds,[worker,other]);
      const denied=await f.request(endpoint+'/resume','POST',{});
      assert.equal(denied.status,409,JSON.stringify(denied.body));
      assert.match(denied.body.error,/Cấu hình phiên/);
      const repaired=await f.request(endpoint+'/configuration','PUT',{...config,leaderId:worker});
      assert.equal(repaired.status,200,JSON.stringify(repaired.body));
      assert.equal(repaired.body.leaderId,worker);
      assert.equal(repaired.body.requiresMemberConfiguration,false);
      assert.equal(readFileSync(file,'utf8'),snapshot);
    }
    // Removing just the Worker retains the new Leader and blocks execution
    // until enough available participants are chosen.
    assert.equal((await f.request('/teams/'+team.id+'/members/'+other,'DELETE')).status,200);
    const config=(await f.request('/team-runs/'+made[0].id+'/configuration')).body;
    assert.equal(config.leaderId,worker);assert.deepEqual(config.agentIds,[worker]);assert.equal(config.requiresMemberConfiguration,true);
  } finally {await f.close();}
});

test('removing a Worker and saving an otherwise unchanged smaller roster repairs the run; re-adding a shared agent never selects it automatically',async()=>{
 const f=await fixture();
 try {
  const path=f.monitor.accounts.configPath(f.sources[0]);
  const team=(await f.request('/teams/import','POST',{path})).body;
  await f.request('/teams/'+team.id+'/members','POST',{accountIds:[f.sources[1].id,f.sources[2].id]});
  const catalog=(await f.request('/agents?teamId='+team.id)).body;
  const [leader,worker,removed]=catalog.agents.map(row=>row.id);
  f.monitor.accounts.cliCommand=()=>process.execPath;
  f.monitor.terminals.create=()=>({id:'shared-repair',status:'running',createdAt:new Date().toISOString()});
  const result=await f.request('/team-runs','POST',{teamId:team.id,name:'Saved run',cwd:f.root,prompt:'Fixture',coordinationPrompt:'Coordinate',agentIds:[leader,worker,removed],leaderId:leader});
  assert.equal(result.status,201,JSON.stringify(result.body));
  const endpoint='/team-runs/shared-repair/configuration';
  const target=catalog.agents.find(row=>row.id===removed);
  assert.equal((await f.request('/teams/'+team.id+'/members/'+removed,'DELETE')).status,200);
  assert.equal((await f.request('/teams/'+team.id+'/members','POST',{accountIds:[target.accountId]})).status,200);
  const config=(await f.request(endpoint)).body;
  assert.equal(config.requiresMemberConfiguration,true);
  assert.deepEqual(config.agentIds,[leader,worker]);
  const repaired=await f.request(endpoint,'PUT',config);
  assert.equal(repaired.status,200,JSON.stringify(repaired.body));
  assert.equal(repaired.body.requiresMemberConfiguration,false);
  assert.deepEqual(repaired.body.agentIds,[leader,worker]);
 }finally{await f.close();}
});
