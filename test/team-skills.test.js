import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, statSync, readdirSync, realpathSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { openStore } from '../server/infrastructure/store.js';
import { createAccounts } from '../server/modules/accounts/accounts.js';
import { createTeams } from '../server/modules/teams/teams.js';

function fixture() {
  const root = realpathSync(mkdtempSync('/tmp/tm-team-skills-')), library = join(root, 'agents'); mkdirSync(library);
  const skills = ['shared-one', 'shared-two', 'personal'].map(name => { const path = join(root, name); mkdirSync(path); return path; });
  const f = { root, library, skills };
  f.open = () => {
    f.store = openStore(root); f.accounts = createAccounts(f.store, root, root);
    f.teams = createTeams(f.store, root, f.accounts, { list: () => [], create: () => ({ id: 'fixture-session', createdAt: new Date().toISOString() }) });
  };
  f.open();
  f.sources = [0, 1, 2, 3].map(i => f.accounts.create({ name: 'Agent ' + i, provider: 'codex' }));
  for (const [i, source] of f.sources.slice(0, 2).entries()) {
    const path = join(library, 'agent-' + i); mkdirSync(path);
    writeFileSync(join(path, 'agent.md'), 'Original role');
    writeFileSync(join(path, 'config.json'), JSON.stringify({ accountId: source.id, model: 'default', skillsPaths: [skills[0]], accessMode: 'ask-leader', custom: 'KEEP' }));
  }
  f.teams.configure({ path: library });
  f.close = () => { f.store.db.close(); rmSync(root, { recursive: true, force: true }); };
  return f;
}

test('team configuration copies shared and personal skills; starting a session uses only the prepared local resources', () => {
  const f = fixture();
  try {
    const claude = f.accounts.create({ name: 'Claude', provider: 'claude' });
    const api = f.accounts.create({ name: 'Codex API', provider: 'codex', connectionMode: 'api', authMode: 'api-key', apiKey: 'fixture-key', model: 'fixture' });
    const team = f.teams.folders.create({ name: 'Local', path: join(f.root, 'Local'), accountIds: [f.sources[0].id, claude.id, api.id] });
    const source = join(f.root, 'shared-codex'); mkdirSync(source);
    writeFileSync(join(source, 'config.toml'), '[plugins."demo@local"]\nenabled=true\n');
    for (const [path, content] of [[f.skills[0], 'COMMON'], [f.skills[2], 'PERSONAL']]) {
      mkdirSync(join(path, 'demo'));
      writeFileSync(join(path, 'demo/SKILL.md'), content);
    }
    f.teams.setSkills({ paths: [f.skills[0]], sharedCodexPath: source }, team.id);
    let catalog = f.teams.library(team.id);
    for (const agent of catalog.agents) {
      f.teams.setPersonalSkills(agent.id, { paths: [f.skills[2]], revision: agent.skillsRevision }, team.id);
      assert.equal(readFileSync(join(agent.path, 'skills/demo/SKILL.md'), 'utf8'), 'COMMON');
      assert.equal(readFileSync(join(agent.path, 'skills/agent-harbor-demo/SKILL.md'), 'utf8'), 'PERSONAL');
    }
    catalog = f.teams.library(team.id);
    writeFileSync(join(f.skills[0], 'demo/SKILL.md'), 'EXTERNAL EDIT');
    rmSync(source, { recursive: true });
    rmSync(f.skills[0], { recursive: true });
    rmSync(f.skills[2], { recursive: true });
    f.accounts.prepareResources = () => { throw new Error('Session must not synchronize shared resources'); };
    f.accounts.cliCommand = () => process.execPath;
    const { run } = f.teams.start({ teamId: team.id, name: 'Local', cwd: f.root, prompt: 'Work', coordinationPrompt: 'Coordinate', agentIds: catalog.agents.map(row => row.id), leaderId: catalog.agents[0].id }, new Set());
    const job = JSON.parse(readFileSync(join(f.root, 'team-runs', run.id, 'job.json'), 'utf8'));
    for (const member of job.members) {
      assert.deepEqual(member.skillsPaths, [join(member.path, 'skills')]);
      assert.equal(member.sharedResourcePath, '');
      assert.equal(member.sharedInstructions, '');
      assert.equal(member.resourceHome, member.path);
      assert.equal(readFileSync(join(member.path, 'skills/demo/SKILL.md'), 'utf8'), 'COMMON');
    }
    assert.ok(job.members.find(row => row.provider === 'codex').args.some(arg => arg.startsWith('plugins=')));
  } finally { f.close(); }
});

