import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, realpathSync, existsSync, rmSync, lstatSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { createTeams } from '../server/modules/teams/teams.js';
import { sharedProviderFields, prepareSharedProvider } from '../server/modules/accounts/shared-provider.js';
import { legacyCoordinationPrompt } from '../server/modules/teams/team-prompts.js';

function fixture(coordinationPrompt) {
  const root = mkdtempSync('/tmp/tm-shared-provider-'), library = join(root, 'agents'), skills = join(root, 'skills');
  mkdirSync(library); mkdirSync(skills);
  const data = new Map([['agentLibrary', { path: library, coordinationPrompt }]]);
  const profiles = ['codex', 'codex', 'claude', 'gemini'].map((provider, i) => ({ id: 'account-' + i, provider, name: provider + i, path: join(root, 'profile-' + i) }));
  for (const account of profiles) {
    mkdirSync(account.path);
    const path = join(library, account.name); mkdirSync(path);
    writeFileSync(join(path, 'agent.md'), 'Private role');
    writeFileSync(join(path, 'config.json'), JSON.stringify({ provider: account.provider, accountId: account.id, model: 'fixture', skillsPath: skills, skillsPaths: [skills], custom: 'KEEP' }));
  }
  const accounts = { modelSelection: () => ({ model: 'default', effort: null, revision: 'fixture' }), snapshot: account => ({ rootAccountId: account.id }), list: () => profiles, get: id => profiles.find(row => row.id === id), configPath: account => account.path, cliCommand: () => process.execPath, environment: () => ({ values: {}, remove: [] }), args: () => [] };
  const terminals = { list: () => [], create: () => ({ id: 'fixture-session' }) };
  const store = { get: key => data.get(key), set: (key, value) => data.set(key, value) };
  const teams = createTeams(store, root, accounts, terminals);
  const configFile = account => join(library, account.name, 'config.json');
  return { root, library, skills, profiles, teams, configFile, store };
}

