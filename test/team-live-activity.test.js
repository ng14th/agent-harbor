import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { createTurnActivity } from '../server/modules/agents/live-activity.js';
import { createAgentSessions } from '../server/modules/agents/agent-sessions.js';
import { runTeam } from '../server/modules/teams/team-runner.js';

test('provider activity uses only safe enums; real starts/completions have stable IDs and thought/deltas are ignored', () => {
  const events = [];
  const tracker = createTurnActivity('worker', event => events.push(event));
  const codex = (method, item) => tracker.codex({ method, params: { item } });
  codex('item/started', { id: 'secret-id', type: 'commandExecution', commandActions: [{ type: 'read', path: 'SECRET_PATH' }], command: 'SECRET_TOKEN' });
  codex('item/started', { id: 'secret-id', type: 'commandExecution' });
  codex('item/commandExecution/outputDelta', { id: 'secret-id', delta: 'SECRET_OUTPUT' });
  codex('item/completed', { id: 'secret-id', type: 'commandExecution', exitCode: 0 });
  codex('item/started', { id: 'thinking', type: 'reasoning', summary: ['SECRET_THOUGHT'] });
  codex('item/started', { id: 'command', type: 'commandExecution', commandActions: [{ type: 'unknown' }] });
  codex('item/completed', { id: 'command', type: 'commandExecution', exitCode: 1 });
  tracker.claude({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Glob', id: 'claude-id', input: { pattern: 'SECRET_GLOB' } }, { type: 'thinking', thinking: 'SECRET_THOUGHT' }] } });
  tracker.claude({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'claude-id', content: 'SECRET_RESULT' }] } });
  const acp = update => tracker.acp({ method: 'session/update', params: { update } });
  acp({ sessionUpdate: 'tool_call', toolCallId: 'acp-id', kind: 'edit', status: 'pending', title: 'SECRET_TITLE', rawInput: 'SECRET_INPUT' });
  acp({ sessionUpdate: 'tool_call_update', toolCallId: 'acp-id', status: 'in_progress', rawOutput: 'SECRET_OUTPUT' });
  acp({ sessionUpdate: 'tool_call_update', toolCallId: 'acp-id', status: 'completed' });
  acp({ sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: 'SECRET_THOUGHT' } });
  tracker.api('api-id', 'list_directory', 'started');
  tracker.api('api-id', 'list_directory', 'failed');
  assert.deepEqual(events.map(({ kind, status }) => [kind, status]), [
    ['read', 'started'], ['read', 'completed'], ['command', 'started'], ['command', 'failed'],
    ['explore', 'started'], ['explore', 'completed'], ['edit', 'started'], ['edit', 'completed'],
    ['explore', 'started'], ['explore', 'failed'],
  ]);
  for (let i = 0; i < events.length; i += 2) assert.equal(events[i].id, events[i + 1].id);
  assert.doesNotMatch(JSON.stringify(events), /SECRET|secret-id|claude-id|acp-id|api-id/);
  assert.ok(events.every(event => Object.keys(event).every(key => ['agentId','at','id','kind','status','startedAt','endedAt','detail'].includes(key))));
  assert.equal(events[0].startedAt, events[1].startedAt);
  assert.equal(events[1].endedAt, events[1].at);
  assert.equal(events[3].detail.exitCode, 1);
  assert.deepEqual(events[0].detail.actions, ['read']);
});