test('each provider materializes the native layout at creation, in team folders and on refresh', () => {
  const f = fixture();
  try {
    const layouts = [
      ['codex', 'CODEX_HOME', 'AGENTS.md', '', 'review.toml'],
      ['claude', 'CLAUDE_CONFIG_DIR', 'CLAUDE.md', '', 'review.md'],
      ['gemini', 'HOME', '.gemini/GEMINI.md', '.gemini/config', 'review.md'],
    ];
    const sources = layouts.map(([provider, , , base]) => {
      const account = f.accounts.create({ name: provider, provider });
      for (const folder of ['skills','rules','agents']) assert.ok(statSync(join(f.accounts.configPath(account),base,folder)).isDirectory());
      return account;
    });
    const team = f.teams.folders.create({ name: 'Layouts', path: join(f.root,'Layouts'), accountIds: sources.map(row => row.id) });
    const root = join(f.root,'resources');
    for (const folder of ['skills/demo','agents','rules']) mkdirSync(join(root,folder), { recursive: true });
    for (const name of ['skills/demo/SKILL.md','rules/style.md','agents/review.md','agents/review.toml']) writeFileSync(join(root,name),name);
    const { agents } = f.teams.setSkills({ paths: [root] }, team.id);
    assert.equal(agents.length, 3);
    writeFileSync(join(root,'skills/demo/SKILL.md'),'refresh');
    f.accounts.refreshResources();
    for (const [provider, env, guide, base, definition] of layouts) {
      const agent = agents.find(row => row.provider === provider);
      const runtime = f.accounts.environment(f.accounts.get(agent.accountId)).values[env];
      for (const path of [agent.path, runtime]) {
        assert.ok(readFileSync(join(path,guide),'utf8').includes(agent.instructions));
        assert.equal(readFileSync(join(path,base,'skills/demo/SKILL.md'),'utf8'),'refresh');
        assert.equal(readFileSync(join(path,base,'rules/style.md'),'utf8'),'rules/style.md');
        assert.deepEqual(readdirSync(join(path,base,'agents')), [definition]);
      }
    }
  } finally { f.close(); }
});

test('account Markdown imports persist the local path for all private provider homes', () => {
  const f = fixture();
  try {
    for (const [provider, guide] of [['codex','AGENTS.md'], ['claude','CLAUDE.md'], ['gemini','.gemini/GEMINI.md']]) {
      const source = join(f.root, 'import.md');
      writeFileSync(source, 'Imported');
      const account = f.accounts.create({ name: provider, provider, resources: { skillsPaths: [source] } });
      const home = f.accounts.configPath(account);
      assert.deepEqual(f.accounts.get(account.id).resources.skillsPaths, [join(home,'agent.md')]);
      writeFileSync(source, 'External edit');
      f.accounts.refreshResources();
      assert.equal(readFileSync(join(home, guide),'utf8'), 'Imported');
      writeFileSync(join(home,'agent.md'), 'My edit');
      f.accounts.refreshResources();
      assert.equal(readFileSync(join(home, guide),'utf8'), 'My edit');
    }
  } finally { f.close(); }
});

