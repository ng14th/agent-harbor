import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { executionAccess, accessMode, permissionReply } from '../server/modules/teams/team-access.js';
import { createLeaderApprover, approvalDecision } from '../server/modules/teams/team-approval.js';
import { createAgentSessions } from '../server/modules/agents/agent-sessions.js';
import { createApiConversation } from '../server/modules/agents/api-agent.js';
import { runTeam } from '../server/modules/teams/team-runner.js';

test('default workers route approvals to the leader and the leader decides its own Ask leader requests', () => {
  const job = { leaderId: 'leader' };
  assert.equal(executionAccess({ id: 'worker' }, job, false), 'ask-leader');
  assert.equal(executionAccess({ id: 'worker', accessMode: 'ask-leader' }, job, false), 'ask-leader');
  assert.equal(executionAccess({ id: 'leader', accessMode: 'ask-leader' }, job, true), 'full-access');
  assert.equal(executionAccess({ id: 'leader', accessMode: 'default' }, job, true), 'default');
  for (const value of [null, '', 'full', '__proto__']) assert.throws(() => accessMode(value));
});

test('permission replies grant only the requested action/turn and never choose allow-always', async () => {
  for (const approved of [true, false]) {
    assert.deepEqual((await permissionReply('codex', { id: 1, method: 'item/fileChange/requestApproval' }, async () => approved)).result, { decision: approved ? 'accept' : 'decline' });
    const request = { id: 2, method: 'item/permissions/requestApproval', params: { permissions: { network: { enabled: true }, fileSystem: null } } };
    assert.deepEqual((await permissionReply('codex', request, async () => approved)).result, { permissions: approved ? { network: { enabled: true } } : {}, scope: 'turn' });
    const gemini = await permissionReply('gemini', { id: 3, method: 'session/request_permission', params: { options: [{ kind: 'allow_always', optionId: 'always' }, { kind: 'allow_once', optionId: 'once' }] } }, async () => approved);
    assert.deepEqual(gemini.result.outcome, approved ? { outcome: 'selected', optionId: 'once' } : { outcome: 'cancelled' });
    const claude = await permissionReply('claude', { type: 'control_request', request_id: 'r', request: { subtype: 'can_use_tool', tool_name: 'Write', input: { file_path: '/tmp/file', content: 'text' } } }, async () => approved);
    assert.equal(claude.response.response.behavior, approved ? 'allow' : 'deny');
    assert.equal(claude.response.request_id, 'r');
  }
  const noOnce = await permissionReply('gemini', { id: 1, method: 'session/request_permission', params: { options: [{ kind: 'allow_always', optionId: 'always' }] } }, () => { throw new Error('Must not grant session-wide permission'); });
  assert.equal(noOnce.result.outcome.outcome, 'cancelled');
});

test('leader review is read-only, logs each request/decision, and denies invalid replies, errors and timeouts', async () => {
  const path = mkdtempSync('/tmp/tm-review-'), events = [], worker = { id: 'worker' };
  const job = { id: 'review-session', requestId: 'review-request', path, leaderId: 'leader', members: [{ id: 'leader', accessMode: 'full-access', instructions: 'Review carefully' }] };
  let answer = '{"approved":true,"reason":"Needed for the task"}', closeCount = 0;
  const reviewer = createLeaderApprover(job, { event: (...args) => events.push(args), runtimeFactory: reviewJob => {
    assert.equal(reviewJob.members[0].accessMode, 'default');
    return { request: async (member, prompt, cursor, structured) => { assert.equal(structured, true); const event=JSON.parse(prompt()).event; assert.equal(event.type,'approval'); assert.equal(event.sessionId,job.id); assert.equal(event.requestId,job.requestId); return answer; }, close: () => closeCount++ };
  } });
  try {
    assert.equal(await reviewer.approve(worker, { method: 'write_file', path: 'result.txt' }), true);
    answer = '{"approved":false,"reason":"Outside task"}';
    assert.equal(await reviewer.approve(worker, { command: 'delete unrelated data' }), false);
    answer = '{"approved":"true","reason":"bad type"}';
    assert.equal(await reviewer.approve(worker, { method: 'write_file' }), false);
    assert.equal(events.length, 6); assert.equal(closeCount, 3);
    reviewer.close(); assert.equal(await reviewer.approve(worker, {}), false);
    assert.throws(() => approvalDecision('yes'));
    const timeout = createLeaderApprover(job, { timeoutMs: 5, runtimeFactory: () => ({ request: () => new Promise(() => {}), close: () => closeCount++ }) });
    assert.equal(await timeout.approve(worker, { method: 'write_file' }), false); timeout.close();
    assert.equal(closeCount, 4);
  } finally { reviewer.close(); rmSync(path, { recursive: true, force: true }); }
});

