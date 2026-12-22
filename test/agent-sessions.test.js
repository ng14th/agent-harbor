import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { createAgentSessions } from '../server/modules/agents/agent-sessions.js';
import { runTeam } from '../server/modules/teams/team-runner.js';
import { cliError } from '../server/modules/agents/cli-errors.js';

test('missing or damaged native session metadata never silently creates a fresh conversation', () => {
  const path = mkdtempSync('/tmp/tm-native-metadata-');
  try {
    writeFileSync(join(path, 'state.json'), JSON.stringify({ agentSessions: [{ id: 'agent', sessionId: 'existing-session' }] }));
    assert.throws(() => createAgentSessions({ path, members: [] }), /Thiếu mã phiên/);
    for (const value of [null, [], { agent: null }, { agent: { sessionId: 'bad/id', cursor: 0 } }, { agent: { sessionId: 'valid-id', cursor: -1 } }]) {
      writeFileSync(join(path, 'agent-sessions.json'), JSON.stringify(value));
      assert.throws(() => createAgentSessions({ path, members: [] }), /Không đọc được/);
    }
    for (const value of [{}, { agent: { provider: 'codex', sessionId: 'replacement-session', cursor: 0 } }]) {
      writeFileSync(join(path, 'agent-sessions.json'), JSON.stringify(value));
      assert.throws(() => createAgentSessions({ path, members: [] }), /Thiếu mã phiên/);
    }
  } finally { rmSync(path, { recursive: true, force: true }); }
});

test('a saved provider or transcript mismatch fails before starting any CLI', async () => {
  const path = mkdtempSync('/tmp/tm-native-mismatch-');
  try {
    const member = { id: 'agent', provider: 'codex', command: '/invalid-cli' };
    for (const record of [{ provider: 'claude', cursor: 0 }, { provider: 'codex', cursor: 10 }]) {
      writeFileSync(join(path, 'agent-sessions.json'), JSON.stringify({ agent: { ...record, sessionId: 'existing-session', seeded: true } }));
      const runtime = createAgentSessions({ path, members: [member] });
      await assert.rejects(runtime.request(member, () => 'must not send', 1, false, {}), /không khớp/);
      assert.equal(runtime.snapshot()[0].sessionId, 'existing-session');
      assert.equal(runtime.snapshot()[0].pid, null);
      runtime.close();
    }
  } finally { rmSync(path, { recursive: true, force: true }); }
});

test('Codex failures retain provider details, RPC errors and CLI stderr without exposing credentials', async () => {
  const path = mkdtempSync('/tmp/tm-native-errors-');
  const script = join(path, 'fixture.cjs');
  writeFileSync(script, `
    const readline = require('node:readline');
    const send = value => console.log(JSON.stringify(value));
    readline.createInterface({ input: process.stdin }).on('line', line => {
      const message = JSON.parse(line), mode = process.env.ERROR_FIXTURE;
      if (!message.id) return;
      if (message.method === 'initialize') return send({ id: message.id, result: {} });
      if (message.method === 'thread/start') return send({ id: message.id, result: { thread: { id: 'fixture-thread' } } });
      if (message.method !== 'turn/start') return;
      console.error('Diagnostic: model unavailable; token=' + process.env.API_TOKEN);
      if (mode === 'exit') return setTimeout(() => process.exit(7), 10);
      if (mode === 'rpc') return send({ id: message.id, error: { code: -32000, message: 'Model does not support this account' } });
      send({ id: message.id, result: { turn: { id: 'fixture-turn' } } });
      const error = { message: 'Usage limit reached', additionalDetails: 'Try after reset', codexErrorInfo: { httpConnectionFailed: { httpStatusCode: 429 } } };
      if (mode === 'notification' || mode === 'retry') send({ method: 'error', params: { threadId: 'fixture-thread', turnId: 'fixture-turn', error, willRetry: mode === 'retry' } });
      send({ method: 'item/completed', params: { threadId: 'fixture-thread', item: { type: 'agentMessage', text: 'Recovered' } } });
      send({ method: 'turn/completed', params: { threadId: 'fixture-thread', turn: { id: 'fixture-turn', status: mode === 'retry' ? 'completed' : 'failed', ...(mode === 'embedded' ? { error } : {}) } } });
    });
  `);
  try {
    for (const mode of ['embedded', 'notification', 'rpc', 'exit', 'retry']) {
      rmSync(join(path, 'agent-sessions.json'), { force: true });
      const member = { id: 'agent', name: 'Fixture', provider: 'codex', command: process.execPath, args: [script], scope: { unset: [], values: { ERROR_FIXTURE: mode, API_TOKEN: 'PRIVATE_FIXTURE_CREDENTIAL' } } };
      const runtime = createAgentSessions({ path, cwd: path, members: [member] });
      try {
        const result = runtime.request(member, () => 'Test request', 0, false, {});
        if (mode === 'retry') assert.equal(await result, 'Recovered');
        else await assert.rejects(result, error => {
          assert.ok(!error.message.includes('PRIVATE_FIXTURE_CREDENTIAL'));
          if (mode === 'rpc') { assert.match(error.message, /Model does not support this account/); assert.match(error.message, /-32000/); }
          else if (mode === 'exit') { assert.match(error.message, /mã 7/); assert.match(error.message, /Diagnostic: model unavailable/); }
          else { assert.match(error.message, /Usage limit reached/); assert.match(error.message, /Try after reset/); assert.match(error.message, /429/); assert.match(error.message, /fixture-turn/); }
          return true;
        });
      } finally { runtime.close(); }
    }
  } finally { rmSync(path, { recursive: true, force: true }); }
});