test('clones refresh real native copies from team directories without replacing imported Markdown', async () => {
  const f = fixture();
  try {
    const team = f.teams.folders.create({ name: 'Copies', path: join(f.root, 'Copies'), accountIds: [f.sources[0].id, f.sources[1].id] });
    const source = join(f.root, 'resources'), role = join(source, 'agent.md');
    mkdirSync(join(source, 'skills', 'demo', 'scripts'), { recursive: true });
    mkdirSync(join(source, 'rules', 'nested'), { recursive: true });
    writeFileSync(join(source, 'skills/demo/SKILL.md'), 'First');
    writeFileSync(join(source, 'skills/demo/scripts/run.sh'), 'script');
    writeFileSync(join(source, 'rules/nested/style.md'), 'Style');
    writeFileSync(role, 'Review');
    const [agent] = f.teams.setSkills({ paths: [join(source,'skills'), join(source,'rules')] }, team.id).agents;
    await f.teams.update(agent.id, { revision: agent.revision, model: agent.model, effort: agent.effort, instructions: readFileSync(role,'utf8') }, team.id);
    const home = f.accounts.configPath(f.accounts.get(agent.accountId));
    const visibleSkill = join(agent.path, 'skills/demo/SKILL.md');
    assert.equal(realpathSync(visibleSkill), visibleSkill);
    assert.equal(readFileSync(visibleSkill, 'utf8'), 'First');
    assert.equal(readFileSync(join(agent.path, 'rules/nested/style.md'), 'utf8'), 'Style');
    assert.equal(readFileSync(join(agent.path, 'AGENTS.md'), 'utf8'), readFileSync(join(home, 'AGENTS.md'), 'utf8'));
    assert.equal(statSync(join(agent.path, 'auth.json'), { throwIfNoEntry: false }), undefined);
    const skill = join(home, 'skills/demo/SKILL.md');
    assert.equal(realpathSync(skill), skill);
    assert.equal(readFileSync(join(home, 'skills/demo/scripts/run.sh'), 'utf8'), 'script');
    assert.equal(readFileSync(join(home, 'rules/nested/style.md'), 'utf8'), 'Style');
    writeFileSync(join(source,'skills/demo/SKILL.md'), 'Second');
    writeFileSync(role, 'Updated');
    rmSync(join(source,'rules/nested/style.md'));
    assert.equal(readFileSync(skill, 'utf8'), 'First');
    f.accounts.refreshResources();
    assert.equal(readFileSync(skill, 'utf8'), 'Second');
    assert.equal(readFileSync(visibleSkill, 'utf8'), 'Second');
    assert.equal(statSync(join(agent.path,'rules/nested/style.md'), { throwIfNoEntry:false }), undefined);
    assert.equal(readFileSync(join(home,'AGENTS.md'),'utf8'), 'Review');
    assert.equal(readFileSync(join(agent.path,'agent.md'),'utf8'), 'Review');
    assert.equal(readFileSync(join(home,'agent.md'),'utf8'), 'Review');
    writeFileSync(join(home,'agent.md'), 'Local edit');
    f.accounts.refreshResources();
    assert.equal(readFileSync(join(home,'AGENTS.md'),'utf8'), 'Local edit');
    assert.equal(statSync(join(home,'rules/nested/style.md'), { throwIfNoEntry:false }), undefined);
  } finally { f.close(); }
});

test('adding agents preserves pre-existing common skills and effective skills after restart and reopening', () => {
  const f = fixture();
  try {
    const team = f.teams.folders.create({ name: 'Growing', path: join(f.root, 'Growing'), accountIds: f.sources.slice(0, 2).map(source => source.id) });
    const before = f.teams.library(team.id);
    const files = before.agents.map(agent => join(agent.path, 'config.json')), originals = files.map(file => readFileSync(file));
    const key = 'teamSkills:' + before.path;
    assert.equal(f.store.get(key), null);
    f.teams.folders.addMembers(team.id, { accountIds: [f.sources[2].id] });
    let catalog = f.teams.library(team.id);
    assert.deepEqual(catalog.skillsPaths, [f.skills[0]]);
    assert.ok(catalog.agents.every(agent => agent.skillsPaths.includes(f.skills[0])));
    files.forEach((file, index) => assert.deepEqual(readFileSync(file), originals[index]));
    f.store.db.close(); f.open();
    assert.equal(f.teams.folders.open(team.path).id, team.id);
    catalog = f.teams.library(team.id);
    assert.equal(catalog.agents.length, 3); assert.deepEqual(catalog.skillsPaths, [f.skills[0]]);
    f.teams.setSkills({ paths: f.skills.slice(0, 2) }, team.id);
    const own = f.accounts.configPath(f.sources[3]);
    writeFileSync(join(own, 'agent.md'), 'Private role');
    const original = JSON.stringify({ accountId: f.sources[3].id, model: 'default', skillsPaths: [f.skills[2]], custom: 'PRIVATE' });
    writeFileSync(join(own, 'config.json'), original);
    f.teams.folders.addMembers(team.id, { accountIds: [f.sources[3].id] });
    catalog = f.teams.library(team.id);
    assert.deepEqual(catalog.skillsPaths, f.skills.slice(0, 2));
    const added = catalog.agents.find(agent => agent.accountName.endsWith('Agent 3'));
    assert.deepEqual(new Set(added.skillsPaths), new Set(f.skills));
    assert.equal(readFileSync(join(own, 'config.json'), 'utf8'), original);
    f.teams.setSkills({ paths: [] }, team.id);
    assert.deepEqual(f.teams.library(team.id).skillsPaths, []);
  } finally { f.close(); }
});

