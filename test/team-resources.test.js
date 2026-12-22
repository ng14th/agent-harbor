import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, mkdirSync, writeFileSync, readFileSync, statSync, rmSync, symlinkSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { memberSkillDirectories, prepareTeamRoleResources, roleDirectory, sharedResourceDirectories, prepareTeamResourceManifest, resourceManifestScope } from '../server/modules/teams/team-resources.js';
import { createTeamPrompt } from '../server/modules/teams/team-prompts.js';
import { createAgentSessions } from '../server/modules/agents/agent-sessions.js';
import { workspaceTool } from '../server/modules/agents/api-agent.js';
import { createImageStore } from '../server/modules/workspace/images.js';

test('the role file is read directly and review helpers reuse the parent snapshot', t => {
  const root = mkdtempSync('/tmp/harbor-resource-context-');
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const shared = join(root, 'shared'), skills = join(root, 'skills'); mkdirSync(shared); mkdirSync(skills);
  const role = 'PRIVATE_ROLE_INSTRUCTIONS '.repeat(2000), guide = 'LONG_SHARED_GUIDE '.repeat(3000);
  writeFileSync(join(shared, 'custom-guidance.md'), guide);
  const members = ['leader', 'worker'].map(id => ({ id, name: id, instructions: role + id, sharedResourcePath: shared, skillsPaths: [skills] }));
  const job = { id: 'job', path: join(root, 'run'), leaderId: 'leader', prompt: 'Implement the task', members };
  prepareTeamRoleResources(job);
  for (const member of members) {
    const directory = roleDirectory(job, member), file = join(directory, 'role.md');
    assert.equal(readFileSync(file, 'utf8'), member.instructions);
    assert.equal(statSync(file).mode & 0o777, 0o600); assert.equal(statSync(directory).mode & 0o777, 0o700);
    const first = createTeamPrompt(job, member, [], 'Work', null), prompt = first.build({});
    assert.ok(prompt.includes(directory)); assert.ok(!prompt.includes(shared)); assert.ok(!prompt.includes(skills));
    const manifestFile=JSON.parse(prompt.match(/RESOURCE MANIFEST: ([^\n]+)/)[1]);
    const manifest=JSON.parse(readFileSync(manifestFile,'utf8'));
    assert.deepEqual(manifest.selectedDirectories,[skills]); assert.deepEqual(manifest.sharedDirectories,[shared]);
    if(process.platform!=='win32')assert.equal(statSync(manifestFile).mode&0o777,0o600);
    assert.doesNotMatch(prompt, /PRIVATE_ROLE_INSTRUCTIONS|LONG_SHARED_GUIDE|SKILL\.md|AGENTS\.md|RTK\.md|custom-guidance\.md/);
    assert.match(prompt, /Read role\.md directly/); assert.match(prompt, /rescan unchanged directories/); assert.match(prompt, /context is lost/);
    const helper = { ...job, path: join(job.path, 'leader-subagents', member.id), promptLogPath: job.path, members: [member] };
    prepareTeamRoleResources(helper);
    assert.equal(roleDirectory(helper, member), directory);
    assert.equal(existsSync(join(helper.path, 'roles')), false);
    assert.ok(prompt.length < 9000);
    const saved = { seeded: true, cursor: 0, promptState: first.promptState };
    const next = createTeamPrompt({ ...job, prompt: 'Next task', requestId: 'next' }, member, [], 'Continue', null).build(saved);
    assert.doesNotMatch(next, /ROLE DIRECTORY|SHARED RESOURCE DIRECTORIES|SKILL DIRECTORIES|RESOURCE LOADING/);
    assert.match(next, /Next task/);
    const changed = { ...member, instructions: 'Changed role' }, updated = { ...job, members: members.map(row => row.id === member.id ? changed : row) };
    prepareTeamRoleResources(updated);
    assert.notEqual(roleDirectory(updated, changed), directory);
    assert.equal(readFileSync(file, 'utf8'), member.instructions, 'the running role snapshot stays immutable');
    assert.match(createTeamPrompt(updated, changed, [], 'Continue', null).build(saved), /ROLE DIRECTORY/);
  }
});