test('CLI error formatting preserves useful diagnostics and bounds/redacts displayed output', () => {
  const error = cliError('Codex failed', ['HTTP 403 request_id=req-123\nAuthorization: Bearer private-token\napi_key="private-key"\n sk-privatekey', 'x'.repeat(9000)]);
  assert.match(error.message, /HTTP 403 request_id=req-123/);
  assert.doesNotMatch(error.message, /private-token|private-key|sk-privatekey/);
  assert.match(error.message, /rút gọn/);
  assert.ok(error.message.length < 8100);
});

test('Claude error results never report success and retain redacted provider diagnostics', async () => {
  const path = mkdtempSync('/tmp/tm-claude-errors-');
  const script = join(path, 'fixture.cjs');
  writeFileSync(script, `#!${process.execPath}
    require('node:readline').createInterface({ input: process.stdin }).on('line', line => {
      const message = JSON.parse(line);
      console.log(JSON.stringify({ type: 'result', session_id: message.session_id,
        subtype: process.env.ERROR_SUBTYPE, is_error: true,
        result: 'API Error: 524 · token=' + process.env.API_TOKEN }));
    });
  `, { mode: 0o700 });
  try {
    for (const subtype of ['success', '', 'error_during_execution']) {
      rmSync(join(path, 'agent-sessions.json'), { force: true });
      const member = { id: 'agent', provider: 'claude', command: script, scope: { unset: [], values: { ERROR_SUBTYPE: subtype, API_TOKEN: 'PRIVATE_FIXTURE_CREDENTIAL' } } };
      const runtime = createAgentSessions({ path, cwd: path, members: [member] });
      try {
        await assert.rejects(runtime.request(member, () => 'Test request', 0, false, {}), error => {
          assert.match(error.message, /API Error: 524/);
          assert.doesNotMatch(error.message, /Claude: success|PRIVATE_FIXTURE_CREDENTIAL/);
          assert.match(error.message, subtype === 'error_during_execution' ? /error_during_execution/ : /lượt xử lý thất bại/);
          return true;
        });
      } finally { runtime.close(); }
    }
  } finally { rmSync(path, { recursive: true, force: true }); }
});

test('team errors identify the failing agent in both terminal output and saved conversation', async () => {
  const path = mkdtempSync('/tmp/tm-team-error-');
  const log = console.log, output = [];
  const runtime = { snapshot: () => [], request: async () => { throw new Error('Codex: HTTP 429 · quota exhausted'); }, close() {} };
  console.log = (...args) => output.push(args.join(' '));
  try {
    const state = await runTeam({ path, prompt: 'Test', leaderId: 'leader', members: [{ id: 'leader', name: 'Codex Leader', provider: 'codex', model: 'fixture-model' }] }, [], runtime);
    assert.equal(state.status, 'failed');
    assert.match(state.error, /Codex Leader \(leader\) · codex · fixture-model/);
    assert.match(state.error, /HTTP 429/);
    const message = state.messages.find(row => row.kind === 'error');
    assert.equal(message.agentId, 'leader'); assert.equal(message.text, state.error);
    assert.ok(output.some(text => text.includes('HTTP 429') && text.includes('Codex Leader')));
  } finally { console.log = log; rmSync(path, { recursive: true, force: true }); }
});

