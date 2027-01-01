import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, realpathSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { createServer } from 'node:net';
import { createMonitor } from '../server/index.js';

const root = realpathSync(mkdtempSync('/tmp/tm-account-models-'));
const bin = join(root, 'bin'), savedPath = process.env.PATH;
let monitor, base, cookie, sources, team;
async function open() {
  const reserve = createServer(); await new Promise(resolve => reserve.listen(0, '127.0.0.1', resolve));
  const port = reserve.address().port; await new Promise(resolve => reserve.close(resolve));
  monitor = await createMonitor({ port, dataDir: root, usageHome: root, noVite: true });
  await new Promise(resolve => monitor.server.listen(port, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${monitor.server.address().port}`;
  monitor.store.set('admin', { username: 'fixture' }); cookie = 'tm_session=' + monitor.store.login().token;
}
async function request(path, method = 'GET', body, headers = {}) {
  const response = await fetch(base + '/api' + path, { method, headers: { Origin: base, Cookie: cookie, 'Content-Type': 'application/json', Connection: 'close', ...headers }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  return { status: response.status, body: await response.json() };
}
const account = provider => monitor.accounts.get(sources[provider].id);
const selection = provider => monitor.accounts.modelSelection(account(provider));
async function member() { return (await request(`/agents?teamId=${team.id}`)).body.agents.find(row => row.provider === 'gemini'); }

before(async () => {
  mkdirSync(bin);
  const script = `#!${process.execPath}
const fs=require('node:fs'),path=require('node:path');
const provider=path.basename(process.argv[1]); let model='pro';
if(process.argv.includes('status')||process.argv.includes('--status')){console.log(provider==='claude'?JSON.stringify({loggedIn:true}):'Logged in');process.exit(0);}
const options=()=>[{id:'model',category:'model',currentValue:model,options:['pro','fast'].map(value=>({value,name:value}))},{id:'thought_level',category:'thought_level',currentValue:'high',options:(model==='pro'?['low','high']:['medium']).map(value=>({value,name:value}))}];
const send=value=>console.log(JSON.stringify(value));let pending='';process.stdin.setEncoding('utf8');
process.stdin.on('data',chunk=>{pending+=chunk;const lines=pending.split('\\n');pending=lines.pop();for(const line of lines){const m=JSON.parse(line);if(provider==='claude'){send({type:'control_response',response:{subtype:'success',request_id:m.request_id,response:{models:[{value:'default',supportsEffort:true,supportedEffortLevels:['low','high']},{value:'sonnet',displayName:'Sonnet',supportsEffort:true,supportedEffortLevels:['low','high']},{value:'haiku',displayName:'Haiku',supportsEffort:false}]}}});continue;}
if(m.method==='initialize')send({id:m.id,result:provider==='agy'?{protocolVersion:1,agentCapabilities:{sessionCapabilities:{close:true}}}:{}});
if(m.method==='model/list')send({id:m.id,result:{data:[{model:'codex-one',supportedReasoningEfforts:[{reasoningEffort:'low'},{reasoningEffort:'high'}]},{model:'codex-fast',supportedReasoningEfforts:[{reasoningEffort:'low'}]}]}});
if(m.method==='session/new')send({id:m.id,result:{sessionId:'fixture',configOptions:options()}});
if(m.method==='session/set_config_option'){model=m.params.value;send({id:m.id,result:{configOptions:options()}});}
if(m.method==='session/close')send({id:m.id,result:{}});
if(m.method==='session/prompt'||m.method==='turn/start')process.exit(99);
}});
`;
  for (const name of ['codex', 'claude', 'agy']) writeFileSync(join(bin, name), script, { mode: 0o700 });
  process.env.PATH = bin + ':' + savedPath; await open();
  sources = Object.fromEntries(['codex', 'claude', 'gemini'].map(provider => [provider, monitor.accounts.create({ name: provider, provider })]));
});
after(async () => { if (monitor) await monitor.close(); process.env.PATH = savedPath; rmSync(root, { recursive: true, force: true }); });

test('all account providers expose supported models and save model-specific efforts', async () => {
  for (const [provider, model] of [['codex', 'codex-one'], ['claude', 'sonnet'], ['gemini', 'pro']]) {
    const path = '/accounts/' + sources[provider].id;
    const catalog = await request(path + '/models');
    assert.equal(catalog.status, 200, JSON.stringify(catalog.body));
    assert.ok(catalog.body.models.find(row => row.id === model).efforts.includes('high'));
    if (provider === 'claude') assert.deepEqual(catalog.body.models.find(row => row.id === 'default').efforts, ['low', 'high']);
    const result = await request(path + '/model-settings', 'PUT', { revision: catalog.body.revision, model, effort: 'high' });
    assert.equal(result.status, 200, JSON.stringify(result.body)); assert.equal(result.body.model, model); assert.equal(result.body.effort, 'high');
    const listed = (await request('/accounts')).body.find(row => row.id === sources[provider].id);
    assert.equal(listed.modelSelection.model, model); assert.equal(listed.modelSelection.effort, 'high');
    if (provider === 'codex') assert.match(readFileSync(join(monitor.accounts.configPath(account(provider)), 'config.toml'), 'utf8'), /model_reasoning_effort = "high"/);
    else assert.deepEqual(monitor.accounts.args(account(provider)), ['--model', model, '--effort', 'high']);
    assert.ok(!monitor.accounts.args(account(provider), 'login').includes('--model'));
  }
});

test('account settings and Antigravity team settings synchronize both ways using the original profile', async () => {
  const created = await request('/teams', 'POST', { name: 'Synced', path: join(root, 'Team'), accountIds: [sources.gemini.id, sources.claude.id] });
  assert.equal(created.status, 201, JSON.stringify(created.body)); team = created.body;
  let agent = await member();
  assert.equal(agent.accountId, sources.gemini.id); assert.equal(agent.model, 'pro'); assert.equal(agent.effort, 'high');
  assert.equal(existsSync(join(agent.path, 'auth')), false);
  const claudeClone = (await request(`/agents?teamId=${team.id}`)).body.agents.find(row => row.provider === 'claude');
  assert.equal(monitor.accounts.modelSelection(monitor.accounts.get(claudeClone.accountId)).model, 'sonnet');
  assert.equal(claudeClone.model, 'sonnet'); assert.equal(claudeClone.effort, 'high');
  const catalog = await request(`/agents/${agent.id}/models?teamId=${team.id}&model=fast`);
  assert.equal(catalog.status, 200); assert.deepEqual(catalog.body.models.find(row => row.id === 'fast').efforts, ['medium']);
  const saved = await request(`/agents/${agent.id}?teamId=${team.id}`, 'PUT', { revision: agent.revision, model: 'fast', effort: 'medium', instructions: 'Updated role' });
  assert.equal(saved.status, 200, JSON.stringify(saved.body)); assert.equal(selection('gemini').model, 'fast'); assert.equal(selection('gemini').effort, 'medium');
  const stale = await request('/accounts/' + sources.gemini.id + '/model-settings', 'PUT', { revision: catalog.body.revision, model: 'pro', effort: 'low' });
  assert.equal(stale.status, 409);
  agent = await member();
  const updated = await request('/accounts/' + sources.gemini.id + '/model-settings', 'PUT', { ...selection('gemini'), model: 'pro', effort: 'low' });
  assert.equal(updated.status, 200, JSON.stringify(updated.body));
  const newer = await member(); assert.equal(newer.model, 'pro'); assert.equal(newer.effort, 'low');
  const outdated = await request(`/agents/${agent.id}?teamId=${team.id}`, 'PUT', { revision: agent.revision, model: 'fast', effort: 'medium', instructions: 'Stale edit' });
  assert.equal(outdated.status, 409); assert.equal((await member()).instructions, 'Updated role');
  const duplicate = await request('/teams', 'POST', { name: 'Other', path: join(root, 'Other'), accountIds: [sources.gemini.id, sources.codex.id] });
  assert.equal(duplicate.status, 409);
  const create = monitor.terminals.create;
  monitor.terminals.create = () => ({ id: 'synced-session', status: 'running', createdAt: new Date().toISOString() });
  try {
    const roster = (await request(`/agents?teamId=${team.id}`)).body.agents;
    const run = await request('/team-runs', 'POST', { teamId: team.id, name: 'Synced runtime', cwd: root, prompt: 'Fixture', coordinationPrompt: 'Coordinate', agentIds: roster.map(row => row.id), leaderId: claudeClone.id });
    assert.equal(run.status, 201, JSON.stringify(run.body));
    const job = JSON.parse(readFileSync(join(root, 'team-runs', run.body.run.id, 'job.json'), 'utf8'));
    const runtime = job.members.find(row => row.provider === 'gemini');
    assert.equal(runtime.model, 'pro'); assert.equal(runtime.effort, 'low'); assert.equal(runtime.scope.values.HOME, monitor.accounts.configPath(account('gemini')));
  } finally { monitor.terminals.create = create; }
});

test('Claude team members expose a model dropdown catalog and validate model-specific effort without changing the source account', async () => {
  const roster = (await request(`/agents?teamId=${team.id}`)).body.agents;
  const agent = roster.find(row => row.provider === 'claude');
  const endpoint = `/agents/${agent.id}?teamId=${team.id}`;
  const catalog = await request(`/agents/${agent.id}/models?teamId=${team.id}`);
  assert.equal(catalog.status, 200);
  assert.ok(!catalog.body.custom, 'Claude team models must offer a dropdown, not just free-text entry');
  assert.deepEqual(catalog.body.models.map(row => row.id), ['default', 'sonnet', 'haiku']);
  assert.deepEqual(catalog.body.models.find(row => row.id === 'haiku').efforts, []);
  const input = { revision: agent.revision, model: 'haiku', effort: 'high', instructions: agent.instructions };
  assert.equal((await request(endpoint, 'PUT', input)).status, 400);
  assert.equal((await request(endpoint, 'PUT', { ...input, model: 'missing-model', effort: null })).status, 400);
  const saved = await request(endpoint, 'PUT', { ...input, effort: null });
  assert.equal(saved.status, 200, JSON.stringify(saved.body)); assert.equal(saved.body.model, 'haiku'); assert.equal(saved.body.effort, null);
  assert.equal(selection('claude').model, 'sonnet'); assert.equal(selection('claude').effort, 'high');
});

test('unsupported model/effort pairs and failed shared saves do not change settings or role files', async () => {
  const before = selection('gemini'), path = '/accounts/' + sources.gemini.id;
  for (const pair of [{ model: 'fast', effort: 'high' }, { model: 'missing', effort: null }, { model: 'pro', effort: '--bad' }]) {
    const result = await request(path + '/model-settings', 'PUT', { revision: before.revision, ...pair });
    assert.equal(result.status, 400, JSON.stringify(result.body)); assert.deepEqual(selection('gemini'), before);
  }
  const agent = await member(), config = readFileSync(join(agent.path, 'config.json')), role = readFileSync(join(agent.path, 'agent.md'));
  const original = monitor.store.set;
  monitor.store.set = (key, value) => { if (key.startsWith('accountModel:')) throw new Error('Fixture write failure'); return original(key, value); };
  try {
    const result = await request(`/agents/${agent.id}?teamId=${team.id}`, 'PUT', { revision: agent.revision, model: 'fast', effort: 'medium', instructions: 'Must roll back' });
    assert.equal(result.status, 400); assert.match(result.body.error, /Fixture write failure/);
  } finally { monitor.store.set = original; }
  assert.deepEqual(readFileSync(join(agent.path, 'config.json')), config); assert.deepEqual(readFileSync(join(agent.path, 'agent.md')), role); assert.deepEqual(selection('gemini'), before);
});

test('direct API models can be edited for all providers without changing or exposing credentials', async () => {
  for (const provider of ['codex', 'claude', 'gemini']) {
    const api = monitor.accounts.create({ name: 'API ' + provider, provider, authMode: 'api-key', connectionMode: 'api', apiKey: 'fixture-private-key', model: 'old-model' });
    const path = '/accounts/' + api.id, catalog = await request(path + '/models');
    assert.equal(catalog.body.custom, true);
    const saved = await request(path + '/model-settings', 'PUT', { revision: catalog.body.revision, model: 'new-model', effort: null });
    assert.equal(saved.status, 200, JSON.stringify(saved.body)); assert.equal(saved.body.model, 'new-model');
    assert.equal(monitor.accounts.get(api.id).model, 'new-model'); assert.ok(monitor.accounts.snapshot(monitor.accounts.get(api.id)).apiKeyConfigured);
    assert.ok(!JSON.stringify(saved.body).includes('fixture-private-key'));
    assert.equal((await request(path + '/model-settings', 'PUT', { revision: catalog.body.revision, model: 'stale-model', effort: null })).status, 409);
    assert.equal((await request(path + '/model-settings', 'PUT', { ...saved.body, effort: 'high' })).status, 400);
  }
});

test('model routes require login and a valid Origin and keep preferences across restart', async () => {
  const path = '/accounts/' + sources.gemini.id;
  assert.equal((await request(path + '/models', 'GET', undefined, { Cookie: '' })).status, 401);
  assert.equal((await request(path + '/model-settings', 'PUT', selection('gemini'), { Origin: 'https://foreign.test' })).status, 403);
  assert.equal((await request('/accounts/missing/models')).status, 404);
  const before = selection('gemini');
  await monitor.close(); await open();
  assert.deepEqual(selection('gemini'), before); assert.equal((await member()).model, before.model); assert.equal((await member()).effort, before.effort);
});

test('session-only model/effort overrides validate provider catalogs and preserve Team/account defaults', async () => {
  const added=await request('/teams/'+team.id+'/members','POST',{accountIds:[sources.codex.id]});
  assert.equal(added.status,200,JSON.stringify(added.body));
  const apiSources=['codex','claude','gemini'].map(provider=>monitor.accounts.create({name:'Session API '+provider,provider,authMode:'api-key',connectionMode:'api',apiKey:'fixture-session-private-key',model:'old-model'}));
  const apiTeam=await request('/teams','POST',{name:'Session API',path:join(root,'Session API'),accountIds:apiSources.map(row=>row.id)});
  assert.equal(apiTeam.status,201,JSON.stringify(apiTeam.body));
  const roster=async id=>(await request('/agents?teamId='+id)).body.agents;
  const cli=await roster(team.id), api=await roster(apiTeam.body.id), all=[...cli,...api];
  const saved=new Map(all.map(a=>[a.accountId,{config:readFileSync(join(a.path,'config.json')),selection:monitor.accounts.modelSelection(monitor.accounts.get(a.accountId))}]));
  const by=(rows,provider)=>rows.find(a=>a.provider===provider), pick=(a,model,effort)=>({model,effort,modelRevision:a.revision});
  const input=(id,rows)=>({teamId:id,name:'Session model fixture',cwd:root,prompt:'Fixture',coordinationPrompt:'Coordinate',agentIds:rows.map(a=>a.id),leaderId:by(rows,'codex').id});
  const cliInput=input(team.id,cli),apiInput=input(apiTeam.body.id,api);
  const custom=Object.fromEntries([['codex','codex-fast','low'],['claude','sonnet','high'],['gemini','fast','medium']].map(([provider,model,effort])=>{const a=by(cli,provider);return [a.id,pick(a,model,effort)];}));
  const apiCustom=Object.fromEntries(api.map(a=>[a.id,pick(a,'vendor/custom-'+a.provider,null)]));
  const create=monitor.terminals.create; let launches=0;
  monitor.terminals.create=()=>({id:'model-session-'+(++launches),status:'running',createdAt:new Date().toISOString()});
  try{
    for(const [rows,payload,provider,model,effort] of [[cli,cliInput,'codex','codex-fast','high'],[cli,cliInput,'codex','unknown','low'],[cli,cliInput,'codex','--help',null],[cli,cliInput,'claude','haiku','high'],[cli,cliInput,'gemini','fast','high'],[api,apiInput,'codex','default',null],[api,apiInput,'claude','new-model','high']]){
      const a=by(rows,provider), result=await request('/team-runs','POST',{...payload,memberSettings:{[a.id]:pick(a,model,effort)}});
      assert.equal(result.status,400,JSON.stringify(result.body));
    }
    const c=by(cli,'codex');
    for(const invalid of [{...pick(c,'codex-fast','low'),modelRevision:'stale'},{model:'codex-fast',effort:'low'}]){
      const result=await request('/team-runs','POST',{...cliInput,memberSettings:{[c.id]:invalid}});
      assert.ok([400,409].includes(result.status),JSON.stringify(result.body));
    }
    assert.equal(launches,0);
    for(const [rows,payload,settings] of [[cli,cliInput,custom],[api,apiInput,apiCustom]]){
      const result=await request('/team-runs','POST',{...payload,memberSettings:settings});
      assert.equal(result.status,201,JSON.stringify(result.body));
      const file=join(root,'team-runs',result.body.run.id,'job.json'),job=JSON.parse(readFileSync(file,'utf8'));
      const endpoint='/team-runs/'+result.body.session.id+'/configuration',config=(await request(endpoint)).body;
      for(const a of rows){
        const expected=settings[a.id], member=job.members.find(row=>row.id===a.id);
        assert.equal(member.model,expected.model);assert.equal(member.effort,expected.effort);assert.equal(member.sessionModelOverride,true);
        assert.equal(member.accountId,a.accountId);assert.deepEqual(member.scope,monitor.accounts.environment(monitor.accounts.get(a.accountId)));
        assert.equal(config.members.find(row=>row.id===a.id).model,member.model);
      }
      assert.ok([400,409].includes((await request(endpoint,'PUT',{...config,memberSettings:settings})).status));
      const member=rows[0], savedMember=config.members.find(row=>row.id===member.id);
      if(member.connectionMode==='api') assert.equal(savedMember.modelEditable,false);
      else { assert.equal(savedMember.modelEditable,true);assert.ok(savedMember.modelRevision); }

      const edited=await request(endpoint,'PUT',{...config,name:config.name+' edited'});
      assert.equal(edited.status,200,JSON.stringify(edited.body));assert.deepEqual(edited.body.members,config.members);
      if(rows===cli){
        const overrides={};
        for(const [provider,model,effort] of [['codex','codex-one','high'],['claude','sonnet','low'],['gemini','pro','high']]){
          const a=by(rows,provider), saved=edited.body.members.find(m=>m.id===a.id);
          const result=await request(endpoint.replace('/configuration','/agents/'+a.id+'/models')+'?model='+model);
          assert.equal(result.status,200,JSON.stringify(result.body));assert.equal(result.body.modelRevision,saved.modelRevision);
          assert.ok(result.body.models.some(row=>row.id===model&&row.efforts.includes(effort)));
          overrides[a.id]={model,effort,modelRevision:saved.modelRevision};
        }
        const updated=await request(endpoint,'PUT',{...edited.body,memberSettings:overrides});
        assert.equal(updated.status,200,JSON.stringify(updated.body));
        for(const [id,override] of Object.entries(overrides)){const m=updated.body.members.find(row=>row.id===id);assert.equal(m.model,override.model);assert.equal(m.effort,override.effort);}
      }else{
        const member=edited.body.members[0];
        assert.equal(member.modelEditable,false);
        assert.equal((await request(endpoint.replace('/configuration','/agents/'+member.id+'/models'))).status,409);
        assert.equal((await request(endpoint,'PUT',{...edited.body,memberSettings:{[member.id]:{model:'changed-model',effort:null,modelRevision:'invalid'}}})).status,409);
      }
    }
    const implicit=await request('/team-runs','POST',{...cliInput,name:'Default fallback',memberSettings:{[c.id]:{timeoutSeconds:1200}}});
    assert.equal(implicit.status,201,JSON.stringify(implicit.body));
    for(const a of cli){const m=implicit.body.run.members.find(row=>row.id===a.id);assert.equal(m.model,a.model);assert.equal(m.effort,a.effort);assert.equal(m.sessionModelOverride,undefined);}
    for(const a of all){const old=saved.get(a.accountId);assert.deepEqual(readFileSync(join(a.path,'config.json')),old.config);assert.deepEqual(monitor.accounts.modelSelection(monitor.accounts.get(a.accountId)),old.selection);}
  }finally{monitor.terminals.create=create;}
});

test('Terminal composer model routes authenticate, isolate selections and block prompt delivery while applying a live change', async () => {
  const originals = { list: monitor.terminals.list, activity: monitor.terminals.activity, applyModelSelection: monitor.terminals.applyModelSelection, modelAvailability: monitor.terminals.modelAvailability };
  const id = 'tm-00000000-0000-4000-8000-000000000001', otherId = 'tm-00000000-0000-4000-8000-000000000002';
  const defaults = selection('codex'), path = '/sessions/' + id, calls = [];
  let release, started;
  const pending = new Promise(resolve => { release = resolve; }), applying = new Promise(resolve => { started = resolve; });
  monitor.terminals.list = () => [id, otherId].map(id => ({ id, kind: 'agent', provider: 'codex', accountId: sources.codex.id, cwd: root, status: 'running' }));
  monitor.terminals.activity = () => ({ ready: true, busy: false, controlSupported: true });
  monitor.terminals.modelAvailability = () => ({ available: true });
  monitor.terminals.applyModelSelection = async (id, input) => { calls.push({ id, ...input }); started(); await pending; };
  try {
    assert.equal((await request(path + '/models', 'GET', undefined, { Cookie: '' })).status, 401);
    const before = await request(path + '/models'); assert.equal(before.status, 200); assert.equal(before.body.editable, true);
    const input = { model: 'codex-fast', effort: 'low', revision: before.body.revision };
    assert.equal((await request(path + '/model-settings', 'PUT', input, { Origin: 'https://foreign.test' })).status, 403);
    assert.equal((await request(path + '/model-settings', 'PUT', { ...input, effort: 'high' })).status, 400);
    assert.equal((await request(path + '/model-settings', 'PUT', { ...input, revision: 'stale' })).status, 409);
    assert.equal((await request(path + '/model-settings', 'PUT', { ...input, command: 'unexpected' })).status, 400);
    const saving = request(path + '/model-settings', 'PUT', input); await applying;
    assert.equal((await request(path + '/prompts')).body.configuring, true);
    assert.equal((await request(path + '/prompts', 'POST', { text: 'Wait for model change', prompt: 'Wait for model change', attachments: [] })).status, 409);
    assert.equal((await request(path + '/model-settings', 'PUT', input)).status, 409);
    release();
    const saved = await saving; assert.equal(saved.status, 200, JSON.stringify(saved.body));
    assert.equal(saved.body.model, 'codex-fast'); assert.equal(saved.body.effort, 'low');
    assert.deepEqual(calls, [{ id, model: 'codex-fast', effort: 'low' }]);
    assert.equal((await request('/sessions/' + otherId + '/models')).body.model, defaults.model);
    assert.deepEqual(selection('codex'), defaults);
    assert.equal((await request(path + '/prompts')).body.configuring, false);
  } finally {
    release(); Object.assign(monitor.terminals, originals);
    for (const key of ['terminalModel:', 'prompt-queue:']) monitor.store.settings.delete(key + id);
  }
});