test('linked members inherit team skills without rewriting their original profile, and team selections remain isolated', () => {
  const f = fixture();
  try {
    const first = f.teams.folders.open(f.accounts.configPath(f.sources[0]));
    f.teams.setSkills({ paths: [f.skills[0]] }, first.id);
    const second = f.teams.folders.open(f.accounts.configPath(f.sources[1]));
    f.teams.setSkills({ paths: [f.skills[1]] }, second.id);
    const source = f.accounts.configPath(f.sources[2]), files = readdirSync(source);
    const snapshots = files.map(file => statSync(join(source,file)).isFile() ? readFileSync(join(source, file)) : null);
    f.teams.folders.addMembers(first.id, { accountIds: [f.sources[2].id] });
    assert.deepEqual(readdirSync(source), files);
    files.forEach((file, index) => { if (snapshots[index]) assert.deepEqual(readFileSync(join(source, file)), snapshots[index]); });
    assert.deepEqual(f.teams.library(first.id).skillsPaths, [f.skills[0]]);
    assert.ok(f.teams.library(first.id).agents.every(agent => agent.skillsPaths.includes(f.skills[0])));
    assert.deepEqual(f.teams.library(second.id).skillsPaths, [f.skills[1]]);
    f.store.db.close(); f.open();
    assert.deepEqual(f.teams.library(first.id).skillsPaths, [f.skills[0]]);
    assert.deepEqual(f.teams.library(second.id).skillsPaths, [f.skills[1]]);
  } finally { f.close(); }
});

test('a failed shared-skills metadata write restores agent files and the previous team selection', () => {
  const f = fixture();
  try {
    f.teams.setSkills({ paths: [f.skills[0]] });
    const catalog = f.teams.library(), files = catalog.agents.map(agent => join(agent.path, 'config.json'));
    const snapshots = files.map(file => readFileSync(file)), set = f.store.set;
    f.store.set = (key, value) => { if (key.startsWith('teamSkills:')) throw new Error('Metadata save failed'); return set(key, value); };
    assert.throws(() => f.teams.setSkills({ paths: [f.skills[1]] }), /Metadata save failed/);
    files.forEach((file, index) => assert.deepEqual(readFileSync(file), snapshots[index]));
    assert.deepEqual(f.teams.library().skillsPaths, [f.skills[0]]);
  } finally { f.close(); }
});

test('removing one saved team directory preserves personal overlap, per-team scope and new members', () => {
  const f = fixture();
  try {
    const ids = f.sources.slice(0, 2).map(row => row.id);
    const first = f.teams.folders.create({ name: 'First', path: join(f.root, 'First'), accountIds: ids });
    const second = f.teams.folders.create({ name: 'Second', path: join(f.root, 'Second'), accountIds: ids });
    f.teams.setSkills({ paths: f.skills.slice(0, 2) }, first.id);
    const [a, b] = f.teams.library(first.id).agents;
    assert.deepEqual(a.personalSkillsPaths, []);
    const updated = f.teams.setPersonalSkills(a.id, { paths: [f.skills[0], f.skills[2], f.skills[2] + '/'], revision: a.skillsRevision }, first.id);
    assert.deepEqual(updated.personalSkillsPaths, [f.skills[0], f.skills[2]]);
    assert.throws(() => f.teams.setPersonalSkills(a.id, { paths: [], revision: a.skillsRevision }, first.id), { status: 409 });
    assert.throws(() => f.teams.setPersonalSkills(b.id, { paths: ['relative'], revision: b.skillsRevision }, first.id), /skillsPaths/);
    const info = f.teams.setSkills({ removePath: f.skills[0] }, first.id);
    assert.deepEqual(info.skillsPaths, [f.skills[1]]);
    assert.deepEqual(info.agents.find(row => row.id === a.id).skillsPaths, [f.skills[1], f.skills[0], f.skills[2]]);
    assert.deepEqual(info.agents.find(row => row.id === b.id).skillsPaths, [f.skills[1]]);
    f.teams.folders.addMembers(first.id, { accountIds: [f.sources[2].id] });
    assert.deepEqual(f.teams.library(first.id).agents.find(row => ![a.id, b.id].includes(row.id)).skillsPaths, [f.skills[1]]);
    assert.ok(f.teams.library(second.id).agents.every(row => !row.personalSkillsPaths.length));
    f.store.db.close(); f.open();
    const reloaded = f.teams.library(first.id).agents.find(row => row.id === a.id);
    assert.deepEqual(reloaded.personalSkillsPaths, updated.personalSkillsPaths);
    f.teams.setSkills({ removePath: f.skills[1] }, first.id);
    const cleared = f.teams.setPersonalSkills(a.id, { paths: [], revision: reloaded.skillsRevision }, first.id);
    assert.deepEqual(cleared.skillsPaths, []);
    assert.deepEqual(f.teams.library(first.id).skillsPaths, []);
  } finally { f.close(); }
});

