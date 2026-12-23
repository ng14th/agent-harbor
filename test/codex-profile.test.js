import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { codexProfile, codexSelection, localizeCodexCatalog } from '../server/modules/accounts/codex-profile.js';
import { createAccounts } from '../server/modules/accounts/accounts.js';
import { openStore } from '../server/infrastructure/store.js';
import { createTeams } from '../server/modules/teams/teams.js';
import { createModelCatalog } from '../server/modules/accounts/codex-models.js';
import { createAgentSessions } from '../server/modules/agents/agent-sessions.js';

function fixture() {
  const root = realpathSync(mkdtempSync('/tmp/codex-profile-')), home = join(root, 'home'); mkdirSync(home);
  const store = openStore(join(root, 'data'));
  const accounts = createAccounts(store, join(root, 'data'), home);
  return { root, home, store, accounts, close() { store.db.close(); rmSync(root, { recursive: true, force: true }); } };
}

test('private TOML model and effort override legacy agent defaults, while an empty profile leaves CLI defaults intact', () => {
  const f = fixture();
  try {
    const account = f.accounts.create({ name: 'Codex', provider: 'codex' }), path = f.accounts.configPath(account);
    assert.deepEqual(codexSelection(codexProfile(path)), { model: 'default', effort: null });
    writeFileSync(join(path, 'config.toml'), 'model = "private-model"\nmodel_reasoning_effort = "high"\n');
    assert.deepEqual(codexSelection(codexProfile(path), { model: 'legacy-model', effort: 'none' }), { model: 'private-model', effort: 'high' });
    writeFileSync(join(path, 'config.toml'), 'model = "private-model"\n');
    assert.deepEqual(codexSelection(codexProfile(path), { model: 'legacy-model', effort: 'none' }), { model: 'private-model', effort: null });
    const library = join(f.root, 'library'), member = join(library, 'worker'); mkdirSync(member, { recursive: true });
    writeFileSync(join(member, 'config.json'), JSON.stringify({ accountId: account.id, model: 'legacy-model', effort: 'none' }));
    writeFileSync(join(member, 'agent.md'), 'Role');
    const teams = createTeams(f.store, join(f.root, 'data'), f.accounts, { list: () => [] });
    teams.configure({ path: library });
    const agent = teams.library().agents[0];
    assert.equal(agent.model, 'private-model'); assert.equal(agent.effort, null);
    writeFileSync(join(path, 'config.toml'), 'model = "changed-model"\nmodel_reasoning_effort = "medium"\n');
    const updated = teams.library().agents[0];
    assert.equal(updated.model, 'changed-model'); assert.equal(updated.effort, 'medium'); assert.notEqual(updated.revision, agent.revision);
  } finally { f.close(); }
});

test('cloned agents get independent configured catalogs and preserve their own model and effort', () => {
  const f = fixture();
  try {
    const source = f.accounts.create({ name: 'Source', provider: 'codex' }), sourcePath = f.accounts.configPath(source);
    writeFileSync(join(sourcePath, 'catalog.json'), JSON.stringify({ models: [{ slug: 'private-model' }] }));
    writeFileSync(join(sourcePath, 'config.toml'), 'model = "private-model"\nmodel_reasoning_effort = "high"\nmodel_catalog_json = "catalog.json"\n');
    const clone = f.accounts.copyProfile(source, 'Clone', join(f.root, 'clone'));
    const cloned = codexProfile(f.accounts.configPath(clone));
    assert.equal(cloned.catalog, join(f.root, 'clone', 'codex-models.json'));
    assert.deepEqual(codexSelection(cloned), { model: 'private-model', effort: 'high' });
    writeFileSync(join(sourcePath, 'catalog.json'), '{"models":[]}');
    assert.equal(JSON.parse(readFileSync(cloned.catalog, 'utf8')).models[0].slug, 'private-model');
  } finally { f.close(); }
});

test('model catalogs use the selected CODEX_HOME and refresh when its catalog changes', async () => {
  const f = fixture(), oldPath = process.env.PATH;
  try {
    const bin = join(f.root, 'bin'); mkdirSync(bin);
    writeFileSync(join(bin, 'codex'), `#!${process.execPath}
      const fs = require('node:fs'), path = require('node:path');
      require('node:readline').createInterface({ input: process.stdin }).on('line', line => {
        const m = JSON.parse(line);
        if (m.method === 'initialize') console.log(JSON.stringify({ id: m.id, result: {} }));
        if (m.method === 'model/list') {
          const model = JSON.parse(fs.readFileSync(path.join(process.env.CODEX_HOME, 'catalog.json'))).model;
          console.log(JSON.stringify({ id: m.id, result: { data: [{ model, supportedReasoningEfforts: [{ reasoningEffort: 'high' }] }] } }));
        }
      });
    `, { mode: 0o700 });
    process.env.PATH = bin + ':' + oldPath;
    const catalog = createModelCatalog(f.accounts);
    const accounts = ['first', 'second'].map(name => {
      const account = f.accounts.create({ name, provider: 'codex' }), path = f.accounts.configPath(account);
      writeFileSync(join(path, 'config.toml'), 'model_catalog_json = "catalog.json"\n');
      writeFileSync(join(path, 'catalog.json'), JSON.stringify({ model: name }));
      return account;
    });
    assert.equal((await catalog(accounts[0]))[0].id, 'first');
    assert.equal((await catalog(accounts[1]))[0].id, 'second');
    writeFileSync(join(f.accounts.configPath(accounts[0]), 'catalog.json'), '{"model":"updated-model"}');
    assert.equal((await catalog(accounts[0]))[0].id, 'updated-model');
  } finally { process.env.PATH = oldPath; f.close(); }
});

