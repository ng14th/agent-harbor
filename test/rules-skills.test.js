import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, symlinkSync, readdirSync, existsSync, statSync, realpathSync } from 'node:fs';
import { join, win32 } from 'node:path';
import { discoverResourceLibraries, relativeResourcePath } from '../server/modules/accounts/resource-library.js';
import { accountResources } from '../server/modules/accounts/account-resources.js';
import { prepareSharedProvider } from '../server/modules/accounts/shared-provider.js';
import { workspaceTool, createApiConversation } from '../server/modules/agents/api-agent.js';
import { createTeamPrompt } from '../server/modules/teams/team-prompts.js';

function fixture(t) {
  const root = realpathSync(mkdtempSync('/tmp/harbor-rules-skills-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const p = name => join(root,name), put = (name, text) => {
    const path = p(name); mkdirSync(join(path,'..'), {recursive:true}); writeFileSync(path,text); return path;
  };
  const solo = put('team-rules/style.md','STYLE');
  const nested = put('mixed/rules/nested/review.md','REVIEW');
  const canonical = put('mixed/RULES.md','GLOBAL');
  const skill = put('mixed/skills/helper/SKILL.md','HELPER');
  const standaloneSkill = put('solo-skill/SKILL.md','SOLO');
  put('mixed/skills/helper/reference.txt','REFERENCE');
  const secret = put('mixed/rules/credentials.md','SECRET');
  const unrelated = put('mixed/notes.md','UNRELATED');
  const native = put('mixed/rules/danger.rules','NATIVE EXECUTION POLICY');
  const auth = put('outside/auth.json','AUTH');
  symlinkSync(auth,p('mixed/rules/escape.md'));
  symlinkSync(p('outside'),p('mixed/rules/escape-dir'));
  return {root,p,put,solo,nested,canonical,skill,standaloneSkill,secret,unrelated,native,auth};
}
test('rule-only, skill-only, mixed and overlapping legacy-selected paths resolve deterministically without arbitrary files or symlinks', t => {
  const f = fixture(t);
  assert.deepEqual(discoverResourceLibraries([f.p('team-rules')]).rules,[f.solo]);
  assert.deepEqual(discoverResourceLibraries([f.p('solo-skill')]).skills,[f.p('solo-skill')]);
  const selection = accountResources({skillsPaths:[f.p('mixed'), f.p('mixed/rules'), f.p('team-rules'), f.p('solo-skill'), f.p('mixed')]});
  const resolved = discoverResourceLibraries(selection.skillsPaths);
  assert.equal(selection.skillsPaths.length,4);
  assert.deepEqual(resolved.skills,[f.p('mixed/skills/helper'),f.p('solo-skill')]);
  assert.deepEqual(resolved.rules,[f.canonical,f.nested,f.solo]);
});
test('authentication skills are copied without credential files', t => {
  const f = fixture(t);
  f.put('library/skills/claude-better-auth/SKILL.md', 'Guide');
  f.put('library/skills/claude-better-auth/auth.json', 'Excluded');
  f.put('library/skills/other-auth/data.txt', 'Excluded');
  const home = f.p('profile');
  prepareSharedProvider('codex', '', home, { skillsPaths: [f.p('library')] });
  assert.deepEqual(discoverResourceLibraries([home]).skills, [join(home, 'skills/claude-better-auth')]);
  assert.deepEqual(readdirSync(join(home, 'skills/claude-better-auth')), ['SKILL.md']);
  assert.ok(!existsSync(join(home, 'skills/other-auth')));
});
for (const provider of ['codex', 'claude', 'gemini']) test(`${provider} merges skill folders with stable prefixes for shared, personal and private collisions`, t => {
  const f = fixture(t), profile = f.p('merge-' + provider);
  const base = provider === 'gemini' ? join(profile, '.gemini/config') : profile;
  const common = f.p('common'), personal = f.p('personal'), source = f.p('provider');
  for (const [root, content] of [[common, 'COMMON'], [personal, 'PERSONAL'], [source, 'PROVIDER']]) {
    f.put(root.slice(f.root.length + 1) + '/skills/demo/SKILL.md', content);
    f.put(root.slice(f.root.length + 1) + '/skills/demo/reference.txt', content + ' REFERENCE');
  }
  const sync = paths => prepareSharedProvider(provider, source, profile, { skillsPaths: paths });
  sync([common]);
  const snapshot = () => Object.fromEntries(readdirSync(join(base, 'skills')).map(name => [name, readFileSync(join(base, 'skills', name, 'SKILL.md'), 'utf8')]));
  assert.deepEqual(snapshot(), { demo: 'COMMON', 'agent-harbor-demo': 'PROVIDER' });
  f.put(base.slice(f.root.length + 1) + '/skills/agent-harbor-2-demo/SKILL.md', 'PRIVATE');
  sync([common, personal]);
  const expected = { demo: 'COMMON', 'agent-harbor-demo': 'PROVIDER', 'agent-harbor-2-demo': 'PRIVATE', 'agent-harbor-3-demo': 'PERSONAL' };
  assert.deepEqual(snapshot(), expected);
  for (const [name, content] of Object.entries(expected)) if (content !== 'PRIVATE') assert.equal(readFileSync(join(base, 'skills', name, 'reference.txt'), 'utf8'), content + ' REFERENCE');
  sync([personal, common]);
  assert.deepEqual(snapshot(), expected);
  sync([personal]);
  assert.deepEqual(snapshot(), { 'agent-harbor-demo': 'PROVIDER', 'agent-harbor-2-demo': 'PRIVATE', 'agent-harbor-3-demo': 'PERSONAL' });
  prepareSharedProvider(provider, '', profile);
  assert.deepEqual(snapshot(), { 'agent-harbor-2-demo': 'PRIVATE' });
  f.put(base.slice(f.root.length + 1) + '/skills/demo/SKILL.md', 'LOCAL');
  sync([common]);
  assert.deepEqual(snapshot(), { demo: 'LOCAL', 'agent-harbor-demo': 'COMMON', 'agent-harbor-2-demo': 'PRIVATE', 'agent-harbor-3-demo': 'PROVIDER' });
});
test('resource containment rejects sibling and cross-volume paths on native Windows', () => {
  const root = 'C:/Users/Harbor/library';
  assert.equal(relativeResourcePath(root, 'C:/Users/Harbor/library/rules/style.md', win32), win32.join('rules','style.md'));
  assert.equal(relativeResourcePath(root, root, win32), '');
  assert.equal(relativeResourcePath(root, 'C:/Users/Harbor/library-old/rules/style.md', win32), null);
  assert.equal(relativeResourcePath(root, 'D:/Users/Harbor/library/rules/style.md', win32), null);
  assert.equal(relativeResourcePath(root, 'C:/Users/Harbor/library/../auth.json', win32), null);
});
test('native profile rules/skills preserve private guides and do not link generic executable .rules', t => {
  const f=fixture(t), paths=[f.p('mixed'),f.p('team-rules'),f.p('solo-skill')];
  for (const provider of ['codex','claude','gemini']) {
    const profile=f.p('profiles/'+provider), home=provider==='gemini'?join(profile,'.gemini'):profile;
    mkdirSync(home,{recursive:true});
    const guide=join(home,provider==='codex'?'AGENTS.md':provider==='claude'?'CLAUDE.md':'GEMINI.md');
    writeFileSync(guide,'PRIVATE ORIGINAL');
    if (provider==='codex') writeFileSync(join(home,'config.toml'),'developer_instructions = "PRIVATE DEVELOPER"\nmodel = "private-model"\n');
    const nativeRules=provider==='codex'?null:join(home,provider==='claude'?'rules':'config/rules');
    const privateRule=nativeRules&&join(nativeRules,'private.md');
    if (privateRule) { mkdirSync(nativeRules,{recursive:true}); writeFileSync(privateRule,'PRIVATE RULE'); }
    const result=prepareSharedProvider(provider, '', profile, {skillsPaths:paths,role:'ROLE'});
    assert.deepEqual(result.args, []);
    const base = provider === 'gemini' ? join(home,'config') : home;
    assert.match(readFileSync(guide,'utf8'),/^PRIVATE ORIGINAL[\s\S]*ROLE/);
    if(provider==='codex') assert.match(readFileSync(guide,'utf8'),/STYLE/);
    for (const [name, expected] of [['skills/helper/SKILL.md','HELPER'],['skills/helper/reference.txt','REFERENCE'],['skills/solo-skill/SKILL.md','SOLO'],['rules/nested/review.md','REVIEW'],['rules/style.md','STYLE']]) {
      const dest = join(base,name);
      assert.equal(readFileSync(dest,'utf8'),expected);
      assert.equal(realpathSync(dest),dest);
    }
    assert.ok(!existsSync(join(base,'rules/danger.rules')));
    assert.ok(!existsSync(join(base,'rules/credentials.md')));
    f.put('mixed/skills/helper/reference.txt','UPDATED');
    assert.equal(readFileSync(join(base,'skills/helper/reference.txt'),'utf8'),'REFERENCE');
    prepareSharedProvider(provider, '', profile, {skillsPaths:paths});
    assert.equal(readFileSync(join(base,'skills/helper/reference.txt'),'utf8'),'UPDATED');
    f.put('mixed/skills/helper/reference.txt','REFERENCE');
    prepareSharedProvider(provider, '', profile, {skillsPaths:[]});
    if (privateRule) {
      assert.deepEqual(readdirSync(nativeRules),['private.md']);
      assert.equal(readFileSync(privateRule,'utf8'),'PRIVATE RULE');
    }
    assert.equal(existsSync(join(base,'skills/helper')),false);
    assert.equal(readFileSync(guide,'utf8'),'PRIVATE ORIGINAL');
  }
});
test('Team context includes only recognized references; API lists/reads rules and actual skill assets, not arbitrary files',t=>{
  const f=fixture(t), cwd=f.p('workspace');mkdirSync(cwd);
  const member={id:'worker',provider:'gemini',instructions:'ROLE',skillsPaths:[f.p('mixed'),f.p('team-rules')]};
  const job={id:'job',path:f.p('run'),leaderId:'leader',members:[member],prompt:'Task'};
  const prompt=createTeamPrompt(job,member,[],'Work',null).build({});
  assert.doesNotMatch(prompt,/RESOURCE MANIFEST|ROLE DIRECTORY/);
  assert.ok(!prompt.includes(f.solo));assert.ok(!prompt.includes(f.nested));
  for(const rejected of ['STYLE','REVIEW','NATIVE EXECUTION POLICY','credentials.md','notes.md'])assert.ok(!prompt.includes(rejected));
  const library=discoverResourceLibraries(member.skillsPaths);
  const call=(name,path,content)=>workspaceTool(name,{path,content},cwd,[],false,[],{},library);
  assert.equal(call('read_file',f.solo),'STYLE');
  assert.equal(call('read_file',f.p('mixed/skills/helper/reference.txt')),'REFERENCE');
  assert.match(call('list_directory',f.p('mixed')),/RULES.md|skills\//);
  assert.doesNotMatch(call('list_directory',f.p('mixed')),/notes.md|escape/);
  for(const rejected of [f.secret,f.unrelated,f.native,f.auth,f.p('mixed/rules/escape.md')])assert.match(call('read_file',rejected),/denied/);
  // Read-only applies even when the selected rules are part of the workspace.
  const insideRule=f.put('workspace/project-rules/design.md','DESIGN');
  const insideSkill=f.put('workspace/project-skills/helper/SKILL.md','TOOL');
  const within=discoverResourceLibraries([f.p('workspace/project-rules'),f.p('workspace/project-skills')]);
  assert.match(workspaceTool('write_file',{path:insideRule,content:'NO'},cwd,[],false,[],{},within),/denied/);
  assert.match(workspaceTool('write_file',{path:insideSkill,content:'NO'},cwd,[],false,[],{},within),/denied/);
  assert.match(workspaceTool('write_file',{path:'ordinary.txt',content:'OK'},cwd,[],false,[],{},within),/^Saved/);
});
for (const provider of ['codex','claude','gemini']) test('direct '+provider+' API uses the recognized rule reference system prompt',async t=>{
  const f=fixture(t), cwd=f.p('workspace');mkdirSync(cwd);
  const key=f.put('key.json',JSON.stringify({provider,apiKey:'FIXTURE_KEY'}));
  const bodies=[];
  const conversation=createApiConversation({provider,model:'fixture',credentialFile:key,file:f.p('conversation.json'),sessionId:'fixture',cwd,resourceLibraries:[f.p('team-rules'),f.p('mixed')],
    fetcher:async (_url,options)=>{
      bodies.push(JSON.parse(options.body));
      const first=bodies.length===1;
      const args={path:'rule-0:style.md'};
      const data=provider==='codex'?{choices:[{message:first?{content:null,tool_calls:[{id:'read1',type:'function',function:{name:'read_file',arguments:JSON.stringify(args)}}]}:{content:'ok'}}]}:provider==='claude'?{content:first?[{type:'tool_use',id:'read1',name:'read_file',input:args}]:[{type:'text',text:'ok'}]}:{candidates:[{content:{role:'model',parts:first?[{functionCall:{name:'read_file',args}}]:[{text:'ok'}]}}]};
      return {ok:true,text:async()=>JSON.stringify(data)};
    }});
  await conversation.request('Do work');
  const body=bodies[0],system=provider==='codex'?body.messages[0].content:provider==='claude'?body.system:body.systemInstruction.parts[0].text;
  assert.ok(!system.includes(f.root));assert.match(system,/rule-0:style.md/);assert.doesNotMatch(system,/FIXTURE_KEY|STYLE|NATIVE EXECUTION POLICY/);
  assert.equal(bodies.length,2);
  assert.ok(JSON.stringify(bodies[1]).includes('STYLE'),'the provider actually receives the requested rule in its tool result');
  conversation.close();
});

test('skill aliases inside selected library survive native linking, outside aliases require explicit target selection',t=>{
  const f=fixture(t), root=f.p('alias-library');
  const inside=f.put('alias-library/.cache/real/SKILL.md','ALIAS SKILL');
  f.put('outside-skill/SKILL.md','OUTSIDE SKILL');
  mkdirSync(f.p('alias-library/skills'));
  symlinkSync(f.p('alias-library/.cache/real'),f.p('alias-library/skills/alias-a'));
  symlinkSync(f.p('alias-library/.cache/real'),f.p('alias-library/skills/alias-b'));
  symlinkSync(f.p('outside-skill'),f.p('alias-library/skills/outside'));
  const found=discoverResourceLibraries([root]);
  assert.deepEqual(found.skills,[f.p('alias-library/.cache/real')]);
  assert.deepEqual(found.skillLinks,[{path:f.p('alias-library/.cache/real'),name:'alias-a'}]);
  assert.equal(found.skippedExternalSkillAliases,1);
  const explicit = discoverResourceLibraries([root,f.p('outside-skill')]);
  assert.ok(explicit.skills.includes(f.p('outside-skill')));
  assert.equal(explicit.skippedExternalSkillAliases,0);
  assert.equal(discoverResourceLibraries([root,root]).skippedExternalSkillAliases,1);
  const profile=f.p('private-alias');mkdirSync(profile);
  prepareSharedProvider('codex','',profile,{skillsPaths:[root],instructions:true});
  assert.equal(readFileSync(join(profile,'skills','alias-a','SKILL.md'),'utf8'),'ALIAS SKILL');
  assert.equal(existsSync(join(profile,'skills','alias-b')),false);
  assert.equal(existsSync(join(profile,'skills','outside')),false);
});


test('materialized local skill library accepts 154 skills, preserves a bounded 192 cap and shared reference budget', t=>{
  const f=fixture(t),root=f.p('materialized');
  for(let i=0;i<154;i++) f.put('materialized/skills/claude-skill-'+String(i).padStart(3,'0')+'/SKILL.md','Example');
  let found=discoverResourceLibraries([root]);
  assert.equal(found.skills.length,154);
  assert.equal(found.skippedExternalSkillAliases,0);
  assert.equal(found.skillsLimitReached,false);
  for(let i=154;i<193;i++) f.put('materialized/skills/claude-skill-'+String(i).padStart(3,'0')+'/SKILL.md','Example');
  found=discoverResourceLibraries([root]);
  assert.equal(found.skills.length,192);
  assert.equal(found.skillsLimitReached,true);
  const longRoot=f.p('long');
  for(let i=0;i<193;i++) f.put('long/skills/'+('a'.repeat(180))+String(i).padStart(3,'0')+'/SKILL.md','Example');
  found=discoverResourceLibraries([longRoot]);
  assert.ok(found.skills.length<192);
  assert.ok(found.skills.reduce((sum,path)=>sum+path.length+4,0)<24*1024);
  assert.equal(found.skillsLimitReached,true);
});
