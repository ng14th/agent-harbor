import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, renameSync, rmSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { openStore } from '../server/infrastructure/store.js';
import { createAccounts } from '../server/modules/accounts/accounts.js';
import { createTeams } from '../server/modules/teams/teams.js';
import { teamAgentName } from '../common/agent-names.js';

test('teams clone default accounts with English names and preserve custom member names', t => {
  const root = realpathSync(mkdtempSync('/tmp/tm-team-names-'));
  const previous = { CODEX_HOME: process.env.CODEX_HOME, CLAUDE_CONFIG_DIR: process.env.CLAUDE_CONFIG_DIR };
  for (const [key, folder] of [['CODEX_HOME', '.codex'], ['CLAUDE_CONFIG_DIR', '.claude']]) { process.env[key] = join(root, folder); mkdirSync(process.env[key]); }
  const store = openStore(root), accounts = createAccounts(store, root, root), teams = createTeams(store, root, accounts, { list: () => [] });
  t.after(() => {
    store.db.close(); rmSync(root, { recursive: true, force: true });
    for (const [key, value] of Object.entries(previous)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
  });
  const team = teams.folders.create({ name: 'English defaults', path: join(root, 'team'), accountIds: ['mac-codex', 'mac-claude'] });
  assert.ok(team.members.every(member => /^\d+-default-on-(mac|host)$/.test(member.id)));
  assert.ok(team.members.every(member => /^Default on (Mac|host)$/.test(member.name)));
  let catalog = teams.library(team.id);
  assert.ok(catalog.agents.every(agent => /^Default on (Mac|host)$/.test(agent.name)));
  const original = catalog.agents[0], oldId = '1-m-c-nh-tr-n-mac';
  const legacyPath = join(team.agentsPath, oldId);
  renameSync(original.path, legacyPath);
  const file = join(legacyPath, 'config.json'), config = JSON.parse(readFileSync(file, 'utf8'));
  delete config.name; writeFileSync(file, JSON.stringify(config));
  const saved = readFileSync(file, 'utf8');
  catalog = teams.library(team.id);
  const repaired = catalog.agents.find(agent => agent.id === oldId);
  assert.equal(repaired.name, '1-default-on-mac');
  assert.equal(readFileSync(file, 'utf8'), saved, 'reading a legacy member does not rewrite its identity or profile');
  writeFileSync(file, JSON.stringify({ ...config, name: 'Trợ lý riêng' }));
  assert.equal(teams.library(team.id).agents.find(agent => agent.id === oldId).name, 'Trợ lý riêng');
});

test('old run snapshots get readable default names without altering IDs or explicit names', () => {
  const member = { id: '2-m-c-nh-tr-n-m-y-ch', name: '2-m-c-nh-tr-n-m-y-ch' };
  assert.equal(teamAgentName(member), '2-default-on-host');
  assert.equal(member.id, '2-m-c-nh-tr-n-m-y-ch');
  assert.equal(teamAgentName({ ...member, name: 'Tên tự đặt' }), 'Tên tự đặt');
  assert.equal(teamAgentName({ id: 'worker', name: 'worker' }), 'worker');
});