test('concurrent provider activities persist before worker response, are bounded, and reset per request', { timeout: 5000 }, async () => {
  const path = mkdtempSync('/tmp/team-live-activity-');
  const members = [{ id: 'lead', name: 'Leader' }, { id: 'a', name: 'A' }, { id: 'b', name: 'B' }];
  const job = { path, cwd: path, id: 'session', requestId: 'request-1', prompt: 'Ship', leaderId: 'lead', members };
  let calls = 0;
  const finish = JSON.stringify({ action: 'finish', assignments: [], result: 'Done' });
  const gate = Promise.withResolvers();
  const ready = Promise.withResolvers();
  let workers = 0;
  const runtime = { snapshot: () => [], async request(member, build) {
    const prompt = build({ seeded: false, cursor: 0 });
    assert.doesNotMatch(prompt, /SECRET_PROVIDER_ID/);
    if (member.id === 'lead') return ++calls === 1 ? JSON.stringify({ action: 'delegate', assignments: [{ memberId: 'a', task: 'A' }, { memberId: 'b', task: 'B' }], result: '' }) : finish;
    const tracker = createTurnActivity(member.id, runtime.onActivity);
    for (let i = 0; i < 60; i++) tracker.api('SECRET_PROVIDER_ID:' + i, 'read_file', 'completed');
    tracker.api('same-provider-id', 'read_file', 'started');
    if (++workers === 2) ready.resolve();
    await gate.promise;
    tracker.api('same-provider-id', 'read_file', 'completed'); tracker.finish(true);
    return 'OK';
  } };
  const running = runTeam(job, [], runtime);
  try {
    await ready.promise; await delay(300);
    const saved = JSON.parse(readFileSync(join(path, 'state.json')));
    assert.equal(saved.liveActivity.requestId, 'request-1');
    assert.equal(saved.liveActivity.events.length, 100);
    assert.deepEqual(new Set(saved.liveActivity.events.map(event => event.agentId)), new Set(['a', 'b']));
    const active = saved.liveActivity.events.filter(event => event.status === 'started');
    assert.equal(active.length, 2); assert.notEqual(active[0].id, active[1].id);
    gate.resolve(); const done = await running;
    assert.ok(active.every(event => done.liveActivity.events.find(row => row.id === event.id)?.status === 'completed'));
    assert.doesNotMatch(JSON.stringify(done.messages), /SECRET_PROVIDER_ID|liveActivity/);
    const next = await runTeam({ ...job, requestId: 'request-2' }, done.messages, runtime, done.revision);
    assert.deepEqual(next.liveActivity, { requestId: 'request-2', events: [] });
  } finally { gate.resolve(); await running; rmSync(path, { recursive: true, force: true }); }
});

test('actual CLI stdio adapter events arrive before final answers across Codex, Claude and ACP', { timeout: 8000 }, async () => {
  const path = mkdtempSync('/tmp/team-activity-native-');
  const script = join(path, 'fixture.cjs');
  writeFileSync(script, `#!${process.execPath}
    const send = value => console.log(JSON.stringify(value));
    const provider = process.env.FIXTURE_PROVIDER;
    require('node:readline').createInterface({input:process.stdin}).on('line', line => {
      const m = JSON.parse(line);
      const result = result => send({id:m.id,result});
      if (provider === 'claude' && m.type === 'user') {
        const emit = (type, content) => send({type,session_id:m.session_id,message:{id:'msg',content}});
        emit('assistant',[{type:'tool_use',id:'tool',name:'Read',input:{file_path:'SECRET_PATH'}}]);
        return setTimeout(() => {emit('user',[{type:'tool_result',tool_use_id:'tool',content:'SECRET_CONTENT'}]);send({type:'result',session_id:m.session_id,subtype:'success',result:'OK'});},250);
      }
      if (!m.id) return;
      if (m.method === 'initialize') return result({protocolVersion:1,agentCapabilities:{}});
      if (m.method === 'thread/start') return result({thread:{id:'thread'}});
      if (m.method === 'session/new') return result({sessionId:'thread',modes:{currentModeId:'default'}});
      if (m.method === 'session/set_mode') return result({});
      if (m.method === 'turn/start') {
        result({turn:{id:'turn'}});
        const emit = (method,item) => send({method,params:{threadId:'thread',turnId:'turn',item}});
        emit('item/started',{type:'commandExecution',id:'tool',commandActions:[{type:'read',path:'SECRET_PATH'}],command:'SECRET_COMMAND'});
        return setTimeout(() => {emit('item/completed',{type:'commandExecution',id:'tool',exitCode:0});emit('item/completed',{type:'agentMessage',id:'answer',text:'OK'});send({method:'turn/completed',params:{threadId:'thread',turn:{id:'turn',status:'completed'}}});},250);
      }
      if (m.method === 'session/prompt') {
        const emit = update => send({method:'session/update',params:{sessionId:'thread',update}});
        emit({sessionUpdate:'tool_call',toolCallId:'tool',kind:'read',status:'in_progress',title:'SECRET_PATH'});
        return setTimeout(() => {emit({sessionUpdate:'tool_call_update',toolCallId:'tool',status:'completed'});emit({sessionUpdate:'agent_message_chunk',content:{type:'text',text:'OK'}});result({stopReason:'end_turn'});},250);
      }
    });
  `, { mode: 0o700 });
  try {
    for (const provider of ['codex', 'claude', 'gemini']) {
      const member = { id: provider, name: provider, provider, command: script, args: [], scope: { unset: [], values: { FIXTURE_PROVIDER: provider } } };
      const runtime = createAgentSessions({ path, cwd: path, members: [member] });
      const events = [], started = Promise.withResolvers();
      runtime.onActivity = event => { events.push(event); if (event.kind === 'read' && event.status === 'started') started.resolve(); };
      try {
        let finished = false;
        const turn = runtime.request(member, () => 'Run task', 0, false, {}).finally(() => { finished = true; });
        await Promise.race([started.promise, turn]);
        assert.equal(finished, false, provider);
        assert.equal(await turn, 'OK', provider);
        assert.deepEqual(events.filter(event => event.kind === 'read').map(event => event.status), ['started','completed'], provider);
        assert.doesNotMatch(JSON.stringify(events), /SECRET_/);
      } finally { runtime.close(); }
    }
  } finally { rmSync(path, { recursive: true, force: true }); }
});

