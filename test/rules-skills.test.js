import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, symlinkSync, readdirSync, existsSync, statSync, realpathSync } from 'node:fs';
import { join, win32 } from 'node:path';
import { discoverResourceLibraries, resourceLibraryGuidance, relativeResourcePath } from '../server/modules/accounts/resource-library.js';
import { accountResources } from '../server/modules/accounts/account-resources.js';
import { prepareSharedProvider } from '../server/modules/accounts/shared-provider.js';
import { workspaceTool, createApiConversation } from '../server/modules/agents/api-agent.js';
import { createTeamPrompt } from '../server/modules/teams/team-prompts.js';
import { parse } from 'smol-toml';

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
  const guidance = resourceLibraryGuidance(resolved);
  for (const expected of resolved.rules) assert.ok(guidance.includes(expected));
  for (const rejected of ['SECRET','UNRELATED','NATIVE EXECUTION POLICY','credentials.md','danger.rules','escape.md','auth.json']) assert.ok(!guidance.includes(rejected));
  assert.match(guidance,/do not change permissions/);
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
    let generatedManifest;
    const result=prepareSharedProvider(provider, '', profile, {skillsPaths:paths,instructions:true});
    assert.equal(readFileSync(guide,'utf8'),'PRIVATE ORIGINAL');
    assert.equal(readFileSync(join(home,'skills/helper/SKILL.md'),'utf8'),'HELPER');
    assert.equal(readFileSync(join(home,'skills/solo-skill/SKILL.md'),'utf8'),'SOLO');
    if (provider==='codex') {
      const profileName=result.args[result.args.indexOf('--profile')+1];
      assert.match(profileName,/^agent-harbor-resources-/); assert.doesNotMatch(JSON.stringify(result.args),/PRIVATE DEVELOPER|STYLE|REVIEW/);
      const overlay=join(home,profileName+'.config.toml');
      assert.equal(statSync(overlay).mode&0o777,0o600);
      const instructions=parse(readFileSync(overlay,'utf8')).developer_instructions;
      assert.match(instructions,/PRIVATE DEVELOPER/);assert.ok(instructions.includes(f.solo));
      assert.equal(readFileSync(join(home,'config.toml'),'utf8'),'developer_instructions = "PRIVATE DEVELOPER"\nmodel = "private-model"\n');
      assert.equal(existsSync(join(home,'rules')),false);
    } else {
      const rules=join(home,provider==='claude'?'rules':'config/rules');
      const entries=readdirSync(rules);
      assert.ok(entries.some(name=>name.endsWith('-style.md')));
      assert.ok(entries.some(name=>name.endsWith('-review.md')));
      assert.ok(!entries.some(name=>name.endsWith('.rules')||name.includes('credential')));
      if(provider==='claude') assert.ok(result.args[result.args.indexOf('--append-system-prompt')+1].includes(f.nested));
      if(provider==='gemini') {
        const manifest=entries.find(name=>name.startsWith('agent-harbor-references-'));
        generatedManifest=realpathSync(join(rules,manifest));
        const content=readFileSync(join(rules,manifest),'utf8');
        assert.match(content,/trigger: always_on/);assert.ok(content.includes(f.solo));assert.doesNotMatch(content,/NATIVE EXECUTION POLICY/);
      }
    }
    prepareSharedProvider(provider, '', profile, {skillsPaths:[],instructions:true});
    if (privateRule) {
      assert.deepEqual(readdirSync(nativeRules),['private.md']);
      assert.equal(readFileSync(privateRule,'utf8'),'PRIVATE RULE');
    }
    if (generatedManifest) assert.ok(existsSync(generatedManifest),'immutable manifest remains available to ongoing sessions');
    assert.equal(existsSync(join(home,'skills/helper')),false);
    assert.equal(readFileSync(guide,'utf8'),'PRIVATE ORIGINAL');
  }
});
test('Team context includes only recognized references; API lists/reads rules and actual skill assets, not arbitrary files',t=>{
  const f=fixture(t), cwd=f.p('workspace');mkdirSync(cwd);
  const member={id:'worker',provider:'gemini',instructions:'ROLE',skillsPaths:[f.p('mixed'),f.p('team-rules')]};
  const job={id:'job',path:f.p('run'),leaderId:'leader',members:[member],prompt:'Task'};
  const prompt=createTeamPrompt(job,member,[],'Work',null).build({});
  const manifest=JSON.parse(readFileSync(JSON.parse(prompt.match(/RESOURCE MANIFEST: ([^\n]+)/)[1])));
  assert.ok(manifest.rules.some(rule=>join(manifest.roots[rule.root],rule.entry)===f.solo));assert.ok(manifest.rules.some(rule=>join(manifest.roots[rule.root],rule.entry)===f.nested));assert.ok(manifest.skills.some(skill=>join(manifest.roots[skill.root],skill.entry)===f.p('mixed/skills/helper/SKILL.md')));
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
      const args={path:f.solo};
      const data=provider==='codex'?{choices:[{message:first?{content:null,tool_calls:[{id:'read1',type:'function',function:{name:'read_file',arguments:JSON.stringify(args)}}]}:{content:'ok'}}]}:provider==='claude'?{content:first?[{type:'tool_use',id:'read1',name:'read_file',input:args}]:[{type:'text',text:'ok'}]}:{candidates:[{content:{role:'model',parts:first?[{functionCall:{name:'read_file',args}}]:[{text:'ok'}]}}]};
      return {ok:true,text:async()=>JSON.stringify(data)};
    }});
  await conversation.request('Do work');
  const body=bodies[0],system=provider==='codex'?body.messages[0].content:provider==='claude'?body.system:body.systemInstruction.parts[0].text;
  assert.ok(system.includes(f.solo));assert.ok(system.includes(f.p('mixed/skills/helper')));assert.doesNotMatch(system,/FIXTURE_KEY|STYLE|NATIVE EXECUTION POLICY/);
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
