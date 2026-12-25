import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, statSync, existsSync, renameSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { createServer } from 'node:net';
import { randomUUID } from 'node:crypto';
import { WebSocket } from 'ws';
import { setTimeout as delay } from 'node:timers/promises';
import { createMonitor } from '../server/index.js';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { teamPromptVersion, teamPromptFormatVersion } from '../server/modules/teams/team-prompts.js';
import { harnessSchema } from '../server/modules/teams/team-harness.js';
import { teamAccessVersion } from '../server/modules/teams/team-access.js';

const directory = mkdtempSync('/tmp/tm-mixed-');
const bin = join(directory, 'bin'), savedPath = process.env.PATH;
let monitor, base, cookie, port, team, agents, sources;
const employeeSudoGrants=[];
const probeJobs=[];
async function request(path, method = 'GET', body) {
  const response = await fetch(`${base}/api${path}`, { method, headers: { Origin: base, Cookie: cookie || '', 'Content-Type': 'application/json', Connection: 'close' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  return { status: response.status, body: await response.json() };
}
async function start() {
  if (!port) {
    const reserve = createServer();
    await new Promise(resolve => reserve.listen(0, '127.0.0.1', resolve));
    port = reserve.address().port; await new Promise(resolve => reserve.close(resolve));
  }
  monitor = await createMonitor({ port, dataDir: directory, noVite: true, usageHome: directory,
    probeRuntimeFactory:job=>{probeJobs.push(job);return {request:async(member,prompt)=>{assert.equal(member.accessMode,'default');assert.equal(job.fullServerAccess,false);assert.match(prompt(),/Connection health check only/);await delay(100);return '{"status":"HARBOR_OK"}';},close(){}};},
    verifyServerSudoPassword: async password => password==='employee-sudo-fixture',
    createSudoSession: async (password, options) => {
      assert.equal(password,'employee-sudo-fixture');assert.equal(await options.verify(password),true);
      const grant={closed:false,environment:{SUDO_ASKPASS:'/fixture/askpass',HARBOR_SUDO_WRAPPER:'/fixture/sudo',HARBOR_SUDO_SOCKET:'/fixture/socket',HARBOR_SUDO_TOKEN:'fake-employee-token-'+employeeSudoGrants.length},close(){this.closed=true;}};
      employeeSudoGrants.push(grant);return grant;
    } });
  await new Promise(resolve => monitor.server.listen(port, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${port}`;
}
async function until(predicate) {
  for (let n = 0; n < 250; n++) { if (await predicate()) return; await delay(30); }
  throw new Error('Timed out waiting for mixed team');
}
const credential = (provider, home) => join(home, provider === 'codex' ? 'auth.json' : provider === 'claude' ? '.credentials.json' : '.gemini/antigravity-cli/antigravity-oauth-token');
before(async () => {
  mkdirSync(bin);
  const script = `#!${process.execPath}
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const harnessDecision=require(${JSON.stringify(fileURLToPath(new URL('./fixtures/team-harness.cjs', import.meta.url)))});
const binary=path.basename(process.argv[1]),provider=binary==='agy'?'gemini':binary,args=process.argv.slice(2);
const home=process.env[({codex:'CODEX_HOME',claude:'CLAUDE_CONFIG_DIR',gemini:'HOME'})[provider]];
if(args.includes('status')||args.includes('--status')){console.log(provider==='claude'?JSON.stringify({loggedIn:true}):'Logged in using ChatGPT');process.exit(0);}
const file=path.join(home||process.cwd(),'fixture-sessions.json');let sessions={};try{sessions=JSON.parse(fs.readFileSync(file,'utf8'));}catch{}
const save=()=>fs.writeFileSync(file,JSON.stringify(sessions));
const send=message=>console.log(JSON.stringify(message));
let claudeId=args[args.indexOf(args.includes('--resume')?'--resume':'--session-id')+1];
function respond(id,text,leader,done){
 const thread=sessions[id];thread.history+=text+'\\n';save();const input=harnessDecision.readPrompt(thread.history);
 const fullAccess=provider==='claude'?args.includes('--allow-dangerously-skip-permissions'):provider==='gemini'?args.includes('--dangerously-skip-permissions'):false;
 const expected=fullAccess?(provider==='claude'?'bypassPermissions':'default'):leader?'plan':provider==='claude'?'acceptEdits':'accept-edits';
 if(!home||!fs.existsSync(path.join(home,provider==='codex'?'auth.json':provider==='claude'?'.credentials.json':'.gemini/antigravity-cli/antigravity-oauth-token'))||process.env[({codex:'OPENAI_API_KEY',claude:'ANTHROPIC_API_KEY',gemini:'GEMINI_API_KEY'})[provider]])process.exit(8);
 if(provider==='claude'&&(args[args.indexOf('--permission-mode')+1]!==expected||leader&&!fullAccess&&args[args.indexOf('--tools')+1]!=='Read,Glob,Grep'||fullAccess&&args.includes('--tools')||args.includes('--no-session-persistence')))process.exit(9);
 if(provider==='gemini'&&(args[0]!=='acp'||thread.mode!==expected))process.exit(10);
 if(provider==='claude'&&(leader&&!fullAccess?args[args.indexOf('--permission-prompts')+1]!=='none':args[args.indexOf('--permission-prompt-tool')+1]!=='stdio'))process.exit(12);
 if(args.some(a=>/yolo/.test(a))||args.includes('bypassPermissions')&&!fullAccess)process.exit(11);
 fs.appendFileSync(path.join(process.cwd(),'mixed-calls.jsonl'),JSON.stringify({provider,home,leader,fullAccess,pid:process.pid,sessionId:id,prompt:text})+'\\n');
 const task=[...input.matchAll(/USER TASK:\\n([\\s\\S]*?)\\n\\n(?:TEAM:|SHARED CONVERSATION)/g)].at(-1)[1];
 if(!leader&&task.startsWith('QUESTION_REVIEW_'))fs.writeFileSync(path.join(process.cwd(),'review.txt'),task+'\\n');
 if(!leader&&task==='HOLD_WORKER'){fs.writeFileSync(path.join(process.cwd(),'mixed-held-pid'),String(process.pid));return;}
 if(!leader&&task==='CONSULT_RISKY'&&!thread.consulted){thread.consulted=true;save();done(harnessDecision.workerReply(input,{action:'consult_leader',question:'Which rollback approach should I use?',reason:'High-risk complex operation',recommendation:'Inspect dependencies first'}),false);return;}
 if(!leader&&provider==='claude'&&task==='FAIL_CLAUDE'){done(null,true);return;}
 let result=harnessDecision.workerReply(input,provider+'_WORKER_OK');
 if(leader){const roster=JSON.parse(input.match(/TEAM: ([^\\n]+)/)[1]),ownId=JSON.parse(input.match(/^You are agent (\"[^\"]+\")/)[1]);
 const conversation=[...input.matchAll(/SHARED CONVERSATION[^\\n]*\\n([^\\n]+)/g)].flatMap(match=>JSON.parse(match[1]));
 const history=conversation.slice(conversation.findLastIndex(m=>m.kind==='task'));
 const next=roster.find(m=>m.id!==ownId&&!history.some(reply=>reply.kind==='reply'&&reply.agentId===m.id));
 result=!roster.some(m=>m.id!==ownId)?{action:'leader_result',assignments:[],reviews:[],result:provider+'_DIRECT_OK'}:harnessDecision(next?{action:'delegate',memberId:next.id,task:'Complete fixture assignment',result:''}:{action:'finish',memberId:'',task:'',result:provider+'_TEAM_OK'},input);
 }
 if((task==='LIVE_FLOW'||task==='EMPLOYEE_QUEUE_FLOW')&&!leader)setTimeout(()=>done(result,false),task==='LIVE_FLOW'?350:1200);else done(result,false);
}
let selectedModel='gemini-fixture';
const modelOptions=()=>[{id:'model',category:'model',currentValue:selectedModel,options:[{value:'gemini-fixture',name:'Gemini fixture'},{value:'fast-fixture',name:'Fast fixture'}]},...(selectedModel==='gemini-fixture'?[{id:'thought_level',category:'thought_level',currentValue:'high',options:[{value:'low',name:'Low'},{value:'high',name:'High'}]}]:[])];
let pending='';process.stdin.setEncoding('utf8');process.stdin.on('data',chunk=>{pending+=chunk;const lines=pending.split('\\n');pending=lines.pop();for(const line of lines){const m=JSON.parse(line);
 if(provider==='claude'){
  if(m.type==='control_request'){send({type:'control_response',response:{subtype:'success',request_id:m.request_id,response:{models:[{value:'sonnet',displayName:'Sonnet',supportsEffort:true,supportedEffortLevels:['low','high']},{value:'haiku',displayName:'Haiku',supportsEffort:false}]}}});continue;}
  if(m.type!=='user')continue;
  if(!sessions[claudeId]){if(args.includes('--resume')){send({type:'result',session_id:claudeId,is_error:true,result:'PRIVATE_SECRET'});continue;}sessions[claudeId]={history:''};save();}
  send({type:'system',subtype:'init',session_id:claudeId});
  if(Array.isArray(m.message.content))fs.appendFileSync(path.join(process.cwd(),'image-inputs.jsonl'),JSON.stringify({provider,blocks:m.message.content})+'\\n');
  const leader=args.includes('--json-schema');respond(claudeId,typeof m.message.content==='string'?m.message.content:m.message.content.filter(b=>b.type==='text').map(b=>b.text).join(' '),leader,(result,error)=>send({type:'result',session_id:claudeId,is_error:error,...(error?{result:'refresh_token=PRIVATE_SECRET'}:leader?{structured_output:result}:{result})}));continue;
 }
 if(m.method==='initialize')send({id:m.id,result:provider==='gemini'?{protocolVersion:1,agentCapabilities:{loadSession:true}}:{}});
 if(m.method?.startsWith('account/'))send({id:m.id,error:{code:-32601,message:'Fixture unsupported'}});
 if(['thread/start','session/new'].includes(m.method)){
  if(provider==='gemini'&&!fs.existsSync(path.join(home,'.gemini/antigravity-cli/antigravity-oauth-token'))){send({id:m.id,error:{code:-32000,message:'Authentication required'}});continue;}
  const id=crypto.randomUUID();sessions[id]={history:'',mode:'default'};save();send({id:m.id,result:provider==='codex'?{thread:{id}}:{sessionId:id,configOptions:modelOptions(),modes:{currentModeId:'default'}}});
 }
 if(['thread/resume','session/load'].includes(m.method)){
  const id=m.params.threadId||m.params.sessionId;
  if(!sessions[id]){send({id:m.id,error:{code:404,message:'Missing native session'}});continue;}
  if(provider==='gemini'){sessions[id].mode='default';save();}if(provider==='gemini')send({method:'session/update',params:{sessionId:id,update:{sessionUpdate:'agent_message_chunk',content:{type:'text',text:'OLD_REPLAY_SHOULD_NOT_BE_FINAL'}}}});
  send({id:m.id,result:provider==='codex'?{thread:{id}}:{configOptions:modelOptions(),modes:{currentModeId:'default'}}});
 }
 if(m.method==='session/set_mode'){sessions[m.params.sessionId].mode=m.params.modeId;save();send({id:m.id,result:{}});}
 if(m.method==='session/set_config_option'){if(m.params.configId==='model')selectedModel=m.params.value;send({id:m.id,result:{configOptions:modelOptions()}});}
 if(m.method==='session/set_model')send({id:m.id,result:{}});
 if(['turn/start','session/prompt'].includes(m.method)){
  const id=m.params.threadId||m.params.sessionId;
  const text=provider==='codex'?m.params.input[0].text:m.params.prompt[0].text,turnId=crypto.randomUUID();
  if(provider==='gemini'){try{const envelope=JSON.parse(text);if(envelope.team)sessions[id].leader=true;else if(envelope.agent)sessions[id].leader=false;}catch{}save();}
  const leader=provider==='codex'?!!m.params.outputSchema:sessions[id].leader??(sessions[id].mode==='plan');
  const blocks=provider==='codex'?m.params.input:m.params.prompt;if(blocks.length>1)fs.appendFileSync(path.join(process.cwd(),'image-inputs.jsonl'),JSON.stringify({provider,blocks})+'\\n');
  if(provider==='codex')send({id:m.id,result:{turn:{id:turnId,status:'inProgress'}}});
  respond(id,text,leader,result=>{
   if(provider==='codex'&&!leader&&text.includes('IMAGE_INPUT')){const output=path.join(process.cwd(),'fixture-generated.png');fs.writeFileSync(output,Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/WZkAAAAASUVORK5CYII=','base64'));send({method:'item/completed',params:{threadId:id,turnId,item:{type:'imageGeneration',status:'completed',savedPath:output}}});}
   if(provider==='codex'){send({method:'item/completed',params:{threadId:id,turnId,item:{type:'agentMessage',phase:'final_answer',text:leader?JSON.stringify(result):result}}});send({method:'turn/completed',params:{threadId:id,turn:{id:turnId,status:'completed'}}});}
   else{send({method:'session/update',params:{sessionId:id,update:{sessionUpdate:'agent_message_chunk',content:{type:'text',text:leader?'\x60\x60\x60json\\n'+JSON.stringify(result)+'\\n\x60\x60\x60':result}}}});send({id:m.id,result:{stopReason:'end_turn'}});}
  });
 }
}});
`;
  for (const provider of ['codex', 'claude', 'gemini']) writeFileSync(join(bin, provider === 'gemini' ? 'agy' : provider), script, { mode: 0o700 });
  process.env.PATH = `${bin}:${savedPath}`;
  await start();
  const setup = await fetch(`${base}/api/setup`, { method: 'POST', headers: { Origin: base, 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'mixed', password: 'Mixed-fixture-password-739' }) });
  cookie = setup.headers.get('set-cookie').split(';')[0];
  sources = [];
  for (const provider of ['codex', 'claude', 'gemini']) {
    const account = (await request('/accounts', 'POST', { name: `${provider} source`, provider })).body;
    const home = monitor.accounts.configPath(account);
    writeFileSync(credential(provider, home), JSON.stringify({ refresh_token: 'PRIVATE_SECRET' }), { mode: 0o600 });
    sources.push(account);
  }
});
after(async () => {
  if (monitor) { for (const row of monitor.terminals.list()) monitor.terminals.remove(row.id); await monitor.close(); }
  process.env.PATH = savedPath; rmSync(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

test('create and append native providers with independent credentials, editable models and import persistence', async () => {
  const created = await request('/teams', 'POST', { name: 'Mixed fixture', path: join(directory, 'Mixed team'), accountIds: sources.slice(0, 2).map(row => row.id) });
  assert.equal(created.status, 201); team = created.body;
  const added = await request(`/teams/${team.id}/members`, 'POST', { accountIds: [sources[2].id] });
  assert.equal(added.status, 200); team = added.body;
  assert.equal(team.members.length, 3);
  agents = (await request(`/agents?teamId=${team.id}`)).body.agents;
  assert.deepEqual(agents.map(row => row.provider).sort(), ['claude', 'codex', 'gemini']);
  for (const agent of agents) {
    const original = sources.find(row => row.provider === agent.provider);
    const from = credential(agent.provider, monitor.accounts.configPath(original));
    const to = credential(agent.provider, monitor.accounts.configPath(monitor.accounts.get(agent.accountId)));
    if (agent.provider === 'gemini') {
      assert.equal(agent.accountId, original.id); assert.equal(agent.sharedProfile, true);
      assert.equal(agent.model, 'default'); assert.equal(agent.effort, null);
      assert.equal(statSync(to).ino, statSync(from).ino);
      const models = await request(`/agents/${agent.id}/models?teamId=${team.id}`);
      assert.equal(models.status, 200); assert.deepEqual(models.body.models.map(row => row.id), ['default', 'gemini-fixture', 'fast-fixture']); continue;
    }
    assert.deepEqual(readFileSync(to), readFileSync(from)); assert.notEqual(statSync(to).ino, statSync(from).ino);
    assert.equal(statSync(to).mode & 0o777, 0o600);
    if (agent.provider === 'codex') continue;
    const models = await request(`/agents/${agent.id}/models?teamId=${team.id}`);
    assert.equal(models.status, 200);
    if (agent.provider === 'claude') assert.deepEqual(models.body.models.map(row => row.id), ['default', 'sonnet', 'haiku']);
    else assert.deepEqual(models.body.models.map(row => row.id), ['gemini-fixture', 'fast-fixture']);
    const edit = { revision: agent.revision, instructions: `ROLE_${agent.provider}`, model: agent.provider === 'claude' ? 'sonnet' : 'gemini-fixture', effort: 'high' };
    const saved = await request(`/agents/${agent.id}?teamId=${team.id}`, 'PUT', edit);
    assert.equal(saved.status, 200); assert.equal(saved.body.model, edit.model); assert.equal(saved.body.effort, 'high');

  }
  assert.ok(!JSON.stringify(team).includes('PRIVATE_SECRET'));
  await monitor.close(); await start();
  assert.equal((await request('/teams/import', 'POST', { path: team.path })).body.members.length, 3);
  agents = (await request(`/agents?teamId=${team.id}`)).body.agents;
});

test('employee agent probe is assigned-team-only, execution gated, redacted and rate limited',async()=>{
  const password='probe-fixture-password';
  const cwd=join(directory,'probe-project');mkdirSync(cwd,{recursive:true});
  const provision=async(username,allowExecution)=>{
    const created=await request('/employee-admin/accounts','POST',{username,password,assignment:[{teamId:team.id,cwd,allowExecution,roles:{}}]});assert.equal(created.status,201,JSON.stringify(created.body));
    const r=await fetch(base+'/api/employee/login',{method:'POST',headers:{Origin:base,'Content-Type':'application/json'},body:JSON.stringify({username,password})});assert.equal(r.status,200);return r.headers.getSetCookie().find(c=>c.startsWith('harbor_employee_session=')).split(';')[0];
  };
  const allowed=await provision('probe-executor',true),readonly=await provision('probe-readonly',false);
  const member=agents.find(a=>a.provider==='claude'),other=agents.find(a=>a.provider==='codex');
  const endpoint='/employee/teams/'+team.id+'/agents/'+member.id+'/probe';
  const call=async(path,token,method='POST',payload)=>{const r=await fetch(base+'/api'+path,{method,headers:{Origin:base,Cookie:token,'Content-Type':'application/json',Connection:'close'},...(payload?{body:JSON.stringify(payload)}:{})});return {status:r.status,body:await r.json()};};
  const catalog=(await call('/employee/teams',allowed,'GET')).body.find(t=>t.id===team.id);
  assert.equal(catalog.canProbe,true);assert.equal(catalog.members.find(m=>m.id===member.id).canProbe,true);
  assert.equal((await call('/employee/teams',readonly,'GET')).body.find(t=>t.id===team.id).canProbe,false);
  assert.equal((await call(endpoint,'')).status,401);
  assert.equal((await call(endpoint,readonly)).status,403);
  assert.equal((await call('/employee/teams/not-granted/agents/'+member.id+'/probe',allowed)).status,404);
  assert.equal((await call('/employee/teams/'+team.id+'/agents/not-a-member/probe',allowed)).status,404);
  assert.equal((await call('/agents/'+member.id+'/probe?teamId='+team.id,allowed)).status,401);
  assert.equal(probeJobs.length,0);
  const prior=(await request('/team-runs')).body.length;
  const pending=call(endpoint,allowed,'POST',{accountId:other.accountId,model:'forged',accessMode:'full-access',prompt:'write files'});
  await until(()=>probeJobs.length===1);
  const concurrent=await call(endpoint,allowed);assert.ok([409,429].includes(concurrent.status));
  const reply=await pending;assert.equal(reply.status,200,JSON.stringify(reply.body));assert.equal(reply.body.probe.status,'responded');assert.equal(reply.body.probe.verified,true);
  assert.equal(reply.body.probe.model,undefined);assert.equal(reply.body.probe.effort,undefined);assert.equal(reply.body.probe.connectionMode,undefined);assert.ok(!JSON.stringify(reply.body).includes('PRIVATE_SECRET'));
  const actual=(await request('/agents?teamId='+team.id)).body.agents.find(a=>a.id===member.id);
  assert.equal(probeJobs[0].members[0].accountId,actual.accountId);assert.equal(probeJobs[0].members[0].model,actual.model);assert.equal(probeJobs[0].members[0].effort,actual.effort);assert.equal(probeJobs[0].probe,true);
  assert.equal((await call(endpoint,allowed)).status,429);assert.equal(probeJobs.length,1);
  assert.equal((await request('/team-runs')).body.length,prior);
});

test('Team agent timeout defaults persist, Employee inherits trusted values and Admin can override per session',async()=>{
  const leader=agents.find(a=>a.provider==='codex'),worker=agents.find(a=>a.provider==='claude');
  assert.equal((await request('/teams/'+team.id+'/leader','PUT',{leaderId:leader.id})).status,200);
  const cwd=join(directory,'timeout-project');mkdirSync(cwd,{recursive:true});
  const path='/agents/'+worker.id+'?teamId='+team.id;
  const load=async()=>(await request('/agents?teamId='+team.id)).body.agents.find(a=>a.id===worker.id);
  const save=(row,timeoutSeconds)=>request(path,'PUT',{revision:row.revision,name:row.name,model:row.model,effort:row.effort,instructions:row.instructions,accessMode:row.accessMode,timeoutSeconds});
  const before=await load();assert.equal(before.timeoutSeconds,1800);
  const invalid=await save(before,0);assert.equal(invalid.status,400);
  const changed=await save(before,245);assert.equal(changed.status,200,JSON.stringify(changed.body));assert.equal(changed.body.timeoutSeconds,245);assert.equal((await load()).timeoutSeconds,245);
  const ids=[];
  try{
    const password='fixture-timeout-password';const created=await request('/employee-admin/accounts','POST',{username:'timeout-executor',password,assignment:[{teamId:team.id,cwd,allowExecution:true,roles:{}}]});assert.equal(created.status,201);
    const login=await fetch(base+'/api/employee/login',{method:'POST',headers:{Origin:base,'Content-Type':'application/json'},body:JSON.stringify({username:'timeout-executor',password})});const employee=login.headers.getSetCookie().find(c=>c.startsWith('harbor_employee_session=')).split(';')[0];
    const made=await fetch(base+'/api/employee/tasks',{method:'POST',headers:{Origin:base,Cookie:employee,'Content-Type':'application/json'},body:JSON.stringify({name:'Timeout default fixture',teamId:team.id,agentIds:[leader.id,worker.id],memberSettings:{[worker.id]:{timeoutSeconds:1}}})});
    const payload=await made.json();assert.equal(made.status,201,JSON.stringify(payload));ids.push(payload.id);
    const e=(await request('/team-runs/'+payload.id+'/configuration')).body;assert.equal(e.members.find(a=>a.id===worker.id).timeoutSeconds,245);assert.equal(e.members.find(a=>a.id===leader.id).timeoutSeconds,1800);
    const admin=await request('/team-runs','POST',{name:'Timeout override fixture',coordinationPrompt:'Coordinate and report.',teamId:team.id,cwd,leaderId:leader.id,agentIds:[leader.id,worker.id],memberSettings:{[worker.id]:{timeoutSeconds:321}}});assert.equal(admin.status,201,JSON.stringify(admin.body));ids.push(admin.body.session.id);
    const actual=(await request('/team-runs/'+admin.body.session.id+'/configuration')).body;assert.equal(actual.members.find(a=>a.id===worker.id).timeoutSeconds,321);assert.equal((await load()).timeoutSeconds,245);
    assert.equal((await save(await load(),246)).status,200);const preserved=(await request('/team-runs/'+payload.id+'/configuration')).body;assert.equal(preserved.members.find(a=>a.id===worker.id).timeoutSeconds,245);
  }finally{for(const id of ids)await request('/team-runs/'+id,'DELETE');assert.equal((await save(await load(),before.timeoutSeconds)).status,200);}
});

async function launch(provider, prompt = 'Complete mixed fixture', cwd = directory) {
  const leader = agents.find(row => row.provider === provider);
  // Session creation now honors the Team's configured Leader. Change the
  // fixture Team explicitly before exercising a different provider as Leader.
  const configured = await request('/teams/' + team.id + '/leader', 'PUT', { leaderId: leader.id });
  assert.equal(configured.status, 200, JSON.stringify(configured.body));
  const result = await request('/team-runs', 'POST', { name: 'Mixed run', teamId: team.id, cwd, prompt, coordinationPrompt: 'Delegate to each worker then summarize.', leaderId: leader.id, agentIds: agents.map(row => row.id) });
  assert.equal(result.status, 201, JSON.stringify(result.body));
  assert.equal(result.body.session.provider, provider);
  const assigned=(await request('/team-runs/'+result.body.session.id)).body;
  assert.equal(assigned.members.find(member=>member.id===leader.id).accessMode,'full-access');
  return result.body.session.id;
}
async function idle(id) { await until(async () => (await request(`/team-runs/${id}`)).body.status === 'idle'); return (await request(`/team-runs/${id}`)).body; }

test('Antigravity metadata reports expired original authentication while role-only edits remain available', async () => {
  const agent = agents.find(row => row.provider === 'gemini'), account = monitor.accounts.get(agent.accountId);
  const token = credential('gemini', monitor.accounts.configPath(account)), backup = token + '.fixture-backup';
  renameSync(token, backup);
  try {
    const result = await request(`/agents/${agent.id}/models?teamId=${team.id}`);
    assert.equal(result.status, 409); assert.match(result.body.error, /hồ sơ gốc/);
    const role = await request(`/agents/${agent.id}?teamId=${team.id}`, 'PUT', { revision: agent.revision, model: agent.model, effort: agent.effort, instructions: agent.instructions });
    assert.equal(role.status, 200);
  } finally { renameSync(backup, token); }
  assert.equal((await request(`/agents/${agent.id}/models?teamId=${team.id}`)).status, 200);
});

test('live team channel enforces authentication and Origin, updates real activity and stays read-only', async () => {
  const id = await launch('codex', 'LIVE_FLOW');
  const url = base.replace('http:', 'ws:') + `/team-runs/${id}`;
  async function rejected(headers, expected, target = url) {
    const ws = new WebSocket(target, { headers }); ws.on('error', () => {});
    const status = await new Promise(resolve => ws.once('unexpected-response', (_req, response) => { response.resume(); resolve(response.statusCode); ws.terminate(); }));
    assert.equal(status, expected);
  }
  await rejected({ Origin: base }, 401);
  await rejected({ Origin: 'https://foreign.test', Cookie: cookie }, 403);
  await rejected({ Origin: base, Cookie: cookie }, 404, base.replace('http:', 'ws:') + '/team-runs/tm-00000000-0000-0000-0000-000000000000');
  const snapshots = [], jobs = [];
  const ws = new WebSocket(url, { headers: { Origin: base, Cookie: cookie } });
  ws.on('message', raw => {
    assert.equal(JSON.parse(raw).type, 'team-changed');
    jobs.push(request(`/team-runs/${id}`).then(response => snapshots.push(response.body)));
  });
  await new Promise((resolve, reject) => { ws.once('open', resolve); ws.once('error', reject); });
  const completed = await idle(id); await delay(100); await Promise.all(jobs);
  assert.ok(snapshots.some(state => state.activity?.agentId && state.agentSessions.some(agent => agent.id === state.activity.agentId && agent.status === 'running')));
  assert.ok(snapshots.some(state => state.messages.some(message => message.kind === 'assignment')));
  assert.ok(snapshots.some(state => state.messages.some(message => message.kind === 'reply')));
  assert.ok(completed.agentSessions.every(agent => agent.command && agent.transport && agent.pid));
  assert.equal(completed.agentSessions.find(agent => agent.provider === 'codex').command, 'codex app-server --stdio');
  assert.ok(snapshots.some(state => (state.revision || 0) < completed.revision));
  const closed = new Promise(resolve => ws.once('close', resolve)); ws.send('{}'); assert.equal(await closed, 1008);
  for (const agent of completed.agentSessions) process.kill(agent.pid, 0);
  const second = monitor.store.login();
  const revoked = new WebSocket(url, { headers: { Origin: base, Cookie: `tm_session=${second.token}` } });
  await new Promise((resolve, reject) => { revoked.once('open', resolve); revoked.once('error', reject); });
  const revokedClose = new Promise(resolve => revoked.once('close', resolve));
  await fetch(base+'/api/logout', { method: 'POST', headers: { Origin: base, Cookie: `tm_session=${second.token}` } });
  assert.equal(await revokedClose, 4001);
  await request(`/sessions/${id}`, 'DELETE');
});

test('each CLI can coordinate a mixed team and accept follow-ups across service restarts', async () => {
  for (const provider of ['codex', 'claude', 'gemini']) {
    const id = await launch(provider);
    let state = await idle(id);
    assert.equal(state.lastStatus, 'completed', JSON.stringify(state)); assert.equal(state.result, `${provider}_TEAM_OK`);
    assert.equal(state.messages.filter(row => row.kind === 'reply').length, 2);
    const identities = state.agentSessions.map(({ id, sessionId, pid }) => ({ id, sessionId, pid }));
    assert.equal(new Set(identities.map(row => row.pid)).size, 3);
    assert.ok(identities.every(row => row.sessionId && row.pid));
    assert.equal((await request(`/accounts/${state.members[0].accountId}/logout`, 'POST', { confirmed: true })).status, 409);
    await monitor.close(); await start();
    assert.equal((await request(`/team-runs/${id}/messages`, 'POST', { prompt: 'Follow up mixed task' })).status, 202);
    await until(async () => { const state = (await request(`/team-runs/${id}`)).body; return state.status === 'idle' && state.messages.filter(row => row.kind === 'task').length === 2; });
    state = (await request(`/team-runs/${id}`)).body;
    assert.equal(state.result, `${provider}_TEAM_OK`); assert.equal(state.messages.filter(row => row.kind === 'reply').length, 4);
    assert.deepEqual(state.agentSessions.map(({ id, sessionId, pid }) => ({ id, sessionId, pid })), identities);
    const calls = readFileSync(join(directory, 'mixed-calls.jsonl'), 'utf8').trim().split('\n').map(JSON.parse).filter(call => identities.some(row => row.sessionId === call.sessionId));
    const log = await request(`/team-runs/${id}/prompt-log`);
    assert.equal(log.status, 200); assert.equal(log.body.entries.length, calls.length);
    assert.equal((await fetch(`${base}/api/team-runs/${id}/prompt-log`)).status, 401);
    assert.deepEqual(new Set(log.body.entries.map(entry => entry.provider)), new Set(['codex', 'claude', 'gemini']));
    for (const entry of log.body.entries) {
      const detail = await request(`/team-runs/${id}/prompt-log/${entry.id}`);
      assert.equal(detail.status, 200);
      assert.ok(calls.some(call => call.sessionId === entry.sessionId && call.prompt === detail.body.prompt));
      assert.equal(entry.role, entry.agentId === state.leaderId ? 'leader' : 'worker');
      const prompt=JSON.parse(detail.body.prompt);
      const transported=entry.role==='leader'&&['codex','claude'].includes(entry.provider);
      if(transported){assert.deepEqual(detail.body.payload.outputSchema,harnessSchema);assert.ok(!Object.hasOwn(prompt,'response'));}
      else {
        assert.ok(!detail.body.payload?.outputSchema);
        if(entry.role==='leader'&&prompt.team)assert.ok(prompt.response.shape);
        if(entry.role==='worker'&&prompt.agent){assert.ok(prompt.response.shape);assert.ok(!prompt.rules);assert.ok(!prompt.assignment.instruction);}
      }
      assert.ok(!state.messages.some(message => message.kind === 'raw_prompt'));
    }
    assert.equal((await request(`/team-runs/${id}/prompt-log/00000000-0000-0000-0000-000000000000`)).status, 404);
    for (const identity of identities) {
      const turns = calls.filter(call => call.sessionId === identity.sessionId);
      assert.equal(new Set(turns.map(call => call.pid)).size, 1);
      assert.equal(turns.filter(call => call.prompt.includes('ROLE DIRECTORY:')).length, 0);
      assert.ok(turns.slice(1).every(call => !call.prompt.includes('Complete mixed fixture"')));
    }
    await request(`/sessions/${id}`, 'DELETE');
  }
  const calls = readFileSync(join(directory, 'mixed-calls.jsonl'), 'utf8').trim().split('\n').map(JSON.parse);
  for (const provider of ['codex', 'claude', 'gemini']) {
    assert.ok(calls.some(row => row.provider === provider && row.leader));
    assert.ok(calls.some(row => row.provider === provider && !row.leader));
    if(provider!=='codex'){
      assert.ok(calls.some(row=>row.provider===provider&&row.leader&&row.fullAccess));
      assert.ok(calls.filter(row=>row.provider===provider&&!row.leader).every(row=>!row.fullAccess));
    }
    const member = agents.find(agent => agent.provider === provider);
    assert.ok(calls.filter(row => row.provider === provider).every(row => row.home === monitor.accounts.configPath(monitor.accounts.get(member.accountId))));
  }
});

test('idle prompt format and access upgrades keep context acknowledgements and native conversations', async () => {
  const id = await launch('codex'), before = await idle(id);
  const record = monitor.store.get('teamRuns').find(row => row.sessionId === id);
  const file = join(directory, 'team-runs', record.id, 'state.json');
  const saved = JSON.parse(readFileSync(file, 'utf8')); saved.promptFormatVersion = teamPromptFormatVersion - 1;
  writeFileSync(file, JSON.stringify(saved));
  assert.equal((await request(`/team-runs/${id}/messages`, 'POST', { prompt: 'Continue after formatting update' })).status, 202);
  await until(async () => { const value = (await request(`/team-runs/${id}`)).body; return value.status === 'idle' && value.messages.filter(row => row.kind === 'task').length === 2; });
  const after = (await request(`/team-runs/${id}`)).body;
  assert.equal(after.promptPolicyVersion, teamPromptVersion); assert.equal(after.promptFormatVersion, teamPromptFormatVersion);
  assert.deepEqual(after.agentSessions.map(row => row.sessionId), before.agentSessions.map(row => row.sessionId));
  const calls = readFileSync(join(directory, 'mixed-calls.jsonl'), 'utf8').trim().split('\n').map(JSON.parse);
  for (const identity of before.agentSessions) {
    const turns = calls.filter(call => call.sessionId === identity.sessionId);
    assert.equal(turns.filter(call => call.prompt.includes('ROLE DIRECTORY:')).length, 0);
  }
  const oldAccess = { ...JSON.parse(readFileSync(file, 'utf8')), accessPolicyVersion: teamAccessVersion - 1 };
  writeFileSync(file, JSON.stringify(oldAccess));
  const followUp = 'Continue after access update';
  assert.equal((await request(`/team-runs/${id}/prompts`, 'POST', { text: followUp, prompt: followUp })).status, 202);
  await until(async () => {
    const value = (await request(`/team-runs/${id}`)).body;
    return value.status === 'idle' && value.messages.filter(row => row.kind === 'task').length === 3;
  });
  const upgraded = (await request(`/team-runs/${id}`)).body;
  assert.equal(upgraded.accessPolicyVersion, teamAccessVersion);
  assert.notEqual(upgraded.runnerPid, after.runnerPid);
  assert.deepEqual(upgraded.agentSessions.map(row => row.sessionId), before.agentSessions.map(row => row.sessionId));
  await request(`/sessions/${after.sessionId}`, 'DELETE');
});

test('team question snapshots bracket execution and keep earlier question diffs after follow-ups', async () => {
  const cwd = join(directory, 'review-workspace'); mkdirSync(cwd);
  const git = (...args) => execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8' });
  git('init', '-q'); git('config', 'user.name', 'Fixture'); git('config', 'user.email', 'fixture@example.test');
  writeFileSync(join(cwd, '.gitignore'), 'mixed-calls.jsonl\nimage-inputs.jsonl\n'); git('add', '.'); git('commit', '-qm', 'Initial');
  const id = await launch('codex', 'QUESTION_REVIEW_ONE', cwd); await idle(id);
  let response = await request(`/session-tools/${id}/changes?mode=question`);
  assert.equal(response.status, 200, JSON.stringify(response.body)); const first = response.body;
  assert.equal(first.questions.length, 1); assert.deepEqual(first.files.map(file => file.path), ['review.txt']);
  assert.match(first.diff, /\+QUESTION_REVIEW_ONE/);
  await request(`/team-runs/${id}/messages`, 'POST', { prompt: 'QUESTION_REVIEW_TWO' });
  await until(async () => { const value = (await request(`/team-runs/${id}`)).body; return value.status === 'idle' && value.messages.filter(row => row.kind === 'task').length === 2; });
  response = await request(`/session-tools/${id}/changes?mode=question`);
  assert.equal(response.body.questions.length, 2); assert.match(response.body.diff, /-QUESTION_REVIEW_ONE/); assert.match(response.body.diff, /\+QUESTION_REVIEW_TWO/);
  const old = await request(`/session-tools/${id}/changes?mode=question&questionId=${first.questionId}`);
  assert.equal(old.body.diff, first.diff);
  await request(`/sessions/${id}`, 'DELETE');
});

test('a missing native conversation reports resume failure instead of starting a replacement', async () => {
  const id = await launch('gemini');
  const before = await idle(id), native = before.agentSessions.find(row => row.provider === 'codex');
  const member = before.members.find(row => row.id === native.id);
  const file = join(monitor.accounts.configPath(monitor.accounts.get(member.accountId)), 'fixture-sessions.json');
  const original = readFileSync(file), sessions = JSON.parse(original);
  delete sessions[native.sessionId]; writeFileSync(file, JSON.stringify(sessions));
  process.kill(native.pid, 'SIGKILL');
  await until(async () => (await request(`/team-runs/${id}`)).body.agentSessions.find(row => row.id === native.id).status === 'stopped');
  await request(`/team-runs/${id}/messages`, 'POST', { prompt: 'Resume missing native context' });
  await until(async () => { const current = (await request(`/team-runs/${id}`)).body; return current.status === 'idle' && current.messages.filter(row => row.kind === 'task').length === 2; });
  const failed = (await request(`/team-runs/${id}`)).body;
  assert.equal(failed.lastStatus, 'failed'); assert.match(failed.error, /thread\/resume/);
  assert.equal(failed.agentSessions.find(row => row.id === native.id).sessionId, native.sessionId);
  assert.ok(!JSON.parse(readFileSync(file, 'utf8'))[native.sessionId]);
  writeFileSync(file, original);
  await request(`/sessions/${id}`, 'DELETE');
});

test('stopping and reopening a team restores every native session without replaying the initial request', async () => {
  const id = await launch('gemini');
  const before = await idle(id);
  const identities = before.agentSessions;
  const callCount = () => readFileSync(join(directory, 'mixed-calls.jsonl'), 'utf8').trim().split('\n').length;
  const count = callCount();
  await request(`/sessions/${id}`, 'DELETE');
  await until(() => identities.every(row => { try { process.kill(row.pid, 0); return false; } catch { return true; } }));
  const resumed = await request(`/team-runs/${id}/resume`, 'POST', {});
  assert.equal(resumed.status, 200);
  await until(async () => (await request(`/team-runs/${id}`)).body.status === 'idle');
  assert.equal(callCount(), count);
  assert.equal((await request(`/team-runs/${id}/messages`, 'POST', { prompt: 'Continue the same native sessions' })).status, 202);
  await until(async () => { const state = (await request(`/team-runs/${id}`)).body; return state.status === 'idle' && state.messages.filter(row => row.kind === 'task').length === 2; });
  const after = (await request(`/team-runs/${id}`)).body;
  assert.equal(after.result, 'gemini_TEAM_OK');
  assert.deepEqual(after.agentSessions.map(row => row.sessionId), identities.map(row => row.sessionId));
  assert.ok(after.agentSessions.every(row => row.pid !== identities.find(old => old.id === row.id).pid));
  await request(`/sessions/${resumed.body.session.id}`, 'DELETE');
});

test('an older idle runner upgrades on follow-up and seeds its saved conversation once', async () => {
  const id = await launch('codex');
  const before = await idle(id);
  const record = monitor.store.get('teamRuns').find(row => row.sessionId === id);
  const path = join(directory, 'team-runs', record.id);
  const deliverable = join(directory, 'session-media', record.id, 'output', 'legacy-note.txt');
  writeFileSync(deliverable, 'keep the Team deliverable');
  const upload = await request('/files', 'POST', { scopeId: id, name: 'team-upload.txt', dataUrl: 'data:text/plain;base64,aGVsbG8=' });
  assert.equal(upload.status, 201);
  const removeRuntime = await request(`/sessions/${id}`, 'DELETE');
  assert.equal(removeRuntime.status, 200);
  assert.deepEqual(removeRuntime.body.imageScopeIds, []);
  assert.equal(readFileSync(upload.body.path, 'utf8'), 'hello');
  assert.equal(readFileSync(deliverable, 'utf8'), 'keep the Team deliverable');
  await until(() => before.agentSessions.every(row => { try { process.kill(row.pid, 0); return false; } catch { return true; } }));
  const stopped = JSON.parse(readFileSync(join(path, 'state.json'), 'utf8'));
  assert.equal(stopped.status, 'stopped');
  assert.equal(stopped.runnerPid, before.runnerPid);
  assert.ok(stopped.agentSessions.every(agent => !agent.pid));
  const legacyState = { status: 'idle', lastStatus: 'completed', messages: before.messages, result: before.result, error: null };
  writeFileSync(join(path, 'state.json'), JSON.stringify(legacyState));
  rmSync(join(path, 'agent-sessions.json'));
  const legacyReady = join(path, 'legacy-fixture-ready');
  const legacy = monitor.terminals.create({ name: 'Legacy idle runner', provider: 'codex', accountId: record.accountIds[0], cwd: directory }, 'team', { command: process.execPath, args: ['-e', "require('fs').writeFileSync(process.argv[1],String(process.pid));setInterval(()=>{},1000)", legacyReady] });
  await until(() => existsSync(legacyReady));
  monitor.store.set('teamRuns', monitor.store.get('teamRuns').map(row => row.sessionId === id ? { ...row, terminalId: legacy.id } : row));
  const restart = monitor.terminals.restart, restarted = [];
  monitor.terminals.restart = (target, launch) => { restarted.push(target); return restart(target, launch); };
  try {
    assert.equal((await request(`/team-runs/${id}/messages`, 'POST', { prompt: 'Upgrade and continue legacy history' })).status, 202);
  } finally { monitor.terminals.restart = restart; }
  assert.deepEqual(restarted, [legacy.id], 'one follow-up must replace the old runner exactly once');
  let upgradeState;
  await until(async () => {
    upgradeState = (await request(`/team-runs/${id}`)).body;
    return upgradeState.status === 'idle' && upgradeState.messages.filter(row => row.kind === 'task').length === 2 && upgradeState.agentSessions?.every(row => row.sessionId);
  }).catch(error => { throw new Error(`Legacy upgrade did not finish: ${JSON.stringify({ status: upgradeState?.status, lastStatus: upgradeState?.lastStatus, error: upgradeState?.error, messages: upgradeState?.messages?.map(row => row.kind), agents: upgradeState?.agentSessions?.map(row => row.status) })}`, { cause: error }); });
  const after = (await request(`/team-runs/${id}`)).body;
  assert.equal(after.result, 'codex_TEAM_OK');
  assert.deepEqual(after.messages.slice(0, before.messages.length), before.messages);
  const pid = monitor.terminals.list().find(row => row.id === legacy.id).pid;
  assert.equal((await request(`/team-runs/${id}/resume`, 'POST', {})).body.session.id, legacy.id);
  assert.equal(monitor.terminals.list().find(row => row.id === legacy.id).pid, pid);
  assert.equal(readFileSync(deliverable, 'utf8'), 'keep the Team deliverable');
  assert.equal((await request(`/team-runs/${id}`, 'DELETE')).status, 200);
  assert.equal(existsSync(deliverable), false);
  assert.equal(existsSync(upload.body.path), false);
});

test('a crashed native process reconnects to the same session ID for each provider', async () => {
  const id = await launch('claude');
  let state = await idle(id);
  for (const provider of ['codex', 'claude', 'gemini']) {
    const before = state.agentSessions.find(row => row.provider === provider);
    process.kill(before.pid, 'SIGKILL');
    await until(async () => (await request(`/team-runs/${id}`)).body.agentSessions.find(row => row.provider === provider).status === 'stopped');
    assert.equal((await request(`/team-runs/${id}/messages`, 'POST', { prompt: `Continue after ${provider} reconnect` })).status, 202);
    await until(async () => { const current = (await request(`/team-runs/${id}`)).body; return current.status === 'idle' && current.messages.filter(row => row.kind === 'task').length === state.messages.filter(row => row.kind === 'task').length + 1; });
    state = (await request(`/team-runs/${id}`)).body;
    assert.equal(state.result, 'claude_TEAM_OK');
    const after = state.agentSessions.find(row => row.provider === provider);
    assert.equal(after.sessionId, before.sessionId); assert.notEqual(after.pid, before.pid);
  }
  await request(`/sessions/${id}`, 'DELETE');
});

test('native CLI failures keep a safe transcript and allow retry in the same conversation', async () => {
  const id = await launch('gemini', 'FAIL_CLAUDE');
  const failed = await idle(id);
  assert.equal(failed.lastStatus, 'failed'); assert.match(failed.error, /Claude: lượt xử lý thất bại\./);
  assert.match(failed.error, /refresh_token=\[REDACTED\]/);
  assert.ok(!JSON.stringify(failed).includes('PRIVATE_SECRET'));
  assert.equal((await request(`/team-runs/${id}/messages`, 'POST', { prompt: 'Retry with corrected settings' })).status, 202);
  await until(async () => { const state = (await request(`/team-runs/${id}`)).body; return state.status === 'idle' && state.messages.filter(row => row.kind === 'task').length === 2; });
  assert.equal((await request(`/team-runs/${id}`)).body.result, 'gemini_TEAM_OK');
  await request(`/sessions/${id}`, 'DELETE');
});

test('stopping a mixed team terminates its native worker process', async () => {
  const id = await launch('codex', 'HOLD_WORKER');
  await until(() => existsSync(join(directory, 'mixed-held-pid')));
  const pid = Number(readFileSync(join(directory, 'mixed-held-pid'), 'utf8'));
  assert.equal((await request(`/sessions/${id}`, 'DELETE')).status, 200);
  await until(() => { try { process.kill(pid, 0); return false; } catch { return true; } });
  assert.equal((await request(`/team-runs/${id}`)).body.status, 'stopped');
});

test('team image paste reaches all three native providers and generated Codex images remain viewable', async () => {
  const id = await launch('claude'); await idle(id);
  const uploaded = await request('/images', 'POST', { scopeId: id, name: 'pasted.png', dataUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/WZkAAAAASUVORK5CYII=' });
  assert.equal(uploaded.status, 201);
  assert.equal((await request('/team-runs/' + id + '/messages', 'POST', { prompt: 'IMAGE_INPUT ![Ảnh](' + uploaded.body.source + ')' })).status, 202);
  await until(async () => { const run = (await request('/team-runs/' + id)).body; return run.status === 'idle' && run.messages.filter(message => message.kind === 'task').length === 2; });
  const calls = readFileSync(join(directory, 'image-inputs.jsonl'), 'utf8').trim().split('\n').map(line => JSON.parse(line));
  assert.ok(calls.some(call => call.provider === 'codex' && call.blocks.some(block => block.type === 'localImage' && block.path === uploaded.body.path)));
  assert.ok(calls.some(call => call.provider === 'claude' && call.blocks.some(block => block.type === 'image' && block.source.media_type === 'image/png')));
  assert.ok(calls.some(call => call.provider === 'gemini' && call.blocks.some(block => block.type === 'image' && block.mimeType === 'image/png')));
  const run = (await request('/team-runs/' + id)).body;
  assert.ok(run.messages.some(message => message.kind === 'reply' && message.text.includes('![Ảnh AI tạo](harbor-image:')));
  const listed = await request('/images?scopeId=' + id); assert.equal(listed.status, 200);
  assert.ok(listed.body.images.some(image => image.name === 'Ảnh AI tạo'));
  const image = listed.body.images.find(image => image.name === 'Ảnh AI tạo');
  assert.match((await request('/images/read?scopeId=' + id + '&source=' + encodeURIComponent(image.source))).body.dataUrl, /^data:image\/png;base64,/);
  await request('/sessions/' + id, 'DELETE');
});


test('native workers consult each provider leader and resume the same task before acceptance', async () => {
  for (const provider of ['codex', 'claude', 'gemini']) {
    const id = await launch(provider, 'CONSULT_RISKY'), run = await idle(id);
    assert.equal(run.lastStatus, 'completed');
    assert.equal(run.messages.filter(message => message.kind === 'consultation_request').length, 2);
    const tasks = run.harness.requests.find(item => item.id === run.harness.currentRequestId).tasks;
    assert.equal(tasks.length, 2);
    for (const task of tasks) {
      assert.deepEqual(task.attempts.map(attempt => attempt.status), ['blocked', 'reported']);
      assert.equal(task.status, 'accepted');
    }
    const records = JSON.parse(readFileSync(join(directory, 'team-runs', run.id, 'agent-sessions.json'), 'utf8'));
    for (const record of Object.values(records)) assert.equal(record.promptState.version, teamPromptVersion);
  }
});

test('employee workspace executes a real team runner with isolated account/task visibility and safe outputs', async () => {
  const adminCookie = cookie;
  monitor.store.set('admin',{username:'fixture-admin'});
  const leader = agents.find(a=>a.provider==='codex');
  assert.equal((await request('/teams/'+team.id+'/leader','PUT',{leaderId:leader.id})).status,200);
  const cwd=join(directory,'employee-project');mkdirSync(cwd,{recursive:true});
  const employeePassword='fixture-password-123456';
  const provision=async username => {
    const p=await request('/employee-admin/accounts','POST',{username,password:employeePassword,assignment:[{teamId:team.id,cwd,allowExecution:true,roles:{[leader.id]:'# Leader\nNghiệm thu kết quả'}}]});
    assert.equal(p.status,201,JSON.stringify(p.body));return p.body.id;
  };
  const employeeId=await provision('employee-fixture'),otherId=await provision('employee-other');
  const call=async(path,method='GET',body,token='')=>{
    const r=await fetch(base+'/api'+path,{method,headers:{Origin:base,Cookie:token,'Content-Type':'application/json',Connection:'close'},...(body===undefined?{}:{body:JSON.stringify(body)})});
    return {r,body:await r.json()};
  };
  const login=async username=>{const {r}=await call('/employee/login','POST',{username,password:employeePassword});assert.equal(r.status,200);return r.headers.getSetCookie().find(c=>c.startsWith('harbor_employee_session=')).split(';')[0]};
  assert.equal((await call('/employee/teams')).r.status,401);
  const employee=await login('employee-fixture'),other=await login('employee-other');
  const adminView=await call('/employee/auth','GET',undefined,adminCookie);assert.equal(adminView.body.adminView,true);assert.equal(adminView.body.username,'fixture-admin');const adminCatalog=(await call('/employee/teams','GET',undefined,adminCookie)).body;
  assert.equal(adminCatalog[0].canCreate,true);assert.ok(adminCatalog[0].workspaces.length);assert.ok(adminCatalog[0].workspaces.every(w=>!('cwd'in w)));
  const currentLeader=(await request('/agents?teamId='+team.id)).body.agents.find(a=>a.id===leader.id);
  const defaults={maxConcurrent:4,model:currentLeader.model,effort:currentLeader.effort};
  const savedDefaults=await request('/agents/'+leader.id+'?teamId='+team.id,'PUT',{revision:currentLeader.revision,name:currentLeader.name,model:currentLeader.model,effort:currentLeader.effort,instructions:currentLeader.instructions,accessMode:currentLeader.accessMode,leaderSubagentSettings:defaults});
  assert.equal(savedDefaults.status,200,JSON.stringify(savedDefaults.body));assert.deepEqual(savedDefaults.body.leaderSubagentSettings,defaults);
  assert.equal(savedDefaults.body.leaderSubagentsEnabled,undefined);
  const employeeCatalog=(await call('/employee/teams','GET',undefined,employee)).body[0];
  assert.deepEqual(employeeCatalog.leaderSupport,{enabled:false,maxConcurrent:4});assert.ok(employeeCatalog.workspace.id);
  assert.ok(!JSON.stringify(employeeCatalog).includes('leaderSubagentSettings'));assert.ok(!JSON.stringify(employeeCatalog).includes(cwd));
  // The client cannot grant itself privileges. Only the Team's configured
  // member mode and authenticated global server policy can do so.
  const worker=agents.find(a=>a.provider==='claude');
  const workerBefore=(await request('/agents?teamId='+team.id)).body.agents.find(a=>a.id===worker.id);
  const workerUrl='/agents/'+worker.id+'?teamId='+team.id;
  const patchWorker=(agent,mode)=>({revision:agent.revision,name:agent.name,model:agent.model,effort:agent.effort,instructions:agent.instructions,accessMode:mode});
  const workerFull=await request(workerUrl,'PUT',patchWorker(workerBefore,'full-access'));
  assert.equal(workerFull.status,200,JSON.stringify(workerFull.body));
  const sudoEnabled=await request('/server-access','PUT',{enabled:true,sudoPassword:'employee-sudo-fixture'});
  assert.equal(sudoEnabled.status,200,JSON.stringify(sudoEnabled.body));
  const secureData={teamId:team.id,name:'Inherited sudo task',workspaceId:employeeCatalog.workspace.id,agentIds:[leader.id,worker.id],fullServerAccess:false,memberSettings:{[worker.id]:{accessMode:'default'}}};
  try {
    const inherited=await call('/employee/tasks','POST',secureData,employee);
    assert.equal(inherited.r.status,201,JSON.stringify(inherited.body));
    const inheritedId=inherited.body.id;
    const run=(await request('/team-runs/'+inheritedId)).body;
    assert.equal(run.fullServerAccess,true);assert.equal(run.employeeTeamPolicy,true);
    assert.equal(run.members.find(a=>a.id===worker.id).accessMode,'full-access');
    const config=(await request('/team-runs/'+inheritedId+'/configuration')).body;
    assert.equal(config.sudoAuthorized,true);assert.ok(employeeSudoGrants.length);
    assert.equal((await call('/employee/tasks/'+inheritedId,'GET',undefined,other)).r.status,404);
    assert.equal((await request('/server-access','PUT',{enabled:false})).status,200);
    assert.equal((await request('/team-runs/'+inheritedId)).body.fullServerAccess,false);
    assert.ok(employeeSudoGrants.every(g=>g.closed));
    assert.equal((await call('/employee/tasks/'+inheritedId,'DELETE',{confirmName:'Inherited sudo task'},employee)).r.status,200);
  } finally {
    await request('/server-access','PUT',{enabled:false});
    const latest=(await request('/agents?teamId='+team.id)).body.agents.find(a=>a.id===worker.id);
    assert.equal((await request(workerUrl,'PUT',patchWorker(latest,workerBefore.accessMode))).status,200);
  }
  const blankData={name:'Blank employee task',teamId:team.id,workspaceId:employeeCatalog.workspace.id,agentIds:[leader.id],leaderSupport:{enabled:true,maxConcurrent:2}};
  for (const bad of [{agentIds:[agents.find(a=>a.id!==leader.id).id]},{agentIds:[leader.id,'forged']},{workspaceId:'forged'},{leaderSupport:{enabled:true,maxConcurrent:2,model:'forged'}},{leaderSupport:{enabled:true,maxConcurrent:11}}]){
    assert.equal((await call('/employee/tasks','POST',{...blankData,...bad},employee)).r.status,400);
  }
  const blank=await call('/employee/tasks','POST',{...blankData,fullServerAccess:true,memberSettings:{[leader.id]:{accessMode:'full-access'}}},employee);
  assert.equal(blank.r.status,201,JSON.stringify(blank.body));const blankId=blank.body.id;
  const empty=(await request('/team-runs/'+blankId)).body;
  assert.equal(empty.status,'idle');assert.equal(empty.employeeRestricted,true);assert.equal(empty.employeeTeamPolicy,true);assert.equal(empty.fullServerAccess,false);
  assert.equal(empty.firstQuestion,null);assert.equal(empty.members.length,1);assert.equal(empty.members[0].id,leader.id);assert.equal(empty.members[0].accessMode,currentLeader.accessMode);
  assert.equal(empty.leaderSubagentsEnabled,true);assert.deepEqual(empty.leaderSubagentSettings,{...defaults,maxConcurrent:2});
  const blankView=(await call('/employee/tasks/'+blankId,'GET',undefined,employee)).body;
  assert.equal(blankView.awaitingFirstRequest,true);assert.equal(blankView.question,'');assert.equal(blankView.messages.length,0);assert.equal(blankView.canSend,true);
  assert.ok(!existsSync(join(cwd,'mixed-calls.jsonl')),'no provider turn before first input');
  const off=await call('/employee/tasks','POST',{...blankData,name:'Helpers off task',leaderSupport:{enabled:false,maxConcurrent:2}},employee);
  assert.equal(off.r.status,201);const offId=off.body.id;
  const helperPatch={name:savedDefaults.body.name,model:savedDefaults.body.model,effort:savedDefaults.body.effort,instructions:savedDefaults.body.instructions,accessMode:savedDefaults.body.accessMode,leaderSubagentSettings:{maxConcurrent:6,model:null,effort:null}};
  const agentEndpoint='/agents/'+leader.id+'?teamId='+team.id;
  const future=await request(agentEndpoint,'PUT',{...helperPatch,revision:savedDefaults.body.revision,leaderSubagentApply:'future'});
  assert.equal(future.status,200,JSON.stringify(future.body));assert.equal(future.body.leaderSubagentApplyResult,undefined);
  assert.equal((await request('/team-runs/'+blankId+'/configuration')).body.leaderSubagentSettings.maxConcurrent,2);
  const all=await request(agentEndpoint,'PUT',{...helperPatch,revision:future.body.revision,leaderSubagentApply:'active'});
  assert.equal(all.status,200,JSON.stringify(all.body));assert.ok(all.body.leaderSubagentApplyResult.applied>=1,JSON.stringify(all.body.leaderSubagentApplyResult));
  assert.ok(all.body.leaderSubagentApplyResult.disabled>=1);
  const applied=(await request('/team-runs/'+blankId+'/configuration')).body;
  assert.deepEqual(applied.leaderSubagentSettings,helperPatch.leaderSubagentSettings);assert.equal(applied.leaderSubagentsEnabled,true);
  const unchanged=(await request('/team-runs/'+offId+'/configuration')).body;
  assert.equal(unchanged.leaderSubagentsEnabled,false);assert.equal(unchanged.leaderSubagentSettings.maxConcurrent,2);
  assert.equal((await call('/employee/tasks/'+offId,'DELETE',{confirmName:'Helpers off task'},employee)).r.status,200);
  assert.ok(!existsSync(join(cwd,'mixed-calls.jsonl')),'applying helper settings must not call a model or start a task');

  const firstSend=await call('/employee/tasks/'+blankId+'/messages','POST',{prompt:'Blank first input'},employee);
  assert.equal(firstSend.r.status,202,JSON.stringify(firstSend.body));
  await until(async()=>{const d=(await call('/employee/tasks/'+blankId+'/live','GET',undefined,employee)).body;return d.status==='idle'&&d.queueCount===0&&d.queueActiveId===null&&d.question==='Blank first input';});
  const blankDone=(await request('/team-runs/'+blankId)).body;assert.equal(blankDone.result,'codex_DIRECT_OK',JSON.stringify({status:blankDone.status,lastStatus:blankDone.lastStatus,error:blankDone.error,harness:blankDone.harness}));assert.equal(blankDone.harness.requests.length,1);
  assert.equal((await call('/employee/tasks/'+blankId,'DELETE',{confirmName:'Blank employee task'},employee)).r.status,200);

  const adminWorkspace=adminCatalog[0].workspaces[0].id;
  const adminMade=await call('/employee/tasks','POST',{name:'Admin switched task',teamId:team.id,prompt:'Admin switched fixture',workspaceId:adminWorkspace},adminCookie);
  assert.equal(adminMade.r.status,201,JSON.stringify(adminMade.body));const adminTask=adminMade.body.id;await idle(adminTask);
  const adminDetail=await call('/employee/tasks/'+adminTask,'GET',undefined,adminCookie);assert.equal(adminDetail.body.canSend,true);assert.ok(adminDetail.body.messages.some(m=>m.text.includes('Admin switched fixture')));assert.match(adminDetail.body.adminResult,/TEAM_OK/);
  assert.equal((await call('/employee/tasks/'+adminTask,'GET',undefined,employee)).r.status,404);
  assert.equal((await call('/employee/tasks/'+adminTask+'/messages','POST',{prompt:'Forbidden'},employee)).r.status,404);
  const adminSend=await call('/employee/tasks/'+adminTask+'/messages','POST',{prompt:'Admin next real fixture'},adminCookie);assert.equal(adminSend.r.status,202,JSON.stringify(adminSend.body));await until(async()=>{const d=(await call('/employee/tasks/'+adminTask+'/live','GET',undefined,adminCookie)).body;return d.status==='idle'&&d.queueCount===0&&d.queueActiveId===null&&d.question.includes('Admin next real fixture');});
  const directAdmin=await request('/team-runs/'+adminTask+'/prompts','POST',{text:'EMPLOYEE_QUEUE_FLOW',prompt:'EMPLOYEE_QUEUE_FLOW',attachments:[]});assert.equal(directAdmin.status,202,JSON.stringify(directAdmin.body));assert.equal(directAdmin.body.active?.directDispatch,true);assert.equal(directAdmin.body.items.length,0);await until(async()=>{const d=(await call('/employee/tasks/'+adminTask+'/live','GET',undefined,adminCookie)).body;return d.status==='idle'&&d.queueCount===0&&d.queueActiveId===null&&d.question==='EMPLOYEE_QUEUE_FLOW';});
  const adminHistory=(await call('/employee/tasks/'+adminTask,'GET',undefined,adminCookie)).body;assert.ok(adminHistory.history.some(x=>x.question.includes('Admin switched fixture')&&x.requestStatus==='completed'&&x.adminResultParts.some(p=>p.text?.includes('TEAM_OK'))),JSON.stringify(adminHistory.history.map(x=>({question:x.question,status:x.requestStatus,parts:x.adminResultParts}))));assert.equal(adminHistory.question,'EMPLOYEE_QUEUE_FLOW');assert.ok(adminHistory.history.some(x=>x.question==='Admin next real fixture'));
  // Switching views must never bypass Admin's server-side sudo requirement.
  const originalRuns=monitor.store.get('teamRuns');
  monitor.store.set('teamRuns',originalRuns.map(r=>r.sessionId===adminTask?{...r,fullServerAccess:true,employeeTeamPolicy:false}:r));
  try{
    const blocked=await call('/employee/tasks/'+adminTask+'/messages','POST',{prompt:'Must not execute without grant'},adminCookie);
    assert.equal(blocked.r.status,409);assert.equal(blocked.body.code,'SUDO_POLICY_RESTRICTED');
  }finally{monitor.store.set('teamRuns',originalRuns);}


  const catalog=await call('/employee/teams','GET',undefined,employee);
  assert.equal(catalog.r.status,200);assert.equal(catalog.body.length,1);assert.equal(catalog.body[0].members.length,3);assert.ok(catalog.body[0].canCreate);assert.equal(catalog.body[0].workspaces,undefined);
  assert.ok(!JSON.stringify(catalog.body).includes('PRIVATE_SECRET'));assert.ok(!JSON.stringify(catalog.body).includes(cwd));
  for(const path of ['/teams','/agents','/team-runs','/employee-admin/accounts','/terminals'])assert.equal((await call(path,'GET',undefined,employee)).r.status,401,path);
  const made=await call('/employee/tasks','POST',{name:'Employee work',teamId:team.id,prompt:'Complete employee fixture',cwd:'/etc',fullServerAccess:true,leaderSubagentsEnabled:true},employee);
  assert.equal(made.r.status,201,JSON.stringify(made.body));
  const id=made.body.id;assert.equal((await call('/employee/tasks/'+id,'GET',undefined,other)).r.status,404);assert.deepEqual((await call('/employee/tasks','GET',undefined,other)).body,[]);
  const state=await idle(id);assert.equal(state.employeeRestricted,true);assert.equal(state.cwd,realpathSync(cwd));assert.equal(state.fullServerAccess,false);const configured=(await request('/agents?teamId='+team.id)).body.agents;assert.ok(state.members.every(m=>m.accessMode===configured.find(a=>a.id===m.id).accessMode));
  const output=join(directory,'session-media',state.id,'output');mkdirSync(output,{recursive:true});
  writeFileSync(join(output,'preview.html'),'<h1>Employee web preview</h1><script>fetch("/api/teams")</script>');writeFileSync(join(output,'private.txt'),'PRIVATE_SECRET');
  const got=await call('/employee/tasks/'+id,'GET',undefined,employee);assert.equal(got.r.status,200);assert.equal(got.body.result.verified,true,JSON.stringify(got.body));assert.equal(got.body.requestStatus,'completed');assert.ok(got.body.accepted>0);assert.equal(got.body.files.length,1);assert.equal(got.body.files[0].format,'web');
  const json=JSON.stringify(got.body);for(const secret of [cwd,'PRIVATE_SECRET','firstQuestion','coordinationPrompt','accountId','output:','private.txt','TEAM_OK'])assert.ok(!json.includes(secret),secret);
  const web=await fetch(base+'/api/employee/tasks/'+id+'/files/'+got.body.files[0].id+'/web',{headers:{Cookie:employee,Origin:base}});assert.equal(web.status,200);assert.match(web.headers.get('content-security-policy'),/^sandbox;/);assert.match(await web.text(),/Employee web preview/);
  const followup=await call('/employee/tasks/'+id+'/messages','POST',{prompt:'EMPLOYEE_QUEUE_FLOW'},employee);assert.equal(followup.r.status,202,JSON.stringify(followup.body));
  const directEmployee=monitor.store.get('prompt-queue:team:'+state.id);assert.equal(directEmployee.active?.directDispatch,true);assert.equal(directEmployee.items.length,0);
  await until(async()=>{const live=await call('/employee/tasks/'+id+'/live','GET',undefined,employee);return live.body.status==='running'&&live.body.canSend===true&&live.body.queueSupported===true;});
  const staged=await call('/employee/tasks/'+id+'/attachments','POST',{name:'test.txt',size:7},employee);assert.equal(staged.r.status,201,JSON.stringify(staged.body));
  const uploadId=staged.body.id;
  const forbidden=await fetch(base+'/api/employee/tasks/'+id+'/attachments/'+uploadId+'?offset=0&last=1',{method:'PUT',headers:{Cookie:other,Origin:base,'Content-Type':'application/octet-stream'},body:Buffer.from('fixture')});assert.equal(forbidden.status,404);
  const uploaded=await fetch(base+'/api/employee/tasks/'+id+'/attachments/'+uploadId+'?offset=0&last=1',{method:'PUT',headers:{Cookie:employee,Origin:base,'Content-Type':'application/octet-stream'},body:Buffer.from('fixture')});assert.equal(uploaded.status,200,await uploaded.text());
  const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/WZkAAAAASUVORK5CYII=','base64');
  const stagedImage=await call('/employee/tasks/'+id+'/attachments','POST',{name:'pasted.png',size:png.length},employee);assert.equal(stagedImage.r.status,201);
  const imageUpload=await fetch(base+'/api/employee/tasks/'+id+'/attachments/'+stagedImage.body.id+'?offset=0&last=1',{method:'PUT',headers:{Cookie:employee,Origin:base,'Content-Type':'application/octet-stream'},body:png});assert.equal(imageUpload.status,200);
  const queued=await call('/employee/tasks/'+id+'/messages','POST',{prompt:'Second employee fixture',attachmentIds:[uploadId,stagedImage.body.id]},employee);assert.equal(queued.r.status,202,JSON.stringify(queued.body));
  const busyEmployee=monitor.store.get('prompt-queue:team:'+state.id);assert.ok(busyEmployee.items.some(x=>x.text==='Second employee fixture'));
  assert.equal((await call('/employee/tasks/'+id+'/messages','POST',{prompt:'/status'},employee)).r.status,400);
  const live=await call('/employee/tasks/'+id+'/live','GET',undefined,employee);assert.equal(live.r.status,200);assert.ok(!JSON.stringify(live.body).includes(cwd));assert.ok(!JSON.stringify(live.body).includes('harbor-file:'));assert.equal((await call('/employee/tasks/'+id+'/live','GET',undefined,other)).r.status,404);
  await until(async()=>{const state=(await call('/employee/tasks/'+id+'/live','GET',undefined,employee)).body;return state.status==='idle'&&state.queueCount===0&&state.queueActiveId===null;});
  const q=monitor.store.get('prompt-queue:team:'+state.id);assert.equal(q.last.text,'Second employee fixture');assert.equal(q.last.attachments.length,2);assert.equal(readFileSync(q.last.attachments[0].path,'utf8'),'fixture');assert.deepEqual(readFileSync(q.last.attachments[1].path),png);
  const history=(await call('/employee/tasks/'+id,'GET',undefined,employee)).body;assert.ok(history.history.some(h=>h.question==='Complete employee fixture'));assert.ok(history.history.some(h=>h.question==='EMPLOYEE_QUEUE_FLOW'));assert.match(history.question,/Second employee fixture/);assert.ok(history.history.every(h=>h.requestStatus==='completed'&&h.adminResultParts.length===0));assert.ok(!JSON.stringify(history).includes(cwd));
  assert.ok(history.history.every(h=>h.questionAt&&h.resultAt));assert.ok(history.questionAt&&history.resultAt);
  assert.equal(history.question,'Second employee fixture');
  assert.equal(history.questionImages.length,1);assert.equal(history.questionImages[0].name,'pasted.png');
  const galleryImage=history.files.find(f=>f.name==='pasted.png');
  const galleryText=history.files.find(f=>f.name==='test.txt');
  assert.equal(galleryImage?.origin,'user');assert.equal(galleryText?.origin,'user');assert.equal(galleryText?.format,'download');
  assert.ok(history.previewFiles.every(f=>f.fileId!==galleryImage.id),'user input must not become an AI result');
  const textDownload=await call('/employee/tasks/'+id+'/files/'+galleryText.id+'/chunk?offset=0','GET',undefined,employee);
  assert.equal(textDownload.r.status,200);assert.equal(Buffer.from(textDownload.body.data,'base64').toString(),'fixture');
  assert.equal((await call('/employee/tasks/'+id+'/files/'+galleryText.id+'/chunk?offset=0','GET',undefined,other)).r.status,404);
  const galleryStream=await fetch(base+'/api/employee/tasks/'+id+'/files/'+galleryImage.id+'/stream',{headers:{Cookie:employee,Origin:base}});
  assert.equal(galleryStream.status,200);assert.deepEqual(Buffer.from(await galleryStream.arrayBuffer()),png);
  const imageRoute=base+'/api/employee/tasks/'+id+'/questions/'+history.requestId+'/images/'+history.questionImages[0].id;
  const imageResponse=await fetch(imageRoute+'/stream',{headers:{Cookie:employee,Origin:base}});
  assert.equal(imageResponse.status,200);assert.match(imageResponse.headers.get('content-type'),/^image\/png/);assert.deepEqual(Buffer.from(await imageResponse.arrayBuffer()),png);
  const preview=await fetch(imageRoute+'/thumbnail',{headers:{Cookie:employee,Origin:base}});
  assert.ok([200,204].includes(preview.status));if(preview.status===200)assert.match(preview.headers.get('content-type'),/^image\/jpeg/);
  assert.equal((await fetch(imageRoute+'/stream',{headers:{Cookie:other,Origin:base}})).status,404);
  assert.equal((await fetch(imageRoute.replace(history.requestId,history.history[0].requestId)+'/stream',{headers:{Cookie:employee,Origin:base}})).status,404);
  const adminImages=(await call('/employee/tasks/'+id,'GET',undefined,adminCookie)).body;
  assert.deepEqual(adminImages.questionImages,history.questionImages);assert.equal(adminImages.files.find(f=>f.name==='pasted.png')?.id,galleryImage.id);

  const replyTarget=history.history[0].requestId;
  const invalidReply=await call('/employee/tasks/'+id+'/messages','POST',{prompt:'Bad reply',reply:{requestId:'invalid-request',author:'user'}},employee);assert.equal(invalidReply.r.status,404);
  const replied=await call('/employee/tasks/'+id+'/messages','POST',{prompt:'Reply fixture',reply:{requestId:replyTarget,author:'user'}},employee);assert.equal(replied.r.status,202,JSON.stringify(replied.body));
  await until(async()=>{const d=(await call('/employee/tasks/'+id+'/live','GET',undefined,employee)).body;return d.status==='idle'&&d.queueCount===0&&d.queueActiveId===null&&d.question==='Reply fixture';});
  const repliedHistory=(await call('/employee/tasks/'+id,'GET',undefined,employee)).body;assert.equal(repliedHistory.question,'Reply fixture');assert.equal(repliedHistory.questionImages.length,0);assert.deepEqual(repliedHistory.history.find(h=>h.requestId===history.requestId).questionImages,history.questionImages);assert.equal(repliedHistory.questionReply.author,'user');assert.match(repliedHistory.questionReply.excerpt,/Complete employee fixture/);assert.ok(!JSON.stringify(repliedHistory).includes(cwd));
  // Actual employee lifecycle and host picker share the Admin runtime, but remain owner-scoped.
  writeFileSync(join(cwd,'attachment.txt'),'host attachment fixture');
  const listing=await call('/employee/tasks/'+id+'/attachment-browser','GET',undefined,employee);
  assert.equal(listing.r.status,200,JSON.stringify(listing.body));assert.ok(listing.body.items.some(x=>x.name==='attachment.txt'));assert.ok(!JSON.stringify(listing.body).includes(cwd));
  assert.equal((await call('/employee/tasks/'+id+'/attachment-browser?path='+encodeURIComponent('/etc'),'GET',undefined,employee)).r.status,403);
  assert.equal((await call('/employee/tasks/'+id+'/attachment-browser','GET',undefined,other)).r.status,404);
  const hostUpload=await call('/employee/tasks/'+id+'/attachments/host','POST',{path:'attachment.txt',folder:false},employee);
  assert.equal(hostUpload.r.status,201,JSON.stringify(hostUpload.body));
  const assetReplied=await call('/employee/tasks/'+id+'/messages','POST',{prompt:'Reply to authorized output',assetReplyIds:[got.body.files[0].id],attachmentIds:[hostUpload.body.id]},employee);
  // Existing result media revision may have changed in a later turn; if so the stale ID is safely rejected.
  if(assetReplied.r.status===404) {
    const current=(await call('/employee/tasks/'+id,'GET',undefined,employee)).body;
    const reply=await call('/employee/tasks/'+id+'/messages','POST',{prompt:'Reply to authorized output',assetReplyIds:[current.files[0].id],attachmentIds:[hostUpload.body.id]},employee);
    assert.equal(reply.r.status,202,JSON.stringify(reply.body));
  }else assert.equal(assetReplied.r.status,202,JSON.stringify(assetReplied.body));
  await until(async()=>{const d=(await call('/employee/tasks/'+id+'/live','GET',undefined,employee)).body;return d.status==='idle'&&d.queueCount===0&&d.queueActiveId===null;});
  // An opaque reference is not a grant: an employee must not be able to
  // render an admin-only attachment by typing its known ID into a new prompt.
  const adminUpload=randomUUID();
  assert.equal((await request('/attachments/stage','POST',{id:adminUpload,device:'client',kind:'file',name:'admin-private.png',offset:0,size:png.length,last:true,data:png.toString('base64')})).status,201);
  const committed=await request('/attachments/commit','POST',{scopeId:id,ids:[adminUpload]});
  assert.equal(committed.status,201,JSON.stringify(committed.body));
  const privateSource=committed.body.items[0].source;
  const adminPrivatePrompt='Internal unreleased pricing 900';
  const adminPrivateSend=await request('/team-runs/'+id+'/prompts','POST',{text:adminPrivatePrompt,prompt:adminPrivatePrompt,attachments:[]});
  assert.equal(adminPrivateSend.status,202,JSON.stringify(adminPrivateSend.body));
  await until(async()=>{const d=(await call('/employee/tasks/'+id+'/live','GET',undefined,adminCookie)).body;return d.status==='idle'&&d.queueCount===0&&d.queueActiveId===null&&d.question===adminPrivatePrompt;});
  const forgedSend=await call('/employee/tasks/'+id+'/messages','POST',{prompt:'[private]('+privateSource+')'},employee);
  assert.equal(forgedSend.r.status,202,JSON.stringify(forgedSend.body));
  await until(async()=>{const d=(await call('/employee/tasks/'+id+'/live','GET',undefined,employee)).body;return d.status==='idle'&&d.queueCount===0&&d.queueActiveId===null;});
  const forgedAdminView=(await call('/employee/tasks/'+id,'GET',undefined,adminCookie)).body;
  assert.equal(forgedAdminView.questionImages.length,1);
  const deniedEmployeeView=(await call('/employee/tasks/'+id,'GET',undefined,employee)).body;
  assert.equal(deniedEmployeeView.questionImages.length,0);
  assert.ok(!deniedEmployeeView.files.some(file=>file.name==='admin-private.png'));
  const privateRoute=base+'/api/employee/tasks/'+id+'/questions/'+forgedAdminView.requestId+'/images/'+forgedAdminView.questionImages[0].id;
  assert.equal((await fetch(privateRoute+'/stream',{headers:{Cookie:employee,Origin:base}})).status,404);
  const adminPrivateRead=await fetch(privateRoute+'/stream',{headers:{Cookie:adminCookie,Origin:base}});
  assert.equal(adminPrivateRead.status,200);
  assert.deepEqual(Buffer.from(await adminPrivateRead.arrayBuffer()),png);
  assert.equal((await call('/employee/tasks/'+id+'/pause','POST',{},other)).r.status,404);
  assert.equal((await call('/employee/tasks/'+id+'/pause','POST',{},employee)).r.status,200);
  assert.equal((await call('/employee/tasks/'+id+'/resume','POST',{},employee)).r.status,202);
  await until(async()=>{const d=(await call('/employee/tasks/'+id+'/live','GET',undefined,employee)).body;return d.status==='idle';});
  assert.equal((await call('/employee/tasks/'+id+'/archive','POST',{},other)).r.status,404);
  const archived=await call('/employee/tasks/'+id+'/archive','POST',{},employee);assert.equal(archived.r.status,200,JSON.stringify(archived.body));
  assert.equal((await call('/employee/tasks/'+id,'GET',undefined,employee)).r.status,404);
  assert.equal((await call('/employee/archives','GET',undefined,other)).body.length,0);
  assert.ok((await call('/employee/archives','GET',undefined,employee)).body.some(row=>row.id===id));
  const archivedHistory=await call('/employee/archives/'+id+'/conversation','GET',undefined,employee);
  assert.equal(archivedHistory.r.status,200);assert.ok(!JSON.stringify(archivedHistory.body).includes(cwd));
  assert.ok(!JSON.stringify(archivedHistory.body).includes(adminPrivatePrompt));
  const adminArchivedHistory=await call('/employee/archives/'+id+'/conversation','GET',undefined,adminCookie);
  assert.equal(adminArchivedHistory.r.status,200);
  assert.ok(JSON.stringify(adminArchivedHistory.body).includes(adminPrivatePrompt));
  assert.equal((await call('/employee/archives/'+id+'/restore','POST',{},other)).r.status,404);
  const restored=await call('/employee/archives/'+id+'/restore','POST',{},employee);assert.equal(restored.r.status,200,JSON.stringify(restored.body));
  assert.equal((await call('/employee/tasks/'+id,'DELETE',{confirmName:'wrong'},employee)).r.status,400);
  assert.equal((await call('/employee/tasks/'+id,'DELETE',{confirmName:'Employee work'},other)).r.status,404);
  const removed=await call('/employee/tasks/'+id,'DELETE',{confirmName:'Employee work'},employee);assert.equal(removed.r.status,200,JSON.stringify(removed.body));
  assert.equal((await call('/employee/tasks/'+id,'GET',undefined,employee)).r.status,404);
  assert.equal((await call('/employee-admin/accounts/'+employeeId,'DELETE',undefined,adminCookie)).r.status,200);
  assert.equal((await call('/employee/tasks','GET',undefined,employee)).r.status,401);
  assert.equal((await call('/employee-admin/accounts/'+otherId,'DELETE',undefined,adminCookie)).r.status,200);
});

test('Team working directory defaults persist; Admin may override while employee tasks keep their own original scope', async () => {
  const path = join(directory,'Default workspace team');
  const cwdA = join(directory,'team-work-a'), cwdB = join(directory,'team-work-b'), override = join(directory,'team-work-override');
  for (const cwd of [cwdA,cwdB,override]) mkdirSync(cwd,{recursive:true});
  const created=await request('/teams','POST',{name:'Default workspace fixture',path,defaultCwd:cwdA,accountIds:sources.slice(0,2).map(a=>a.id)});
  assert.equal(created.status,201,JSON.stringify(created.body));const id=created.body.id;
  const runIds=[];let employeeId,employeeCookie;
  const call=async (suffix,method='GET',body)=>{const r=await fetch(base+'/api/employee'+suffix,{method,headers:{Origin:base,Cookie:employeeCookie||'','Content-Type':'application/json',Connection:'close'},...(body===undefined?{}:{body:JSON.stringify(body)})});return {status:r.status,body:await r.json(),cookie:r.headers.getSetCookie()};};
  try {
    assert.equal(created.body.defaultCwd,realpathSync(cwdA));
    assert.equal(JSON.parse(readFileSync(join(path,'team.json'),'utf8')).defaultCwd,realpathSync(cwdA));
    assert.equal((await request('/teams/'+id+'/workspace','PUT',{defaultCwd:created.body.agentsPath})).status,400);
    const members=(await request('/agents?teamId='+id)).body.agents;
    const leaderId=members[0].id;
    assert.equal((await request('/teams/'+id+'/leader','PUT',{leaderId})).status,200);
    const baseRun={name:'Admin default blank',teamId:id,leaderId,agentIds:members.map(m=>m.id),coordinationPrompt:'# Coordinate fixture'};
    const adminDefault=await request('/team-runs','POST',baseRun);assert.equal(adminDefault.status,201,JSON.stringify(adminDefault.body));runIds.push(adminDefault.body.session.id);
    assert.equal(adminDefault.body.run.cwd,realpathSync(cwdA));
    const adminOverride=await request('/team-runs','POST',{...baseRun,name:'Admin override',cwd:override});assert.equal(adminOverride.status,201,JSON.stringify(adminOverride.body));runIds.push(adminOverride.body.session.id);
    assert.equal(adminOverride.body.run.cwd,realpathSync(override));
    const password='fixture-default-workspace-password';
    const employee=await request('/employee-admin/accounts','POST',{username:'default-folder-fixture',password,assignment:[{teamId:id,allowExecution:true,roles:{}}]});
    assert.equal(employee.status,201,JSON.stringify(employee.body));employeeId=employee.body.id;
    const login=await call('/login','POST',{username:'default-folder-fixture',password});assert.equal(login.status,200);employeeCookie=login.cookie.find(c=>c.startsWith('harbor_employee_session=')).split(';')[0];
    const catalog=await call('/teams');assert.equal(catalog.status,200);const workspace=catalog.body[0].workspace;
    assert.equal(workspace.name,'team-work-a');assert.ok(!JSON.stringify(catalog.body).includes(cwdA));
    const input={name:'Employee default A',teamId:id,agentIds:[leaderId],leaderSupport:{enabled:false,maxConcurrent:3}};
    const e1=await call('/tasks','POST',{...input,cwd:'/etc'});assert.equal(e1.status,201,JSON.stringify(e1.body));runIds.push(e1.body.id);
    assert.equal((await request('/team-runs/'+e1.body.id)).body.cwd,realpathSync(cwdA));
    const changed=await request('/teams/'+id+'/workspace','PUT',{defaultCwd:cwdB});assert.equal(changed.status,200,JSON.stringify(changed.body));
    assert.equal(changed.body.defaultCwd,realpathSync(cwdB));
    assert.equal(JSON.parse(readFileSync(join(path,'team.json'),'utf8')).defaultCwd,realpathSync(cwdB));
    assert.equal((await request('/team-runs/'+adminDefault.body.session.id)).body.cwd,realpathSync(cwdA));
    assert.equal((await request('/team-runs/'+e1.body.id)).body.cwd,realpathSync(cwdA));
    assert.equal((await call('/tasks/'+e1.body.id)).body.canSend,true);
    assert.equal((await call('/tasks','POST',{...input,workspaceId:workspace.id})).status,400);
    const e2=await call('/tasks','POST',{...input,name:'Employee default B'});assert.equal(e2.status,201,JSON.stringify(e2.body));runIds.push(e2.body.id);
    assert.equal((await request('/team-runs/'+e2.body.id)).body.cwd,realpathSync(cwdB));
    assert.equal((await call('/tasks/'+e2.body.id)).body.canSend,true);
    assert.equal((await call('/teams')).body[0].workspace.name,'team-work-b');
    const reopened=await request('/teams/import','POST',{path});assert.equal(reopened.status,200,JSON.stringify(reopened.body));assert.equal(reopened.body.defaultCwd,realpathSync(cwdB));
  } finally {
    for (const runId of runIds) await request('/team-runs/'+runId,'DELETE');
    if(employeeId)await request('/employee-admin/accounts/'+employeeId,'DELETE');
    await request('/teams/'+id,'DELETE');
  }
});
