import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { teamCommandPreview, safeActivityCommandName, safeActivityToolName, safeActivitySkillName } from '../shared/team-command-preview.js';
import { readPromptLog } from '../server/modules/teams/team-prompt-log.js';
import { createTurnActivity, sanitizeLiveActivity } from '../server/modules/agents/live-activity.js';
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
      const runtime = createAgentSessions({ id: 'fixture-team', requestId: 'native-'+provider, path, cwd: path, members: [member] });
      const events = [], started = Promise.withResolvers();
      runtime.onActivity = event => { events.push(event); if (event.kind === 'read' && event.status === 'started') started.resolve(); };
      try {
        let finished = false;
        const turn = runtime.request(member, () => 'Run task', 0, false, {}).finally(() => { finished = true; });
        await Promise.race([started.promise, turn]);
        assert.equal(finished, false, provider);
        assert.equal(await turn, 'OK', provider);
        const response = events.find(e=>e.kind==='response');
        assert.equal(response.agentId,provider);
        assert.equal(response.detail.responseRequestId,'native-'+provider);
        const audit=readPromptLog(path,response.detail.promptLogId);
        assert.equal(audit.response,'OK');
        assert.equal(audit.agentId,provider);
        assert.equal(audit.requestId,'native-'+provider);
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
  tracker.claude({type:'assistant',message:{content:[{type:'tool_use',id:'cl',name:'Bash',input:{command:'ls -la /project',notCommand:'INTERNAL'}}]}});
  assert.equal(events.at(-1).detail.command,'ls -la /project');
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


test('safe native CLI previews preserve user RTK proxy example, scoped paths and builds; private arguments stay hidden',()=>{
  const cwd='/project', preview=value=>teamCommandPreview(value,{cwd});
  for(const command of [
    "/bin/zsh -lc 'rtk proxy node studio/kitten.mjs .venv/lib/python*/site-packages/imageio_ffmpeg/binaries/ffmpeg-*'",
    "/bin/zsh -lc 'cd /project && rtk git status --short'",
    'rtk git diff --stat', 'python3 -m py_compile src/app.py','rtk python3 scripts/build.py assets/image.png',
    'npm run build','go test ./...','cargo check --all-targets','gcc -c src/main.c -o build/main.o',
    'rg --files src','head -n 10 src/main.js',"sed -n '1,24p' src/main.js",'cp src/a.js src/b.js',
  ]) {
    const result=preview(command);assert.equal(result.command,command,command);assert.ok(safeActivityCommandName(result.commandName));
  }
  const examples=[
    ['python3 -c "print(567890)"','python3'],['node -e "console.log(987654)"','node'],
    ['echo 123456','echo'],['printf "private-note"','printf'],
    ['git commit -m "private-message"','git commit'],['curl --data "x=567890" https://example.test','curl'],
    ['rg -n "private-name" src','rg -n'],['npm run private-job','npm run'],
    ['rtk proxy node studio/kitten.mjs 456789','rtk proxy node'],
    ['cat /outside/private.txt','cat'],['cat /project/.env','cat'],
    ['sudo -S cat /project/a.js','sudo'],['git status > /project/a.txt','git status'],
    ["ls '&&' git status",'ls']
  ];
  for(const [command,name]of examples){const result=preview(command);assert.equal(result.commandHidden,true,command);assert.equal(result.command,undefined,command);assert.equal(result.commandName,name,command);}
  assert.equal(preview('CUSTOM_AUTH=1234 git status').command,undefined);
  assert.equal(preview('curl https://example.test?pin=123456').command,undefined);
  const nested='rtk '.repeat(3000)+'git status';assert.equal(preview(nested).commandHidden,true);
  assert.equal(safeActivityCommandName('fake password'),undefined);
  assert.equal(safeActivityToolName('filesystem/read_file'),'filesystem/read_file');
  assert.equal(safeActivityToolName('mcp__filesystem__read_file'),'mcp__filesystem__read_file');
  assert.equal(safeActivityToolName('Bearer 123456'),undefined);
  assert.equal(safeActivitySkillName('foo:bar'),'foo:bar');
});

test('structured tool names and skill reads use authoritative provider metadata, never raw paths/input/output or generic text',()=>{
  const events=[], tracker=createTurnActivity('worker',event=>events.push(event),'/project');
  const codex=(method,item)=>tracker.codex({method,params:{item}});
  codex('item/started',{id:'skill',type:'commandExecution',command:"/bin/zsh -lc 'rtk read /home/owner/.agents/skills/video-tools/SKILL.md'",commandActions:[{type:'read',path:'/home/owner/.agents/skills/video-tools/SKILL.md',command:'rtk read /home/owner/.agents/skills/video-tools/SKILL.md'}]});
  assert.equal(events.at(-1).detail.skillName,'video-tools');
  assert.equal(events.at(-1).detail.commandHidden,true);
  assert.equal(events.at(-1).detail.paths,undefined);
  codex('item/started',{id:'list',type:'commandExecution',command:'ls /home/owner/.codex/skills',commandActions:[{type:'listFiles',path:'/home/owner/.codex/skills'}]});
  assert.equal(events.at(-1).detail.skillName,undefined);
  codex('item/started',{id:'collab',type:'collabAgentToolCall',tool:'spawnAgent',prompt:'PRIVATE_PROMPT',senderThreadId:'PRIVATE_THREAD'});
  assert.equal(events.at(-1).detail.toolName,'spawnAgent');
  codex('item/started',{id:'mcp',type:'mcpToolCall',server:'filesystem',tool:'read_file',arguments:{path:'PRIVATE_INPUT'}});
  assert.equal(events.at(-1).detail.toolName,'filesystem/read_file');
  codex('item/completed',{id:'mcp',type:'mcpToolCall',server:'filesystem',tool:'read_file',durationMs:250,result:{raw:'PRIVATE_OUTPUT'}});
  assert.equal(events.at(-1).detail.durationMs,250);
  codex('item/completed',{id:'dynamic',type:'dynamicToolCall',namespace:'harbor',tool:'inspect',success:false,contentItems:['PRIVATE_OUTPUT']});
  assert.equal(events.at(-1).detail.toolName,'harbor/inspect');assert.equal(events.at(-1).status,'failed');
  codex('item/completed',{id:'sub',type:'subAgentActivity',kind:'completed',agentThreadId:'PRIVATE_THREAD',agentPath:'PRIVATE_PATH'});
  assert.equal(events.at(-1).detail.toolName,'subAgent/completed');
  tracker.claude({type:'assistant',message:{content:[{type:'tool_use',id:'skill-explicit',name:'Skill',input:{skill:'video-tools',args:'PRIVATE_PROMPT'}}]}});
  assert.equal(events.at(-1).detail.skillName,'video-tools');
  tracker.claude({type:'assistant',message:{content:[{type:'tool_use',id:'skill-file',name:'Read',input:{file_path:'/home/owner/.codex/skills/caveman/SKILL.md'}}]}});
  assert.equal(events.at(-1).detail.skillName,'caveman');
  tracker.acp({method:'session/update',params:{update:{sessionUpdate:'tool_call',toolCallId:'acp-skill',kind:'read',status:'in_progress',locations:[{path:'/outside/skills/fixture/SKILL.md'}],title:'PRIVATE_TITLE',rawInput:'PRIVATE_INPUT'}}});
  assert.equal(events.at(-1).detail.skillName,'fixture');
  for(let i=0;i<8;i++)codex('item/completed',{type:'agentMessage',id:'msg'+i,text:'PRIVATE_TEXT'});
  assert.equal(events.filter(event=>event.kind==='processing').length,1);
  tracker.finish(true);
  assert.doesNotMatch(JSON.stringify(events),/PRIVATE_|home\/owner|outside/);
});


test('legacy activity snapshot is sanitized at read time, without accepting other request/agent IDs or arbitrary persisted details',()=>{
  const base={id:'11111111-2222-4333-8444-555555555555',agentId:'agent',kind:'command',status:'started',at:'2026-12-22T11:00:00.000Z'};
  const activity={requestId:'req',events:[
    {...base,detail:{command:'rtk git status --short',paths:['src/main.js','../outside','src/.env'],tool:'commandExecution',output:'PRIVATE_OUTPUT'},raw:'PRIVATE_RAW'},
    {...base,id:'11111111-2222-4333-8444-555555555556',detail:{command:'echo 123456',toolName:'PRIVATE SECRET',skillName:'../private'}},
    {...base,id:'PRIVATE_ID',detail:{command:'pwd'}},
    {...base,id:'11111111-2222-4333-8444-555555555557',agentId:'outsider',detail:{command:'pwd'}},
  ]};
  const result=sanitizeLiveActivity(activity,{cwd:'/project',requestId:'req',agentIds:['agent']});
  assert.equal(result.events.length,2);
  assert.equal(result.events[0].detail.command,'rtk git status --short');
  assert.deepEqual(result.events[0].detail.paths,['src/main.js']);
  assert.equal(result.events[1].detail.commandName,'echo');
  assert.equal(result.events[1].detail.commandHidden,true);
  assert.doesNotMatch(JSON.stringify(result),/PRIVATE|123456|outside|\.env/);
  assert.equal(sanitizeLiveActivity(activity,{cwd:'/project',requestId:'different',agentIds:['agent']}),undefined);
});

test('rule/skill evidence is attributed only to actual native read or explicit invocation, not configuration, writes, listings, or reasoning',()=>{
  const events=[],tracker=createTurnActivity('worker',event=>events.push(event),'/project');
  const codex=(method,item)=>tracker.codex({method,params:{item}});
  const claude=(content,type='assistant')=>tracker.claude({type,message:{content}});
  const acp=update=>tracker.acp({method:'session/update',params:{update}});
  codex('item/started',{id:'rule',type:'commandExecution',command:"/bin/zsh -lc 'rtk read /private/home/rules/build.md'",commandActions:[{type:'read',path:'/private/home/rules/build.md'}]});
  assert.equal(events.at(-1).detail.ruleName,'rules/build.md');
  assert.equal(events.at(-1).detail.ruleEvidence,'read');
  assert.equal(events.at(-1).detail.commandHidden,true);
  assert.equal(events.at(-1).detail.paths,undefined);
  codex('item/completed',{id:'rule',type:'commandExecution',exitCode:0});
  assert.equal(events.at(-1).detail.ruleEvidence,'read');
  assert.equal(events.at(-1).status,'completed');
  codex('item/started',{id:'configured',type:'agentMessage',text:'rules/build.md is configured'});
  assert.equal(events.at(-1).detail.ruleName,undefined);
  codex('item/started',{id:'list',type:'commandExecution',command:'ls /private/home/rules',commandActions:[{type:'listFiles',path:'/private/home/rules/build.md'}]});
  assert.equal(events.at(-1).detail.ruleName,undefined);
  codex('item/completed',{id:'edit',type:'fileChange',changes:[{path:'AGENTS.md'}]});
  assert.equal(events.at(-1).detail.ruleName,undefined);
  claude([{type:'tool_use',name:'Skill',id:'cl-skill',input:{skill:'video-tools',args:'PRIVATE_ARGS'}}]);
  assert.equal(events.at(-1).detail.skillName,'video-tools');
  assert.equal(events.at(-1).detail.skillEvidence,'invoked');
  claude([{type:'tool_result',tool_use_id:'cl-skill',is_error:true,content:'PRIVATE_ERROR'}],'user');
  assert.equal(events.at(-1).status,'failed');
  assert.equal(events.at(-1).detail.skillEvidence,'invoked');
  claude([{type:'tool_use',name:'Read',id:'cl-rule',input:{file_path:'/private/home/CLAUDE.md'}}]);
  assert.equal(events.at(-1).detail.ruleName,'CLAUDE.md');
  claude([{type:'tool_use',name:'Read',id:'cl-skill-read',input:{file_path:'/private/home/skills/video-tools/SKILL.md'}}]);
  assert.equal(events.at(-1).detail.skillEvidence,'read');
  acp({sessionUpdate:'tool_call',toolCallId:'acp-rule',kind:'read',status:'in_progress',locations:[{path:'/private/home/GEMINI.md'}],title:'PRIVATE_TITLE'});
  assert.equal(events.at(-1).detail.ruleName,'GEMINI.md');
  acp({sessionUpdate:'tool_call_update',toolCallId:'acp-rule',status:'completed',rawOutput:'PRIVATE_RESULT'});
  assert.equal(events.at(-1).detail.ruleEvidence,'read');
  tracker.api('api-rule','read_file','completed',{path:'C:\\private\\rules\\quality.markdown',content:'PRIVATE_CONTENT'});
  assert.equal(events.at(-1).detail.ruleName,'rules/quality.markdown');
  tracker.api('api-not-rule','read_file','completed',{path:'/project/README.md'});
  assert.equal(events.at(-1).detail.ruleName,undefined);
  assert.doesNotMatch(JSON.stringify(events),/PRIVATE_|private\/home|private\\\\rules/);
  const projected=sanitizeLiveActivity({requestId:'req',events},{cwd:'/project',requestId:'req',agentIds:['worker']});
  assert.equal(projected.events.find(e=>e.detail.ruleName==='rules/build.md').detail.ruleEvidence,'read');
  assert.equal(projected.events.find(e=>e.detail.skillName==='video-tools'&&e.status==='failed').detail.skillEvidence,'invoked');
  const invalid={...events[0],detail:{ruleName:'../../private/AGENTS.md',ruleEvidence:'read',skillName:'video-tools',skillEvidence:'applied'}};
  const sanitized=sanitizeLiveActivity({requestId:'req',events:[invalid]},{cwd:'/project',requestId:'req',agentIds:['worker']}).events[0].detail;
  assert.equal(sanitized.ruleName,undefined);
  assert.equal(sanitized.skillName,'video-tools');
  assert.equal(sanitized.skillEvidence,undefined);
});

test('recognized read commands report only safe rule labels, never arbitrary arguments or credential-like names',()=>{
  for(const name of ['AGENTS.md','AGENTS.override.md','CLAUDE.md','GEMINI.md','RTK.md','RULES.md','INSTRUCTIONS.md','GUIDELINES.md','build-rule.md']){
    const result=teamCommandPreview('cat /private/path/'+name,{cwd:'/project'});
    assert.equal(result.ruleName,name);
    assert.equal(result.ruleEvidence,'read');
    assert.equal(result.command,undefined);
  }
  const nested=teamCommandPreview("sed -n '1,20p' /private/rules/project/build.md",{cwd:'/project'});
  assert.equal(nested.ruleName,'rules/build.md');
  const skill=teamCommandPreview('rtk read /home/.agents/skills/caveman/SKILL.md',{cwd:'/project'});
  assert.equal(skill.skillEvidence,'read');
  for(const command of ['ls /private/rules/build.md','echo /private/rules/build.md','cat /private/rules/.hidden.md','cat /private/rules/password.md','cat /private/rules/secret.md','cat /private/rules/SKILL.md','cat /private/rules/../notes.md','cat /private/rules/config.rules','cat /private/role.md','cat --invalid /private/rules/build.md','cat /private/rules/*.md','cat /private/rules/build.md > /tmp/file','sed -i p /private/rules/build.md','cat $(echo /private/rules/build.md)']){
    assert.equal(teamCommandPreview(command,{cwd:'/project'}).ruleName,undefined,command);
  }
});

test('shell built-in read and conditional command segments are not proof of reading a rule',()=>{
 for(const command of ['read AGENTS.md','false && cat AGENTS.md','true || cat AGENTS.md','cat AGENTS.md || true','cat skills/demo/SKILL.md || true']){
  const d=teamCommandPreview(command,{cwd:'/project'});
  assert.equal(d.ruleEvidence,undefined,command);assert.equal(d.skillEvidence,undefined,command);
 }
});