const cliFixture = `#!${process.execPath}
const fs=require('node:fs'),path=require('node:path');
const provider=path.basename(process.argv[1]),args=process.argv.slice(2),trace=process.env.FIXTURE_TRACE,artifact=process.env.FIXTURE_ARTIFACT;
fs.writeFileSync(trace,JSON.stringify({args}));
const send=m=>console.log(JSON.stringify(m));let pending='',turn,session='fixture-session',claudeId=args[args.indexOf('--session-id')+1];
function complete(allowed){if(allowed)fs.writeFileSync(artifact,'APPROVED');
 if(provider==='claude')send({type:'result',session_id:claudeId,result:allowed?'allowed':'denied'});
 if(provider==='codex'){send({method:'item/completed',params:{threadId:session,item:{type:'agentMessage',text:allowed?'allowed':'denied'}}});send({method:'turn/completed',params:{threadId:session,turn:{id:'turn',status:'completed'}}});}
 if(provider==='gemini'){if(allowed||!process.env.FIXTURE_EMPTY_ON_DENIAL)send({method:'session/update',params:{sessionId:session,update:{sessionUpdate:'agent_message_chunk',content:{type:'text',text:allowed?'allowed':'denied'}}}});send({id:turn,result:{stopReason:'end_turn'}});}
}
process.stdin.setEncoding('utf8');process.stdin.on('data',chunk=>{pending+=chunk;const lines=pending.split('\\n');pending=lines.pop();for(const line of lines){const m=JSON.parse(line);
 if(m.method==='initialize')send({id:m.id,result:provider==='gemini'?{protocolVersion:1}: {}});
 if(m.method==='thread/start'){fs.writeFileSync(trace,JSON.stringify({args,settings:m.params}));send({id:m.id,result:{thread:{id:session}}});}
 if(m.method==='session/new')send({id:m.id,result:{sessionId:session,modes:{currentModeId:'default'}}});
 if(m.method==='session/set_mode'){fs.writeFileSync(trace,JSON.stringify({args,mode:m.params.modeId}));send({id:m.id,result:{}});}
 if(m.method==='turn/start'){const cfg=JSON.parse(fs.readFileSync(trace));cfg.turn=m.params;fs.writeFileSync(trace,JSON.stringify(cfg));send({id:m.id,result:{turn:{id:'turn'}}});send({id:900,method:'item/commandExecution/requestApproval',params:{threadId:session,command:'write fixture artifact'}});}
 if(m.method==='session/prompt'){turn=m.id;send({id:900,method:'session/request_permission',params:{sessionId:session,toolCall:{title:'Write fixture artifact'},options:[{kind:'allow_always',optionId:'always'},{kind:'allow_once',optionId:'once'}]}});}
 if(m.type==='user')send({type:'control_request',request_id:'permission',request:{subtype:'can_use_tool',tool_name:'Bash',input:{command:'write fixture artifact'}}});
 if(m.type==='control_response')complete(m.response.response.behavior==='allow');
 if(m.id===900&&!m.method)complete(provider==='codex'?m.result.decision==='accept':m.result.outcome.optionId==='once');
}});
`;
for (const provider of ['codex', 'claude', 'gemini']) test(`${provider} native transport waits for leader approval, denies rejected work, and enables full access only when selected`, async () => {
  const root = mkdtempSync('/tmp/tm-permissions-');
  try {
    const command = join(root, provider); writeFileSync(command, cliFixture, { mode: 0o700 });
    const cases = [
      ['default', false, false, false], ['default', true, false, true],
      ['ask-leader', false, false, true], ['ask-leader', true, false, true],
      ['full-access', false, false, true], ['full-access', true, false, false], ['default', true, true, true],
    ];
    for (const [i, [mode, approved, isLeader, fullServerAccess]] of cases.entries()) {
      const path = join(root, String(i)); mkdirSync(path);
      const artifact = join(path, 'artifact'), trace = join(path, 'trace.json');
      const member = { id: isLeader ? 'leader' : 'worker', name: provider, provider, accessMode: mode, command, model: 'default', args: [], scope: { unset: [], values: { FIXTURE_ARTIFACT: artifact, FIXTURE_TRACE: trace } } };
      const full = isLeader || mode === 'full-access';
      const expectedAllowed = full || approved;
      const emptyOnDenial = provider === 'gemini' && mode === 'ask-leader' && !approved;
      if (emptyOnDenial) member.scope.values.FIXTURE_EMPTY_ON_DENIAL = '1';
      const runtime = createAgentSessions({ id: 'fixture', path, cwd: root, leaderId: 'leader', members: [member], fullServerAccess });
      let requests = 0;
      runtime.onApproval = async () => { requests++; assert.equal(existsSync(artifact), false); return approved; };
      try {
        const pending = runtime.request(member, () => 'Perform fixture action', 0, false, {});
        if (emptyOnDenial) await assert.rejects(pending, /thao tác không được phê duyệt/);
        else assert.equal(await pending, expectedAllowed ? 'allowed' : 'denied');
        assert.equal(existsSync(artifact), expectedAllowed);
        assert.equal(requests, full ? 0 : 1);
        const config = JSON.parse(readFileSync(trace, 'utf8'));
        if (provider === 'codex') {
          assert.equal(config.settings.sandbox, full ? 'danger-full-access' : mode === 'ask-leader' ? 'read-only' : 'workspace-write');
          assert.equal(config.settings.approvalPolicy, full ? 'never' : 'on-request');
          assert.equal(config.turn.approvalPolicy, config.settings.approvalPolicy);
          if (!full) assert.equal(config.settings.approvalsReviewer, 'user');
        }
        if (provider === 'claude') {
          assert.equal(config.args[config.args.indexOf('--permission-mode') + 1], full ? 'bypassPermissions' : mode === 'ask-leader' ? 'default' : 'acceptEdits');
          assert.equal(config.args[config.args.indexOf('--permission-prompt-tool') + 1], 'stdio');
        }
        if (provider === 'gemini') {
          assert.equal(config.args[0], 'acp');
          assert.equal(config.args.includes('--dangerously-skip-permissions'), full);
          assert.equal(config.mode || 'default', full || mode === 'ask-leader' ? 'default' : 'accept-edits');
        }
      } finally { runtime.close(); }
    }
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('API file writes remain blocked until a leader approves, including when approval is unavailable', async () => {
  const root = mkdtempSync('/tmp/tm-api-approval-');
  try {
    const credentialFile = join(root, 'credential'); writeFileSync(credentialFile, '{"provider":"codex","apiKey":"fixture"}');
    for (const approved of [false, true]) {
      let turn = 0, approvals = 0;
      const api = createApiConversation({ provider: 'codex', model: 'fixture', credentialFile, file: join(root, 'api-' + approved + '.json'), sessionId: 'fixture', cwd: root,
        authorizeWrite: async () => { approvals++; assert.equal(existsSync(join(root, 'result.txt')), false); return approved; },
        fetcher: async () => new Response(JSON.stringify({ choices: [{ finish_reason: 'stop', message: turn++ ? { content: 'Done' } : { content: null, tool_calls: [{ id: 'call', function: { name: 'write_file', arguments: '{"path":"result.txt","content":"APPROVED"}' } }] } }] }), { status: 200 }),
      });
      await api.request('Write the result'); assert.equal(approvals, 1); assert.equal(existsSync(join(root, 'result.txt')), approved); api.close();
    }
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('a running team routes native worker permissions to a separate leader review and records the decision before execution', async () => {
  const root = mkdtempSync('/tmp/tm-leader-gate-');
  const script = `#!${process.execPath}
const fs=require('node:fs'),crypto=require('node:crypto');let buffer='',turns=0,session=crypto.randomUUID();const send=m=>console.log(JSON.stringify(m));
function finish(answer){send({method:'item/completed',params:{threadId:session,item:{type:'agentMessage',text:answer}}});send({method:'turn/completed',params:{threadId:session,turn:{id:'turn',status:'completed'}}});}
process.stdin.setEncoding('utf8');process.stdin.on('data',chunk=>{buffer+=chunk;const lines=buffer.split('\\n');buffer=lines.pop();for(const line of lines){const m=JSON.parse(line);
 if(m.method==='initialize')send({id:m.id,result:{}});
 if(m.method==='thread/start'){fs.appendFileSync(process.env.TRACE,JSON.stringify(m.params)+'\\n');send({id:m.id,result:{thread:{id:session}}});}
 if(m.method==='turn/start'){
  send({id:m.id,result:{turn:{id:'turn'}}});
  if(m.params.outputSchema?.properties.approved){
   if(fs.existsSync(process.env.ARTIFACT))process.exit(7);
   fs.writeFileSync(process.env.REVIEW_PROMPT,m.params.input[0].text);
   setTimeout(()=>finish(JSON.stringify({approved:process.env.APPROVE==='1',reason:'Reviewed exact requested command'})),50);
  }else if(m.params.outputSchema)finish(JSON.stringify(turns++?{action:'finish',result:'Complete',memberId:'',task:''}:{action:'delegate',memberId:'worker',task:'Write approved fixture',result:''}));
  else send({id:900,method:'item/commandExecution/requestApproval',params:{threadId:session,command:'write fixture result'}});
 }
 if(m.id===900&&!m.method){if(m.result.decision==='accept')fs.writeFileSync(process.env.ARTIFACT,'EXECUTED');finish(m.result.decision==='accept'?'Completed approved action':'Leader denied action');}
}});
`;
  try {
    const command = join(root, 'codex'); writeFileSync(command, script, { mode: 0o700 });
    for (const approved of [true, false]) {
      const path = join(root, String(approved)); mkdirSync(path);
      const artifact = join(path, 'artifact'), trace = join(path, 'trace'), prompt = join(path, 'review-prompt');
      const member = { provider: 'codex', command, args: [], model: 'fixture', instructions: 'Review and execute only this task', scope: { unset: [], values: { ARTIFACT: artifact, TRACE: trace, REVIEW_PROMPT: prompt, APPROVE: approved ? '1' : '0' } } };
      const members = [{ ...member, id: 'leader', name: 'Leader', accessMode: 'default' }, { ...member, id: 'worker', name: 'Worker', accessMode: approved ? 'default' : 'ask-leader' }];
      const result = await runTeam({ id: 'fixture', path, cwd: root, leaderId: 'leader', members, fullServerAccess: true, prompt: 'Write fixture result', coordinationPrompt: 'Review relevant actions' });
      assert.equal(result.status, 'completed'); assert.equal(existsSync(artifact), approved);
      const kinds = result.messages.map(message => message.kind);
      assert.ok(kinds.indexOf('approval_request') < kinds.indexOf('approval_decision'));
      assert.ok(kinds.indexOf('approval_decision') < kinds.indexOf('reply'));
      assert.match(result.messages.find(message => message.kind === 'approval_decision').text, approved ? /Cho phép/ : /Từ chối/);
      assert.match(readFileSync(prompt, 'utf8'), /write fixture result/);
      const settings = readFileSync(trace, 'utf8').trim().split('\n').map(JSON.parse);
      assert.deepEqual(settings.map(setting => setting.sandbox), ['danger-full-access', approved ? 'workspace-write' : 'read-only', 'read-only']);
      assert.equal(settings[2].approvalPolicy, 'never');
    }
  } finally { rmSync(root, { recursive: true, force: true }); }
});

for (const event of ['item/started', 'item/fileChange/patchUpdated']) test(`Codex patch approvals include exact paths and diffs from ${event}`, async () => {
  const root = mkdtempSync('/tmp/tm-patch-approval-');
  const changes = [{ path: join(root, 'result.txt'), kind: { type: 'add' }, diff: '+approved content' }];
  const script = join(root, 'fixture.cjs');
  writeFileSync(script, `
    const send = m => console.log(JSON.stringify(m));
    require('node:readline').createInterface({ input: process.stdin }).on('line', line => {
      const m = JSON.parse(line);
      if (m.method === 'initialize') send({ id: m.id, result: {} });
      if (m.method === 'thread/start') send({ id: m.id, result: { thread: { id: 'patch-thread' } } });
      if (m.method === 'turn/start') {
        send({ id: m.id, result: { turn: { id: 'patch-turn' } } });
        send({ method: 'item/started', params: { threadId: 'patch-thread', turnId: 'patch-turn', item: { type: 'fileChange', id: 'patch-item', changes: ${event === 'item/started' ? JSON.stringify(changes) : '[]'}, status: 'inProgress' } } });
        ${event === 'item/fileChange/patchUpdated' ? `send({ method: 'item/fileChange/patchUpdated', params: { threadId: 'patch-thread', turnId: 'patch-turn', itemId: 'patch-item', changes: ${JSON.stringify(changes)} } });` : ''}
        send({ method: 'item/started', params: { threadId: 'other-thread', turnId: 'patch-turn', item: { type: 'fileChange', id: 'patch-item', changes: [{ path: '/unrelated', diff: 'wrong' }] } } });
        send({ id: 900, method: 'item/fileChange/requestApproval', params: { threadId: 'patch-thread', turnId: 'patch-turn', itemId: 'patch-item', reason: null, grantRoot: null } });
      }
      if (m.id === 900 && !m.method) {
        if (m.result.decision === 'accept') require('node:fs').writeFileSync(${JSON.stringify(join(root, 'result.txt'))}, 'approved content');
        send({ method: 'item/completed', params: { threadId: 'patch-thread', turnId: 'patch-turn', item: { type: 'agentMessage', text: m.result.decision } } });
        send({ method: 'turn/completed', params: { threadId: 'patch-thread', turn: { id: 'patch-turn', status: 'completed' } } });
      }
    });
  `);
  const member = { id: 'worker', provider: 'codex', name: 'Worker', accessMode: 'ask-leader', command: process.execPath, args: [script], scope: { unset: [], values: {} } };
  const runtime = createAgentSessions({ path: root, cwd: root, leaderId: 'leader', members: [member] });
  let requested = 0;
  runtime.onApproval = async (_, request) => {
    requested++;
    assert.deepEqual(request.changes, changes);
    assert.equal(existsSync(join(root, 'result.txt')), false);
    return true;
  };
  try {
    assert.equal(await runtime.request(member, () => 'Write authorized file', 0, false, {}), 'accept');
    assert.equal(requested, 1); assert.equal(readFileSync(join(root, 'result.txt'), 'utf8'), 'approved content');
  } finally { runtime.close(); rmSync(root, { recursive: true, force: true }); }
});

test('Employee ownership does not override a trusted Team policy, but legacy restricted jobs remain restricted',()=>{
 const leader={id:'leader',accessMode:'full-access'}, worker={id:'worker',accessMode:'full-access'};
 const legacy={leaderId:'leader',employeeRestricted:true};
 assert.equal(executionAccess(leader,legacy,true),'default');
 assert.equal(executionAccess(worker,legacy,false),'ask-leader');
 const inherited={...legacy,employeeTeamPolicy:true};
 assert.equal(executionAccess(leader,inherited,true),'full-access');
 assert.equal(executionAccess(worker,inherited,false),'full-access');
 assert.equal(executionAccess({...worker,accessMode:'ask-leader'},inherited,false),'ask-leader');
 assert.equal(executionAccess({...leader,accessMode:'default'},inherited,true),'default');
 assert.equal(executionAccess({...leader,accessMode:'default'},{...inherited,fullServerAccess:true},true),'full-access');
 assert.equal(executionAccess({...worker,accessMode:'default'},{...inherited,fullServerAccess:true},false),'ask-leader');
});