test('real tool detail includes safe project paths and numeric metadata but never sensitive command, output or credential paths', () => {
  const events = [], tracker = createTurnActivity('worker', event => events.push(event), '/project');
  const codex = (method, item) => tracker.codex({ method, params: { item } });
  codex('item/started', { id:'read', type:'commandExecution', commandActions:[{type:'read',path:'/project/src/main.js'},{type:'read',path:'/project/.env'},{type:'read',path:'/outside/file.txt'}],command:'RAW_SECRET' });
  codex('item/completed', { id:'read', type:'commandExecution', exitCode:0,durationMs:125,aggregatedOutput:'RAW_SECRET' });
  tracker.claude({type:'assistant',message:{content:[{type:'tool_use',name:'Read',id:'claude',input:{file_path:'/project/docs/guide.md',content:'RAW_SECRET'}}]}});
  tracker.acp({method:'session/update',params:{update:{sessionUpdate:'tool_call',toolCallId:'acp',kind:'edit',status:'pending',locations:[{path:'/project/app.py'}],rawInput:'RAW_SECRET'}}});
  tracker.api('api','read_file','started',{path:'README.md',content:'RAW_SECRET'});
  assert.deepEqual(events[0].detail.paths,['src/main.js']);
  assert.equal(events[1].detail.durationMs,125);
  assert.equal(events[1].detail.exitCode,0);
  assert.deepEqual(events.slice(2).map(event=>event.detail.paths),[['docs/guide.md'],['app.py'],['README.md']]);
  assert.doesNotMatch(JSON.stringify(events), /RAW_SECRET|\.env|outside/);
});

test('actual Codex, Claude Bash and ACP execute commands are previewed before completion; secret-bearing commands are omitted', () => {
  const events=[],tracker=createTurnActivity('worker',event=>events.push(event),'/project');
  const codex=(method,item)=>tracker.codex({method,params:{item}});
  const acp=update=>tracker.acp({method:'session/update',params:{update}});
  const shell="/bin/zsh -lc 'ffmpeg -i /project/input.mov /project/output.mp4'";
  codex('item/started',{id:'c1',type:'commandExecution',command:shell});
  assert.equal(events.at(-1).detail.command,shell);
  codex('item/completed',{id:'c1',type:'commandExecution',exitCode:0});
  assert.equal(events.at(-1).detail.command,shell);
  tracker.claude({type:'assistant',message:{content:[{type:'tool_use',id:'cl',name:'Bash',input:{command:'ls -la /Users/mac-dev05/project/terminal-monitor',notCommand:'INTERNAL'}}]}});
  assert.equal(events.at(-1).detail.command,'ls -la /Users/mac-dev05/project/terminal-monitor');
  acp({sessionUpdate:'tool_call',toolCallId:'ac',kind:'execute',status:'in_progress',rawInput:{command:'pwd',ignored:'INTERNAL'}});
  assert.equal(events.at(-1).detail.command,'pwd');
  acp({sessionUpdate:'tool_call_update',toolCallId:'ac',status:'completed',rawOutput:'INTERNAL'});
  assert.equal(events.at(-1).detail.command,'pwd');
  codex('item/started',{id:'c2',type:'commandExecution',command:'curl -H "Authorization: Bearer fakecred" https://example.test'});
  assert.equal(events.at(-1).detail.commandHidden,true);
  assert.equal(events.at(-1).detail.command,undefined);
  codex('item/started',{id:'c3',type:'commandExecution',command:'curl https://example.test'});
  codex('item/completed',{id:'c3',type:'commandExecution',command:'curl https://user:pass123@example.test',exitCode:0});
  assert.equal(events.at(-1).detail.commandHidden,true);
  assert.equal(events.at(-1).detail.command,undefined);
  assert.doesNotMatch(JSON.stringify(events),/fakecred|pass123|INTERNAL/);
});