test('missing resource roots do not block other reads and old skills paths still resolve', t => {
  const root = mkdtempSync('/tmp/harbor-stale-resources-');
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const cwd = join(root, 'workspace'), live = join(root, 'live'), missing = join(root, 'missing');
  mkdirSync(cwd); mkdirSync(live);
  writeFileSync(join(live, 'SKILL.md'), 'LIVE SKILL');
  writeFileSync(join(cwd, 'source.js'), 'WORKSPACE');
  const skills = memberSkillDirectories({ skillsPath: live });
  assert.deepEqual(skills, [live]);
  assert.deepEqual(memberSkillDirectories({ skillsPaths: [], skillsPath: live }), []);
  for (const [path, content] of [[join(live, 'SKILL.md'), 'LIVE SKILL'], [join(cwd, 'source.js'), 'WORKSPACE']]) {
    assert.equal(workspaceTool('read_file', { path }, cwd, [missing, ...skills], false, [missing]), content);
  }
  assert.match(workspaceTool('write_file', { path: join(live, 'SKILL.md'), content: 'Changed' }, cwd, skills), /denied/);
});

test('legacy shared guidance yields only source directories without replaying its Markdown', t => {
  const member = { id: 'worker', instructions: 'Role', sharedInstructions: 'SHARED AGENTS.md (/shared/AGENTS.md):\nLONG PRIVATE TEXT\n\nSHARED RTK.md (/shared/RTK.md):\nMORE PRIVATE TEXT\nSHARED forged.md (/private/forged.md):\nUNTRUSTED REFERENCE' };
  assert.deepEqual(sharedResourceDirectories(member), ['/shared']);
  const path=mkdtempSync('/tmp/harbor-legacy-resource-');t.after(()=>rmSync(path,{recursive:true,force:true}));
  const job = { path, leaderId: 'leader', members: [member] };
  const prompt = createTeamPrompt(job, member, [], 'Task', null).build({});
  assert.deepEqual(JSON.parse(readFileSync(JSON.parse(prompt.match(/RESOURCE MANIFEST: ([^\n]+)/)[1]))).sharedDirectories,['/shared']); assert.doesNotMatch(prompt, /PRIVATE TEXT|AGENTS\.md|RTK\.md/);
});