test('the previous default coordination prompt upgrades to worker consultation while custom guidance is preserved', () => {
  const f = fixture(legacyCoordinationPrompt);
  try {
    assert.match(f.teams.library().coordinationPrompt, /rủi ro cao, khó kiểm soát hoặc phức tạp/);
    f.store.set('agentLibrary', { path: f.library, coordinationPrompt: 'Custom exact coordination rules' });
    assert.equal(f.teams.library().coordinationPrompt, 'Custom exact coordination rules');
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test('provider-scoped shared sources update matching agents only and preserve skills and other fields', () => {
  const f = fixture();
  try {
    const source = join(f.root, 'shared'); mkdirSync(source);
    for (const provider of ['codex', 'claude', 'gemini']) {
      const before = f.profiles.map(a => readFileSync(f.configFile(a), 'utf8'));
      const field = sharedProviderFields[provider];
      const result = f.teams.setSkills({ provider, [field]: source });
      assert.equal(result.updated, provider === 'codex' ? 2 : 1);
      assert.equal(result[field], realpathSync(source));
      for (const [i, account] of f.profiles.entries()) {
        const raw = readFileSync(f.configFile(account), 'utf8'), config = JSON.parse(raw);
        if (account.provider !== provider) assert.equal(raw, before[i]);
        else assert.equal(config[field], realpathSync(source));
        assert.deepEqual(config.skillsPaths, [f.skills]); assert.equal(config.custom, 'KEEP');
      }
    }
    const reopened = f.teams.library();
    assert.ok(reopened.sharedCodexPath && reopened.sharedClaudePath && reopened.sharedGeminiPath);
    f.teams.setSkills({ provider: 'claude', sharedClaudePath: '' });
    assert.equal(f.teams.library().sharedClaudePath, '');
    assert.ok(f.teams.library().sharedCodexPath);
    const geminiBefore = readFileSync(f.configFile(f.profiles[3]), 'utf8');
    f.teams.setSkills({ provider: 'codex', paths: [] });
    assert.equal(readFileSync(f.configFile(f.profiles[3]), 'utf8'), geminiBefore);
    for (const invalid of [{ provider: 'shell', paths: [] }, { provider: 'claude', sharedCodexPath: source }, { provider: 'gemini', sharedGeminiPath: null }, { provider: 'claude', sharedClaudePath: 'relative' }, {}]) assert.throws(() => f.teams.setSkills(invalid));
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

for (const provider of ['claude', 'gemini']) test(`${provider} shares assets and guidance while auth, settings and private resources stay private`, () => {
  const f = fixture();
  try {
    const source = join(f.root, 'shared'), profile = f.profiles.find(a => a.provider === provider).path;
    const home = provider === 'gemini' ? join(profile, '.gemini') : profile;
    const guide = provider === 'claude' ? 'CLAUDE.md' : 'GEMINI.md';
    for (const path of [source, home, join(source, 'skills/demo'), join(source, 'commands'), join(home, 'skills/private')]) mkdirSync(path, { recursive: true });
    writeFileSync(join(source, guide), 'SHARED_GUIDE');
    writeFileSync(join(source, 'auth.json'), 'SOURCE_SECRET'); writeFileSync(join(source, 'settings.json'), 'SOURCE_SETTINGS_SECRET');
    writeFileSync(join(home, 'auth.json'), 'PRIVATE_AUTH'); writeFileSync(join(home, 'settings.json'), 'PRIVATE_SETTINGS');
    writeFileSync(join(home, 'skills/private/SKILL.md'), 'PRIVATE_SKILL');
    const result = prepareSharedProvider(provider, source, profile);
    assert.ok(result.instructions.includes(realpathSync(source))); assert.doesNotMatch(result.instructions, /SHARED_GUIDE|CLAUDE\.md|GEMINI\.md/); assert.doesNotMatch(JSON.stringify(result), /SECRET/);
    assert.equal(realpathSync(join(home, 'skills/demo')), realpathSync(join(source, 'skills/demo')));
    assert.equal(realpathSync(join(home, 'commands')), realpathSync(join(source, 'commands')));
    assert.equal(readFileSync(join(home, 'auth.json'), 'utf8'), 'PRIVATE_AUTH');
    assert.equal(readFileSync(join(home, 'settings.json'), 'utf8'), 'PRIVATE_SETTINGS');
    prepareSharedProvider(provider, '', profile);
    assert.ok(!existsSync(join(home, 'skills/demo'))); assert.ok(!existsSync(join(home, 'commands')));
    assert.equal(readFileSync(join(home, 'skills/private/SKILL.md'), 'utf8'), 'PRIVATE_SKILL');
    // An existing private symlink must not be merged into or replaced.
    const external = join(f.root, 'private-commands'); mkdirSync(external); symlinkSync(external, join(home, 'commands'));
    prepareSharedProvider(provider, source, profile);
    assert.ok(lstatSync(join(home, 'commands')).isSymbolicLink());
    assert.equal(realpathSync(join(home, 'commands')), realpathSync(external));
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test('new team jobs use each provider source and an existing job snapshot stays unchanged after settings change', () => {
  const f = fixture();
  try {
    for (const provider of ['codex', 'claude', 'gemini']) {
      const source = join(f.root, 'shared-' + provider); mkdirSync(source);
      writeFileSync(join(source, { codex: 'AGENTS.md', claude: 'CLAUDE.md', gemini: 'GEMINI.md' }[provider]), 'GUIDE_' + provider);
      f.teams.setSkills({ provider, [sharedProviderFields[provider]]: source });
    }
    const result = f.teams.start({ name: 'Fixture', cwd: f.root, prompt: 'Test', coordinationPrompt: 'Coordinate', agentIds: ['codex0', 'claude2', 'gemini3'], leaderId: 'codex0' }, new Set());
    const file = join(f.root, 'team-runs', result.run.id, 'job.json'), original = readFileSync(file, 'utf8');
    for (const member of JSON.parse(original).members) { assert.ok(member.sharedInstructions.includes(realpathSync(join(f.root, 'shared-' + member.provider)))); assert.doesNotMatch(member.sharedInstructions, /GUIDE_/); }
    f.teams.setSkills({ provider: 'gemini', sharedGeminiPath: '' });
    assert.equal(readFileSync(file, 'utf8'), original);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});