test('native turns use private TOML model and effort instead of stale job snapshots', async () => {
  const f = fixture(); let runtime;
  try {
    const account = f.accounts.create({ name: 'Codex', provider: 'codex' }), path = f.accounts.configPath(account);
    writeFileSync(join(path, 'config.toml'), 'model = "private-model"\nmodel_reasoning_effort = "high"\n');
    const script = join(f.root, 'cli.cjs');
    writeFileSync(script, `
      const send = value => console.log(JSON.stringify(value));
      require('node:readline').createInterface({ input: process.stdin }).on('line', line => {
        const m = JSON.parse(line);
        if (m.method === 'initialize') send({ id: m.id, result: {} });
        if (m.method === 'thread/start') { if (m.params.model !== 'private-model') process.exit(9); send({ id: m.id, result: { thread: { id: 'private-thread' } } }); }
        if (m.method === 'turn/start') {
          if (m.params.effort !== 'high') process.exit(10);
          send({ id: m.id, result: { turn: { id: 'private-turn' } } });
          send({ method: 'item/completed', params: { threadId: 'private-thread', item: { type: 'agentMessage', text: 'OK' } } });
          send({ method: 'turn/completed', params: { threadId: 'private-thread', turn: { id: 'private-turn', status: 'completed' } } });
        }
      });
    `);
    const member = { id: 'worker', name: 'Worker', provider: 'codex', model: 'legacy-model', effort: 'none', command: process.execPath, args: [script], scope: f.accounts.environment(account) };
    runtime = createAgentSessions({ path: f.root, cwd: f.root, members: [member] });
    assert.equal(await runtime.request(member, () => 'Test', 0, false, {}), 'OK');
  } finally { runtime?.close(); f.close(); }
});

test('existing external catalogs are copied into the agent profile without changing the source', () => {
  const f = fixture();
  try {
    const source = join(f.root, 'shared-catalog.json'); writeFileSync(source, '{"models":[{"slug":"own-model"}]}');
    const account = f.accounts.create({ name: 'Codex', provider: 'codex' }), path = f.accounts.configPath(account);
    writeFileSync(join(path, 'config.toml'), 'model = "own-model"\nmodel_catalog_json = ' + JSON.stringify(source) + '\n');
    const profile = localizeCodexCatalog(path);
    assert.equal(profile.catalog, join(path, 'codex-models.json'));
    assert.equal(readFileSync(profile.catalog, 'utf8'), readFileSync(source, 'utf8'));
    writeFileSync(source, '{"models":[]}');
    assert.equal(JSON.parse(readFileSync(profile.catalog, 'utf8')).models[0].slug, 'own-model');
    assert.deepEqual(localizeCodexCatalog(path), profile);
  } finally { f.close(); }
});

test('editing an older agent creates its missing CLI config alongside its metadata', async () => {
  const f = fixture();
  try {
    const account = f.accounts.create({ name: 'Codex', provider: 'codex' }), path = f.accounts.configPath(account);
    rmSync(join(path, 'config.toml'));
    const library = join(f.root, 'library'), member = join(library, 'worker'); mkdirSync(member, { recursive: true });
    writeFileSync(join(member, 'config.json'), JSON.stringify({ accountId: account.id, model: 'legacy-model' }));
    writeFileSync(join(member, 'agent.md'), 'Role');
    const teams = createTeams(f.store, join(f.root, 'data'), f.accounts, { list: () => [] });
    const agent = teams.configure({ path: library }).agents[0];
    const updated = await teams.update(agent.id, { revision: agent.revision, name: 'Renamed', model: agent.model, effort: null, instructions: 'Role' });
    assert.equal(updated.name, 'Renamed'); assert.equal(updated.model, 'legacy-model');
    assert.equal(codexProfile(path).config.model, 'legacy-model');
  } finally { f.close(); }
});


test('metadata-only saves repair incomplete legacy CLI model/effort and subsequently leave initialized TOML intact', async () => {
  const f = fixture();
  try {
    const account = f.accounts.create({ name: 'Codex', provider: 'codex' }), path = f.accounts.configPath(account);
    const file = join(path, 'config.toml');
    const library = join(f.root, 'library'), member = join(library, 'worker'); mkdirSync(member, { recursive: true });
    writeFileSync(file, '# retain native setting\ncheck_for_update_on_startup = false\n');
    writeFileSync(join(member, 'config.json'), JSON.stringify({ accountId: account.id, model: 'legacy-model', effort: 'high' }));
    writeFileSync(join(member, 'agent.md'), 'Role');
    const teams = createTeams(f.store, join(f.root, 'data'), f.accounts, { list: () => [] });
    const agent = teams.configure({ path: library }).agents[0];
    // Even an unchanged save must migrate legacy fallback into the real CLI.
    const updated = await teams.update(agent.id, { revision: agent.revision, model: agent.model, effort: agent.effort, instructions: agent.instructions });
    assert.equal(codexProfile(path).config.model, 'legacy-model');
    assert.equal(codexProfile(path).config.model_reasoning_effort, 'high');
    assert.equal(codexProfile(path).config.check_for_update_on_startup, false);
    const established = readFileSync(file, 'utf8') + '\n# user format survives metadata-only change\n';
    writeFileSync(file, established);
    const current = teams.library().agents[0];
    const renamed = await teams.update(updated.id, { revision: current.revision, name: 'Renamed', model: current.model, effort: current.effort, instructions: current.instructions, accessMode:'ask-leader' });
    assert.equal(renamed.name, 'Renamed'); assert.equal(renamed.accessMode, 'ask-leader');
    assert.equal(readFileSync(file, 'utf8'), established);
  } finally { f.close(); }
});