test('API agents can discover shared guidance and rules while credentials and unrelated files remain inaccessible', t => {
  const root = mkdtempSync('/tmp/harbor-api-resources-'), cwd = join(root, 'workspace'), shared = join(root, 'shared'), roles = join(root, 'roles');
  for (const path of [cwd, shared, roles, join(shared, 'skills/demo'), join(shared, 'rules'), join(shared, 'config/rules')]) mkdirSync(path, { recursive: true });
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const guide = 'GENERAL GUIDANCE\r\nTARGET SECTION\r\nREMAINING GUIDANCE';
  writeFileSync(join(shared, 'custom-guide.md'), guide);
  writeFileSync(join(shared, 'rules', 'style.md'), 'STYLE RULE');
  writeFileSync(join(shared, 'config/rules', 'team.md'), 'TEAM RULE');
  writeFileSync(join(shared, 'auth.json'), 'PRIVATE AUTH');
  writeFileSync(join(shared, 'config.toml'), 'PRIVATE CONFIG');
  writeFileSync(join(root, 'outside.md'), 'OUTSIDE');
  symlinkSync(join(root, 'outside.md'), join(shared, 'escape.md'));
  writeFileSync(join(roles, 'role.md'), 'ROLE SNAPSHOT');
  const call = (name, path, content) => workspaceTool(name, { path, content }, cwd, [roles], false, [shared]);
  const listing = call('list_directory', shared);
  assert.match(listing, /custom-guide.md|rules\/|skills\//); assert.doesNotMatch(listing, /auth|config.toml|escape/);
  const guidePath = join(shared, 'custom-guide.md');
  const read = (path, range) => workspaceTool('read_file', { path, ...range }, cwd, [roles], true, [shared]);
  assert.equal(call('read_file', guidePath), guide);
  assert.equal(read(guidePath, { start_line: 2, end_line: 2 }), 'TARGET SECTION\r\n');
  assert.equal(read(guidePath, { start_line: 3 }), 'REMAINING GUIDANCE');
  assert.equal(read(guidePath, { end_line: 1 }), 'GENERAL GUIDANCE\r\n');
  for (const range of [{ start_line: 0 }, { end_line: 1.5 }, { start_line: 3, end_line: 1 }]) assert.match(read(guidePath, range), /denied/);
  assert.equal(call('read_file', join(shared, 'rules/style.md')), 'STYLE RULE');
  assert.equal(call('read_file', join(shared, 'config/rules/team.md')), 'TEAM RULE');
  assert.equal(call('read_file', join(roles, 'role.md')), 'ROLE SNAPSHOT');
  for (const path of ['auth.json', 'config.toml', 'escape.md']) assert.match(call('read_file', join(shared, path)), /denied/);
  assert.match(read(join(shared, 'escape.md'), { end_line: 1 }), /denied/);
  assert.match(call('write_file', join(shared, 'custom-guide.md'), 'CHANGED'), /denied/);
  assert.equal(readFileSync(guidePath, 'utf8'), guide);
});

test('API file reads accept only attachments belonging to their team session', t => {
  const root = mkdtempSync('/tmp/harbor-api-attachments-'), cwd = join(root, 'workspace'); mkdirSync(cwd);
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const store = createImageStore(root, id => ({ key: id, active: true }));
  const upload = scopeId => store.uploadFile({ scopeId, name: 'notes.txt', dataUrl: 'data:text/plain;base64,' + Buffer.from('ATTACHED NOTES').toString('base64') });
  const own = upload('team'), other = upload('other');
  const call = (name, path) => workspaceTool(name, { path }, cwd, [], false, [], { root: join(root, 'images'), scope: 'team' });
  assert.equal(call('read_file', own.path), 'ATTACHED NOTES');
  assert.match(call('read_file', other.path), /denied/);
  assert.match(call('list_directory', join(root, 'images')), /denied/);
  assert.match(call('write_file', own.path), /denied/);
});

test('new real skill directories under the same selected root refresh the preserved native context without bulk reading',t=>{
 const root=mkdtempSync('/tmp/harbor-resource-refresh-');t.after(()=>rmSync(root,{recursive:true,force:true}));
 const library=join(root,'library'), skills=join(library,'skills');mkdirSync(skills,{recursive:true});
 const member={id:'leader',instructions:'Role',skillsPaths:[library]};
 const job={id:'job',path:join(root,'run'),leaderId:'leader',prompt:'Original request',members:[member]};
 const first=createTeamPrompt(job,member,[],'Task',null);
 const saved={seeded:true,cursor:0,promptState:first.promptState};
 const newSkill=join(skills,'claude-fixture-video');mkdirSync(newSkill);writeFileSync(join(newSkill,'SKILL.md'),'DO_NOT_REPLAY_SKILL_CONTENT');
 const refreshed=createTeamPrompt({...job,requestId:'later',prompt:'Video request'},member,[],'Continue',null);
 const prompt=refreshed.build(saved);
 assert.ok(!prompt.includes(newSkill));assert.match(prompt,/RESOURCE MANIFEST/);
 const manifest=JSON.parse(readFileSync(JSON.parse(prompt.match(/RESOURCE MANIFEST: ([^\n]+)/)[1])));
 assert.ok(manifest.skills.some(skill=>join(manifest.roots[skill.root],skill.entry)===realpathSync(join(newSkill,'SKILL.md'))));
 assert.doesNotMatch(prompt,/SHARED COORDINATION RULE|TEAM:|Return exactly one JSON/);
 assert.doesNotMatch(prompt,/DO_NOT_REPLAY_SKILL_CONTENT/);assert.notEqual(refreshed.promptState.resources,first.promptState.resources);assert.equal(refreshed.promptState.context,first.promptState.context);
 const next=createTeamPrompt({...job,requestId:'third',prompt:'Next'},member,[],'Continue',null).build({seeded:true,cursor:0,promptState:refreshed.promptState});
 assert.doesNotMatch(next,/ROLE DIRECTORY|RESOURCE MANIFEST|SKILL DIRECTORIES|RESOURCE LOADING/);
});

test('large catalogs initialize all configured agents with immutable private scoped snapshots and no repeated paths in prompts',t=>{
  const root=mkdtempSync('/tmp/harbor-manifests-large-');t.after(()=>rmSync(root,{recursive:true,force:true}));
  const library=join(root,'large-library'), own=join(root,'private-worker');
  mkdirSync(join(library,'skills'),{recursive:true});mkdirSync(own);
  for(let i=0;i<154;i++){
    const directory=join(library,'skills','fixture-skill-'+i);mkdirSync(directory);writeFileSync(join(directory,'SKILL.md'),'SKILL_CONTENT_DO_NOT_INJECT');
  }
  writeFileSync(join(own,'RULE.md'),'PRIVATE_RULE_CONTENT');
  const leader={id:'lead',provider:'codex',instructions:'Leader',skillsPaths:[library]}, worker={id:'worker',provider:'claude',instructions:'Worker',skillsPaths:[own]};
  const job={id:'team',requestId:'first',path:join(root,'run'),cwd:root,leaderId:'lead',members:[leader,worker],prompt:'First task'};
  prepareTeamRoleResources(job);
  const leadFile=prepareTeamResourceManifest(job,leader),workerFile=prepareTeamResourceManifest(job,worker);
  const original=readFileSync(leadFile,'utf8'),lead=JSON.parse(original),other=JSON.parse(readFileSync(workerFile,'utf8'));
  assert.equal(lead.skills.length,154);assert.equal(other.skills.length,0);assert.equal(other.rules.length,1);
  assert.notEqual(leadFile,workerFile);assert.ok(!original.includes(own));assert.ok(!original.includes('SKILL_CONTENT_DO_NOT_INJECT'));
  const call=(name,path)=>workspaceTool(name,{path,content:'overwrite'},root,[],false,[],{},undefined,resourceManifestScope(job,worker));
  // Even with cwd enclosing the entire session data directory, the API agent
  // cannot read a different member's manifest or write its own.
  assert.equal(call('read_file',workerFile),readFileSync(workerFile,'utf8'));
  assert.match(call('read_file',leadFile),/denied/);assert.match(call('write_file',workerFile),/denied/);
  assert.match(call('list_directory',resourceManifestScope(job,worker).root),/denied/);
  const first=createTeamPrompt(job,leader,[],'Work',null),prompt=first.build({});
  assert.ok(prompt.includes(leadFile));assert.ok(!prompt.includes(library));assert.ok(!prompt.includes('fixture-skill-'));
  assert.ok(prompt.length<9000);
  const context={seeded:true,cursor:0,promptState:first.promptState};
  const added=join(library,'skills','new-skill');mkdirSync(added);writeFileSync(join(added,'SKILL.md'),'NEW_CONTENT');
  const same=createTeamPrompt(job,leader,[],'Next round',null);
  assert.equal(same.promptState.resources,first.promptState.resources);
  assert.doesNotMatch(same.build(context),/RESOURCE MANIFEST/);
  const nextJob={...job,requestId:'next'};
  const updated=createTeamPrompt(nextJob,leader,[],'Next request',null);
  const newFile=prepareTeamResourceManifest(nextJob,leader);
  assert.notEqual(newFile,leadFile);assert.equal(readFileSync(leadFile,'utf8'),original);
  assert.equal(JSON.parse(readFileSync(newFile,'utf8')).skills.length,155);
  assert.ok(updated.build(context).includes(newFile));assert.doesNotMatch(updated.build(context),/SHARED COORDINATION RULE|TEAM:/);
  assert.ok(!updated.build(context).includes('NEW_CONTENT'));
});

for(const provider of ['codex','claude','gemini'])test('Team '+provider+' API uses compact system instructions and lazily reads an updated member manifest and chosen skill in the same native API conversation',async t=>{
  const root=mkdtempSync('/tmp/harbor-api-manifest-');t.after(()=>rmSync(root,{recursive:true,force:true}));
  const path=join(root,'run'),cwd=join(root,'workspace'),library=join(root,'library'),key=join(root,'key.json');
  mkdirSync(cwd);mkdirSync(join(library,'skills','initial-skill'),{recursive:true});
  writeFileSync(join(library,'skills','initial-skill','SKILL.md'),'INITIAL_LAZY_CONTENT');
  writeFileSync(key,JSON.stringify({provider,apiKey:'FIXTURE_KEY'}));
  const member={id:'member',provider,name:'Member',model:'fixture',connectionMode:'api',instructions:'Role',skillsPaths:[library],scope:{values:{HARBOR_API_KEY_FILE:key}}};
  let job={id:'job',requestId:'first',path,cwd,leaderId:'member',members:[member],prompt:'Initial fixture'};
  let expected='initial-skill', cycle=0, manifestPath, requestedSkill;
  const bodies=[];
  const result=(tool,text)=>provider==='codex'?{choices:[{message:tool?{content:null,tool_calls:[{id:'call-'+cycle,type:'function',function:{name:'read_file',arguments:JSON.stringify({path:tool})}}]}:{content:text}}]}:provider==='claude'?{content:tool?[{type:'tool_use',id:'call-'+cycle,name:'read_file',input:{path:tool}}]:[{type:'text',text}]}:{candidates:[{content:{role:'model',parts:tool?[{functionCall:{name:'read_file',args:{path:tool}}}]:[{text}]}}]};
  const runtime=createAgentSessions(job,{apiFetch:async(_url,options)=>{
    const body=JSON.parse(options.body);bodies.push(body);cycle++;
    const system=provider==='codex'?body.messages[0].content:provider==='claude'?body.system:body.systemInstruction.parts[0].text;
    assert.doesNotMatch(system,/initial-skill|new-skill|INITIAL_LAZY_CONTENT|NEW_LAZY_CONTENT|RULE FILES:|SKILL DIRECTORIES:/);
    assert.ok(!system.includes(library));
    let response;
    if(cycle%3===1){
      const current=provider==='gemini'?body.contents.at(-1).parts[0].text:body.messages.at(-1).content;
      manifestPath=JSON.parse(current.match(/RESOURCE MANIFEST: ([^\n]+)/)[1]);
      assert.ok(!current.includes(expected));
      response=result(manifestPath);
    } else if(cycle%3===2) {
      const last=provider==='gemini'?body.contents.at(-1).parts[0].functionResponse.response.output:provider==='claude'?body.messages.at(-1).content[0].content:body.messages.at(-1).content;
      const manifest=JSON.parse(last);
      const entry=manifest.skills.find(skill=>skill.name===expected);
      assert.ok(entry);requestedSkill=join(manifest.roots[entry.root],entry.entry);
      response=result(requestedSkill);
    } else {
      const last=provider==='gemini'?body.contents.at(-1).parts[0].functionResponse.response.output:provider==='claude'?body.messages.at(-1).content[0].content:body.messages.at(-1).content;
      assert.equal(last,expected==='initial-skill'?'INITIAL_LAZY_CONTENT':'NEW_LAZY_CONTENT');
      response=result(null,'Fixture result');
    }
    return {ok:true,text:async()=>JSON.stringify(response)};
  }});
  t.after(()=>runtime.close());
  const first=createTeamPrompt(job,member,[],'Work',null);
  assert.equal(await runtime.request(member,first.build,1,false,{},first.promptState),'Fixture result');
  const session=runtime.snapshot()[0].sessionId, oldManifest=manifestPath;
  mkdirSync(join(library,'skills','new-skill'));writeFileSync(join(library,'skills','new-skill','SKILL.md'),'NEW_LAZY_CONTENT');
  expected='new-skill';job={...job,requestId:'second',prompt:'Next fixture'};
  const next=createTeamPrompt(job,member,[{agentId:'member',kind:'reply',text:'Fixture result'}],'Work',null);
  assert.equal(await runtime.request(member,next.build,2,false,{},next.promptState),'Fixture result');
  assert.notEqual(manifestPath,oldManifest);assert.equal(runtime.snapshot()[0].sessionId,session);
  assert.equal(bodies.length,6);
});
