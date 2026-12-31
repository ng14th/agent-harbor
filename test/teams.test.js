import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, realpathSync, existsSync, statSync, chmodSync, readdirSync, symlinkSync, utimesSync } from 'node:fs';
import { join } from 'node:path';
import { createServer } from 'node:net';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { WebSocket } from 'ws';
import { setTimeout as delay } from 'node:timers/promises';
import { parse as parseToml } from 'smol-toml';
import { createMonitor } from '../server/index.js';
import { createPromptQueue } from '../server/modules/agents/prompt-queue.js';
import { teamAccessVersion } from '../server/modules/teams/team-access.js';
import { createSudoSession } from '../server/modules/teams/team-sudo.js';
import { fileURLToPath } from 'node:url';

const directory = mkdtempSync('/tmp/tm-teams-');
const library = join(directory, 'agents');
const skills = join(directory, 'shared skills');
const bin = join(directory, 'bin');
const savedPath = process.env.PATH;
let monitor, base, port, cookie, leader, worker, session, folderTeam, secondFolderTeam, sudoFactory;
let serverSudoChecks = 0;
const fixturePassword = 'fixture-password';
async function request(path, method = 'GET', body, anonymous = false) {
  const response = await fetch(`${base}/api${path}`, { method, headers: { Origin: base, Cookie: anonymous ? '' : cookie || '', 'Content-Type': 'application/json', Connection: 'close' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  return { status: response.status, body: await response.json() };
}
async function start() {
  monitor = await createMonitor({ port, dataDir: directory, noVite: true, usageHome: directory, createSudoSession: sudoFactory, verifyServerSudoPassword: async password => { serverSudoChecks++; return password === fixturePassword; }, verifyArchiveSudoPassword: async password => password === 'archive-fixture-password' });
  await new Promise(resolve => monitor.server.listen(port, '127.0.0.1', resolve));
}
async function until(predicate) {
  for (let n = 0; n < 200; n++) { if (await predicate()) return; await delay(25); }
  throw new Error('Timed out waiting for team runner');
}
const payload = () => ({ name: 'Fixture team', cwd: directory, prompt: 'Implement fixture task', coordinationPrompt: 'Coordinate and review fixture work', promptLanguage: 'en', leaderId: 'planner', agentIds: ['planner', 'builder'] });
function folder(id, accountId) {
  const path = join(library, id);
  mkdirSync(path, { recursive: true });
  writeFileSync(join(path, 'agent.md'), `ROLE_${id}`);
  writeFileSync(join(path, 'config.json'), JSON.stringify({ accountId, model: `fixture-${id}`, skillsPath: skills }));
}
before(async () => {
  for (const path of [bin, library, skills]) mkdirSync(path);
  writeFileSync(join(bin, 'codex'), `#!${process.execPath}
const fs=require('node:fs'),path=require('node:path');
const harnessDecision=require(${JSON.stringify(fileURLToPath(new URL('./fixtures/team-harness.cjs', import.meta.url)))});
const args=process.argv.slice(2);
const credential=path.join(process.env.CODEX_HOME||'', 'auth.json');
if(args.includes('status')){const active=fs.existsSync(credential);console.log(active?'Logged in using ChatGPT':'Not logged in');process.exit(active?0:1);}
if(args.includes('logout')){fs.rmSync(credential,{force:true});process.exit(0);}
if(!args.includes('app-server')){
 const interactiveId=require('node:crypto').randomUUID();
 console.log('INTERACTIVE_READY '+process.pid+' '+interactiveId);
 require('node:readline').createInterface({input:process.stdin}).on('line',line=>{if(line==='PING_INDEPENDENT')console.log('INTERACTIVE_PONG '+interactiveId);});
 return;
}
const sessionsFile=path.join(process.env.CODEX_HOME||path.dirname(process.argv[1]),'fixture-native-sessions.json');
let sessions={};try{sessions=JSON.parse(fs.readFileSync(sessionsFile,'utf8'));}catch{}
const save=()=>fs.writeFileSync(sessionsFile,JSON.stringify(sessions));
const send=message=>console.log(JSON.stringify(message));
let pending='';process.stdin.setEncoding('utf8');process.stdin.on('data',chunk=>{
 pending+=chunk;const lines=pending.split('\\n');pending=lines.pop();for(const line of lines){const m=JSON.parse(line);
 if(m.method==='initialize'){
  if(fs.existsSync(path.join(process.cwd(),'hold-handshake'))){fs.writeFileSync(path.join(process.cwd(),'handshake-pid'),String(process.pid));continue;}
  send({id:m.id,result:{}});
 }
 if(m.method==='model/list'){
  fs.appendFileSync(path.join(path.dirname(process.argv[1]),'catalog.jsonl'),JSON.stringify({home:process.env.CODEX_HOME,keyInherited:!!process.env.OPENAI_API_KEY})+'\\n');
  const data=['fixture-planner','fixture-builder','fixture-alt'].map(model=>({id:model,model,displayName:model,supportedReasoningEfforts:(model==='fixture-alt'?['high']:['low','medium','high','xhigh']).map(reasoningEffort=>({reasoningEffort})),defaultReasoningEffort:'high'}));
  send({id:m.id,result:{data,nextCursor:null}});
 }
 if(m.method.startsWith('account/'))send({id:m.id,error:{code:-32601,message:'Quota unavailable in this fixture'}});
 if(m.method==='thread/start'){const id=require('node:crypto').randomUUID();sessions[id]={settings:m.params,history:''};save();send({id:m.id,result:{thread:{id}}});}
 if(m.method==='thread/resume'){if(sessions[m.params.threadId]){Object.assign(sessions[m.params.threadId].settings,m.params);save();send({id:m.id,result:{thread:{id:m.params.threadId}}});}else send({id:m.id,error:{code:404,message:'Missing fixture thread'}});}
 if(m.method==='turn/start'){
  const thread=sessions[m.params.threadId],prompt=m.params.input[0].text,leader=!!m.params.outputSchema;
  thread.history+=prompt+'\\n';save();const input=harnessDecision.readPrompt(thread.history);
  if(/ROLE DIRECTORY:|RESOURCE MANIFEST:|roleDirectory/.test(prompt))process.exit(6);
  thread.role=fs.readFileSync(path.join(process.env.CODEX_HOME,'AGENTS.md'),'utf8');
  const resourceReferences=thread.role;
  if(!thread.role.includes('ROLE_'+(leader?'planner':'builder'))||!['read-only','workspace-write',...(input.includes('SESSION PRIVILEGES')||input.includes('BOUND_SUDO_FIXTURE')?['danger-full-access']:[])].includes(thread.settings.sandbox))process.exit(7);
  if(!process.env.CODEX_HOME||process.env.OPENAI_API_KEY)process.exit(8);
  if(!input.includes('SESSION_MODEL_EDIT_FIXTURE')&&thread.settings.model!==(input.includes('SESSION_MODEL_FIXTURE')&&!leader?'fixture-alt':('fixture-'+(leader?'planner':'builder'))))process.exit(9);
  if(input.includes('SESSION_MODEL_FIXTURE')&&!leader&&m.params.effort!=='high')process.exit(10);
  fs.appendFileSync(path.join(process.cwd(),'calls.jsonl'),JSON.stringify({leader,model:thread.settings.model,sudoConfigured:!!process.env.HARBOR_SUDO_TOKEN,home:process.env.CODEX_HOME,sandbox:thread.settings.sandbox,turnSandbox:m.params.sandboxPolicy?.type,turnApproval:m.params.approvalPolicy,effort:m.params.effort?'model_reasoning_effort='+JSON.stringify(m.params.effort):null,shared:resourceReferences.includes('RTK_SHARED_FIXTURE'),extraSkills:fs.existsSync(path.join(process.env.CODEX_HOME,'skills','second','SKILL.md')),pid:process.pid,sessionId:m.params.threadId,prompt})+'\\n');
  const turnId=require('node:crypto').randomUUID();send({id:m.id,result:{turn:{id:turnId,status:'inProgress'}}});
  if(input.includes('HOLD_FIXTURE')) {fs.writeFileSync(path.join(process.cwd(),'held-pid'),String(process.pid));continue;}
  if(input.includes('BOUND_SUDO_FIXTURE')){
   if(leader){
    if(!process.env.HARBOR_SUDO_BIND_REQUIRED||!process.env.HARBOR_SUDO_TOKEN)process.exit(30);
    try{if(require('node:child_process').execFileSync(process.env.HARBOR_SUDO_WRAPPER,['fixture-only'],{encoding:'utf8'})!=='fixture-password\\n')process.exit(31);}catch{process.exit(32);}
   }else if(process.env.HARBOR_SUDO_TOKEN||process.env.HARBOR_SUDO_WRAPPER||process.env.HARBOR_SUDO_BIND_REQUIRED||thread.settings.sandbox!=='danger-full-access'||m.params.approvalPolicy!=='never')process.exit(33);
  }
  let result='Fixture worker result';
  if(leader&&input.includes('DIRECT_LEADER_FIXTURE'))result=JSON.stringify({action:'leader_result',assignments:[],reviews:[],result:'ACTUAL_LEADER_DIRECT_OK'});
  else if(input.includes('PRIVILEGED_FLOW_FIXTURE')){
   const marker=path.join(process.cwd(),'leader-privileged-result');
   if(leader){
    if(!process.env.HARBOR_SUDO_TOKEN||thread.settings.sandbox!=='danger-full-access'||m.params.sandboxPolicy?.type!=='dangerFullAccess')process.exit(20);
    const roster=JSON.parse(input.match(/TEAM: ([^\\n]+)/)[1]),workerId=roster.find(member=>member.id!==JSON.parse(input.match(/^You are agent ("[^"]+")/)[1])).id;
    if(input.includes('Worker resumed after leader execution'))result=JSON.stringify({action:'finish',assignments:[],result:'LEADER_PRIVILEGED_FLOW_OK'});
    else if(input.includes('"kind":"privileged_request"')){fs.writeFileSync(marker,'LEADER_EXECUTED');result=JSON.stringify({action:'delegate',assignments:[{memberId:workerId,task:'PRIVILEGE_COMPLETED: command output LEADER_EXECUTED. Continue normal work.'}],result:''});}
    else result=JSON.stringify({action:'delegate',assignments:[{memberId:workerId,task:'Perform fixture work and ask the leader for the privileged prerequisite'}],result:''});
   }else{
    if(['HARBOR_SUDO_TOKEN','SUDO_ASKPASS','HARBOR_SUDO_WRAPPER','HARBOR_SUDO_SOCKET'].some(key=>process.env[key])||thread.settings.sandbox!=='workspace-write'||m.params.sandboxPolicy?.type!=='workspaceWrite'||m.params.approvalPolicy!=='on-request')process.exit(21);
    if(input.includes('PRIVILEGE_COMPLETED')){if(fs.readFileSync(marker,'utf8')!=='LEADER_EXECUTED')process.exit(22);result='Worker resumed after leader execution';}
    else{if(fs.existsSync(marker))process.exit(23);result=JSON.stringify({action:'request_privileged',command:'fixture privileged prerequisite',cwd:process.cwd(),reason:'Requires administrator access'});}
   }
  }else if(leader){const roster=JSON.parse(input.match(/TEAM: ([^\\n]+)/)[1]);const workerId=roster.find(m=>m.id!==JSON.parse(input.match(/^You are agent ("[^"]+")/)[1])).id;const replies=(input.match(/"kind":"reply"/g)||[]).length;result=JSON.stringify(replies>=2?{action:'finish',memberId:'',task:'',result:'TEAM_FIXTURE_OK reviewed twice'}:{action:'delegate',memberId:workerId,task:replies?'Revise using prior reply':'Implement initial task',result:''});}
  if(leader)result=JSON.stringify(harnessDecision(JSON.parse(result),input));
  else if(result.startsWith('{'))result=harnessDecision.workerReply(input,JSON.parse(result));else result=harnessDecision.workerReply(input,result);
  setTimeout(()=>{send({method:'item/completed',params:{threadId:m.params.threadId,turnId,item:{type:'agentMessage',text:result,phase:'final_answer'}}});send({method:'turn/completed',params:{threadId:m.params.threadId,turn:{id:turnId,status:'completed'}}});},input.includes('PAUSE_FIXTURE')?400:150);
 }
 }
});
`, { mode: 0o700 });
  process.env.PATH = `${bin}:${savedPath}`;
  const reserve = createServer();
  await new Promise(resolve => reserve.listen(0, '127.0.0.1', resolve));
  port = reserve.address().port; await new Promise(resolve => reserve.close(resolve));
  base = `http://127.0.0.1:${port}`; await start();
  const response = await fetch(`${base}/api/setup`, { method: 'POST', headers: { Origin: base, 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'tester', password: 'Fixture-team-password-739' }) });
  cookie = response.headers.get('set-cookie').split(';')[0];
  leader = (await request('/accounts', 'POST', { name: 'Planner account', provider: 'codex' })).body;
  worker = (await request('/accounts', 'POST', { name: 'Builder account', provider: 'codex' })).body;
  folder('planner', leader.id); folder('builder', worker.id);
});
after(async () => {
  if (monitor) { for (const row of monitor.terminals.list()) monitor.terminals.remove(row.id); await monitor.close(); }
  process.env.PATH = savedPath; rmSync(directory, { recursive: true, force: true });
});

test('agent library requires login, validates files and isolates invalid folders', async () => {
  assert.equal((await request('/agents', 'GET', undefined, true)).status, 401);
  assert.equal((await request('/team-runs', 'POST', payload(), true)).status, 401);
  assert.equal((await request('/agent-library', 'PUT', { path: 'relative' })).status, 400);
  mkdirSync(join(library, 'broken'));
  writeFileSync(join(library, 'broken', 'agent.md'), 'Broken');
  writeFileSync(join(library, 'broken', 'config.json'), '{bad');
  const result = await request('/agent-library', 'PUT', { path: library });
  assert.equal(result.status, 200);
  assert.equal(result.body.agents.length, 2);
  assert.equal(result.body.errors[0].folder, 'broken');
  assert.equal(result.body.agents.find(agent => agent.id === 'builder').skillsPath, realpathSync(skills));
  assert.equal((await request('/team-runs', 'POST', { ...payload(), leaderId: 'unknown' })).status, 400);
  assert.equal((await request('/team-runs', 'POST', { ...payload(), agentIds: ['planner', 'planner'] })).status, 400);
  assert.equal((await request('/team-runs', 'POST', { ...payload(), agentIds: ['planner', '../builder'] })).status, 400);
});

test('Admin blank Team waits idle through stop and reopen, then dispatches only the first submitted request', async () => {
  const cwd = join(directory, 'blank-admin-workspace');
  mkdirSync(cwd);
  assert.equal((await request('/agent-library', 'PUT', { path: library })).status, 200);
  const { prompt: initialPrompt, ...details } = payload();
  const input = { ...details, cwd, name: 'Blank Admin Team' };
  const created = await request('/team-runs', 'POST', input);
  assert.equal(created.status, 201, JSON.stringify(created.body));
  assert.equal(created.body.run.status, 'idle');
  assert.equal(created.body.run.firstQuestion, null);
  const id = created.body.session.id, endpoint = '/team-runs/' + id, callsFile = join(cwd, 'calls.jsonl');
  try {
    await until(async () => { const row=(await request(endpoint)).body; return row.status==='idle' && Number.isInteger(row.runnerPid); });
    const before = (await request(endpoint)).body;
    assert.equal(before.firstQuestion, null); assert.deepEqual(before.messages, []);
    assert.equal(before.harness, undefined); assert.equal(before.requestId, undefined);
    assert.ok(before.agentSessions.every(agent => agent.status==='not-started' && agent.sessionId===null));
    const queue = (await request(endpoint+'/prompts')).body;
    assert.equal(queue.processing, false); assert.equal(queue.active, null); assert.deepEqual(queue.items, []);
    const configuration = (await request(endpoint+'/configuration')).body;
    assert.equal(configuration.startEmpty, true); assert.equal(configuration.taskPrompt, '');
    assert.equal(configuration.coordinationPrompt, input.coordinationPrompt);
    await delay(600); assert.equal(existsSync(callsFile), false);
    assert.equal((await request(endpoint+'/stop','POST')).status,200);
    assert.equal((await request(endpoint+'/resume','POST',{})).status,200);
    await until(async()=>{const row=(await request(endpoint)).body; return row.status==='idle'&&row.runnerPid!==before.runnerPid; });
    assert.deepEqual((await request(endpoint)).body.messages,[]);
    assert.equal(existsSync(callsFile),false);
    const first = 'First request from the composer';
    const sent = await request(endpoint+'/prompts','POST',{id:randomUUID(),text:first,prompt:first});
    assert.equal(sent.status,202,JSON.stringify(sent.body));
    await until(async()=>{const row=(await request(endpoint)).body;return row.status==='idle'&&row.messages.some(m=>m.kind==='result'||m.kind==='leader_result');});
    const finished=(await request(endpoint)).body;
    assert.deepEqual(finished.messages.filter(row=>row.kind==='task').map(row=>row.text),[first]);
    assert.equal(finished.firstQuestion,first);
    assert.equal(finished.harness.requests.length,1);
    assert.ok(readFileSync(callsFile,'utf8').includes(first));
    assert.equal((await request(endpoint+'/configuration')).body.startEmpty,true);
  } finally { await request(endpoint,'DELETE'); }
});

test('team archive checkpoints native history without replay and requires a compatible replacement after a role edit', async () => {
  const cwd = join(directory, 'archive-workspace');
  mkdirSync(cwd);
  const configured = await request('/agent-library', 'PUT', { path: library });
  assert.equal(configured.status, 200);
  const created = await request('/team-runs', 'POST', { ...payload(), name: 'Archive fixture team', cwd });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const id = created.body.session.id, run = '/team-runs/' + id;
  const role = join(library, 'builder', 'agent.md'), original = readFileSync(role, 'utf8');
  const runDir = join(directory, 'team-runs', created.body.run.id);
  const config = join(library, 'builder', 'config.json'), originalConfig = readFileSync(config, 'utf8');
  try {
    await until(async () => (await request(run)).body.status === 'idle');
    const saved = (await request(run)).body;
    const agents = saved.agentSessions.map(agent => agent.sessionId);
    assert.ok(agents.every(Boolean));
    const calls = readFileSync(join(cwd, 'calls.jsonl'), 'utf8');
    const archive = await request(run + '/archive', 'POST');
    assert.equal(archive.status, 200, JSON.stringify(archive.body));
    assert.ok(archive.body.archivedAt);
    assert.ok(existsSync(join(runDir, 'archive.json.gz')));
    assert.ok(!existsSync(join(runDir, 'job.json')));
    assert.ok(!existsSync(join(runDir, 'state.json')));
    assert.equal((await request('/team-runs')).body.some(row => row.sessionId === id), false);
    assert.equal((await request(run + '/resume', 'POST')).status, 409);
    const previewPath = '/session-archives/teams/' + id + '/conversation';
    assert.equal((await request(previewPath, 'GET', undefined, true)).status, 401);
    const preview = await request(previewPath);
    assert.equal(preview.status, 200);
    assert.deepEqual(Object.keys(preview.body).sort(), ['before', 'messages']);
    assert.equal(preview.body.before, null);
    assert.ok(preview.body.messages.some(message => message.kind === 'task' && message.text === payload().prompt));
    assert.ok(preview.body.messages.some(message => message.kind === 'assignment'));
    assert.ok(preview.body.messages.some(message => message.kind === 'result'));
    assert.deepEqual(preview.body.messages.map(message => message.text), saved.messages.map(message => message.text));
    assert.equal((await request(previewPath + '?before=1')).body.messages.length, 1);
    assert.equal((await request(previewPath + '?before=bad')).status, 400);
    assert.equal(readFileSync(join(cwd, 'calls.jsonl'), 'utf8'), calls);
    const preflight = (await request(run + '/restore-archive')).body;
    assert.equal(preflight.requiresSudo, false);
    assert.deepEqual(preflight.replacementsRequired, []);
    writeFileSync(config, JSON.stringify({ ...JSON.parse(originalConfig), name: 'Builder renamed', model: 'fixture-alt', effort: 'high' }));
    const changedPreferences = await request(run + '/restore-archive');
    assert.equal(changedPreferences.status, 200);
    assert.deepEqual(changedPreferences.body.replacementsRequired, [], 'same account keeps its history across display/model preferences');
    const restored = await request(run + '/restore-archive', 'POST', {});
    assert.equal(restored.status, 200, JSON.stringify(restored.body));
    assert.equal(JSON.parse(readFileSync(join(runDir, 'job.json'), 'utf8')).promptLanguage, 'en');
    assert.deepEqual(restored.body.run.messages, saved.messages);
    assert.deepEqual(restored.body.run.agentSessions.map(agent => agent.sessionId), agents);
    assert.equal(readFileSync(join(cwd, 'calls.jsonl'), 'utf8'), calls);
    assert.equal((await request(run + '/archive', 'POST')).status, 200);
    writeFileSync(role, original + '\nUpdated role');
    // Simulate a previously privileged archive without granting the fixture any host privileges.
    monitor.store.set('teamRuns', monitor.store.get('teamRuns').map(row => row.sessionId === id ? { ...row, fullServerAccess:true } : row));
    const options = await request(run + '/restore-archive');
    assert.equal(options.status, 200, JSON.stringify(options.body));
    assert.deepEqual(options.body.replacementsRequired.map(({ id }) => id), ['builder']);
    assert.equal(options.body.requiresSudo, true);
    assert.equal(options.body.replacementsRequired[0].reason, 'configuration');
    assert.equal((await request(run + '/restore-archive', 'POST', { sudoPassword: 'incorrect' })).status, 403);
    assert.equal((await request(run + '/restore-archive', 'POST', {})).status, 400);
    assert.ok(options.body.replacementsRequired[0].options.some(agent => agent.id === 'builder'));
    const unselected = await request(run + '/restore-archive', 'POST', { sudoPassword: 'archive-fixture-password' });
    assert.equal(unselected.status, 409);
    assert.ok(existsSync(join(runDir, 'archive.json.gz')));
    const replaced = await request(run + '/restore-archive', 'POST', { sudoPassword: 'archive-fixture-password', replacements: { builder: 'builder' } });
    assert.equal(replaced.status, 200, JSON.stringify(replaced.body));
    assert.equal(replaced.body.run.fullServerAccess, false);
    assert.deepEqual(replaced.body.run.messages, saved.messages);
    assert.deepEqual(replaced.body.run.agentSessions.map(agent => agent.sessionId), [agents[0], null]);
    assert.equal(readFileSync(join(cwd, 'calls.jsonl'), 'utf8'), calls);
  } finally {
    writeFileSync(role, original);
    writeFileSync(config, originalConfig);
    await request(run, 'DELETE');
  }
});

test('session model overrides reach the Codex thread and survive resume and archive restore without changing profile defaults', async () => {
  const configured=await request('/agent-library','PUT',{path:library});assert.equal(configured.status,200);
  const cwd=join(directory,'session-model-override');mkdirSync(cwd);
  const builder=configured.body.agents.find(row=>row.id==='builder');
  const file=join(builder.path,'config.json'), original=readFileSync(file);
  const profile=join(monitor.accounts.configPath(monitor.accounts.get(builder.accountId)),'config.toml'), originalProfile=readFileSync(profile);
  const created=await request('/team-runs','POST',{...payload(),cwd,name:'Session model override',prompt:'SESSION_MODEL_FIXTURE',memberSettings:{builder:{model:'fixture-alt',effort:'high',modelRevision:builder.revision}}});
  assert.equal(created.status,201,JSON.stringify(created.body));
  const endpoint='/team-runs/'+created.body.session.id, jobFile=join(directory,'team-runs',created.body.run.id,'job.json');
  const verify=()=>{const saved=JSON.parse(readFileSync(jobFile,'utf8')).members.find(row=>row.id==='builder');assert.equal(saved.model,'fixture-alt');assert.equal(saved.effort,'high');assert.equal(saved.sessionModelOverride,true);};
  try{
    await until(async()=>(await request(endpoint)).body.status==='idle');
    assert.match((await request(endpoint)).body.result,/TEAM_FIXTURE_OK/);verify();
    const calls=readFileSync(join(cwd,'calls.jsonl'),'utf8').trim().split('\n').map(JSON.parse);
    assert.ok(calls.filter(row=>!row.leader).length>0);assert.ok(calls.filter(row=>!row.leader).every(row=>row.effort==='model_reasoning_effort="high"'));
    assert.deepEqual(readFileSync(file),original);assert.deepEqual(readFileSync(profile),originalProfile);
    assert.equal((await request(endpoint+'/stop','POST')).status,200);
    assert.equal((await request(endpoint+'/resume','POST')).status,200);
    await until(async()=>(await request(endpoint)).body.status==='idle');verify();
    assert.equal((await request(endpoint+'/archive','POST')).status,200);
    writeFileSync(file,JSON.stringify({...JSON.parse(original),model:'fixture-builder',effort:'low'}));
    assert.deepEqual((await request(endpoint+'/restore-archive')).body.replacementsRequired,[]);
    assert.equal((await request(endpoint+'/restore-archive','POST',{})).status,200);verify();
    const config=(await request(endpoint+'/configuration')).body.members.find(row=>row.id==='builder');
    assert.equal(config.model,'fixture-alt');assert.equal(config.effort,'high');
    assert.deepEqual(readFileSync(profile),originalProfile);
  } finally{writeFileSync(file,original);await request(endpoint,'DELETE');}
});

test('live and idle model updates use the next request and resume exact native threads without profile mutation', async()=>{
  folder('planner',leader.id);folder('builder',worker.id);
  const catalog=await request('/agent-library','PUT',{path:library});assert.equal(catalog.status,200);
  const cwd=join(directory,'session-model-edit');mkdirSync(cwd);
  const profile=join(monitor.accounts.configPath(monitor.accounts.get(worker.id)),'config.toml');
  const originalProfile=readFileSync(profile), configFile=join(library,'builder','config.json'), originalConfig=readFileSync(configFile);
  const created=await request('/team-runs','POST',{...payload(),cwd,prompt:'PAUSE_FIXTURE SESSION_MODEL_EDIT_FIXTURE'});
  assert.equal(created.status,201,JSON.stringify(created.body));
  const endpoint='/team-runs/'+created.body.session.id, file=join(cwd,'calls.jsonl'), calls=()=>readFileSync(file,'utf8').trim().split('\n').map(JSON.parse);
  const configuration=async()=>(await request(endpoint+'/configuration')).body;
  const member=(c,id)=>c.members.find(row=>row.id===id);
  const select=(c,id,model,effort)=>({model,effort,modelRevision:member(c,id).modelRevision});
  try {
    await until(async()=>existsSync(file)&&calls().some(row=>!row.leader));
    const config=await configuration();assert.equal(member(config,'builder').modelEditable,true);assert.ok(member(config,'builder').modelRevision);
    const options=await request(endpoint+'/agents/builder/models');assert.equal(options.status,200,JSON.stringify(options.body));assert.equal(options.body.modelRevision,member(config,'builder').modelRevision);assert.ok(options.body.models.some(row=>row.id==='fixture-alt'));
    const edit=(settings)=>request(endpoint+'/leader-subagents','PUT',{enabled:config.leaderSubagentsEnabled,revision:config.leaderSubagentsRevision,memberRevision:config.revision,memberSettings:{builder:settings}});
    const stale=await edit({...select(config,'builder','fixture-alt','high'),modelRevision:'stale'});assert.equal(stale.status,409);
    const invalid=await edit(select(config,'builder','fixture-alt','medium'));assert.equal(invalid.status,400);
    const combined=await edit({...select(config,'builder','fixture-alt','high'),accessMode:'ask-leader'});assert.equal(combined.status,409);
    const changed=await edit({...select(config,'builder','fixture-alt','high'),timeoutSeconds:120});assert.equal(changed.status,200,JSON.stringify(changed.body));
    const afterSave=await configuration();assert.equal(member(afterSave,'builder').model,'fixture-alt');assert.equal(member(afterSave,'builder').effort,'high');assert.equal(member(afterSave,'builder').timeoutSeconds,120);
    await until(async()=>(await request(endpoint)).body.status==='idle');
    const first=calls(), before=(await request(endpoint)).body;
    assert.ok(first.filter(row=>!row.leader).every(row=>row.model==='fixture-builder'));
    const ids=Object.fromEntries(before.agentSessions.map(row=>[row.id,row.sessionId]));assert.ok(ids.builder);
    assert.equal((await request(endpoint+'/messages','POST',{prompt:'Followup model edit'})).status,202);
    await until(async()=>{const run=(await request(endpoint)).body;return run.status==='idle'&&run.messages.filter(m=>m.kind==='task').length===2;});
    const second=calls().slice(first.length), after=(await request(endpoint)).body;
    assert.ok(second.some(row=>!row.leader));assert.ok(second.filter(row=>!row.leader).every(row=>row.model==='fixture-alt'&&row.effort==='model_reasoning_effort="high"'&&row.sessionId===ids.builder));
    assert.deepEqual(Object.fromEntries(after.agentSessions.map(row=>[row.id,row.sessionId])),ids);
    assert.deepEqual(after.messages.slice(0,before.messages.length),before.messages);
    const c=await configuration(), next=await request(endpoint+'/configuration','PUT',{...c,memberSettings:{builder:select(c,'builder','fixture-builder','medium')}});
    assert.equal(next.status,200,JSON.stringify(next.body));
    assert.equal((await request(endpoint+'/stop','POST')).status,200);
    assert.equal((await request(endpoint+'/resume','POST')).status,200);
    await until(async()=>(await request(endpoint)).body.status==='idle');
    assert.equal((await request(endpoint+'/messages','POST',{prompt:'Followup after resume'})).status,202);
    await until(async()=>{const run=(await request(endpoint)).body;return run.status==='idle'&&run.messages.filter(m=>m.kind==='task').length===3;});
    const third=calls().slice(first.length+second.length);
    assert.ok(third.some(row=>!row.leader));assert.ok(third.filter(row=>!row.leader).every(row=>row.model==='fixture-builder'&&row.effort==='model_reasoning_effort="medium"'&&row.sessionId===ids.builder));
    const pending=await configuration();
    assert.equal((await request(endpoint+'/configuration','PUT',{...pending,memberSettings:{builder:select(pending,'builder','fixture-alt','high')}})).status,200);
    assert.equal((await request(endpoint+'/archive','POST')).status,200);
    assert.deepEqual((await request(endpoint+'/restore-archive')).body.replacementsRequired,[]);
    assert.equal((await request(endpoint+'/restore-archive','POST',{})).status,200);
    await until(async()=>(await request(endpoint)).body.status==='idle');
    assert.equal((await request(endpoint+'/messages','POST',{prompt:'Followup after archive model edit'})).status,202);
    await until(async()=>{const run=(await request(endpoint)).body;return run.status==='idle'&&run.messages.filter(m=>m.kind==='task').length===4;});
    const fourth=calls().slice(first.length+second.length+third.length);
    assert.ok(fourth.some(row=>!row.leader));assert.ok(fourth.filter(row=>!row.leader).every(row=>row.model==='fixture-alt'&&row.effort==='model_reasoning_effort="high"'&&row.sessionId===ids.builder));
    assert.deepEqual(readFileSync(profile),originalProfile);assert.deepEqual(readFileSync(configFile),originalConfig);
  } finally {await request(endpoint,'DELETE');}
});
test('direct Leader result remains distinct and unverified through archive and restore', async () => {
  const cwd = join(directory, 'direct-leader-archive');
  mkdirSync(cwd);
  await request('/agent-library', 'PUT', { path: library });
  const created = await request('/team-runs', 'POST', { ...payload(), name: 'Direct fixture team', cwd, prompt: 'DIRECT_LEADER_FIXTURE' });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const id = created.body.session.id, run = '/team-runs/' + id;
  try {
    await until(async () => (await request(run)).body.status === 'idle');
    const saved = (await request(run)).body;
    assert.equal(saved.resultVerification, 'leader-unverified');
    assert.equal(saved.result, 'ACTUAL_LEADER_DIRECT_OK');
    assert.equal(saved.messages.at(-1).kind, 'leader_result');
    assert.equal(saved.harness.requests[0].tasks.length, 0);
    const calls = readFileSync(join(cwd, 'calls.jsonl'), 'utf8');
    assert.equal(calls.trim().split('\n').length, 1);
    const archived = await request(run + '/archive', 'POST', {});
    assert.equal(archived.status, 200, JSON.stringify(archived.body));
    const preview = (await request('/session-archives/teams/' + id + '/conversation')).body;
    assert.deepEqual(preview.messages.filter(message => ['leader_result', 'result'].includes(message.kind)).map(({ kind, agentId, text }) => ({ kind, agentId, text })), [{ kind: 'leader_result', agentId: 'planner', text: 'ACTUAL_LEADER_DIRECT_OK' }]);
    const restored = await request(run + '/restore-archive', 'POST', {});
    assert.equal(restored.status, 200, JSON.stringify(restored.body));
    assert.equal(restored.body.run.resultVerification, 'leader-unverified');
    assert.deepEqual(restored.body.run.messages, saved.messages);
    assert.equal(readFileSync(join(cwd, 'calls.jsonl'), 'utf8'), calls);
  } finally { await request(run, 'DELETE'); }
});

test('team archive disconnects an active runner and does not replay the interrupted request', async () => {
  const cwd = join(directory, 'active-archive-workspace');
  mkdirSync(cwd);
  assert.equal((await request('/agent-library', 'PUT', { path: library })).status, 200);
  const created = await request('/team-runs', 'POST', { ...payload(), name: 'Active archive fixture', cwd, prompt: 'HOLD_FIXTURE' });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const id = created.body.session.id, run = '/team-runs/' + id;
  try {
    await until(() => existsSync(join(cwd, 'held-pid')));
    const agentPid = Number(readFileSync(join(cwd, 'held-pid'), 'utf8'));
    const ws = new WebSocket(`ws://127.0.0.1:${port}/terminal/${id}`, { headers: { Cookie: cookie, Origin: base } });
    await new Promise((resolve, reject) => { ws.once('open', resolve); ws.once('error', reject); });
    const disconnected = new Promise(resolve => ws.once('close', resolve));
    const archived = await request(run + '/archive', 'POST');
    assert.equal(archived.status, 200, JSON.stringify(archived.body));
    await disconnected;
    assert.throws(() => process.kill(agentPid, 0), { code: 'ESRCH' });
    assert.ok(!monitor.terminals.list().some(row => row.id === id));
    assert.equal((await request('/accounts')).body.find(account => account.id === leader.id).busy, false);
    const calls = readFileSync(join(cwd, 'calls.jsonl'), 'utf8');
    const resumed = await request(run + '/restore-archive', 'POST', { sudoPassword: 'archive-fixture-password' });
    assert.equal(resumed.status, 200, JSON.stringify(resumed.body));
    assert.equal(resumed.body.run.messages.find(message => message.kind === 'task').text, 'HOLD_FIXTURE');
    await delay(450);
    assert.equal(readFileSync(join(cwd, 'calls.jsonl'), 'utf8'), calls);
  } finally { await request(run, 'DELETE'); }
});

test('team archive stops a detached CLI even before its handshake completes', async () => {
  const cwd = join(directory, 'archive-handshake-workspace');
  mkdirSync(cwd);
  writeFileSync(join(cwd, 'hold-handshake'), '');
  assert.equal((await request('/agent-library', 'PUT', { path: library })).status, 200);
  const created = await request('/team-runs', 'POST', { ...payload(), name: 'Handshake archive fixture', cwd });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const run = '/team-runs/' + created.body.session.id;
  try {
    await until(() => existsSync(join(cwd, 'handshake-pid')));
    const pid = Number(readFileSync(join(cwd, 'handshake-pid'), 'utf8'));
    assert.ok((await request(run)).body.agentSessions.some(agent => agent.pid === pid));
    const archived = await request(run + '/archive', 'POST');
    assert.equal(archived.status, 200, JSON.stringify(archived.body));
    assert.throws(() => process.kill(-pid, 0), { code: 'ESRCH' });
  } finally { await request(run, 'DELETE'); }
});

test('auth-only profiles need no role files until added to a team and keep their credentials unchanged', async () => {
  const path = join(library, 'auth-only');
  const account = (await request('/accounts', 'POST', { name: 'Auth only', provider: 'codex', path })).body;
  const auth = JSON.stringify({ fixture: 'DO_NOT_EXPOSE_CREDENTIAL' });
  writeFileSync(join(path, 'auth.json'), auth);
  writeFileSync(join(path, 'config.toml'), 'cli_auth_credentials_store = "file"\n');
  try {
    let result = await request('/agent-library', 'PUT', { path: library });
    assert.ok(!result.body.errors.some(row => row.folder === 'auth-only'));
    assert.ok(!result.body.agents.some(row => row.id === 'auth-only'));
    assert.ok(!JSON.stringify(result.body).includes('DO_NOT_EXPOSE_CREDENTIAL'));
    const created = await request('/teams', 'POST', { name: 'Lazy metadata', path: join(directory, 'Lazy team'), accountIds: [account.id, worker.id] });
    assert.equal(created.status, 201);
    const member = created.body.members.find(row => row.sourceAccountId === account.id);
    const teamAgentPath = join(created.body.agentsPath, member.id);
    assert.ok(existsSync(join(teamAgentPath, 'agent.md')));
    assert.equal(JSON.parse(readFileSync(join(teamAgentPath, 'config.json'), 'utf8')).accountId, member.accountId);
    assert.equal(readFileSync(join(teamAgentPath, 'auth.json'), 'utf8'), auth);
    assert.ok(!existsSync(join(path, 'agent.md')));
    assert.ok(!existsSync(join(path, 'config.json')));
    writeFileSync(join(path, 'agent.md'), 'Fixture agent role');
    writeFileSync(join(path, 'config.json'), JSON.stringify({ accountId: leader.id, model: 'fixture-planner', skillsPath: join(path, 'missing-skills') }));
    result = await request('/agents');
    const issue = result.body.errors.find(row => row.folder === 'auth-only');
    assert.ok(issue, 'a configured agent with a missing skillsPath must be reported');
    assert.match(issue.error, /skillsPath/);
    assert.ok(!result.body.agents.some(agent => agent.id === 'auth-only'));
    writeFileSync(join(path, 'config.json'), JSON.stringify({ accountId: leader.id, model: 'fixture-planner', skillsPath: skills }));
    result = await request('/agents');
    assert.ok(result.body.agents.some(agent => agent.id === 'auth-only'));
    assert.equal(readFileSync(join(path, 'auth.json'), 'utf8'), auth);
    assert.equal(readFileSync(join(path, 'config.toml'), 'utf8'), 'cli_auth_credentials_store = "file"\n');
  } finally { rmSync(path, { recursive: true, force: true }); }
});

test('shared skill selection saves all displayed agents, preserves other config and survives restart', async () => {
  assert.equal((await request('/agent-library/skills', 'PUT', { path: skills }, true)).status, 401);
  const foreign = await fetch(`${base}/api/agent-library/skills`, { method: 'PUT', headers: { Origin: 'https://foreign.test', Cookie: cookie, 'Content-Type': 'application/json' }, body: JSON.stringify({ path: skills }) });
  assert.equal(foreign.status, 403);
  assert.equal((await request('/agent-library/skills', 'PUT', { path: 'relative' })).status, 400);
  assert.equal((await request('/agent-library/skills', 'PUT', { path: join(directory, 'missing') })).status, 400);
  const chosen = join(skills, 'Skill chung & "mới"'); mkdirSync(chosen);
  const listing = await request('/directories?path=' + encodeURIComponent(skills));
  const picked = listing.body.directories.find(row => row.name === 'Skill chung & "mới"');
  assert.ok(picked);
  const configs = ['planner', 'builder'].map(id => ({ id, file: join(library, id, 'config.json') }));
  const original = configs.map(row => ({ ...row, text: readFileSync(row.file, 'utf8'), mode: statSync(row.file).mode & 0o777 }));
  try {
    const custom = JSON.parse(original[0].text); custom.extra = { keep: true };
    writeFileSync(original[0].file, JSON.stringify(custom)); chmodSync(original[0].file, 0o660);
    const result = await request('/agent-library/skills', 'PUT', { path: picked.path });
    assert.equal(result.status, 200);
    assert.equal(result.body.updated, 2);
    assert.equal(result.body.skillsPath, realpathSync(chosen));
    for (const { id, file } of configs) {
      const saved = JSON.parse(readFileSync(file, 'utf8'));
      assert.equal(saved.skillsPath, realpathSync(chosen));
      assert.equal(saved.accountId, id === 'planner' ? leader.id : worker.id);
      assert.equal(saved.model, `fixture-${id}`);
      assert.equal(readFileSync(join(library, id, 'agent.md'), 'utf8'), `ROLE_${id}`);
    }
    assert.deepEqual(JSON.parse(readFileSync(original[0].file, 'utf8')).extra, { keep: true });
    assert.equal(statSync(original[0].file).mode & 0o777, 0o660);
    await monitor.close(); await start();
    assert.equal((await request('/agents')).body.skillsPath, realpathSync(chosen));
  } finally {
    for (const row of original) { writeFileSync(row.file, row.text); chmodSync(row.file, row.mode); }
  }
});

test('shared skill save failure leaves every agent config unchanged and removes staging files', async () => {
  const files = ['builder', 'planner'].map(id => join(library, id, 'config.json'));
  const before = files.map(file => readFileSync(file, 'utf8'));
  const blocked = join(library, 'planner');
  const mode = statSync(blocked).mode & 0o777;
  chmodSync(blocked, 0o500);
  try {
    const result = await request('/agent-library/skills', 'PUT', { path: directory });
    assert.equal(result.status, 400);
    assert.match(result.body.error, /giữ nguyên/);
    assert.deepEqual(files.map(file => readFileSync(file, 'utf8')), before);
    for (const file of files) assert.ok(readdirSync(join(file, '..')).every(name => !/^\.(skills|agent)-/.test(name)));
  } finally { chmodSync(blocked, mode); }
});

test('agent execution access validates modes, persists across restart, and preserves default permissions for legacy updates', async () => {
  folder('builder', worker.id); folder('planner', leader.id);
  await request('/agent-library', 'PUT', { path: library });
  let agent = (await request('/agents')).body.agents.find(row => row.id === 'builder');
  assert.equal(agent.accessMode, 'default');
  const fields = () => ({ revision: agent.revision, model: agent.model, effort: agent.effort, instructions: agent.instructions });
  const saved = await request('/agents/builder', 'PUT', { ...fields(), accessMode: 'ask-leader' });
  assert.equal(saved.status, 200); agent = saved.body; assert.equal(agent.accessMode, 'ask-leader');
  for (const mode of ['invalid', null, '']) assert.equal((await request('/agents/builder', 'PUT', { ...fields(), accessMode: mode })).status, 400);
  assert.equal((await request('/agents/builder', 'PUT', { ...fields(), accessMode: 'full-access' }, true)).status, 401);
  await monitor.close(); await start();
  agent = (await request('/agents')).body.agents.find(row => row.id === 'builder'); assert.equal(agent.accessMode, 'ask-leader');
  let response = await request('/agents/builder', 'PUT', fields()); assert.equal(response.status, 200); agent = response.body; assert.equal(agent.accessMode, 'ask-leader');
  response = await request('/agents/builder', 'PUT', { ...fields(), accessMode: 'full-access' }); assert.equal(response.status, 200); agent = response.body;
  assert.equal(agent.accessMode, 'full-access');
  assert.equal((await request('/agents/builder', 'PUT', { ...fields(), revision: 'stale', accessMode: 'default' })).status, 409);
  // Reset the fixture so unrelated runner tests continue exercising legacy defaults.
  assert.equal((await request('/agents/builder', 'PUT', { ...fields(), accessMode: 'default' })).status, 200);
});

test('model catalog uses the selected account and reports each model supported efforts', async () => {
  assert.equal((await request('/agents/planner/models', 'GET', undefined, true)).status, 401);
  assert.equal((await request('/agents/not-found/models')).status, 404);
  for (const id of ['planner', 'builder']) {
    const result = await request(`/agents/${id}/models`);
    assert.equal(result.status, 200);
    assert.deepEqual(result.body.models.find(model => model.id === 'fixture-alt').efforts, ['high']);
    assert.ok(result.body.models.some(model => model.id === `fixture-${id}`));
  }
  const calls = readFileSync(join(bin, 'catalog.jsonl'), 'utf8').trim().split('\n').map(JSON.parse);
  assert.equal(new Set(calls.map(call => call.home)).size, 2);
  assert.ok(calls.every(call => !call.keyInherited));
});

test('agent editor persists exact role text, model and effort while preserving other fields and permissions', async () => {
  const configFile = join(library, 'planner', 'config.json'), roleFile = join(library, 'planner', 'agent.md');
  const originals = [configFile, roleFile, join(monitor.accounts.configPath(monitor.accounts.get(leader.id)), 'config.toml')].map(file => ({ file, text: readFileSync(file, 'utf8'), mode: statSync(file).mode & 0o777 }));
  try {
    const config = JSON.parse(originals[0].text); config.extra = { retain: true };
    writeFileSync(configFile, JSON.stringify(config)); chmodSync(configFile, 0o660); chmodSync(roleFile, 0o640);
    const agent = (await request('/agents')).body.agents.find(row => row.id === 'planner');
    const instructions = '\n# Planner & <tag>\nVai trò tiếng Việt; giữ nguyên khoảng trắng.\n';
    const result = await request('/agents/planner', 'PUT', { revision: agent.revision, model: 'fixture-alt', effort: 'high', instructions });
    assert.equal(result.status, 200);
    assert.equal(result.body.effort, 'high');
    assert.notEqual(result.body.revision, agent.revision);
    assert.equal(readFileSync(roleFile, 'utf8'), instructions);
    const saved = JSON.parse(readFileSync(configFile, 'utf8'));
    assert.equal(saved.model, 'fixture-alt'); assert.equal(saved.effort, 'high');
    const cli = parseToml(readFileSync(join(monitor.accounts.configPath(monitor.accounts.get(leader.id)), 'config.toml'), 'utf8'));
    assert.equal(cli.model, 'fixture-alt'); assert.equal(cli.model_reasoning_effort, 'high');
    assert.equal(saved.accountId, leader.id); assert.equal(saved.skillsPath, skills);
    assert.deepEqual(saved.extra, { retain: true });
    assert.equal(statSync(configFile).mode & 0o777, 0o660); assert.equal(statSync(roleFile).mode & 0o777, 0o640);
    await monitor.close(); await start();
    const reloaded = (await request('/agents')).body.agents.find(row => row.id === 'planner');
    assert.equal(reloaded.model, 'fixture-alt'); assert.equal(reloaded.effort, 'high'); assert.equal(reloaded.instructions, instructions);
  } finally { for (const row of originals) { writeFileSync(row.file, row.text); chmodSync(row.file, row.mode); } }
});

test('agent display names persist without changing identity, folders or account names', async () => {
  const configFile = join(library, 'planner', 'config.json');
  const original = readFileSync(configFile, 'utf8');
  const agent = (await request('/agents')).body.agents.find(row => row.id === 'planner');
  const body = { revision: agent.revision, model: agent.model, effort: agent.effort, instructions: agent.instructions };
  try {
    for (const name of ['', '  ', 'x'.repeat(81), 123, null]) {
      assert.equal((await request('/agents/planner', 'PUT', { ...body, name })).status, 400);
      assert.equal(readFileSync(configFile, 'utf8'), original);
    }
    const result = await request('/agents/planner', 'PUT', { ...body, name: '  Trưởng nhóm UI <test>  ' });
    assert.equal(result.status, 200); assert.equal(result.body.name, 'Trưởng nhóm UI <test>');
    assert.equal(result.body.id, agent.id); assert.equal(result.body.path, agent.path);
    assert.equal(result.body.accountName, agent.accountName);
    assert.notEqual(result.body.revision, agent.revision);
    assert.equal(JSON.parse(readFileSync(configFile, 'utf8')).name, 'Trưởng nhóm UI <test>');
    assert.equal((await request('/agents/planner', 'PUT', { ...body, name: 'Stale name' })).status, 409);
    await monitor.close(); await start();
    const reloaded = (await request('/agents')).body.agents.find(row => row.id === agent.id);
    assert.equal(reloaded.name, result.body.name);
    const preserved = await request('/agents/planner', 'PUT', { ...body, revision: reloaded.revision });
    assert.equal(preserved.status, 200); assert.equal(preserved.body.name, reloaded.name);
  } finally { writeFileSync(configFile, original); }
});

test('agent editor rejects unauthorized, invalid and stale writes without losing existing files', async () => {
  const agent = (await request('/agents')).body.agents.find(row => row.id === 'planner');
  const configFile = join(library, 'planner', 'config.json'), roleFile = join(library, 'planner', 'agent.md');
  const config = readFileSync(configFile, 'utf8'), role = readFileSync(roleFile, 'utf8');
  const body = { revision: agent.revision, model: agent.model, effort: null, instructions: agent.instructions };
  assert.equal((await request('/agents/planner', 'PUT', body, true)).status, 401);
  const foreign = await fetch(`${base}/api/agents/planner`, { method: 'PUT', headers: { Origin: 'https://foreign.test', Cookie: cookie, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  assert.equal(foreign.status, 403);
  assert.equal((await request('/agents/not-found', 'PUT', body)).status, 404);
  assert.equal((await request('/agents/..%2Fplanner', 'PUT', body)).status, 404);
  for (const patch of [{ model: 'unsupported-model' }, { effort: 'invalid-effort' }, { model: 'fixture-alt', effort: 'low' }, { instructions: '  ' }, { instructions: 'ế'.repeat(23_000) }]) {
    assert.equal((await request('/agents/planner', 'PUT', { ...body, ...patch })).status, 400);
    assert.equal(readFileSync(configFile, 'utf8'), config); assert.equal(readFileSync(roleFile, 'utf8'), role);
  }
  try {
    writeFileSync(roleFile, role + '\nExternal edit');
    assert.equal((await request('/agents/planner', 'PUT', body)).status, 409);
    assert.equal(readFileSync(roleFile, 'utf8'), role + '\nExternal edit');
    assert.equal(readFileSync(configFile, 'utf8'), config);
  } finally { writeFileSync(roleFile, role); }
});

test('role editing remains available when the model catalog cannot be read', async () => {
  const configFile = join(library, 'planner', 'config.json'), roleFile = join(library, 'planner', 'agent.md');
  const config = readFileSync(configFile, 'utf8'), role = readFileSync(roleFile, 'utf8');
  await monitor.close(); await start();
  chmodSync(join(bin, 'codex'), 0o000);
  try {
    assert.equal((await request('/agents/planner/models')).status, 503);
    const agent = (await request('/agents')).body.agents.find(row => row.id === 'planner');
    const result = await request('/agents/planner', 'PUT', { revision: agent.revision, model: agent.model, effort: agent.effort, instructions: 'ROLE_planner\nEdited offline\n' });
    assert.equal(result.status, 200);
    assert.equal(readFileSync(roleFile, 'utf8'), 'ROLE_planner\nEdited offline\n');
  } finally { chmodSync(join(bin, 'codex'), 0o700); writeFileSync(configFile, config); writeFileSync(roleFile, role); }
});

test('agent editor stages both files before saving and preserves symlinks when role target is unwritable', async () => {
  const configFile = join(library, 'planner', 'config.json'), roleFile = join(library, 'planner', 'agent.md');
  const config = readFileSync(configFile, 'utf8'), role = readFileSync(roleFile, 'utf8');
  const protectedDir = join(directory, 'protected-role'); mkdirSync(protectedDir);
  const target = join(protectedDir, 'agent.md'); writeFileSync(target, role);
  rmSync(roleFile); symlinkSync(target, roleFile); chmodSync(protectedDir, 0o500);
  try {
    const agent = (await request('/agents')).body.agents.find(row => row.id === 'planner');
    const result = await request('/agents/planner', 'PUT', { revision: agent.revision, model: agent.model, effort: 'high', instructions: 'Changed role' });
    assert.equal(result.status, 400); assert.match(result.body.error, /giữ nguyên/);
    assert.equal(readFileSync(configFile, 'utf8'), config); assert.equal(readFileSync(target, 'utf8'), role);
    assert.equal(realpathSync(roleFile), realpathSync(target));
    assert.ok(readdirSync(join(library, 'planner')).every(name => !name.startsWith('.agent-')));
  } finally { chmodSync(protectedDir, 0o700); rmSync(roleFile); writeFileSync(roleFile, role); }
});

test('real tmux team delegates, revises, scopes models/accounts and survives backend restart', async () => {
  for (const [id, effort] of [['planner', 'high'], ['builder', 'low']]) {
    const file = join(library, id, 'config.json');
    const config = JSON.parse(readFileSync(file, 'utf8'));
    writeFileSync(file, JSON.stringify({ ...config, effort }));
    writeFileSync(join(monitor.accounts.configPath(monitor.accounts.get(config.accountId)), 'config.toml'), `model = \"${config.model}\"\nmodel_reasoning_effort = \"${effort}\"\n`);
  }
  const created = await request('/team-runs', 'POST', payload());
  assert.equal(created.status, 201); session = created.body.session;
  assert.equal(session.kind, 'team');
  assert.equal((await request(`/accounts/${worker.id}/logout`, 'POST', { confirmed: true })).status, 409);
  // The runner is already reading its snapshot; later folder edits must not affect it.
  writeFileSync(join(library, 'builder', 'agent.md'), 'ROLE_builder UPDATED_AFTER_START');
  const builderConfig = join(library, 'builder', 'config.json');
  writeFileSync(builderConfig, JSON.stringify({ ...JSON.parse(readFileSync(builderConfig, 'utf8')), model: 'fixture-alt', effort: 'xhigh' }));
  await monitor.close(); await start();
  await until(async () => (await request(`/team-runs/${session.id}`)).body.status === 'idle');
  const result = (await request(`/team-runs/${session.id}`)).body;
  assert.equal(result.result, 'TEAM_FIXTURE_OK reviewed twice');
  assert.equal(result.harness.version, 1);
  assert.equal(result.harness.sessionId, created.body.run.id);
  assert.equal(result.harness.requests.length, 1);
  assert.equal(result.harness.requests[0].tasks[0].status, 'accepted');
  assert.equal(result.harness.requests[0].tasks[0].attempts.length, 2);
  assert.deepEqual(result.messages.map(message => message.kind), ['task', 'assignment', 'reply', 'assignment', 'reply', 'result']);
  const calls = readFileSync(join(directory, 'calls.jsonl'), 'utf8').trim().split('\n').map(JSON.parse);
  assert.equal(calls.length, 5);
  assert.equal(new Set(calls.map(call => call.home)).size, 2);
  assert.ok(calls.filter(call => call.leader).every(call => call.sandbox === 'read-only'));
  assert.ok(calls.filter(call => !call.leader).every(call => call.sandbox === 'workspace-write'));
  assert.ok(calls.filter(call => call.leader).every(call => call.effort === 'model_reasoning_effort="high"'));
  assert.ok(calls.filter(call => !call.leader).every(call => call.effort === 'model_reasoning_effort="low"'));
  assert.equal(result.members.find(member => member.id === 'builder').effort, 'low');
  assert.equal((await request('/team-runs')).body[0].status, 'idle');
  const pid = monitor.terminals.list().find(row => row.id === session.id).pid;
  assert.equal((await request(`/team-runs/${session.id}/messages`, 'POST', { prompt: 'Next task' }, true)).status, 401);
  assert.equal((await request(`/team-runs/${session.id}/messages`, 'POST', { prompt: '' })).status, 400);
  assert.equal((await request(`/team-runs/${session.id}/messages`, 'POST', { prompt: 'FOLLOWUP_API' })).status, 202);
  await until(async () => { const run = (await request(`/team-runs/${session.id}`)).body; return run.status === 'idle' && run.messages.filter(row => row.kind === 'task').length === 2; });
  assert.equal(monitor.terminals.list().find(row => row.id === session.id).pid, pid);
  const ws = new WebSocket(`ws://127.0.0.1:${port}/terminal/${session.id}`, { headers: { Cookie: cookie, Origin: base } });
  await new Promise((resolve, reject) => { ws.once('open', resolve); ws.once('error', reject); });
  ws.send(JSON.stringify({ type: 'input', data: 'FOLLOWUP_TERMINAL\r' }));
  await until(async () => { const run = (await request(`/team-runs/${session.id}`)).body; return run.status === 'idle' && run.messages.filter(row => row.kind === 'task').length === 3; });
  await new Promise(resolve => { ws.once('close', resolve); ws.close(); });
  assert.equal(monitor.terminals.list().find(row => row.id === session.id).pid, pid);
  // Recreate an old completed, dead pane without deleting its managed metadata.
  execFileSync(monitor.terminals.tmux, [...monitor.terminals.baseArgs, 'respawn-pane', '-k', '-t', session.id, '--', '/usr/bin/true']);
  await until(() => monitor.terminals.list().find(row => row.id === session.id).status === 'stopped');
  const stateFile = join(directory, 'team-runs', result.id, 'state.json');
  const oldState = JSON.parse(readFileSync(stateFile, 'utf8')); oldState.status = 'completed'; writeFileSync(stateFile, JSON.stringify(oldState));
  assert.equal((await request(`/team-runs/${session.id}/messages`, 'POST', { prompt: 'RESTORED_OLD_SESSION' })).status, 202);
  await until(async () => { const run = (await request(`/team-runs/${session.id}`)).body; return run.status === 'idle' && run.messages.filter(row => row.kind === 'task').length === 4; });
  const continued = (await request(`/team-runs/${session.id}`)).body;
  assert.deepEqual(continued.messages.filter(row => row.kind === 'task').map(row => row.text), ['Implement fixture task', 'FOLLOWUP_API', 'FOLLOWUP_TERMINAL', 'RESTORED_OLD_SESSION']);
  assert.equal(continued.harness.requests.length, 4);
  assert.ok(continued.harness.requests.every(request => request.status === 'completed'));
  assert.deepEqual(continued.harness.requests[0], result.harness.requests[0]);
  await request(`/sessions/${session.id}`, 'DELETE');
  assert.equal((await request(`/team-runs/${session.id}`)).body.result, result.result);
  await until(() => JSON.parse(readFileSync(stateFile, 'utf8')).status === 'stopped');
  assert.equal((await request(`/team-runs/${session.id}/resume`, 'POST', {}, true)).status, 401);
  const savedHistory = readFileSync(stateFile, 'utf8');
  writeFileSync(stateFile, '{broken');
  // Saved checkpoint corruption is a conflict, not invalid client input.
  // Resume must reject it without rewriting the checkpoint or launching work.
  const corrupt = await request(`/team-runs/${session.id}/resume`, 'POST', {});
  assert.equal(corrupt.status, 409);
  assert.match(corrupt.body.error, /Không đọc được lịch sử phiên/);
  assert.equal(readFileSync(stateFile, 'utf8'), '{broken');
  assert.equal(monitor.terminals.list().length, 0);
  writeFileSync(stateFile, savedHistory);
  const restored = await request(`/team-runs/${session.id}/resume`, 'POST', {});
  assert.equal(restored.status, 200); assert.notEqual(restored.body.session.id, session.id);
  await until(async () => (await request(`/team-runs/${session.id}`)).body.status === 'idle');
  assert.equal((await request(`/team-runs/${session.id}`)).body.messages.filter(row => row.kind === 'task').length, 4);
  assert.equal((await request(`/team-runs/${session.id}/messages`, 'POST', { prompt: 'RESTORED_DELETED_TERMINAL' })).status, 202);
  await until(async () => { const run = (await request(`/team-runs/${session.id}`)).body; return run.status === 'idle' && run.messages.filter(row => row.kind === 'task').length === 5; });
  assert.equal((await request(`/team-runs/${restored.body.session.id}`)).body.sessionId, session.id);
  await request(`/sessions/${restored.body.session.id}`, 'DELETE');
  folder('builder', worker.id);
  folder('planner', leader.id);
});

test('team pause interrupts the active task, survives a service restart and continues the same native sessions', async () => {
  assert.equal((await request('/team-runs/unknown/pause', 'POST', {})).status, 404);
  const created = await request('/team-runs', 'POST', { ...payload(), prompt: 'PAUSE_FIXTURE' });
  assert.equal(created.status, 201);
  const id = created.body.session.id;
  const calls = () => readFileSync(join(directory, 'calls.jsonl'), 'utf8').trim().split('\n').map(JSON.parse).filter(row => row.prompt.includes('PAUSE_FIXTURE'));
  try {
    await until(() => calls().length > 0);
    assert.equal((await request(`/team-runs/${id}/pause`, 'POST', {}, true)).status, 401);
    assert.equal((await request(`/team-runs/${id}/pause`, 'POST', {})).status, 202);
    await until(async () => (await request(`/team-runs/${id}`)).body.status === 'paused');
    const paused = (await request(`/team-runs/${id}`)).body;
    const count = calls().length;
    await delay(250); assert.equal(calls().length, count);
    assert.equal((await request('/team-runs')).body.find(run => run.sessionId === id).status, 'paused');
    assert.equal((await request('/accounts')).body.find(account => account.id === leader.id).busy, true);
    assert.equal((await request(`/team-runs/${id}/messages`, 'POST', { prompt: 'must wait' })).status, 409);
    assert.equal((await request(`/team-runs/${id}/pause`, 'POST', {})).status, 202);
    await monitor.close(); await start();
    assert.equal((await request(`/team-runs/${id}`)).body.status, 'paused');
    assert.equal((await request(`/team-runs/${id}/continue`, 'POST', {}, true)).status, 401);
    assert.equal((await request(`/team-runs/${id}/continue`, 'POST', {})).status, 202);
    await until(async () => (await request(`/team-runs/${id}`)).body.status === 'idle');
    const continued = (await request(`/team-runs/${id}`)).body;
    assert.equal(continued.runnerPid, paused.runnerPid);
    assert.equal(continued.agentSessions[0].sessionId, paused.agentSessions[0].sessionId);
    assert.equal(continued.messages.filter(message => message.kind === 'task').length, 2);
    assert.equal(continued.messages.filter(message => message.kind === 'interrupted').length, 1);
    assert.equal(continued.result, 'TEAM_FIXTURE_OK reviewed twice');
    assert.equal(continued.harness.requests.length, 1);
    assert.equal(continued.harness.currentRequestId, paused.harness.currentRequestId);
    assert.equal(continued.harness.requests[0].status, 'completed');
    const callsBeforeUpgrade = calls().length;
    const legacy = { ...continued }; delete legacy.pauseSupported;
    writeFileSync(join(directory, 'team-runs', created.body.run.id, 'state.json'), JSON.stringify(legacy));
    assert.equal((await request(`/team-runs/${id}/pause`, 'POST', {})).status, 202);
    await until(async () => (await request(`/team-runs/${id}`)).body.status === 'paused');
    const upgraded = (await request(`/team-runs/${id}`)).body;
    assert.equal(upgraded.pauseSupported, true);
    assert.equal(upgraded.agentSessions[0].sessionId, continued.agentSessions[0].sessionId);
    assert.equal(calls().length, callsBeforeUpgrade);
    await request(`/sessions/${id}`, 'DELETE');
    assert.equal((await request(`/team-runs/${id}`)).body.status, 'stopped');
    assert.equal((await request(`/team-runs/${id}/continue`, 'POST', {})).status, 409);
  } finally { await request(`/sessions/${id}`, 'DELETE'); }
});

test('stopping a team kills its current Codex process and retains a stopped transcript', async () => {
  const created = await request('/team-runs', 'POST', { ...payload(), prompt: 'HOLD_FIXTURE' });
  assert.equal(created.status, 201);
  await until(() => existsSync(join(directory, 'held-pid')));
  const pid = Number(readFileSync(join(directory, 'held-pid'), 'utf8'));
  assert.equal((await request('/accounts')).body.find(account => account.id === leader.id).busy, true);
  assert.equal((await request(`/team-runs/${created.body.session.id}/messages`, 'POST', { prompt: 'busy' })).status, 409);
  await request(`/sessions/${created.body.session.id}`, 'DELETE');
  await until(() => { try { process.kill(pid, 0); return false; } catch { return true; } });
  assert.equal((await request(`/team-runs/${created.body.session.id}`)).body.status, 'stopped');
});

test('team creation scopes images and files before dispatching the first task and cleans failed uploads', async () => {
  await request('/agent-library', 'PUT', { path: library });
  const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/WZkAAAAASUVORK5CYII=';
  const attachments = [
    { name: 'screenshot.png', dataUrl: 'data:image/png;base64,' + png },
    { name: 'notes.txt', file: true, dataUrl: 'data:text/plain;base64,' + Buffer.from('first-task resource'.repeat(5000)).toString('base64') },
  ];
  const images = join(directory, 'images'), before = readdirSync(images).sort();
  const failed = await request('/team-runs', 'POST', { ...payload(), attachments: [attachments[0], { name: 'broken.png', dataUrl: 'invalid' }] });
  assert.equal(failed.status, 400); assert.deepEqual(readdirSync(images).sort(), before);
  assert.equal((await request('/team-runs', 'POST', { ...payload(), attachments: Array(11).fill(attachments[0]) })).status, 400);
  const folder = await request('/attachments/stage', 'POST', { id: randomUUID(), device: 'host', kind: 'folder', path: skills });
  assert.equal(folder.status, 201);
  const created = await request('/team-runs', 'POST', { ...payload(), prompt: 'INITIAL_ATTACHMENTS_FIXTURE', attachments, mediaAttachments: [folder.body.id] });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const id = created.body.session.id, recordId = created.body.run.id;
  let saved;
  try {
    const job = JSON.parse(readFileSync(join(directory, 'team-runs', recordId, 'job.json'), 'utf8'));
    saved = job.attachments;
    assert.equal(saved.length, 3);
    assert.equal(readFileSync(saved[0].path).toString('base64'), png);
    assert.equal(readFileSync(saved[1].path, 'utf8'), 'first-task resource'.repeat(5000));
    for (const item of saved.slice(0, 2)) {
      const uuid = item.source.split(':')[1];
      assert.equal(JSON.parse(readFileSync(join(images, uuid + '.json'), 'utf8')).scope, recordId);
      assert.ok(job.prompt.includes('[' + item.name + '](' + item.source));
      assert.ok(!job.prompt.includes(item.path));
    }
    assert.deepEqual(saved[2], { source: 'harbor-folder:' + folder.body.id, name: 'shared skills', path: '' });
    const media = (await request('/session-tools/' + id + '/media')).body.items;
    assert.equal(media.find(row => row.key === saved[2].source)?.format, 'folder');
    assert.ok(job.prompt.includes(saved[2].source));
    assert.ok(!job.prompt.includes(skills));
    await until(async () => (await request(`/team-runs/${id}`)).body.status === 'idle');
    const queue = createPromptQueue(monitor.store, 'team:' + recordId).read();
    assert.deepEqual(queue.last.attachments, saved);
    const log = (await request(`/team-runs/${id}/prompt-log`)).body;
    const entries = log.entries || log;
    assert.ok(entries.length > 0);
    const responseEntries=entries.filter(entry=>entry.responseAvailable && entry.purpose==='turn');
    assert.ok(responseEntries.length>0);
    assert.ok(entries.every(entry=>!Object.hasOwn(entry,'response')));
    const run=(await request(`/team-runs/${id}`)).body;
    const responseRows=run.liveActivity.events.filter(event=>event.kind==='response');
    assert.ok(responseRows.length>0);
    for(const row of responseRows) {
      const entry=responseEntries.find(item=>item.id===row.detail.promptLogId);
      assert.ok(entry);
      assert.equal(row.detail.responseRequestId,run.liveActivity.requestId);
      assert.equal(entry.requestId,run.liveActivity.requestId);
      assert.equal(entry.agentId,row.agentId);
      const route=`/team-runs/${id}/prompt-log/${entry.id}`;
      assert.equal((await request(route,'GET',undefined,true)).status,401);
      const detail=await request(route);
      assert.equal(detail.status,200);
      assert.equal(detail.body.responseAvailable,true);
      assert.equal(typeof detail.body.response,'string');
      assert.equal(detail.body.id,entry.id);
      assert.equal(detail.body.requestId,entry.requestId);
      assert.equal(detail.body.agentId,entry.agentId);
      assert.equal(Object.hasOwn(row.detail,'response'),false);
    }

    const calls = readFileSync(join(directory, 'calls.jsonl'), 'utf8').trim().split('\n').map(JSON.parse).filter(row => row.prompt.includes('INITIAL_ATTACHMENTS_FIXTURE'));
    assert.ok(calls.length > 0);
    assert.ok(calls[0].prompt.includes(saved[0].source));
    assert.ok(calls[0].prompt.includes(saved[1].source));
    assert.ok(!calls[0].prompt.includes(saved[1].path));
    assert.ok((await request(`/images?scopeId=${id}`)).body.images.some(image => image.source === saved[0].source));
    const endpoint = `/team-runs/${id}`, jobPath = join(directory, 'team-runs', recordId, 'job.json');
    const config = (await request(endpoint + '/configuration')).body;
    assert.equal(config.taskPrompt, 'INITIAL_ATTACHMENTS_FIXTURE');
    assert.deepEqual(config.taskAttachments.map(row => row.source), saved.map(row => row.source));
    assert.equal(config.taskAttachments[0].mime, 'image/png');
    assert.equal(config.taskAttachments[1].size, Buffer.byteLength('first-task resource'.repeat(5000)));
    assert.equal(config.taskAttachments[2].folder, true);
    assert.ok(config.taskAttachments.every(row => !Object.hasOwn(row, 'path')));
    const followup = await request(endpoint + '/messages', 'POST', { prompt: 'FOLLOWUP_NOT_MISSION' });
    assert.equal(followup.status, 202);
    await until(async () => { const run = (await request(endpoint)).body; return run.status === 'idle' && run.messages.filter(row => row.kind === 'task').length === 2; });
    const afterFollowup = (await request(endpoint + '/configuration')).body;
    assert.equal(afterFollowup.taskRevision, config.taskRevision);
    assert.deepEqual(afterFollowup.taskAttachments, config.taskAttachments);
    // Simulate a pre-mission job whose current conversation has a followup.
    const legacy = JSON.parse(readFileSync(jobPath, 'utf8'));
    delete legacy.taskMission;
    writeFileSync(jobPath, JSON.stringify(legacy));
    const migrated = (await request(endpoint + '/configuration')).body;
    assert.equal(migrated.taskPrompt, config.taskPrompt);
    assert.deepEqual(migrated.taskAttachments, config.taskAttachments);
    assert.equal(migrated.taskRevision, 'initial');
    const fileId = randomUUID();
    const staged = await request('/attachments/stage', 'POST', { id: fileId, device: 'host', kind: 'file', path: saved[1].path });
    assert.equal(staged.status, 201);
    const invalid = await request(endpoint + '/leader-subagents', 'PUT', { enabled: false, revision: migrated.leaderSubagentsRevision, taskRevision: migrated.taskRevision,
      taskPrompt: 'EDIT_MISSION', taskAttachmentSources: ['harbor-file:' + randomUUID()], mediaAttachments: [staged.body.id] });
    assert.equal(invalid.status, 400);
    const edited = await request(endpoint + '/leader-subagents', 'PUT', { enabled: false, revision: migrated.leaderSubagentsRevision, taskRevision: migrated.taskRevision,
      taskPrompt: 'EDIT_MISSION', taskAttachmentSources: [saved[0].source, saved[2].source], mediaAttachments: [staged.body.id] });
    assert.equal(edited.status, 200, JSON.stringify(edited.body));
    assert.equal(edited.body.taskPrompt, 'EDIT_MISSION');
    assert.deepEqual(edited.body.taskAttachments.map(row => row.source), [saved[0].source, saved[2].source, 'harbor-file:' + fileId]);
    assert.notEqual(edited.body.taskRevision, migrated.taskRevision);
    await until(async () => { const run = (await request(endpoint)).body; return run.status === 'idle' && run.messages.filter(row => row.kind === 'task').length === 3; });
    const missionMessage = (await request(endpoint)).body.messages.filter(row => row.kind === 'task').at(-1);
    assert.ok(missionMessage.text.includes(saved[0].source));
    assert.ok(missionMessage.text.includes('harbor-file:' + fileId));
    assert.ok(!missionMessage.text.includes(saved[1].source));
    const currentMission = (await request(endpoint + '/configuration')).body;
    assert.equal(currentMission.taskRevision, edited.body.taskRevision);
    const reopened = await request(endpoint + '/archive', 'POST', {});
    assert.equal(reopened.status, 200, JSON.stringify(reopened.body));
    assert.equal((await request(endpoint + '/restore-archive', 'POST', {})).status, 200);
    const restoredMission = (await request(endpoint + '/configuration')).body;
    assert.equal(restoredMission.taskPrompt, edited.body.taskPrompt);
    assert.deepEqual(restoredMission.taskAttachments, edited.body.taskAttachments);
    assert.equal(restoredMission.taskRevision, edited.body.taskRevision);

  } finally { await request(`/team-runs/${id}`, 'DELETE'); }
  for (const item of saved || []) assert.equal(existsSync(item.path), false);
});

test('ending a team run retains history, queue and attachments and resumes after restart', async () => {
  await request('/agent-library', 'PUT', { path: library });
  rmSync(join(directory, 'held-pid'), { force: true });
  const created = await request('/team-runs', 'POST', { ...payload(), prompt: 'HOLD_FIXTURE' });
  assert.equal(created.status, 201);
  const id = created.body.session.id, recordId = created.body.run.id, runPath = join(directory, 'team-runs', recordId);
  await until(() => existsSync(join(directory, 'held-pid')));
  const pid = Number(readFileSync(join(directory, 'held-pid'), 'utf8'));
  const queue = createPromptQueue(monitor.store, 'team:' + recordId);
  queue.add({ text: 'Pending work', prompt: 'Pending work' });
  const queuedId = queue.read().items[0].id;
  const attachment = await request('/files', 'POST', { scopeId: id, name: 'kept.txt', dataUrl: 'data:text/plain;base64,' + Buffer.from('kept').toString('base64') });
  assert.equal(attachment.status, 201);
  const endpoint = `/team-runs/${id}`;
  assert.equal((await request(endpoint + '/stop', 'POST', {}, true)).status, 401);
  const foreign = await fetch(`${base}/api${endpoint}/stop`, { method: 'POST', headers: { Origin: 'https://foreign.test', Cookie: cookie } });
  assert.equal(foreign.status, 403);
  const stopped = await request(endpoint + '/stop', 'POST', {});
  assert.equal(stopped.status, 200, JSON.stringify(stopped.body));
  await until(() => { try { process.kill(pid, 0); return false; } catch { return true; } });
  await until(() => JSON.parse(readFileSync(join(runPath, 'state.json'), 'utf8')).status === 'stopped');
  assert.equal(existsSync(join(runPath, 'job.json')), true);
  assert.ok(queue.read().items.some(item => item.id === queuedId));
  const saved = (await request(endpoint)).body;
  assert.equal(saved.status, 'stopped'); assert.equal(saved.canContinue, true);
  assert.equal(saved.firstQuestion, 'HOLD_FIXTURE');
  assert.ok(saved.messages.some(message => message.kind === 'task' && message.text === 'HOLD_FIXTURE'));
  assert.ok((await request('/team-runs')).body.some(run => run.sessionId === id && run.firstQuestion === 'HOLD_FIXTURE'));
  const callsBefore = readFileSync(join(directory, 'calls.jsonl'), 'utf8').trim().split('\n').length;
  await monitor.close(); await start();
  assert.equal((await request(endpoint)).body.status, 'stopped');
  assert.ok(existsSync(attachment.body.path));
  assert.equal(readFileSync(attachment.body.path, 'utf8'), 'kept');
  const resumed = await request(endpoint + '/resume', 'POST', {});
  assert.equal(resumed.status, 200, JSON.stringify(resumed.body));
  assert.notEqual(resumed.body.session.id, id);
  await until(async () => (await request(endpoint)).body.status === 'idle');
  assert.equal(readFileSync(join(directory, 'calls.jsonl'), 'utf8').trim().split('\n').length, callsBefore, 'resume does not replay the initial question');
  assert.equal((await request(endpoint)).body.firstQuestion, 'HOLD_FIXTURE');
  const waiting = (await request(endpoint + '/prompts')).body;
  assert.equal(waiting.waiting, true); assert.equal(waiting.paused, false);
  assert.equal((await request(endpoint + '/stop', 'POST', {})).status, 200);
  assert.equal((await request(endpoint)).body.status, 'stopped');
  for (const account of [leader, worker]) assert.ok(existsSync(monitor.accounts.configPath(account)));
});

test('idle team sessions pause without deletion and resume the same conversation and first-question list entry', async () => {
  await request('/agent-library', 'PUT', { path: library });
  const created = await request('/team-runs', 'POST', payload());
  assert.equal(created.status, 201);
  const id = created.body.session.id, recordId = created.body.run.id, endpoint = `/team-runs/${id}`;
  await until(async () => (await request(endpoint)).body.status === 'idle');
  const path = join(directory, 'team-runs', recordId), idleAt = Date.now() - 60 * 60_000 - 1000;
  const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/WZkAAAAASUVORK5CYII=';
  const attachment = await request('/images', 'POST', { scopeId: id, dataUrl: 'data:image/png;base64,' + png });
  assert.equal(attachment.status, 201);
  monitor.store.set('teamRuns', monitor.store.get('teamRuns').map(run => run.id === recordId ? { ...run, lastActiveAt: idleAt } : run));
  for (const file of ['job.json', 'state.json']) utimesSync(join(path, file), idleAt / 1000, idleAt / 1000);
  assert.ok(monitor.sweepTerminals().some(event => event.id === id && event.action === 'stop'));
  const asleep = (await request(endpoint)).body;
  assert.equal(asleep.status, 'stopped'); assert.equal(asleep.canContinue, true);
  await until(() => JSON.parse(readFileSync(join(path, 'state.json'), 'utf8')).status === 'stopped');
  const nativePids = asleep.agentSessions.map(agent => agent.pid).filter(Boolean);
  await until(() => nativePids.every(pid => { try { process.kill(pid, 0); return false; } catch { return true; } }));
  assert.ok((await request(`/images?scopeId=${id}`)).body.images.some(image => image.source === attachment.body.source));
  monitor.store.set('teamRuns', monitor.store.get('teamRuns').map(run => run.id === recordId ? { ...run, phaseChangedAt: Date.now() - 30 * 60_000 - 1000 } : run));
  assert.equal(monitor.sweepTerminals().some(event => event.id === id), false);
  assert.equal((await request(endpoint)).body.status, 'stopped');
  assert.equal((await request(endpoint + '/resume', 'POST', {})).status, 200);
  await until(async () => (await request(endpoint)).body.status === 'idle');
  const response = await request(endpoint + '/messages', 'POST', { prompt: 'Second question' });
  assert.equal(response.status, 202, JSON.stringify(response.body));
  await until(async () => { const run = (await request(endpoint)).body; return run.status === 'idle' && run.messages.filter(message => message.kind === 'task').length === 2; });
  const listed = (await request('/team-runs')).body.filter(run => run.sessionId === id);
  assert.equal(listed.length, 1); assert.equal(listed[0].firstQuestion, payload().prompt);
  assert.equal((await request(endpoint + '/stop', 'POST', {})).status, 200);
});

test('deleting a team session stops agents and permanently clears app memory, queue and attachments, including resumed aliases', async () => {
  await request('/agent-library', 'PUT', { path: library });
  for (const resumed of [false, true]) {
    rmSync(join(directory, 'held-pid'), { force: true });
    const created = await request('/team-runs', 'POST', { ...payload(), prompt: resumed ? payload().prompt : 'HOLD_FIXTURE' });
    assert.equal(created.status, 201);
    const id = created.body.session.id, recordId = created.body.run.id, endpoint = `/team-runs/${id}`, runPath = join(directory, 'team-runs', recordId);
    let runtimeId = id;
    if (resumed) {
      await until(async () => (await request(endpoint)).body.status === 'idle');
      assert.equal((await request(endpoint + '/stop', 'POST', {})).status, 200);
      await until(() => JSON.parse(readFileSync(join(runPath, 'state.json'), 'utf8')).status === 'stopped');
      const reopened = await request(endpoint + '/resume', 'POST', {}); assert.equal(reopened.status, 200);
      runtimeId = reopened.body.session.id; assert.notEqual(runtimeId, id);
      await until(async () => (await request(endpoint)).body.status === 'idle');
      const queued = await request(endpoint + '/prompts', 'POST', { text: 'HOLD_FIXTURE', prompt: 'HOLD_FIXTURE', resume: true });
      assert.equal(queued.status, 202, JSON.stringify(queued.body));
    }
    await until(() => existsSync(join(directory, 'held-pid')));
    const pid = Number(readFileSync(join(directory, 'held-pid'), 'utf8'));
    const queue = createPromptQueue(monitor.store, 'team:' + recordId); queue.add({ text: 'Private queued memory', prompt: 'Private queued memory' });
    const file = await request('/files', 'POST', { scopeId: id, name: 'private.txt', dataUrl: 'data:text/plain;base64,' + Buffer.from('private').toString('base64') });
    assert.equal(file.status, 201);
    const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/WZkAAAAASUVORK5CYII=';
    const image = await request('/images', 'POST', { scopeId: id, dataUrl: 'data:image/png;base64,' + png }); assert.equal(image.status, 201);
    writeFileSync(join(runPath, 'api-private.json'), JSON.stringify({ history: 'Private API memory' }));
    assert.equal((await request(endpoint, 'DELETE', undefined, true)).status, 401);
    const foreign = await fetch(`${base}/api${endpoint}`, { method: 'DELETE', headers: { Origin: 'https://foreign.test', Cookie: cookie } });
    assert.equal(foreign.status, 403);
    const removed = await request(`/team-runs/${runtimeId}`, 'DELETE');
    assert.equal(removed.status, 200, JSON.stringify(removed.body));
    assert.ok(removed.body.imageScopeIds.includes(recordId)); assert.ok(removed.body.imageScopeIds.includes(id));
    await until(() => { try { process.kill(pid, 0); return false; } catch { return true; } });
    assert.equal(existsSync(runPath), false); assert.equal(existsSync(file.body.path), false); assert.equal(existsSync(image.body.path), false);
    assert.equal(monitor.store.get('prompt-queue:team:' + recordId), null);
    assert.equal((await request(endpoint)).status, 404); assert.equal((await request(`/team-runs/${runtimeId}`)).status, 404);
    assert.equal((await request(endpoint + '/resume', 'POST', {})).status, 404);
    assert.equal((await request(endpoint, 'DELETE')).status, 404);
    assert.ok(!(await request('/team-runs')).body.some(run => run.sessionId === id));
    for (const account of [leader, worker]) assert.ok(existsSync(monitor.accounts.configPath(account)));
    assert.ok(existsSync(join(library, 'planner', 'agent.md'))); assert.ok(existsSync(skills));
    await monitor.close(); await start();
    assert.equal((await request(endpoint)).status, 404); assert.equal(monitor.store.get('prompt-queue:team:' + recordId), null);
    assert.equal(existsSync(runPath), false);
  }
});

test('real team folders copy authentication into independent profiles and retain source model/role settings', async () => {
  assert.equal((await request('/teams', 'GET', undefined, true)).status, 401);
  const sources = [leader, worker];
  for (const source of sources) writeFileSync(join(monitor.accounts.configPath(source), 'auth.json'), JSON.stringify({ access_token: 'TEAM_FIXTURE_ONLY_SECRET' }), { mode: 0o600 });
  const path = join(directory, 'Team Alpha'); mkdirSync(path);
  const result = await request('/teams', 'POST', { name: 'Alpha', path, accountIds: sources.map(row => row.id) });
  assert.equal(result.status, 201); folderTeam = result.body;
  assert.ok(existsSync(join(path, 'team.json')));
  assert.equal(statSync(path).mode & 0o777, 0o700);
  assert.equal(JSON.stringify(result.body).includes('TEAM_FIXTURE_ONLY_SECRET'), false);
  for (const member of folderTeam.members) {
    const source = sources.find(row => row.id === member.sourceAccountId), copied = monitor.accounts.get(member.accountId);
    const from = join(monitor.accounts.configPath(source), 'auth.json'), to = join(path, 'agents', member.id, 'auth.json');
    assert.equal(monitor.accounts.configPath(copied), realpathSync(join(path, 'agents', member.id)));
    assert.equal(readFileSync(from, 'utf8'), readFileSync(to, 'utf8')); assert.notEqual(statSync(from).ino, statSync(to).ino);
    assert.equal(statSync(to).mode & 0o777, 0o600);
    writeFileSync(to, 'TEAM_COPY_CHANGED');
    assert.equal(JSON.parse(readFileSync(from, 'utf8')).access_token, 'TEAM_FIXTURE_ONLY_SECRET');
    writeFileSync(to, readFileSync(from));
  }
  const agents = (await request(`/agents?teamId=${folderTeam.id}`)).body.agents;
  assert.deepEqual(agents.map(row => row.model), ['fixture-planner', 'fixture-builder']);
  assert.equal(agents[0].instructions, 'ROLE_planner');
  assert.equal((await request('/teams/import', 'POST', { path })).status, 200);
  assert.equal((await request('/teams', 'POST', { name: 'Occupied', path, accountIds: sources.map(row => row.id) })).status, 400);
  const run = await request('/team-runs', 'POST', { ...payload(), teamId: folderTeam.id, agentIds: agents.map(row => row.id), leaderId: agents[0].id });
  assert.equal(run.status, 201);
  await until(async () => (await request(`/team-runs/${run.body.session.id}`)).body.status === 'idle');
  assert.equal((await request(`/team-runs/${run.body.session.id}`)).body.result, 'TEAM_FIXTURE_OK reviewed twice');
  const calls = readFileSync(join(directory, 'calls.jsonl'), 'utf8').trim().split('\n').map(JSON.parse);
  assert.ok(calls.some(call => call.home === monitor.accounts.configPath(monitor.accounts.get(folderTeam.members[0].accountId))));
  assert.equal((await request(`/accounts/${leader.id}/logout`, 'POST', { confirmed: true })).status, 409);
  assert.equal((await request('/accounts')).body.find(account => account.id === leader.id).busy, true);
  assert.ok(existsSync(join(path, 'agents', folderTeam.members[0].id, 'auth.json')));
  assert.equal((await request(`/team-runs/${run.body.session.id}/messages`, 'POST', { prompt: 'Independent copied profile' })).status, 202);
  await until(async () => { const saved = (await request(`/team-runs/${run.body.session.id}`)).body; return saved.status === 'idle' && saved.messages.filter(message => message.kind === 'task').length === 2; });
  assert.equal((await request(`/accounts/${leader.id}/restore`, 'POST', {})).status, 404);
  await request(`/sessions/${run.body.session.id}`, 'DELETE');
});

test('choosing a different team targets its own files and registered folder survives service restart', async () => {
  const result = await request('/teams', 'POST', { name: 'Beta', path: join(directory, 'Team Beta'), accountIds: [leader.id, worker.id] });
  assert.equal(result.status, 201); secondFolderTeam = result.body;
  const first = (await request(`/agents?teamId=${folderTeam.id}`)).body.agents[0];
  const second = (await request(`/agents?teamId=${secondFolderTeam.id}`)).body.agents[0];
  assert.equal((await request(`/agents/${first.id}?teamId=${folderTeam.id}`, 'PUT', { revision: first.revision, model: first.model, effort: first.effort, instructions: 'ROLE_planner\nAlpha only' })).status, 200);
  assert.equal((await request(`/agents?teamId=${secondFolderTeam.id}`)).body.agents[0].instructions, second.instructions);
  assert.equal((await request('/agents?teamId=unknown')).status, 404);
  await monitor.close(); await start();
  assert.ok((await request('/teams')).body.some(team => team.id === folderTeam.id && team.path === folderTeam.path));
  assert.equal((await request(`/agents?teamId=${folderTeam.id}`)).body.agents[0].instructions, 'ROLE_planner\nAlpha only');
});

test('failed team authentication copy rolls back accounts and leaves a chosen folder empty', async () => {
  const count = (await request('/accounts')).body.length;
  const sourceFile = join(monitor.accounts.configPath(worker), 'auth.json');
  const original = readFileSync(sourceFile); rmSync(sourceFile); mkdirSync(sourceFile);
  const path = join(directory, 'Failed Team'); mkdirSync(path);
  try {
    assert.equal((await request('/teams', 'POST', { name: 'Failed', path, accountIds: [leader.id, worker.id] })).status, 400);
    assert.equal((await request('/accounts')).body.length, count);
    assert.deepEqual(readdirSync(path), []);
  } finally { rmSync(sourceFile, { recursive: true }); writeFileSync(sourceFile, original, { mode: 0o600 }); }
});

test('opening native Codex, Claude and Gemini folders requires no team structure and creates metadata only on save', async () => {
  const root = join(directory, 'Native profiles'); mkdirSync(root);
  const codex = join(root, '.codex-native'), claude = join(root, '.claude-native'), gemini = join(root, 'gemini-home');
  for (const path of [codex, claude, gemini, join(gemini, '.gemini')]) mkdirSync(path);
  const originals = [
    [join(codex, 'auth.json'), '{"fixture":"NATIVE_SECRET"}'],
    [join(codex, 'config.toml'), 'cli_auth_credentials_store = "file"\n'],
    [join(claude, '.credentials.json'), '{"fixture":"NATIVE_SECRET"}'],
    [join(gemini, '.gemini', 'oauth_creds.json'), '{"refresh_token":"NATIVE_SECRET"}'],
  ];
  for (const [file, content] of originals) writeFileSync(file, content, { mode: 0o600 });
  assert.equal((await request('/teams/import', 'POST', { path: root }, true)).status, 401);
  const imported = await request('/teams/import', 'POST', { path: root });
  assert.equal(imported.status, 200); assert.equal(imported.body.profileLibrary, true);
  assert.ok(!existsSync(join(root, 'team.json')));
  let catalog = (await request(`/agents?teamId=${imported.body.id}`)).body;
  assert.deepEqual(catalog.agents.map(row => row.provider).sort(), ['claude', 'codex', 'gemini']);
  assert.deepEqual(catalog.errors, []);
  assert.ok(!JSON.stringify(catalog).includes('NATIVE_SECRET'));
  for (const agent of catalog.agents) {
    assert.equal(agent.metadataPending, true);
    assert.ok(!existsSync(join(agent.path, 'agent.md'))); assert.ok(!existsSync(join(agent.path, 'config.json')));
  }
  const count = (await request('/accounts')).body.length;
  assert.equal((await request('/teams/import', 'POST', { path: root })).body.id, imported.body.id);
  assert.equal((await request('/accounts')).body.length, count);
  const direct = await request('/teams/import', 'POST', { path: join(gemini, '.gemini') });
  assert.equal(direct.status, 409, 'the original Antigravity profile is already held by the parent team');
  assert.match(direct.body.error, /Antigravity/);
  const member = catalog.agents.find(row => row.provider === 'codex');
  const route = `/agents/${encodeURIComponent(member.id)}?teamId=${imported.body.id}`;
  const saved = await request(route, 'PUT', { revision: member.revision, model: member.model, effort: member.effort, instructions: 'Role added later\n' });
  assert.equal(saved.status, 200); assert.equal(saved.body.metadataPending, false);
  assert.equal(readFileSync(join(codex, 'agent.md'), 'utf8'), 'Role added later\n');
  assert.equal(JSON.parse(readFileSync(join(codex, 'config.json'), 'utf8')).accountId, member.accountId);
  const copiedTeam = await request('/teams', 'POST', { name: 'From native profiles', path: join(directory, 'Team from native'), accountIds: [member.accountId, worker.id] });
  assert.equal(copiedTeam.status, 201);
  const copiedMember = copiedTeam.body.members.find(row => row.sourceAccountId === member.accountId);
  assert.equal(readFileSync(join(copiedTeam.body.agentsPath, copiedMember.id, 'agent.md'), 'utf8'), 'Role added later\n');
  const claudeAgent = catalog.agents.find(row => row.provider === 'claude');
  const command = monitor.accounts.cliCommand;
  monitor.accounts.cliCommand = account => account.provider === 'claude' ? join(bin, 'missing-claude') : command(account);
  try {
    const nativeModels = await request(`/agents/${encodeURIComponent(claudeAgent.id)}/models?teamId=${imported.body.id}`);
    assert.equal(nativeModels.status, 200); assert.equal(nativeModels.body.custom, true);
    assert.match(nativeModels.body.warning, /Không đọc được catalog CLI/);
  } finally { monitor.accounts.cliCommand = command; }
  assert.equal((await request('/team-runs', 'POST', { ...payload(), teamId: imported.body.id, leaderId: 'missing-leader', agentIds: [member.id, claudeAgent.id] })).status, 400);
  assert.equal((await request(`/agent-library/skills?teamId=${imported.body.id}`, 'PUT', { path: skills })).status, 200);
  await monitor.close(); await start();
  catalog = (await request(`/agents?teamId=${imported.body.id}`)).body;
  assert.equal(catalog.agents.length, 3);
  assert.ok(catalog.agents.every(agent => agent.skillsPath === realpathSync(skills) && !agent.metadataPending));
  for (const [file, content] of originals) assert.equal(readFileSync(file, 'utf8'), content);
  assert.ok(!existsSync(join(root, 'team.json')));
  assert.equal(monitor.terminals.list().length, 0);
});

test('adding agents to an existing team preserves originals, existing members and active run snapshots', async () => {
  await request('/agent-library', 'PUT', { path: library });
  const path = join(directory, 'Growing team');
  const team = (await request('/teams', 'POST', { name: 'Growing', path, accountIds: [leader.id, worker.id] })).body;
  const source = (await request('/accounts', 'POST', { name: 'New member', provider: 'codex' })).body;
  const home = monitor.accounts.configPath(source);
  writeFileSync(join(home, 'auth.json'), '{"fixture":"ADD_MEMBER_SECRET"}', { mode: 0o600 });
  writeFileSync(join(home, 'agent.md'), 'NEW_MEMBER_ROLE\n');
  writeFileSync(join(home, 'config.json'), JSON.stringify({ accountId: source.id, model: 'fixture-alt', effort: 'high', skillsPath: skills }));
  const originals = ['auth.json', 'config.toml', 'agent.md', 'config.json'].map(file => ({ file: join(home, file), content: readFileSync(join(home, file)) }));
  const agents = (await request(`/agents?teamId=${team.id}`)).body.agents;
  const run = (await request('/team-runs', 'POST', { ...payload(), teamId: team.id, agentIds: agents.map(row => row.id), leaderId: agents[0].id })).body;
  const jobPath = join(directory, 'team-runs', run.run.id, 'job.json'), job = readFileSync(jobPath);
  assert.equal((await request(`/teams/${team.id}/members`, 'POST', { accountIds: [source.id] }, true)).status, 401);
  const foreign = await fetch(`${base}/api/teams/${team.id}/members`, { method: 'POST', headers: { Origin: 'https://foreign.test', Cookie: cookie, 'Content-Type': 'application/json' }, body: JSON.stringify({ accountIds: [source.id] }) });
  assert.equal(foreign.status, 403);
  assert.equal((await request('/teams/unknown/members', 'POST', { accountIds: [source.id] })).status, 404);
  assert.equal((await request(`/teams/${team.id}/members`, 'POST', { accountIds: [] })).status, 400);
  assert.equal((await request(`/teams/${team.id}/members`, 'POST', { accountIds: [source.id, source.id] })).status, 400);
  assert.equal((await request(`/teams/${team.id}/members`, 'POST', { accountIds: [leader.id] })).status, 409);
  const result = await request(`/teams/${team.id}/members`, 'POST', { accountIds: [source.id] });
  assert.equal(result.status, 200);
  assert.deepEqual(result.body.members.slice(0, 2), team.members);
  assert.equal(result.body.members.length, 3);
  const added = result.body.members[2]; assert.equal(added.sourceAccountId, source.id); assert.notEqual(added.accountId, source.id);
  const copied = monitor.accounts.configPath(monitor.accounts.get(added.accountId));
  assert.equal(readFileSync(join(copied, 'auth.json'), 'utf8'), '{"fixture":"ADD_MEMBER_SECRET"}');
  assert.notEqual(statSync(join(copied, 'auth.json')).ino, statSync(join(home, 'auth.json')).ino);
  assert.equal(statSync(join(copied, 'auth.json')).mode & 0o777, 0o600);
  const rolePath = join(team.agentsPath, added.id);
  assert.equal(readFileSync(join(rolePath, 'agent.md'), 'utf8'), 'NEW_MEMBER_ROLE\n');
  const config = JSON.parse(readFileSync(join(rolePath, 'config.json'), 'utf8'));
  assert.equal(config.model, 'fixture-alt'); assert.equal(config.effort, 'high'); assert.equal(config.skillsPath, skills);
  for (const original of originals) assert.deepEqual(readFileSync(original.file), original.content);
  assert.deepEqual(readFileSync(jobPath), job);
  assert.ok(!JSON.stringify(result.body).includes('ADD_MEMBER_SECRET'));
  assert.equal((await request(`/teams/${team.id}/members`, 'POST', { accountIds: [source.id] })).status, 409);
  await until(async () => (await request(`/team-runs/${run.session.id}`)).body.status === 'idle');
  assert.equal((await request(`/team-runs/${run.session.id}`)).body.members.length, 2);
  await request(`/sessions/${run.session.id}`, 'DELETE');
  await monitor.close(); await start();
  assert.equal((await request(`/agents?teamId=${team.id}`)).body.agents.length, 3);
  assert.equal((await request('/teams/import', 'POST', { path })).body.members.length, 3);
});

test('failed or oversized member additions roll back copied profiles, directories and team metadata', async () => {
  await request('/agent-library', 'PUT', { path: library });
  const team = (await request('/teams', 'POST', { name: 'Rollback additions', path: join(directory, 'Rollback additions'), accountIds: [leader.id, worker.id] })).body;
  const first = (await request('/accounts', 'POST', { name: 'Append good', provider: 'codex' })).body;
  const broken = (await request('/accounts', 'POST', { name: 'Append broken', provider: 'codex' })).body;
  mkdirSync(join(monitor.accounts.configPath(broken), 'auth.json'));
  const rows = monitor.store.db.prepare('SELECT * FROM accounts ORDER BY id').all();
  const manifest = readFileSync(join(team.path, 'team.json')), folders = readdirSync(team.agentsPath);
  assert.equal((await request(`/teams/${team.id}/members`, 'POST', { accountIds: [first.id, broken.id] })).status, 400);
  assert.deepEqual(monitor.store.db.prepare('SELECT * FROM accounts ORDER BY id').all(), rows);
  assert.deepEqual(readFileSync(join(team.path, 'team.json')), manifest);
  assert.deepEqual(readdirSync(team.agentsPath), folders);
  assert.ok(!readdirSync(team.path).some(name => name.startsWith('.team-')));
  const extra = Array.from({ length: 9 }, (_, i) => `oversized-account-${i}`);
  assert.equal((await request(`/teams/${team.id}/members`, 'POST', { accountIds: [first.id, broken.id, ...extra] })).status, 400);
  assert.deepEqual(readFileSync(join(team.path, 'team.json')), manifest);
});

test('adding accounts to an opened profile folder stores references without changing original folders', async () => {
  const path = join(directory, 'Linked profile'); mkdirSync(path);
  writeFileSync(join(path, 'config.toml'), 'cli_auth_credentials_store = "file"\n');
  const team = (await request('/teams/import', 'POST', { path })).body;
  const rootAccount = (await request(`/agents?teamId=${team.id}`)).body.agents[0].accountId;
  const count = (await request('/accounts')).body.length;
  const files = readdirSync(path);
  const result = await request(`/teams/${team.id}/members`, 'POST', { accountIds: [worker.id] });
  assert.equal(result.status, 200); assert.deepEqual(result.body.additionalAccountIds, [worker.id]);
  assert.equal((await request('/accounts')).body.length, count);
  assert.deepEqual(readdirSync(path), files);
  assert.ok((await request(`/agents?teamId=${team.id}`)).body.agents.some(agent => agent.accountId === worker.id));
  assert.equal((await request(`/teams/${team.id}/members`, 'POST', { accountIds: [worker.id] })).status, 409);
  assert.deepEqual((await request('/teams/import', 'POST', { path })).body.additionalAccountIds, [worker.id]);
  await monitor.close(); await start();
  assert.ok((await request(`/agents?teamId=${team.id}`)).body.agents.some(agent => agent.accountId === worker.id));
  await request('/agent-library', 'PUT', { path: library });
  assert.equal((await request('/teams/legacy/members', 'POST', { accountIds: [worker.id] })).status, 409);
  assert.equal((await request('/teams/legacy/members', 'POST', { accountIds: [rootAccount] })).status, 200);
  assert.ok((await request('/agents')).body.agents.some(agent => agent.accountId === rootAccount));
});

test('renaming a team validates names and persists across restart and folder reopening', async () => {
  const team = folderTeam;
  const url = `/teams/${team.id}`;
  assert.equal((await request(url, 'PUT', { name: '  ' })).status, 400);
  assert.equal((await request(url, 'PUT', { name: 'a'.repeat(81) })).status, 400);
  assert.equal((await request(url, 'PUT', { name: 'Unauthorized' }, true)).status, 401);
  const renamed = await request(url, 'PUT', { name: '  Renamed team  ' });
  assert.equal(renamed.status, 200);
  assert.equal(renamed.body.name, 'Renamed team');
  assert.equal(renamed.body.path, team.path);
  assert.deepEqual(renamed.body.members, team.members);
  assert.equal(JSON.parse(readFileSync(join(team.path, 'team.json'), 'utf8')).name, 'Renamed team');
  await monitor.close(); await start();
  assert.equal((await request('/teams')).body.find(row => row.id === team.id).name, 'Renamed team');
  assert.equal((await request('/teams/import', 'POST', { path: team.path })).body.name, 'Renamed team');
});

test('deleting a team removes managed clone folders while preserving originals and history', async () => {
  await request('/agent-library', 'PUT', { path: library });
  const created = await request('/teams', 'POST', { name: 'Remove safely', path: join(directory, 'Remove safely'), accountIds: [leader.id, worker.id] });
  assert.equal(created.status, 201);
  const team = created.body;
  const agents = (await request(`/agents?teamId=${team.id}`)).body.agents;
  const accountRows = monitor.store.db.prepare('SELECT * FROM accounts ORDER BY id').all();
  const files = [leader.id, worker.id].flatMap(id => {
    const path = monitor.accounts.configPath(monitor.accounts.get(id));
    return ['config.toml', 'auth.json'].map(file => join(path, file)).filter(existsSync);
  });
  const run = await request('/team-runs', 'POST', { ...payload(), teamId: team.id, agentIds: agents.map(row => row.id), leaderId: agents[0].id });
  assert.equal(run.status, 201);
  const contents = files.map(file => ({ file, content: readFileSync(file) }));
  assert.equal((await request(`/teams/${team.id}`, 'DELETE', undefined, true)).status, 401);
  const foreign = await fetch(`${base}/api/teams/${team.id}`, { method: 'DELETE', headers: { Origin: 'https://foreign.test', Cookie: cookie } });
  assert.equal(foreign.status, 403);
  assert.equal((await request('/teams/unknown', 'DELETE')).status, 404);
  assert.equal((await request(`/teams/${team.id}`, 'DELETE')).status, 409);
  await until(async () => (await request(`/team-runs/${run.body.session.id}`)).body.status === 'idle');
  await request(`/sessions/${run.body.session.id}`, 'DELETE');
  assert.equal((await request(`/teams/${team.id}`, 'DELETE')).status, 200);
  assert.ok(!(await request('/teams')).body.some(row => row.id === team.id));
  assert.equal((await request(`/agents?teamId=${team.id}`)).status, 404);
  const active = (await request('/accounts')).body;
  assert.ok(team.members.every(member => !active.some(account => account.id === member.accountId) && monitor.accounts.get(member.accountId) === undefined));
  assert.ok([leader.id, worker.id].every(id => active.some(account => account.id === id)));
  assert.deepEqual(monitor.store.db.prepare('SELECT * FROM accounts ORDER BY id').all(), accountRows.filter(row => !team.members.some(member => member.accountId === row.id)));
  for (const file of contents) assert.deepEqual(readFileSync(file.file), file.content);
  assert.equal(existsSync(join(team.path, 'team.json')), false);
  for (const agent of agents) assert.equal(existsSync(agent.path), false);
  assert.ok((await request(`/team-runs/${run.body.session.id}`)).body.messages.length);
  assert.equal((await request('/teams/import', 'POST', { path: team.path })).status, 400);
});

test('startup archives clones left active by a previously deleted team', async () => {
  const created = await request('/teams', 'POST', { name: 'Old deleted team', path: join(directory, 'Old deleted team'), accountIds: [leader.id, worker.id] });
  assert.equal(created.status, 201);
  const team = created.body;
  monitor.store.set('teamFolders', monitor.store.get('teamFolders').filter(row => row.id !== team.id));
  await monitor.close(); await start();
  const active = (await request('/accounts')).body;
  assert.ok(team.members.every(member => !active.some(account => account.id === member.accountId) && monitor.accounts.get(member.accountId) === undefined));
  assert.ok([leader.id, worker.id].every(id => active.some(account => account.id === id)));
});

test('deleting imported or legacy folder views removes aliases but preserves native account profiles across restart', async () => {
  const folderPath = join(directory, 'Removable profile'); mkdirSync(folderPath);
  const path = realpathSync(folderPath);
  writeFileSync(join(path, 'config.toml'), 'cli_auth_credentials_store = "file"\n');
  const auth = '{"fixture":"REMOVE_TEAM_KEEP_AUTH"}'; writeFileSync(join(path, 'auth.json'), auth);
  const imported = (await request('/teams/import', 'POST', { path })).body;
  const account = (await request('/accounts')).body.find(row => row.path === path);
  assert.ok(account);
  for (const id of [imported.id, 'legacy']) {
    await request('/teams/import', 'POST', { path });
    await request('/agent-library', 'PUT', { path });
    assert.equal((await request(`/teams/${id}`, 'DELETE')).status, 200);
    assert.ok(!(await request('/teams')).body.some(row => row.path === path));
    assert.ok((await request('/accounts')).body.some(row => row.id === account.id));
    assert.equal(readFileSync(join(path, 'auth.json'), 'utf8'), auth);
    assert.ok(!existsSync(join(path, 'team.json')));
  }
  await monitor.close(); await start();
  assert.ok(!(await request('/teams')).body.some(row => row.path === path));
  assert.ok((await request('/accounts')).body.some(row => row.id === account.id));
  await request('/agent-library', 'PUT', { path: library });
});

test('unknown runs and missing files fail without launching a terminal', async () => {
  assert.equal((await request('/team-runs/unknown')).status, 404);
  rmSync(join(library, 'builder', 'agent.md'));
  assert.equal((await request('/team-runs', 'POST', payload())).status, 400);
  assert.equal(monitor.terminals.list().length, 0);
});

test('multiple skills and shared Codex settings persist and reach real runner prompts without sharing credentials', async () => {
  folder('builder', worker.id); folder('planner', leader.id);
  await request('/agent-library', 'PUT', { path: library });
  const secondSkills = join(skills, 'SECOND_SKILLS_FIXTURE'); mkdirSync(join(secondSkills,'second'), { recursive:true }); writeFileSync(join(secondSkills,'second','SKILL.md'),'Second');
  const common = join(directory, 'Shared Codex'); mkdirSync(common);
  for (const path of ['plugins/cache/demo', '.tmp/marketplaces/demo', 'rules', 'skills']) mkdirSync(join(common, path), { recursive: true });
  writeFileSync(join(common, 'auth.json'), 'COMMON_AUTH_MUST_NOT_COPY');
  writeFileSync(join(common, 'config.toml'), 'model="MUST_NOT_INHERIT"\n[plugins."demo@local"]\nenabled=true\n');
  writeFileSync(join(common, 'RTK.md'), 'RTK_SHARED_FIXTURE: always use rtk');
  writeFileSync(join(common, 'rules/default.rules'), '# COMMON_RULE');
  const configFiles = ['builder', 'planner'].map(id => join(library, id, 'config.json'));
  const originals = configFiles.map(path => readFileSync(path));
  const auth = [leader, worker].map(account => { const file = join(monitor.accounts.configPath(account), 'auth.json'); return { file, content: existsSync(file) ? readFileSync(file) : null }; });
  let run;
  try {
    const result = await request('/agent-library/skills', 'PUT', { paths: [skills, secondSkills, skills + '/'], sharedCodexPath: common });
    assert.equal(result.status, 200);
    assert.deepEqual(result.body.skillsPaths, [realpathSync(skills), realpathSync(secondSkills)]);
    assert.equal(result.body.sharedCodexPath, realpathSync(common));
    for (const file of configFiles) {
      const config = JSON.parse(readFileSync(file, 'utf8'));
      assert.equal(config.skillsPaths.length, 2); assert.equal(config.skillsPath, realpathSync(skills));
      assert.equal(config.sharedCodexPath, realpathSync(common));
    }
    const saved = configFiles.map(file => readFileSync(file));
    assert.equal((await request('/agent-library/skills', 'PUT', { paths: [join(directory, 'missing')], sharedCodexPath: common })).status, 400);
    assert.equal((await request('/agent-library/skills', 'PUT', { paths: [skills], sharedCodexPath: 'relative' })).status, 400);
    for (let i = 0; i < saved.length; i++) assert.deepEqual(readFileSync(configFiles[i]), saved[i]);
    await monitor.close(); await start();
    assert.equal((await request('/agents')).body.skillsPaths.length, 2);
    run = (await request('/team-runs', 'POST', payload())).body;
    assert.ok(run.session);
    await until(async () => (await request(`/team-runs/${run.session.id}`)).body.status === 'idle');
    const calls = readFileSync(join(directory, 'calls.jsonl'), 'utf8').trim().split('\n').map(JSON.parse);
    assert.ok(calls.some(call => call.shared && call.extraSkills));
    const jobFile = join(directory, 'team-runs', run.run.id, 'job.json'), job = readFileSync(jobFile);
    for (const member of JSON.parse(job).members) {
      assert.deepEqual(member.skillsPaths, [join(monitor.accounts.configPath(monitor.accounts.get(member.accountId)), 'skills')]);
      assert.equal(member.sharedInstructions, ''); assert.doesNotMatch(member.sharedInstructions, /RTK_SHARED_FIXTURE/);
      assert.ok(member.args.some(arg => arg.startsWith('plugins=')));
      assert.ok(!JSON.stringify(member).includes('COMMON_AUTH_MUST_NOT_COPY'));
    }
    for (const original of auth) {
      if (original.content) assert.deepEqual(readFileSync(original.file), original.content);
      else assert.ok(!existsSync(original.file));
    }
    assert.equal((await request('/agent-library/skills', 'PUT', { paths: [], sharedCodexPath: '' })).status, 200);
    assert.deepEqual((await request('/agents')).body.skillsPaths, []);
    assert.deepEqual(readFileSync(jobFile), job);
  } finally {
    if (run?.session) await request(`/sessions/${run.session.id}`, 'DELETE');
    for (let i = 0; i < configFiles.length; i++) writeFileSync(configFiles[i], originals[i]);
  }
});

test('personal skills API and immediate shared removal only affect new team sessions', async () => {
  folder('builder', worker.id); folder('planner', leader.id);
  await request('/agent-library', 'PUT', { path: library });
  const extra = join(directory, 'removed-team-skill'), own = join(directory, 'private-builder'), own2 = join(directory, 'private-builder-two');
  for (const path of [extra, own, own2]) mkdirSync(path, { recursive: true });
  const abs = paths => paths.map(path => realpathSync(path));
  const endpoint = '/agents/builder/skills';
  let oldRun, newRun;
  try {
    assert.equal((await request('/agent-library/skills', 'PUT', { paths: [skills, extra] })).status, 200);
    const before = (await request('/agents')).body.agents.find(agent => agent.id === 'builder');
    assert.equal((await request(endpoint, 'PUT', { paths: [own], revision: before.skillsRevision }, true)).status, 401);
    assert.equal((await request('/agents/nonexistent/skills', 'PUT', { paths: [], revision: before.skillsRevision })).status, 404);
    assert.equal((await request(endpoint, 'PUT', { paths: [own, own2, extra], revision: before.skillsRevision })).status, 200);
    assert.equal((await request(endpoint, 'PUT', { paths: [], revision: before.skillsRevision })).status, 409);
    oldRun = (await request('/team-runs', 'POST', { ...payload(), name: 'Before skills removal' })).body;
    assert.ok(oldRun.session);
    await until(async () => (await request('/team-runs/' + oldRun.session.id)).body.status === 'idle');
    const job = run => join(directory, 'team-runs', run.run.id, 'job.json');
    const original = readFileSync(job(oldRun), 'utf8');
    const removal = await request('/agent-library/skills', 'PUT', { removePath: realpathSync(extra) });
    assert.equal(removal.status, 200);
    assert.deepEqual(removal.body.skillsPaths, abs([skills]));
    assert.equal(readFileSync(job(oldRun), 'utf8'), original);
    newRun = (await request('/team-runs', 'POST', { ...payload(), name: 'After skills removal' })).body;
    assert.ok(newRun.session);
    await until(async () => (await request('/team-runs/' + newRun.session.id)).body.status === 'idle');
    const members = JSON.parse(readFileSync(job(newRun), 'utf8')).members;
    for (const member of members) assert.deepEqual(member.skillsPaths, [join(monitor.accounts.configPath(monitor.accounts.get(member.accountId)), 'skills')]);
  } finally {
    for (const run of [oldRun, newRun]) if (run?.session) await request('/sessions/' + run.session.id, 'DELETE');
    const agent = (await request('/agents')).body.agents.find(row => row.id === 'builder');
    await request(endpoint, 'PUT', { paths: [], revision: agent.skillsRevision });
    await request('/agent-library/skills', 'PUT', { paths: [skills] });
  }
});

test('shared source API applies each directory only to agents of its provider without changing skills', async () => {
  folder('builder', worker.id); folder('planner', leader.id);
  const claude = monitor.accounts.get('mac-claude'), gemini = monitor.accounts.get('mac-gemini');
  folder('claude-shared', claude.id); folder('gemini-shared', gemini.id);
  await request('/agent-library', 'PUT', { path: library });
  const paths = ['builder', 'planner', 'claude-shared', 'gemini-shared'].map(id => join(library, id, 'config.json'));
  const source = join(directory, 'Provider shared source'); mkdirSync(source);
  try {
    for (const [provider, field] of Object.entries({ codex: 'sharedCodexPath', claude: 'sharedClaudePath', gemini: 'sharedGeminiPath' })) {
      const before = paths.map(path => readFileSync(path, 'utf8'));
      const response = await request('/agent-library/skills', 'PUT', { provider, [field]: source });
      assert.equal(response.status, 200); assert.equal(response.body.updated, provider === 'codex' ? 2 : 1);
      assert.equal(response.body[field], realpathSync(source));
      for (const [i, path] of paths.entries()) {
        const agent = response.body.agents.find(agent => realpathSync(join(agent.path, 'config.json')) === realpathSync(path));
        if (agent.provider !== provider) assert.equal(readFileSync(path, 'utf8'), before[i]);
        else assert.equal(JSON.parse(readFileSync(path, 'utf8'))[field], realpathSync(source));
        assert.equal(JSON.parse(readFileSync(path, 'utf8')).skillsPath, skills);
      }
    }
    assert.equal((await request('/agent-library/skills', 'PUT', { provider: 'claude', sharedCodexPath: source })).status, 400);
    assert.equal((await request('/agent-library/skills', 'PUT', { provider: 'invalid', paths: [] })).status, 400);
    assert.equal((await request('/agent-library/skills', 'PUT', { provider: 'gemini', sharedGeminiPath: source }, true)).status, 401);
    await monitor.close(); await start();
    const restored = (await request('/agents')).body;
    assert.equal(restored.sharedClaudePath, realpathSync(source)); assert.equal(restored.sharedGeminiPath, realpathSync(source));
    assert.equal((await request('/agent-library/skills', 'PUT', { provider: 'claude', sharedClaudePath: '' })).body.sharedClaudePath, '');
    assert.equal((await request('/agents')).body.sharedGeminiPath, realpathSync(source));
  } finally {
    rmSync(join(library, 'claude-shared'), { recursive: true, force: true });
    rmSync(join(library, 'gemini-shared'), { recursive: true, force: true });
  }
});

test('surviving clones retain their original grouping and usage after their parent team is permanently deleted', async () => {
  folder('builder', worker.id); folder('planner', leader.id);
  await request('/agent-library', 'PUT', { path: library });
  const first = folderTeam || (await request('/teams', 'POST', { name: 'Origin team', path: join(directory, 'Origin team'), accountIds: [leader.id, worker.id] })).body;
  const parentClone = first.members.find(member => member.sourceAccountId === leader.id).accountId;
  const parentClonePath = monitor.accounts.configPath(monitor.accounts.get(parentClone));
  writeFileSync(join(parentClonePath, 'auth.json'), '{"fixture":"LINEAGE_SECRET"}');
  const secondResult = await request('/teams', 'POST', { name: 'Nested clones', path: join(directory, 'Nested clones'), accountIds: [parentClone, worker.id] });
  assert.equal(secondResult.status, 201);
  const second = secondResult.body, nested = second.members.find(member => member.sourceAccountId === parentClone).accountId;
  assert.equal(monitor.store.get('accountOrigins')[nested].teamId, second.id);
  let accounts = (await request('/accounts')).body;
  assert.equal(accounts.find(account => account.id === nested).sourceAccountId, parentClone);
  assert.equal(accounts.find(account => account.id === nested).rootAccountId, leader.id);
  assert.equal(accounts.find(account => account.id === nested).cloneTeam.name, 'Nested clones');
  assert.equal(accounts.find(account => account.id === nested).status, 'logged-in');
  assert.ok(!JSON.stringify(accounts).includes('LINEAGE_SECRET'));
  await request('/usage/codex', 'PUT', { accountId: leader.id, remainingPercent: 21 });
  await request('/usage/codex', 'PUT', { accountId: nested, remainingPercent: 67 });
  assert.equal((await request(`/accounts/${nested}/usage`, 'GET', undefined, true)).status, 401);
  assert.equal((await request('/accounts/missing/usage')).status, 404);
  assert.equal((await request(`/accounts/${nested}/usage`)).body.manual.remainingPercent, 67);
  assert.equal((await request(`/accounts/${leader.id}/usage`)).body.manual.remainingPercent, 21);
  assert.equal((await request(`/accounts/${nested}/check`, 'POST', {})).body.status, 'logged-in');
  const authenticating = await request(`/accounts/${nested}/login`, 'POST', {});
  assert.equal(authenticating.status, 201);
  assert.equal((await request(`/accounts/${nested}/usage`)).status, 409);
  await request(`/sessions/${authenticating.body.session.id}`, 'DELETE');
  await request(`/teams/${first.id}`, 'DELETE');
  assert.equal(monitor.accounts.get(nested).archivedAt, null);
  assert.equal(monitor.accounts.get(parentClone), undefined);
  assert.equal(monitor.store.get('accountOrigins')[nested].rootAccountId, leader.id);
  await monitor.close(); await start();
  accounts = (await request('/accounts')).body;
  assert.equal(monitor.store.get('accountOrigins')[nested]?.teamId, second.id);
  assert.ok(!accounts.some(account => account.id === parentClone));
  assert.equal((await request('/accounts/archived')).status, 404);
  assert.equal(accounts.find(account => account.id === nested).rootAccountId, leader.id);
  assert.equal(accounts.find(account => account.id === nested).status, 'logged-in');
  assert.equal((await request(`/accounts/${nested}/usage`)).body.manual.remainingPercent, 67);
  assert.equal(existsSync(parentClonePath), false);
});

test('session configuration edits preserve history, validate changes and apply on the next turn', async () => {
  folder('planner', leader.id); folder('builder', worker.id);
  folder('alternate', worker.id);
  writeFileSync(join(library, 'alternate', 'agent.md'), 'ROLE_builder');
  writeFileSync(join(library, 'alternate', 'config.json'), JSON.stringify({ accountId: worker.id, model: 'fixture-builder', skillsPath: skills }));
  await request('/agent-library', 'PUT', { path: library });
  const created = await request('/team-runs', 'POST', payload());
  assert.equal(created.status, 201);
  const id = created.body.session.id, endpoint = `/team-runs/${id}/configuration`;
  try {
    assert.equal((await request('/team-runs/unknown/configuration')).status, 404);
    assert.equal((await request(endpoint, 'GET', undefined, true)).status, 401);
    const original = (await request(endpoint)).body;
    assert.ok(!JSON.stringify(original).includes('scope'));
    assert.equal((await request(endpoint, 'PUT', original)).status, 409);
    await until(async () => (await request(`/team-runs/${id}`)).body.status === 'idle');
    const before = (await request(`/team-runs/${id}`)).body;
    const project = join(directory, 'edited-project'); mkdirSync(project);
    const input = { ...original, name: 'Edited session', cwd: project, coordinationPrompt: 'EDIT_CONFIG_PROMPT', agentIds: ['planner', 'alternate'], leaderId: 'planner' };
    for (const invalid of [{ agentIds: ['planner'] }, { agentIds: ['planner', 'planner'] }, { leaderId: 'missing' }, { cwd: '/missing/project' }, { name: '' }, { coordinationPrompt: '' }]) {
      assert.equal((await request(endpoint, 'PUT', { ...input, ...invalid })).status, 400);
      assert.deepEqual((await request(endpoint)).body, original);
    }
    assert.equal((await request(endpoint, 'PUT', input, true)).status, 401);
    const saved = await request(endpoint, 'PUT', input);
    assert.equal(saved.status, 200); assert.notEqual(saved.body.revision, original.revision);
    assert.equal((await request(endpoint, 'PUT', input)).status, 409);
    assert.deepEqual((await request(`/team-runs/${id}`)).body.messages, before.messages);
    assert.equal((await request(`/team-runs/${id}`)).body.name, input.name);
    assert.equal(monitor.terminals.list().find(row => row.id === id).cwd, realpathSync(project));
    assert.deepEqual((await request(endpoint)).body.agentIds, ['planner', 'alternate']);
    // The running coordinator picks up the new snapshot without replaying the original task.
    assert.equal((await request(`/team-runs/${id}/messages`, 'POST', { prompt: 'FOLLOWUP_CONFIG_EDIT' })).status, 202);
    await until(async () => { const run = (await request(`/team-runs/${id}`)).body; return run.status === 'idle' && run.messages.filter(message => message.kind === 'task').length === 2; });
    const after = (await request(`/team-runs/${id}`)).body;
    assert.deepEqual(after.messages.slice(0, before.messages.length), before.messages);
    assert.deepEqual(after.agentSessions.map(agent => agent.id), ['planner', 'alternate']);
    assert.notEqual(after.agentSessions[0].sessionId, before.agentSessions[0].sessionId);
    const calls = readFileSync(join(project, 'calls.jsonl'), 'utf8').trim().split('\n').map(JSON.parse);
    assert.ok(calls.some(call => call.prompt.includes('EDIT_CONFIG_PROMPT')));
    assert.ok(calls.some(call => call.prompt.includes('FOLLOWUP_CONFIG_EDIT')));
    const latest = (await request(endpoint)).body;
    assert.equal(latest.taskPrompt, saved.body.taskPrompt);
    assert.equal(latest.taskRevision, saved.body.taskRevision);
    await monitor.close(); await start();
    assert.deepEqual((await request(endpoint)).body, latest);
    assert.deepEqual((await request(`/team-runs/${id}`)).body.messages, after.messages);
    // Leader selection is persisted and validated against the edited membership.
    const leaderEdit = await request(endpoint, 'PUT', { ...latest, leaderId: 'alternate' });
    assert.equal(leaderEdit.status, 200); assert.equal(leaderEdit.body.leaderId, 'alternate');
    await request(`/sessions/${id}`, 'DELETE');
    const stoppedEdit = await request(endpoint, 'PUT', { ...leaderEdit.body, leaderId: 'planner', name: 'Edited while stopped' });
    assert.equal(stoppedEdit.status, 200);
    assert.equal((await request(`/team-runs/${id}/resume`, 'POST', {})).status, 200);
    await until(async () => (await request(`/team-runs/${id}`)).body.status === 'idle');
    assert.deepEqual((await request(`/team-runs/${id}`)).body.messages, after.messages);
    assert.equal((await request(`/team-runs/${id}/messages`, 'POST', { prompt: 'FOLLOWUP_AFTER_STOPPED_EDIT' })).status, 202);
    await until(async () => { const run = (await request(`/team-runs/${id}`)).body; return run.status === 'idle' && run.messages.filter(message => message.kind === 'task').length === 3; });
    const resumed = (await request(`/team-runs/${id}`)).body;
    assert.equal(resumed.error, null); assert.match(resumed.result, /TEAM_FIXTURE_OK/);
    assert.equal(resumed.name, 'Edited while stopped');
    await request(`/sessions/${resumed.terminalId}`, 'DELETE');
  } finally { await request(`/sessions/${id}`, 'DELETE'); rmSync(join(library, 'alternate'), { recursive: true, force: true }); }
});

test('task configuration queues idle edits, holds paused edits and preserves native conversations', async () => {
  folder('planner', leader.id); folder('builder', worker.id);
  await request('/agent-library', 'PUT', { path: library });
  const created = await request('/team-runs', 'POST', payload());
  assert.equal(created.status, 201);
  const id = created.body.session.id, endpoint = `/team-runs/${id}`;
  try {
    await until(async () => (await request(endpoint)).body.status === 'idle');
    const before = (await request(endpoint)).body, original = (await request(endpoint + '/configuration')).body;
    const saved = await request(endpoint + '/configuration', 'PUT', { ...original, taskPrompt: 'UPDATED_IDLE_TASK' });
    assert.equal(saved.status, 200, JSON.stringify(saved.body)); assert.equal(saved.body.revision, original.revision);
    await until(async () => { const run = (await request(endpoint)).body; return run.status === 'idle' && run.messages.filter(item => item.kind === 'task').length === 2; });
    const after = (await request(endpoint)).body;
    assert.deepEqual(after.messages.slice(0, before.messages.length), before.messages);
    assert.deepEqual(after.agentSessions.map(item => item.sessionId), before.agentSessions.map(item => item.sessionId));
    assert.equal(after.firstQuestion, before.firstQuestion);
    assert.equal((await request(endpoint + '/configuration')).body.taskPrompt, 'UPDATED_IDLE_TASK');
    assert.equal((await request(endpoint + '/configuration', 'PUT', { ...original, taskPrompt: 'Stale edit' })).status, 409);
    await request(endpoint + '/pause', 'POST', {});
    await until(async () => (await request(endpoint)).body.status === 'paused');
    const paused = (await request(endpoint + '/configuration')).body;
    const held = await request(endpoint + '/leader-subagents', 'PUT', { enabled: false, revision: paused.leaderSubagentsRevision, taskRevision: paused.taskRevision, taskPrompt: 'UPDATED_PAUSED_TASK' });
    assert.equal(held.status, 200); assert.equal(held.body.taskChanged, true);
    assert.equal((await request(endpoint + '/configuration')).body.taskPrompt, 'UPDATED_PAUSED_TASK');
    assert.deepEqual((await request(endpoint)).body.messages, after.messages);
    await request(endpoint + '/continue', 'POST', {});
    await until(async () => { const run = (await request(endpoint)).body; return run.status === 'idle' && run.messages.filter(item => item.kind === 'task').length === 3; });
    assert.equal((await request(endpoint + '/configuration')).body.taskPrompt, 'UPDATED_PAUSED_TASK');
  } finally { await request(`/sessions/${id}`, 'DELETE'); }
});

test('old idle runners upgrade before resume or follow-up without replaying or replacing native history', async () => {
  folder('planner', leader.id); folder('builder', worker.id);
  await request('/agent-library', 'PUT', { path: library });
  const created = await request('/team-runs', 'POST', payload());
  assert.equal(created.status, 201);
  const id = created.body.session.id;
  try {
    await until(async () => (await request(`/team-runs/${id}`)).body.status === 'idle');
    const before = (await request(`/team-runs/${id}`)).body;
    const file = join(directory, 'team-runs', before.id, 'state.json');
    const markOld = () => { const state = JSON.parse(readFileSync(file, 'utf8')); delete state.diagnosticsVersion; writeFileSync(file, JSON.stringify(state)); };
    markOld();
    assert.equal((await request(`/team-runs/${id}/resume`, 'POST', {})).status, 200);
    await until(async () => { const run = (await request(`/team-runs/${id}`)).body; return run.diagnosticsVersion === 1 && run.status === 'idle'; });
    const upgraded = (await request(`/team-runs/${id}`)).body;
    assert.notEqual(upgraded.runnerPid, before.runnerPid);
    assert.deepEqual(upgraded.messages, before.messages);
    assert.deepEqual(upgraded.agentSessions.map(row => row.sessionId), before.agentSessions.map(row => row.sessionId));
    markOld();
    assert.equal((await request(`/team-runs/${id}/messages`, 'POST', { prompt: 'FOLLOWUP_AFTER_DIAGNOSTICS_UPGRADE' })).status, 202);
    await until(async () => { const run = (await request(`/team-runs/${id}`)).body; return run.status === 'idle' && run.messages.filter(row => row.kind === 'task').length === 2; });
    const after = (await request(`/team-runs/${id}`)).body;
    assert.notEqual(after.runnerPid, upgraded.runnerPid);
    assert.equal(after.diagnosticsVersion, 1); assert.equal(after.error, null);
    assert.deepEqual(after.messages.slice(0, before.messages.length), before.messages);
    assert.deepEqual(after.agentSessions.map(row => row.sessionId), before.agentSessions.map(row => row.sessionId));
  } finally { await request(`/sessions/${id}`, 'DELETE'); }
});

async function enableServerAccess() {
  await until(async()=> (await request('/team-runs')).body.every(run=>run.employeeRestricted || !['running','pausing'].includes(run.status)));
  const response = await request('/server-access','PUT',{ enabled:true, sudoPassword:fixturePassword });
  assert.equal(response.status,200,JSON.stringify(response.body));
  assert.equal(response.body.enabled,true);
  assert.ok(!JSON.stringify(response.body).includes(fixturePassword));
  return response.body;
}
async function disableServerAccess() {
  const response = await request('/server-access','PUT',{enabled:false});
  assert.equal(response.status,200,JSON.stringify(response.body));
  assert.equal(response.body.enabled,false);
  return response.body;
}
function fakeServerGrantFactory(grants) {
  return async (password,options)=>{
    assert.equal(password,fixturePassword);
    assert.equal(await options.verify(password),true);
    const token='fixture-token-'+(grants.length+1);
    const grant={token,active:options.isActive,teamRunnerPid:options.teamRunnerPid,closed:false};
    grants.push(grant);
    return {environment:{SUDO_ASKPASS:'/fixture/askpass',HARBOR_SUDO_WRAPPER:'/fixture/sudo',HARBOR_SUDO_SOCKET:'/fixture/socket',HARBOR_SUDO_TOKEN:token},close(){grant.closed=true;}};
  };
}
function nativeIds(run) { return Object.fromEntries(run.agentSessions.map(row=>[row.id,row.sessionId])); }

test('server-wide sudo verifies centrally, creates Team grants without session passwords, and reopens after authentication',async()=>{
  const grants=[];sudoFactory=fakeServerGrantFactory(grants);
  const cwd=join(directory,'server-sudo-created-team');mkdirSync(cwd);
  let id;
  try {
    await monitor.close();await start();
    folder('builder',worker.id);folder('planner',leader.id);assert.equal((await request('/agent-library','PUT',{path:library})).status,200);
    await until(async()=> (await request('/team-runs')).body.every(run=>run.employeeRestricted||!['running','pausing'].includes(run.status)));
    const initialChecks=serverSudoChecks;
    assert.equal((await request('/server-access','PUT',{enabled:true,sudoPassword:'bad-password'})).status,403);
    assert.equal((await request('/team-runs','POST',{...payload(),cwd,fullServerAccess:true,sudoPassword:fixturePassword})).status,409);
    assert.equal(serverSudoChecks,initialChecks+1);
    await enableServerAccess();const verified=serverSudoChecks;assert.equal(verified,initialChecks+2);
    const created=await request('/team-runs','POST',{...payload(),cwd});
    assert.equal(created.status,201,JSON.stringify(created.body));id=created.body.session.id;
    const endpoint='/team-runs/'+id, jobFile=join(directory,'team-runs',created.body.run.id,'job.json');
    assert.equal(created.body.run.fullServerAccess,true);
    await until(async()=> (await request(endpoint)).body.status==='idle');
    const original=(await request(endpoint)).body, originalNative=nativeIds(original);
    assert.match(original.result,/TEAM_FIXTURE_OK/);
    assert.ok(!JSON.stringify(original).includes(fixturePassword));
    assert.ok(!readFileSync(jobFile,'utf8').includes(fixturePassword));
    const calls=readFileSync(join(cwd,'calls.jsonl'),'utf8').trim().split('\n').map(JSON.parse);
    assert.ok(calls.some(call=>call.leader&&call.sudoConfigured&&call.turnSandbox==='dangerFullAccess'&&call.turnApproval==='never'));
    const grant=grants.findLast(row=>row.teamRunnerPid?.()===original.runnerPid);
    assert.ok(grant&&grant.active()&&!grant.closed);
    assert.equal((await request(endpoint+'/stop','POST',{})).status,200);
    await until(()=>grant.closed&&!grant.active());
    assert.equal((await request(endpoint+'/resume','POST',{})).status,200);
    await until(async()=> (await request(endpoint)).body.status==='idle');
    const reopened=(await request(endpoint)).body;
    assert.deepEqual(reopened.messages,original.messages);assert.deepEqual(nativeIds(reopened),originalNative);
    assert.equal(serverSudoChecks,verified,'session resume must not verify a second password');
    await monitor.close();await start();
    const expired=(await request('/server-access')).body;
    assert.equal(expired.enabled,false);assert.equal(expired.needsAuthorization,true);
    assert.equal((await request(endpoint+'/resume','POST',{})).status,409);
    assert.equal((await request(endpoint+'/resume','POST',{sudoPassword:fixturePassword})).status,409);
    await enableServerAccess();assert.equal(serverSudoChecks,verified+1);
    assert.equal((await request(endpoint+'/resume','POST',{})).status,200);
    await until(async()=> (await request(endpoint)).body.status==='idle');
    assert.deepEqual((await request(endpoint)).body.messages,original.messages);
    assert.deepEqual(nativeIds((await request(endpoint)).body),originalNative);
  }finally{if(id)await request('/team-runs/'+id,'DELETE');await disableServerAccess();sudoFactory=undefined;}
});

test('server-wide sudo toggles existing blank and completed Teams without replay, preserves context, and revokes grants',async()=>{
  const grants=[];sudoFactory=fakeServerGrantFactory(grants);
  const cwd=join(directory,'server-sudo-blank-team');mkdirSync(cwd);
  const historyDir=join(directory,'server-sudo-existing-history');mkdirSync(historyDir);
  const ids=[];
  try{
    await monitor.close();await start();folder('builder',worker.id);folder('planner',leader.id);assert.equal((await request('/agent-library','PUT',{path:library})).status,200);
    assert.equal((await request('/server-access')).body.enabled,false);
    const {prompt:initialPrompt,...details}=payload();
    const blank=await request('/team-runs','POST',{...details,cwd,name:'Blank before server policy'});
    assert.equal(blank.status,201,JSON.stringify(blank.body));ids.push(blank.body.session.id);
    const completed=await request('/team-runs','POST',{...payload(),cwd:historyDir});
    assert.equal(completed.status,201,JSON.stringify(completed.body));ids.push(completed.body.session.id);
    const blankEndpoint='/team-runs/'+ids[0], historyEndpoint='/team-runs/'+ids[1];
    await until(async()=>{const b=(await request(blankEndpoint)).body,h=(await request(historyEndpoint)).body;return b.status==='idle'&&Number.isInteger(b.runnerPid)&&h.status==='idle';});
    const before=(await request(historyEndpoint)).body,beforeNative=nativeIds(before),checks=serverSudoChecks;
    assert.equal(existsSync(join(cwd,'calls.jsonl')),false);
    await enableServerAccess();assert.equal(serverSudoChecks,checks+1);
    for(const endpoint of [blankEndpoint,historyEndpoint]){
      const configuration=(await request(endpoint+'/configuration')).body;
      assert.equal(configuration.fullServerAccess,true);assert.equal(configuration.sudoAuthorized,true);
      assert.equal((await request(endpoint+'/configuration','PUT',{...configuration,sudoPassword:fixturePassword})).status,409);
    }
    assert.deepEqual((await request(blankEndpoint)).body.messages,[]);
    assert.deepEqual((await request(historyEndpoint)).body.messages,before.messages);
    assert.ok(!existsSync(join(cwd,'calls.jsonl')));
    const submitted=await request(blankEndpoint+'/prompts','POST',{text:'First message after central enable',prompt:'First message after central enable'});
    assert.equal(submitted.status,202,JSON.stringify(submitted.body));
    await until(async()=>{const run=(await request(blankEndpoint)).body;return run.status==='idle'&&run.messages.some(row=>row.kind==='result'||row.kind==='leader_result');});
    const blankHistory=(await request(blankEndpoint)).body,blankNative=nativeIds(blankHistory);
    const callsFile=join(cwd,'calls.jsonl'),beforeCalls=readFileSync(callsFile,'utf8').trim().split('\n').map(JSON.parse);
    assert.ok(beforeCalls.some(row=>row.leader&&row.sudoConfigured));
    const openGrants=grants.filter(row=>!row.closed);
    assert.ok(openGrants.length>=2);
    await disableServerAccess();
    assert.ok(openGrants.every(row=>row.closed&&!row.active()));
    for(const endpoint of [blankEndpoint,historyEndpoint]){
      const config=(await request(endpoint+'/configuration')).body;
      assert.equal(config.fullServerAccess,false);assert.equal(config.sudoAuthorized,false);
    }
    assert.equal((await request(historyEndpoint)).body.fullServerAccess,false);
    assert.deepEqual((await request(historyEndpoint)).body.messages,before.messages);
    assert.deepEqual(nativeIds((await request(historyEndpoint)).body),beforeNative);
    assert.deepEqual((await request(blankEndpoint)).body.messages,blankHistory.messages);
    const next=await request(blankEndpoint+'/messages','POST',{prompt:'Second message after central disable'});
    assert.equal(next.status,202,JSON.stringify(next.body));
    await until(async()=>{const run=(await request(blankEndpoint)).body;return run.status==='idle'&&run.messages.filter(row=>row.kind==='task').length===2;});
    const newCalls=readFileSync(callsFile,'utf8').trim().split('\n').map(JSON.parse).slice(beforeCalls.length);
    assert.ok(newCalls.some(row=>row.leader));assert.ok(newCalls.every(row=>!row.sudoConfigured));
    const after=(await request(blankEndpoint)).body;
    assert.deepEqual(nativeIds(after),blankNative);assert.deepEqual(after.messages.slice(0,blankHistory.messages.length),blankHistory.messages);
    assert.equal(serverSudoChecks,checks+1);
  }finally{for(const id of ids)await request('/team-runs/'+id,'DELETE');await disableServerAccess();sudoFactory=undefined;}
});

test('server-wide sudo paused and hibernated Team resume preserves held requests and native context without re-verification',async()=>{
  const grants=[];sudoFactory=fakeServerGrantFactory(grants);
  const cwd=join(directory,'server-sudo-paused-team');mkdirSync(cwd);
  let id;
  try{
    await monitor.close();await start();folder('builder',worker.id);folder('planner',leader.id);assert.equal((await request('/agent-library','PUT',{path:library})).status,200);
    await enableServerAccess();const checks=serverSudoChecks;
    const created=await request('/team-runs','POST',{...payload(),cwd});assert.equal(created.status,201,JSON.stringify(created.body));id=created.body.session.id;
    const endpoint='/team-runs/'+id,path=join(directory,'team-runs',created.body.run.id);
    await until(async()=> (await request(endpoint)).body.status==='idle');
    const original=(await request(endpoint)).body,ids=nativeIds(original);
    assert.equal((await request(endpoint+'/pause','POST',{})).status,202);
    await until(async()=> (await request(endpoint)).body.status==='paused');
    assert.equal((await request(endpoint+'/resume','POST',{})).status,200);
    await until(async()=> (await request(endpoint)).body.status==='idle');
    assert.deepEqual((await request(endpoint)).body.messages,original.messages);
    assert.deepEqual(nativeIds((await request(endpoint)).body),ids);
    assert.equal(serverSudoChecks,checks);
    assert.equal((await request(endpoint+'/pause','POST',{})).status,202);
    await until(async()=> (await request(endpoint)).body.status==='paused');
    assert.equal((await request(endpoint+'/stop','POST',{})).status,200);
    await until(()=>JSON.parse(readFileSync(join(path,'state.json'),'utf8')).status==='stopped');
    writeFileSync(join(path,'next-prompt.json'),JSON.stringify({prompt:'Held pending request'}));
    monitor.store.set('teamRuns',monitor.store.get('teamRuns').map(run=>run.id===created.body.run.id?{...run,phase:'hibernated',phaseChangedAt:Date.now()}:run));
    assert.equal((await request(endpoint)).body.status,'stopped');
    assert.equal((await request(endpoint+'/resume','POST',{})).status,200);
    await until(async()=> (await request(endpoint)).body.status==='idle');
    const waiting=(await request(endpoint+'/prompts')).body;
    assert.equal(waiting.waiting,true);assert.equal(waiting.paused,false);assert.ok(waiting.items.some(row=>row.text==='Held pending request'));
    assert.deepEqual((await request(endpoint)).body.messages,original.messages);
    assert.deepEqual(nativeIds((await request(endpoint)).body),ids);
    assert.equal(serverSudoChecks,checks);
    for(const file of ['job.json','state.json'])assert.ok(!readFileSync(join(path,file),'utf8').includes(fixturePassword));
  }finally{if(id)await request('/team-runs/'+id,'DELETE');await disableServerAccess();sudoFactory=undefined;}
});

test('resuming an already paused session waits for a new request and retains queued work', async () => {
  folder('builder', worker.id); folder('planner', leader.id);
  await request('/agent-library', 'PUT', { path: library });
  const created = await request('/team-runs', 'POST', payload());
  assert.equal(created.status, 201);
  const id = created.body.session.id, endpoint = `/team-runs/${id}`;
  try {
    await until(async () => (await request(endpoint)).body.status === 'idle');
    const history = (await request(endpoint)).body.messages;
    assert.equal((await request(endpoint + '/pause', 'POST', {})).status, 202);
    await until(async () => (await request(endpoint)).body.status === 'paused');
    const queue = createPromptQueue(monitor.store, 'team:' + created.body.run.id);
    queue.add({ text: 'Retained request', prompt: 'Retained request' });
    assert.equal((await request(endpoint + '/resume', 'POST', {})).status, 200);
    await until(async () => (await request(endpoint)).body.status === 'idle');
    await delay(600);
    assert.deepEqual((await request(endpoint)).body.messages, history);
    const waiting = (await request(endpoint + '/prompts')).body;
    assert.equal(waiting.paused, false); assert.equal(waiting.waiting, true);
    assert.equal(waiting.items[0].text, 'Retained request');
    assert.equal((await request(endpoint + '/messages', 'POST', { prompt: 'New request' })).status, 202);
    await until(async () => { const run = (await request(endpoint)).body; return run.status === 'idle' && run.messages.filter(row => row.kind === 'task').length === 3; });
  } finally { await request(endpoint + '/stop', 'POST', {}); }
});

test('workers send privileged work to the leader and never inherit the parent sudo environment', async t => {
  sudoFactory = async () => ({ environment: { SUDO_ASKPASS: '/fixture/askpass', HARBOR_SUDO_WRAPPER: '/fixture/sudo', HARBOR_SUDO_SOCKET: '/fixture/socket', HARBOR_SUDO_TOKEN: 'fixture-token' }, close() {} });
  for (const key of ['SUDO_ASKPASS', 'HARBOR_SUDO_WRAPPER', 'HARBOR_SUDO_SOCKET', 'HARBOR_SUDO_TOKEN']) {
    const previous = process.env[key];
    process.env[key] = 'inherited-fixture-value';
    t.after(() => { if (previous === undefined) delete process.env[key]; else process.env[key] = previous; });
  }
  let id;
  try {
    await monitor.close(); await start();
    folder('builder', worker.id); folder('planner', leader.id);
    await request('/agent-library', 'PUT', { path: library });
    await enableServerAccess();
    const created = await request('/team-runs', 'POST', { ...payload(), prompt: 'PRIVILEGED_FLOW_FIXTURE' });
    assert.equal(created.status, 201); id = created.body.session.id;
    await until(async () => (await request(`/team-runs/${id}`)).body.status === 'idle');
    const run = (await request(`/team-runs/${id}`)).body;
    assert.equal(run.result, 'LEADER_PRIVILEGED_FLOW_OK');
    assert.equal(run.messages.filter(message => message.kind === 'privileged_request').length, 1);
    const privilegedRequest = run.messages.find(message => message.kind === 'privileged_request');
    assert.equal(privilegedRequest.agentId, 'builder'); assert.equal(privilegedRequest.target, 'planner');
    assert.ok(run.messages.some(message => message.kind === 'assignment' && message.target === 'builder' && message.text.includes('LEADER_EXECUTED')));
    assert.equal(readFileSync(join(directory, 'leader-privileged-result'), 'utf8'), 'LEADER_EXECUTED');
    const calls = readFileSync(join(directory, 'calls.jsonl'), 'utf8').trim().split('\n').map(JSON.parse).filter(call => call.prompt.includes('PRIVILEGED_FLOW_FIXTURE'));
    assert.ok(calls.some(call => call.leader && call.sudoConfigured && call.turnSandbox === 'dangerFullAccess'));
    assert.ok(calls.some(call => !call.leader && !call.sudoConfigured && call.turnSandbox === 'workspaceWrite'));
  } finally { if (id) await request(`/sessions/${id}`, 'DELETE'); await disableServerAccess(); sudoFactory = undefined; }
});

test('one account runs independent interactive and team processes while still being selectable for a team', async () => {
  let interactive, teamRun, source;
  const send = id => {
    execFileSync(monitor.terminals.tmux, [...monitor.terminals.baseArgs, 'send-keys', '-t', id, '-l', 'PING_INDEPENDENT']);
    execFileSync(monitor.terminals.tmux, [...monitor.terminals.baseArgs, 'send-keys', '-t', id, 'Enter']);
  };
  const output = id => execFileSync(monitor.terminals.tmux, [...monitor.terminals.baseArgs, 'capture-pane', '-p', '-t', id], { encoding: 'utf8' });
  try {
    folder('builder', worker.id); folder('planner', leader.id);
    await request('/agent-library', 'PUT', { path: library });
    const created = await request('/accounts', 'POST', { name: 'Concurrent account', provider: 'codex' });
    assert.equal(created.status, 201); source = created.body;
    writeFileSync(join(source.path, 'auth.json'), '{"fixture":"CONCURRENT_AUTH"}');
    writeFileSync(join(source.path, 'config.toml'), 'model="fixture-builder"\n');
    writeFileSync(join(source.path, 'agent.md'), 'ROLE_builder');
    writeFileSync(join(source.path, 'config.json'), JSON.stringify({ accountId: source.id, model: 'fixture-builder', skillsPath: skills }));
    const auth = readFileSync(join(source.path, 'auth.json'), 'utf8');
    interactive = (await request('/sessions', 'POST', { name: 'Independent terminal', provider: 'codex', accountId: source.id, cwd: directory })).body;
    assert.ok(interactive.id);
    await until(() => output(interactive.id).includes('INTERACTIVE_READY'));
    const interactiveId = output(interactive.id).match(/INTERACTIVE_READY \d+ ([a-f0-9-]+)/)[1];
    const account = (await request('/accounts')).body.find(row => row.id === source.id);
    assert.equal(account.busy, true); assert.equal(account.authenticationBusy, false);
    assert.equal((await request('/teams/legacy/members', 'POST', { accountIds: [source.id] })).status, 200);
    const member = (await request('/agents')).body.agents.find(agent => agent.accountId === source.id);
    assert.ok(member);
    const started = await request('/team-runs', 'POST', { ...payload(), agentIds: ['planner', member.id] });
    assert.equal(started.status, 201); teamRun = started.body;
    await until(async () => (await request(`/team-runs/${teamRun.session.id}`)).body.status === 'idle');
    const run = (await request(`/team-runs/${teamRun.session.id}`)).body;
    assert.equal(run.result, 'TEAM_FIXTURE_OK reviewed twice');
    const native = run.agentSessions.find(agent => agent.id === member.id);
    const terminal = monitor.terminals.list().find(session => session.id === interactive.id);
    assert.notEqual(native.pid, terminal.pid); assert.notEqual(native.sessionId, interactiveId);
    send(interactive.id); await until(() => output(interactive.id).includes('INTERACTIVE_PONG ' + interactiveId));
    assert.ok(run.messages.every(message => !message.text.includes('INTERACTIVE_PONG')));
    await request(`/sessions/${interactive.id}`, 'DELETE'); interactive = null;
    assert.equal((await request(`/team-runs/${teamRun.session.id}/messages`, 'POST', { prompt: 'Team continues after standalone terminal closes' })).status, 202);
    await until(async () => { const state = (await request(`/team-runs/${teamRun.session.id}`)).body; return state.status === 'idle' && state.messages.filter(message => message.kind === 'task').length === 2; });
    const continued = (await request(`/team-runs/${teamRun.session.id}`)).body;
    assert.equal(continued.agentSessions.find(agent => agent.id === member.id).sessionId, native.sessionId);
    interactive = (await request('/sessions', 'POST', { name: 'Terminal alongside team', provider: 'codex', accountId: source.id, cwd: directory })).body;
    await until(() => output(interactive.id).includes('INTERACTIVE_READY'));
    await request(`/sessions/${teamRun.session.id}`, 'DELETE'); teamRun = null;
    send(interactive.id); await until(() => output(interactive.id).includes('INTERACTIVE_PONG'));
    assert.equal(monitor.terminals.list().find(session => session.id === interactive.id).status, 'running');
    assert.equal(readFileSync(join(source.path, 'auth.json'), 'utf8'), auth);
  } finally {
    if (interactive?.id) await request(`/sessions/${interactive.id}`, 'DELETE');
    if (teamRun?.session) await request(`/sessions/${teamRun.session.id}`, 'DELETE');
  }
});


test('leader subagents are opt-in, persist on creation, and can change while a native turn is running', async () => {
  folder('builder', worker.id); folder('planner', leader.id);
  assert.equal((await request('/agent-library', 'PUT', { path: library })).status, 200);
  const custom = { maxConcurrent: 5, model: 'fixture-alt', effort: 'high' };
  const catalog = await request('/agents/planner/subagent-models');
  assert.equal(catalog.status, 200); assert.ok(catalog.body.models.some(model => model.id === custom.model));
  const first = await request('/team-runs', 'POST', { ...payload(), leaderSubagentsEnabled: true, leaderSubagentSettings: custom });
  assert.equal(first.status, 201, JSON.stringify(first.body));
  const firstId = first.body.session.id;
  try {
    await until(async () => ['idle', 'failed'].includes((await request(`/team-runs/${firstId}`)).body.status));
    const config = (await request(`/team-runs/${firstId}/configuration`)).body;
    assert.equal(config.leaderSubagentsEnabled, true); assert.deepEqual(config.leaderSubagentSettings, custom);
    assert.equal((await request(`/team-runs/${firstId}/leader-subagent-models`)).status, 200);
    const job = JSON.parse(readFileSync(join(directory, 'team-runs', first.body.run.id, 'job.json'), 'utf8'));
    assert.ok(job.leaderSubagentModels.some(model => model.id === 'fixture-alt' && model.efforts.includes('high')));
    const before = (await request(`/team-runs/${firstId}`)).body;
    const saved = await request(`/team-runs/${firstId}/configuration`, 'PUT', { ...config, leaderSubagentsEnabled: true, leaderSubagentSettings: { ...custom, maxConcurrent: 6 } });
    assert.equal(saved.status, 200); assert.equal(saved.body.leaderSubagentsEnabled, true); assert.equal(saved.body.leaderSubagentSettings.maxConcurrent, 6);
    assert.equal(saved.body.revision, config.revision);
    assert.deepEqual((await request(`/team-runs/${firstId}`)).body.agentSessions, before.agentSessions);
  } finally { await request(`/team-runs/${firstId}`, 'DELETE'); }
  assert.equal((await request('/team-runs', 'POST', { ...payload(), leaderSubagentsEnabled: 'on' })).status, 400);
  for (const settings of [{ maxConcurrent: 0 }, { maxConcurrent: 11 }, { model: 'invented' }, { model: 'fixture-alt', effort: 'low' }]) {
    assert.equal((await request('/team-runs', 'POST', { ...payload(), leaderSubagentsEnabled: true, leaderSubagentSettings: settings })).status, 400);
  }
  const created = await request('/team-runs', 'POST', { ...payload(), prompt: 'HOLD_FIXTURE for live subagent configuration' });
  assert.equal(created.status, 201);
  const id = created.body.session.id, endpoint = `/team-runs/${id}`, live = endpoint + '/leader-subagents';
  try {
    await until(async () => { const run = (await request(endpoint)).body; return run.leaderSubagentSettingsSupported && run.agentSessions.some(agent => agent.id === 'planner' && agent.sessionId && agent.status === 'running'); });
    const before = (await request(endpoint)).body, config = (await request(endpoint + '/configuration')).body;
    assert.equal(config.leaderSubagentsEnabled, false); assert.equal(before.configurationLocked, true);
    assert.equal((await request(endpoint + '/configuration', 'PUT', { ...config, name: 'Change while busy' })).status, 409);
    const enabled = await request(live, 'PUT', { enabled: true, settings: custom, revision: config.leaderSubagentsRevision });
    assert.equal(enabled.status, 200); assert.equal(enabled.body.enabled, true); assert.deepEqual(enabled.body.settings, custom); assert.equal(enabled.body.deferred, false);
    await until(async () => (await request(endpoint)).body.leaderSubagents?.enabled === true);
    const after = (await request(endpoint)).body;
    assert.equal(after.leaderSubagents.limit, 5);
    assert.deepEqual((await request(endpoint + '/configuration')).body.leaderSubagentSettings, custom);
    assert.equal((await request(live, 'PUT', { enabled: true, revision: enabled.body.revision, settings: { model: 'fixture-alt', effort: 'low' } })).status, 400);
    assert.equal(after.status, 'running'); assert.deepEqual(after.agentSessions, before.agentSessions);
    assert.equal(after.configurationRevision, before.configurationRevision);
    assert.equal((await request(live, 'PUT', { enabled: false, revision: config.leaderSubagentsRevision })).status, 409);
    assert.equal((await request(live, 'PUT', { enabled: false, revision: enabled.body.revision, cwd: '/unrelated' })).status, 400);
    const defaults = { maxConcurrent: 3, model: null, effort: null };
    const reset = await request(live, 'PUT', { enabled: true, revision: enabled.body.revision, settings: defaults });
    assert.equal(reset.status, 200); assert.deepEqual(reset.body.settings, defaults);
    const disabled = await request(live, 'PUT', { enabled: false, revision: reset.body.revision });
    assert.equal(disabled.status, 200);
    await until(async () => (await request(endpoint)).body.leaderSubagents?.enabled === false);
    assert.equal((await request(endpoint + '/configuration')).body.leaderSubagentsEnabled, false);
  } finally { await request(endpoint, 'DELETE'); }
});


test('a live coordination rule edit reaches only Leader on the next request, never Worker', async () => {
  folder('planner', leader.id); folder('builder', worker.id);
  await request('/agent-library', 'PUT', { path: library });
  const cwd=join(directory,'rule-flow'); mkdirSync(cwd);
  const oldRule='# First rule\nFollow original rule precisely.\n', newRule='# Next rule\nVerify new criteria before accepting.\n';
  const created=await request('/team-runs','POST',{...payload(),cwd,prompt:'PAUSE_FIXTURE coordination rule',coordinationPrompt:oldRule});
  assert.equal(created.status,201,JSON.stringify(created.body));
  const id=created.body.session.id, endpoint='/team-runs/'+id;
  const calls=()=>readFileSync(join(cwd,'calls.jsonl'),'utf8').trim().split('\n').map(JSON.parse);
  const containsRule = (prompt, rule) => prompt.startsWith('{') ? JSON.parse(prompt).rules?.content === rule : prompt.includes(rule);
  try {
    await until(async()=>existsSync(join(cwd,'calls.jsonl')) && calls().length>0);
    const config=(await request(endpoint+'/configuration')).body;
    const saved=await request(endpoint+'/leader-subagents','PUT',{enabled:false,revision:config.leaderSubagentsRevision,memberRevision:config.revision,coordinationPrompt:newRule});
    assert.equal(saved.status,200,JSON.stringify(saved.body));
    await until(async()=> (await request(endpoint)).body.status==='idle');
    const original=calls(), before=(await request(endpoint)).body;
    assert.ok(original.some(call=>call.leader&&containsRule(call.prompt,oldRule)));
    assert.ok(original.some(call=>!call.leader));
    assert.ok(original.filter(call=>!call.leader).every(call=>!containsRule(call.prompt,oldRule)));
    assert.ok(!original.some(call=>containsRule(call.prompt,newRule)), 'active request uses its original rule snapshot');
    assert.equal((await request(endpoint+'/messages','POST',{prompt:'Next request with new rule'})).status,202);
    await until(async()=> {const run=(await request(endpoint)).body;return run.status==='idle'&&run.messages.filter(m=>m.kind==='task').length===2;});
    const subsequent=calls().slice(original.length);
    assert.ok(subsequent.some(call=>call.leader&&containsRule(call.prompt,newRule)));
    assert.ok(subsequent.some(call=>!call.leader));
    assert.ok(subsequent.filter(call=>!call.leader).every(call=>!containsRule(call.prompt,newRule)));
    assert.ok(!subsequent.some(call=>containsRule(call.prompt,oldRule)), 'new rule replaces old coordination text');
    const after=(await request(endpoint)).body;
    assert.deepEqual(after.messages.slice(0,before.messages.length),before.messages);
    assert.equal((await request(endpoint+'/configuration')).body.coordinationPrompt,newRule);
  } finally {await request(endpoint,'DELETE');}
});

test('real Team runner binds sudo only to Leader while full-access Worker uses own policy', { skip: process.platform === 'win32' }, async () => {
  const project=join(directory,'bound-sudo-flow'); mkdirSync(project);
  const fake=join(directory,'fake-bound-sudo'); writeFileSync(fake,'#!/bin/sh\n[ "$1" = "-A" ] && [ "$2" = "-k" ] || exit 9\nexec "$SUDO_ASKPASS"\n',{mode:0o700});
  sudoFactory=(password, opts)=>createSudoSession(password,{...opts,uid:1000,sudoCommand:fake,peerBinary:process.env.HARBOR_PEER_TEST_BINARY});
  let id;
  try {
    await monitor.close(); await start();
    folder('planner',leader.id); folder('builder',worker.id);
    await request('/agent-library','PUT',{path:library});
    await enableServerAccess();
    const created=await request('/team-runs','POST',{...payload(),cwd:project,prompt:'BOUND_SUDO_FIXTURE',memberSettings:{builder:{accessMode:'full-access',timeoutSeconds:90}}});
    assert.equal(created.status,201,JSON.stringify(created.body));id=created.body.session.id;
    await until(async()=>['idle','failed'].includes((await request('/team-runs/'+id)).body.status));
    const state=(await request('/team-runs/'+id)).body;
    assert.equal(state.error,null,JSON.stringify(state.messages.map(m=>({kind:m.kind,text:m.text}))));
    assert.match(state.result,/TEAM_FIXTURE_OK/);
    const traces=readFileSync(join(project,'calls.jsonl'),'utf8').trim().split('\n').map(JSON.parse);
    assert.ok(traces.some(row=>row.leader && row.sudoConfigured));
    assert.ok(traces.some(row=>!row.leader && row.sandbox==='danger-full-access' && row.turnApproval==='never' && !row.sudoConfigured));
    assert.ok(!JSON.stringify(state).includes('fixture-password'));
  } finally {if(id) await request('/team-runs/'+id,'DELETE');await disableServerAccess();sudoFactory=undefined;}
});

test('team cancel stops only the targeted request and holds the pending queue in idle without replay', async () => {
  assert.equal((await request('/agent-library','PUT',{path:library})).status,200);
  const cwd=join(directory,'cancel-active');mkdirSync(cwd);
  const created=await request('/team-runs','POST',{...payload(),cwd,prompt:'PAUSE_FIXTURE CANCEL_TARGET'});
  assert.equal(created.status,201,JSON.stringify(created.body));
  const id=created.body.session.id,path=join(directory,'team-runs',created.body.run.id),endpoint='/team-runs/'+id,prompts=endpoint+'/prompts';
  try {
    await until(async()=>{const response=await request(prompts);return response.body.cancelSupported&&response.body.active&&response.body.processing;});
    const current=(await request(prompts)).body.active.id;
    const queuedId=randomUUID();
    assert.equal((await request(prompts,'POST',{id:queuedId,text:'pending',prompt:'pending'})).status,202);
    const canceled=await request(prompts+'/control','POST',{action:'cancel',expectedId:current});
    assert.ok([200,202].includes(canceled.status),JSON.stringify(canceled.body));
    await until(async()=>{const run=(await request(endpoint)).body;return run.status==='idle'&&run.lastStatus==='cancelled';});
    const state=(await request(prompts)).body,run=(await request(endpoint)).body;
    assert.equal(state.paused,false);assert.equal(state.waiting,true);assert.equal(state.active,null);
    assert.deepEqual(state.items.map(row=>row.id),[queuedId]);assert.equal(state.needsContinuation,false);
    assert.equal(run.harness.requests[0].status,'cancelled');
    assert.equal(run.messages.filter(row=>row.kind==='cancelled').length,1);
    assert.equal(existsSync(join(path,'pause.json')),false);assert.equal(existsSync(join(path,'interrupt.json')),false);
    await delay(600); assert.equal((await request(prompts)).body.active,null);
    await request(prompts+'/control','POST',{action:'cancel',expectedId:current});
    assert.deepEqual((await request(prompts)).body.items.map(row=>row.id),[queuedId]);
    await request(prompts+'/control','POST',{action:'resume'});
    await until(async()=>{const value=(await request(endpoint)).body;return value.status==='idle'&&value.lastStatus!=='cancelled';});
    const finished=(await request(endpoint)).body;
    assert.equal(finished.runnerPid,run.runnerPid);assert.equal(finished.agentSessions[0].sessionId,run.agentSessions[0].sessionId);
  }finally{await request('/sessions/'+id,'DELETE');}
});

test('team cancel of a paused active request discards continuation but preserves native context',async()=>{
  assert.equal((await request('/agent-library','PUT',{path:library})).status,200);
  const cwd=join(directory,'cancel-paused');mkdirSync(cwd);
  const created=await request('/team-runs','POST',{...payload(),cwd,prompt:'PAUSE_FIXTURE CANCEL_PAUSED'});
  assert.equal(created.status,201,JSON.stringify(created.body));
  const id=created.body.session.id,endpoint='/team-runs/'+id,prompts=endpoint+'/prompts',path=join(directory,'team-runs',created.body.run.id);
  try{
    await until(async()=>{const state=(await request(prompts)).body;return state.cancelSupported&&state.active&&state.processing;});
    await request(prompts+'/control','POST',{action:'pause'});
    await until(async()=>{const state=(await request(prompts)).body;return state.paused&&!state.active&&state.needsContinuation;});
    const paused=(await request(endpoint)).body,previous=(await request(prompts)).body.last.id;
    const canceled=await request(prompts+'/control','POST',{action:'cancel',expectedId:previous});
    assert.equal(canceled.status,200,JSON.stringify(canceled.body));
    await until(async()=>{const run=(await request(endpoint)).body;return run.status==='idle'&&run.lastStatus==='cancelled';});
    const run=(await request(endpoint)).body,state=(await request(prompts)).body;
    assert.equal(state.needsContinuation,false);assert.equal(state.waiting,true);assert.equal(state.paused,false);
    assert.equal(run.harness.requests[0].status,'cancelled');
    assert.equal(run.runnerPid,paused.runnerPid);assert.deepEqual(run.agentSessions.map(a=>a.sessionId),paused.agentSessions.map(a=>a.sessionId));
    assert.equal(existsSync(join(path,'pause.json')),false);
  }finally{await request('/sessions/'+id,'DELETE');}
});

test('role-only agent editor updates native guide without refreshing unchanged resource configuration',async()=>{
  const source=join(skills,'role-fast-fixture');mkdirSync(source,{recursive:true});
  const skill=join(source,'SKILL.md'),roleFile=join(library,'planner','agent.md'),original=readFileSync(roleFile,'utf8');
  writeFileSync(skill,'OLD_SKILL_CONTENT');
  try{
    assert.equal((await request('/agent-library','PUT',{path:library})).status,200);
    const home=monitor.accounts.configPath(monitor.accounts.get(leader.id)),nativeGuide=join(home,'AGENTS.md'),copy=join(home,'skills','role-fast-fixture','SKILL.md');
    assert.ok(readFileSync(nativeGuide,'utf8').includes(original));
    assert.equal(readFileSync(copy,'utf8'),'OLD_SKILL_CONTENT');const old=statSync(copy);
    writeFileSync(skill,'NEW_SKILL_CONTENT');utimesSync(skill,old.atime,old.mtime);
    const agent=(await request('/agents')).body.agents.find(a=>a.id==='planner'),instructions='New role exact\n中文 Tiếng Việt';
    const result=await request('/agents/planner','PUT',{revision:agent.revision,model:agent.model,effort:agent.effort,name:agent.name,accessMode:agent.accessMode,instructions});
    assert.equal(result.status,200,JSON.stringify(result.body));
    assert.equal(readFileSync(roleFile,'utf8'),instructions);
    assert.ok(readFileSync(nativeGuide,'utf8').includes(instructions));
    assert.equal(readFileSync(copy,'utf8'),'OLD_SKILL_CONTENT');assert.equal(statSync(copy).ino,old.ino);
    // Explicit same resource selection refreshes source content.
    assert.equal((await request('/agent-library','PUT',{path:library})).status,200);
    assert.equal(readFileSync(copy,'utf8'),'NEW_SKILL_CONTENT');
  }finally{
    writeFileSync(roleFile,original);rmSync(source,{recursive:true,force:true});await request('/agent-library','PUT',{path:library});
  }
});

test('metadata-only agent permission/name changes do not sync resources, rewrite native configuration, or mutate a running session',async()=>{
  const source=join(skills,'metadata-only');mkdirSync(source,{recursive:true});
  const skill=join(source,'SKILL.md'),configFile=join(library,'builder','config.json'),roleFile=join(library,'builder','agent.md');
  const original=readFileSync(configFile,'utf8');writeFileSync(skill,'ORIGINAL_SKILL');
  let sessionId;
  try{
    assert.equal((await request('/agent-library','PUT',{path:library})).status,200);
    const home=monitor.accounts.configPath(monitor.accounts.get(worker.id));
    // This test asserts the fast path for an initialized native profile. The
    // first unchanged save repairs any legacy fallback model in other fixtures.
    const initial=(await request('/agents?teamId=legacy')).body.agents.find(row=>row.id==='builder');
    const initialized=await request('/agents/builder?teamId=legacy','PUT',{revision:initial.revision,model:initial.model,effort:initial.effort,instructions:initial.instructions,accessMode:initial.accessMode});
    assert.equal(initialized.status,200,JSON.stringify(initialized.body));
    const copied=join(home,'skills','metadata-only','SKILL.md'),nativeGuide=join(home,'AGENTS.md'),toml=join(home,'config.toml'),ledger=join(home,'.agent-harbor-shared.json');
    assert.equal(readFileSync(copied,'utf8'),'ORIGINAL_SKILL');
    const files=[copied,roleFile,nativeGuide,toml,ledger].filter(existsSync),before=files.map(file=>({file,bytes:readFileSync(file),ino:statSync(file).ino,mtime:statSync(file).mtimeMs}));
    writeFileSync(skill,'MODIFIED_SKILL');
    const created=await request('/team-runs','POST',{...payload(),prompt:'HOLD_FIXTURE METADATA_ONLY'});
    assert.equal(created.status,201,JSON.stringify(created.body));sessionId=created.body.session.id;
    const runPath=join(directory,'team-runs',created.body.run.id,'job.json'),jobBefore=readFileSync(runPath);
    await until(async()=>{const state=(await request('/team-runs/'+sessionId)).body;return state.status==='running'&&state.agentSessions?.some(row=>row.sessionId);});
    let agent=(await request('/agents?teamId=legacy')).body.agents.find(row=>row.id==='builder');
    const originalRevision=agent.revision;
    for(const mode of ['full-access','ask-leader','default']){
      const response=await request('/agents/builder?teamId=legacy','PUT',{revision:agent.revision,model:agent.model,effort:agent.effort,instructions:agent.instructions,name:'Metadata name',accessMode:mode});
      assert.equal(response.status,200,JSON.stringify(response.body));assert.equal(response.body.accessMode,mode);assert.equal(response.body.name,'Metadata name');
      assert.notEqual(response.body.revision,agent.revision);agent=response.body;
      assert.deepEqual(agent,(await request('/agents?teamId=legacy')).body.agents.find(row=>row.id==='builder'));
      assert.deepEqual(readFileSync(runPath),jobBefore);
      assert.equal((await request('/team-runs/'+sessionId)).body.members.find(row=>row.id==='builder').accessMode,created.body.run.members.find(row=>row.id==='builder').accessMode);
    }
    assert.equal((await request('/agents/builder?teamId=legacy','PUT',{revision:originalRevision,model:agent.model,effort:agent.effort,instructions:agent.instructions,accessMode:'full-access'})).status,409);
    assert.equal((await request('/agents/builder?teamId=legacy','PUT',{revision:agent.revision,model:agent.model,effort:agent.effort,instructions:agent.instructions,accessMode:'invalid'})).status,400);
    const noop=await request('/agents/builder?teamId=legacy','PUT',{revision:agent.revision,model:agent.model,effort:agent.effort,instructions:agent.instructions,accessMode:agent.accessMode});
    assert.equal(noop.status,200);assert.equal(noop.body.revision,agent.revision);
    assert.equal((await request('/teams/legacy/leader','PUT',{leaderId:'builder'})).status,200);
    assert.equal((await request('/agents?teamId=legacy')).body.leaderId,'builder');
    assert.deepEqual(readFileSync(runPath),jobBefore);
    for(const row of before){assert.deepEqual(readFileSync(row.file),row.bytes,row.file);assert.equal(statSync(row.file).ino,row.ino,row.file);assert.equal(statSync(row.file).mtimeMs,row.mtime,row.file);}
    await monitor.close();await start();
    const reloaded=(await request('/agents?teamId=legacy')).body;
    assert.equal(reloaded.leaderId,'builder');assert.equal(reloaded.agents.find(row=>row.id==='builder').accessMode,'default');
    assert.equal(reloaded.agents.find(row=>row.id==='builder').name,'Metadata name');
    // Explicit preparation still sees external source change; fast path did not hide it.
    assert.equal(readFileSync(copied,'utf8'),'MODIFIED_SKILL');
  }finally{
    if(sessionId)await request('/sessions/'+sessionId,'DELETE');
    await request('/teams/legacy/leader','PUT',{leaderId:null});
    writeFileSync(configFile,original);rmSync(source,{recursive:true,force:true});await request('/agent-library','PUT',{path:library});
  }
});
