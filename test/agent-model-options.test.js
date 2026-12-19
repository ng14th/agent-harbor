import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { inspectAgentModelOptions, createAgentSessions } from '../server/modules/agents/agent-sessions.js';

function fixture(t, provider) {
  const path = mkdtempSync('/tmp/harbor-agent-models-'), command = join(path, 'cli'), trace = join(path, 'trace');
  writeFileSync(command, String.raw`#!${process.execPath}
const fs=require('node:fs'),send=value=>console.log(JSON.stringify(value));let model='pro';
const options=()=>[{id:'model',category:'model',currentValue:model,options:[{name:'Models',options:[{value:'pro',name:'Pro'},{value:'flash',name:'Flash'}]}]},...(model==='pro'?[{id:'thought_level',category:'thought_level',currentValue:'high',options:[{value:'low',name:'Low'},{value:'high',name:'High'}]}]:[])];
require('node:readline').createInterface({input:process.stdin}).on('line',line=>{
 const m=JSON.parse(line);fs.appendFileSync(process.env.MODEL_TRACE,JSON.stringify({...m,args:process.argv.slice(2)})+'\n');
 if(m.type==='control_request')send({type:'control_response',response:{request_id:m.request_id,subtype:'success',response:{models:[{value:'sonnet',resolvedModel:'claude-sonnet',displayName:'Sonnet',supportsEffort:true,supportedEffortLevels:['low','high','max']},{value:'haiku',displayName:'Haiku'}]}}});
 if(m.method==='initialize')send({id:m.id,result:{protocolVersion:1,agentCapabilities:{loadSession:true,sessionCapabilities:{close:{}}}}});
 if(m.method==='session/new'&&process.env.REQUIRE_AUTH==='1'){send({id:m.id,error:{code:-32000,message:'Authentication required'}});return;}
 if(m.method==='session/new')send({id:m.id,result:{sessionId:'fixture-session',configOptions:options(),modes:{currentModeId:'plan'}}});
 if(m.method==='session/set_config_option'){if(m.params.configId==='model')model=m.params.value;send({id:m.id,result:{configOptions:options()}});}
 if(m.method==='session/close')send({id:m.id,result:{}});
 if(m.method==='session/prompt'){send({method:'session/update',params:{sessionId:'fixture-session',update:{sessionUpdate:'agent_message_chunk',content:{type:'text',text:'Reviewed'}}}});send({id:m.id,result:{stopReason:'end_turn'}});}
 if(m.type==='user')send({type:'result',subtype:'success',result:'Reviewed',session_id:m.session_id});
});
`, { mode: 0o700 });
  const member = { id: 'leader', provider, command, args: [], model: 'pro', effort: null, instructions: 'Read only', scope: { unset: [], values: { MODEL_TRACE: trace } } };
  t.after(() => rmSync(path, { recursive: true, force: true }));
  return { path, member, trace: () => readFileSync(trace, 'utf8').trim().split('\n').map(JSON.parse) };
}

test('Claude discovery uses initialization metadata and exposes model-specific effort without a model prompt', async t => {
  const f = fixture(t, 'claude'), models = await inspectAgentModelOptions(f.member, f.path);
  assert.deepEqual(models.map(model => [model.id, model.efforts]), [['sonnet', ['low', 'high', 'max']], ['haiku', []]]);
  assert.equal(models[0].resolvedModel, 'claude-sonnet');
  assert.deepEqual(f.trace().map(message => message.type), ['control_request']);
});

test('ACP discovers grouped models, reloads thinking for a selected model, and closes metadata sessions', async t => {
  const f = fixture(t, 'gemini');
  const models = await inspectAgentModelOptions(f.member, f.path);
  assert.deepEqual(models.map(model => [model.id, model.efforts, model.needsEffortLookup]), [['pro', ['low', 'high'], false], ['flash', [], true]]);
  const flash = await inspectAgentModelOptions(f.member, f.path, 'flash');
  assert.deepEqual(flash.find(model => model.id === 'flash').efforts, []);
  const messages = f.trace();
  assert.ok(messages.some(message => message.method === 'session/set_config_option' && message.params.configId === 'model' && message.params.value === 'flash'));
  assert.equal(messages.filter(message => message.method === 'session/close').length, 2);
  assert.ok(messages.every(message => message.method !== 'session/prompt'));
});

test('ACP runtime applies supported model and thinking and rejects an unsupported combination before prompting', async t => {
  const f = fixture(t, 'gemini');
  const member = { ...f.member, effort: 'low' }, job = { id: 'team', path: f.path, cwd: f.path, members: [member] };
  const runtime = createAgentSessions(job);
  try { assert.equal(await runtime.request(member, () => 'Inspect', 0, true, { type: 'object' }), 'Reviewed'); }
  finally { runtime.close(); }
  assert.ok(f.trace().some(message => message.method === 'session/set_config_option' && message.params.configId === 'thought_level' && message.params.value === 'low'));
  const invalid = { ...member, id: 'invalid', model: 'flash' }, next = createAgentSessions({ ...job, members: [invalid] });
  try { await assert.rejects(next.request(invalid, () => 'Inspect', 0, true, { type: 'object' }), /thinking level/); }
  finally { next.close(); }
  assert.equal(f.trace().filter(message => message.method === 'session/prompt').length, 1);
});


test('Claude helper runtime passes the selected model and effort to its isolated CLI', async t => {
  const f = fixture(t, 'claude'), member = { ...f.member, model: 'sonnet', effort: 'max', selectionOverride: true };
  const runtime = createAgentSessions({ id: 'team', path: f.path, cwd: f.path, members: [member] });
  try { assert.equal(await runtime.request(member, () => 'Inspect', 0, true, { type: 'object' }), 'Reviewed'); }
  finally { runtime.close(); }
  const args = f.trace().find(message => message.type === 'user').args;
  assert.equal(args[args.indexOf('--model') + 1], 'sonnet');
  assert.equal(args[args.indexOf('--effort') + 1], 'max');
  assert.equal(args[args.indexOf('--tools') + 1], 'Read,Glob,Grep');
});


test('Antigravity authentication errors identify the private profile without starting a sign-in or model prompt', async t => {
  const f = fixture(t, 'gemini'); f.member.scope.values.REQUIRE_AUTH = '1';
  const requiresLogin = error => error.status === 409 && error.code === 'AGENT_AUTH_REQUIRED' && /Antigravity/.test(error.message) && !/session\/new thất bại/.test(error.message);
  await assert.rejects(inspectAgentModelOptions(f.member, f.path), requiresLogin);
  const runtime = createAgentSessions({ id: 'team', path: f.path, cwd: f.path, members: [f.member] });
  try { await assert.rejects(runtime.request(f.member, () => 'Inspect', 0, true, {}), requiresLogin); }
  finally { runtime.close(); }
  assert.ok(f.trace().every(message => !['authenticate', 'session/prompt'].includes(message.method)));
});