test('prompt acknowledgements persist with native metadata and failed sends do not acknowledge new context', async () => {
  const path = mkdtempSync('/tmp/tm-prompt-ack-'), key = join(path, 'fixture-key.json');
  writeFileSync(key, JSON.stringify({ provider: 'codex', apiKey: 'PRIVATE_FIXTURE_KEY' }));
  const member = { id: 'worker', name: 'Worker', provider: 'codex', connectionMode: 'api', model: 'fixture', scope: { values: { HARBOR_API_KEY_FILE: key } } };
  const job = { id: 'session', path, cwd: path, members: [member] };
  const first = { version: 2, context: 'first', policy: 'first', task: 'first', checkpoint: { requestId: 'request', tasks: { t: 'first-evidence' } } }, next = { ...first, context: 'next', checkpoint: { requestId: 'request', tasks: { t: 'new-evidence' } } };
  const response = async () => ({ ok: true, text: async () => JSON.stringify({ choices: [{ message: { content: 'Verified report' } }] }) });
  let runtime;
  try {
    runtime = createAgentSessions(job, { apiFetch: response });
    await runtime.request(member, () => 'Initial context', 1, false, {}, first); runtime.close();
    runtime = createAgentSessions(job, { apiFetch: async () => { throw new Error('Fixture send failed'); } });
    await assert.rejects(runtime.request(member, record => { assert.deepEqual(record.promptState, first); return 'Changed context'; }, 2, false, {}, next));
    runtime.close();
    runtime = createAgentSessions(job, { apiFetch: response });
    await runtime.request(member, record => { assert.deepEqual(record.promptState, first); assert.equal(record.cursor, 1); return 'Resend changed context'; }, 2, false, {}, next);
  } finally { runtime?.close(); rmSync(path, { recursive: true, force: true }); }
});

test('per-agent timeout interrupts Codex, Claude and ACP, including detached owned command descendants', async t => {
  const root = mkdtempSync('/tmp/tm-agent-timeout-');
  const { mkdirSync, readFileSync, existsSync } = await import('node:fs');
  const { spawn } = await import('node:child_process');
  const standalone = spawn(process.execPath, ['-e', 'setInterval(()=>{},1000)'], { detached: true, stdio: 'ignore' });
  t.after(() => { try { process.kill(-standalone.pid, 'SIGKILL'); } catch {} rmSync(root, { recursive: true, force: true }); });
  for (const provider of ['codex','claude','gemini']) {
    const path = join(root, provider); mkdirSync(path);
    const script = join(path, 'fake.cjs'), childFile = join(path, 'child.pid');
    writeFileSync(script, `#!${process.execPath}
const {spawn}=require('node:child_process'), fs=require('node:fs');
let child;
const hang=()=>{if(child)return;child=spawn(process.execPath,['-e','setInterval(()=>{},1000)'],{detached:true,stdio:'ignore'});fs.writeFileSync(${JSON.stringify(childFile)},String(child.pid));};
require('node:readline').createInterface({input:process.stdin}).on('line',line=>{
 const m=JSON.parse(line), send=result=>console.log(JSON.stringify({id:m.id,result}));
 if(m.method==='initialize')return send({protocolVersion:1,agentCapabilities:{loadSession:true}});
 if(m.method==='thread/start'||m.method==='thread/resume')return send({thread:{id:'fixture-thread'}});
 if(m.method==='session/new'||m.method==='session/load')return send({sessionId:'fixture-acp',modes:{currentModeId:'accept-edits'}});
 if(m.method==='session/set_mode')return send({});
 if(m.method==='turn/start'){send({turn:{id:'fixture-turn'}});hang();}
 if(m.type==='user'||m.method==='session/prompt')hang();
});`, {mode:0o700});
    const member = { id:'agent', name:provider, provider, command:provider==='codex'?process.execPath:script, args:provider==='codex'?[script]:[], scope:{unset:[],values:{}},timeoutSeconds:1 };
    const runtime = createAgentSessions({id:'job',path,cwd:path,leaderId:member.id,members:[member]});
    let child;
    try {
      const started=Date.now();
      await assert.rejects(runtime.request(member,()=> 'hang',0,false,{}),error=>error.code==='AGENT_TIMEOUT'&&error.message.includes('1 giây'));
      assert.ok(Date.now()-started<5000);
      assert.equal(runtime.snapshot()[0].status,'stopped');
      assert.ok(existsSync(childFile));child=Number(readFileSync(childFile,'utf8'));
      for(let i=0;i<25;i++){try{process.kill(child,0);}catch{break;}await new Promise(r=>setTimeout(r,40));}
      assert.throws(()=>process.kill(child,0), {code:'ESRCH'});
      assert.doesNotThrow(()=>process.kill(standalone.pid,0),'unrelated process remains running');
    } finally {runtime.close();if(child)try{process.kill(-child,'SIGKILL')}catch{}}
  }
});