test('the same linked account can have different personal skills in different teams without modifying its profile', () => {
  const f = fixture();
  try {
    const first = f.teams.folders.open(f.accounts.configPath(f.sources[0]));
    const second = f.teams.folders.open(f.accounts.configPath(f.sources[1]));
    for (const team of [first, second]) f.teams.folders.addMembers(team.id, { accountIds: [f.sources[2].id] });
    const [a, b] = [first, second].map(team => f.teams.library(team.id).agents.find(row => row.accountId === f.sources[2].id));
    const originals = readdirSync(a.path);
    f.teams.setPersonalSkills(a.id, { paths: [f.skills[2]], revision: a.skillsRevision }, first.id);
    assert.deepEqual(readdirSync(a.path), originals);
    assert.deepEqual(f.teams.library(second.id).agents.find(row => row.id === b.id).personalSkillsPaths, []);
    assert.deepEqual(f.teams.library(first.id).agents.find(row => row.id === a.id).skillsPaths, [f.skills[2]]);
  } finally { f.close(); }
});

test('removed team directories stay visible for cleanup without invalidating agent profiles', () => {
  const f = fixture();
  try {
    f.teams.setSkills({ paths: f.skills.slice(0, 2) });
    rmSync(f.skills[1], { recursive: true, force: true });
    const catalog = f.teams.library();
    assert.deepEqual(catalog.skillsPaths, f.skills.slice(0, 2));
    assert.equal(catalog.errors.length, 0);
    assert.equal(catalog.agents.length, 2);
    assert.ok(catalog.agents.every(row => row.skillsPaths.length === 1));
    assert.deepEqual(f.teams.setSkills({ removePath: f.skills[1] }).skillsPaths, [f.skills[0]]);
  } finally { f.close(); }
});


test('shared resource diagnostics show counts only, including unresolved external aliases', () => {
  const f = fixture();
  try {
    const source = f.skills[0], target = join(f.root, 'outside-resource');
    mkdirSync(join(source, 'skills', 'valid'), {recursive:true});
    mkdirSync(join(source, 'rules'));
    mkdirSync(target);
    writeFileSync(join(source, 'skills', 'valid', 'SKILL.md'), 'Example skill');
    writeFileSync(join(source, 'rules', 'style.md'), 'Example rule');
    writeFileSync(join(target, 'SKILL.md'), 'External source');
    symlinkSync(target, join(source, 'skills', 'outside-alias'));
    assert.deepEqual(f.teams.library().resourceDiagnostics,{skills:1,rules:1,skippedExternalSkillAliases:1,skillsLimitReached:false});
    const updated = f.teams.setSkills({paths:[source,target]});
    assert.deepEqual(updated.resourceDiagnostics,{skills:2,rules:1,skippedExternalSkillAliases:0,skillsLimitReached:false});
    assert.deepEqual(Object.keys(updated.resourceDiagnostics).sort(),['rules','skills','skillsLimitReached','skippedExternalSkillAliases']);
  } finally { f.close(); }
});