test('per-agent timeout also aborts an in-flight direct API request without acknowledging its context', async () => {
  const path=mkdtempSync('/tmp/tm-agent-api-timeout-'), key=join(path,'key.json');
  writeFileSync(key,JSON.stringify({provider:'codex',apiKey:'PRIVATE_FIXTURE_KEY'}));
  const member={id:'worker',name:'API worker',provider:'codex',connectionMode:'api',model:'fixture',scope:{values:{HARBOR_API_KEY_FILE:key}},timeoutSeconds:1};
  let aborted=false;
  const runtime=createAgentSessions({id:'fixture',path,cwd:path,members:[member]}, {apiFetch:(_url,{signal})=>new Promise((_,reject)=>signal.addEventListener('abort',()=>{aborted=true;reject(new Error('aborted'));},{once:true}))});
  try {
    await assert.rejects(runtime.request(member,()=> 'hang',1,false,{}),{code:'AGENT_TIMEOUT'});
    assert.equal(aborted,true);
    assert.equal(runtime.snapshot()[0].status,'stopped');
  } finally {runtime.close();rmSync(path,{recursive:true,force:true});}
});

test('a missing native steer acknowledgement does not close the underlying agent turn', async () => {
  const path=mkdtempSync('/tmp/tm-steer-nonfatal-'), script=join(path,'fixture.cjs');
  writeFileSync(script,`
const send=v=>console.log(JSON.stringify(v));
require('node:readline').createInterface({input:process.stdin}).on('line',line=>{
 const m=JSON.parse(line);
 if(m.method==='initialize')return send({id:m.id,result:{}});
 if(m.method==='thread/start')return send({id:m.id,result:{thread:{id:'fixture-thread'}}});
 if(m.method==='turn/start'){
  send({id:m.id,result:{turn:{id:'fixture-turn'}}});
  setTimeout(()=>{send({method:'item/completed',params:{threadId:'fixture-thread',item:{type:'agentMessage',text:'Recovered'}}});send({method:'turn/completed',params:{threadId:'fixture-thread',turn:{id:'fixture-turn',status:'completed'}}});},6000);
 }
 // Intentionally omit the turn/steer acknowledgement.
});`);
  const member={id:'agent',name:'Fixture',provider:'codex',command:process.execPath,args:[script],scope:{unset:[],values:{}},timeoutSeconds:12};
  const runtime=createAgentSessions({id:'job',path,cwd:path,leaderId:member.id,members:[member]});
  try {
    const turn=runtime.request(member,()=> 'long work',0,false,{});
    await new Promise(r=>setTimeout(r,300));
    assert.equal(runtime.snapshot()[0].status,'running');
    await assert.rejects(runtime.steer(member.id,'progress?'),/turn\/steer/);
    assert.equal(runtime.snapshot()[0].status,'running');
    assert.equal(await turn,'Recovered');
    assert.equal(runtime.snapshot()[0].status,'ready');
  } finally {runtime.close();rmSync(path,{recursive:true,force:true});}
});
