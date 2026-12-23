import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createTeamPrompt } from '../server/modules/teams/team-prompts.js';
import { harnessSchema } from '../server/modules/teams/team-harness.js';
import { workspaceTool } from '../server/modules/agents/api-agent.js';
import { readPromptLog } from '../server/modules/teams/team-prompt-log.js';
import { providerResponseConfig,providerResponseRoute,providerTransportSchema,validateProviderResponseConfig } from '../server/modules/teams/provider-response.js';
import { renderJsonTemplate } from '../server/modules/teams/json-template.js';
import { createAgentSessions } from '../server/modules/agents/agent-sessions.js';

function fixture(t, promptLanguage = 'vi') {
  const path = mkdtempSync('/tmp/harbor-leader-first-'), cwd = join(path, 'workspace');
  mkdirSync(cwd); t.after(() => rmSync(path, { recursive: true, force: true }));
  const members = ['leader', 'worker'].map(id => {
    const folder = join(path, id); mkdirSync(folder);
    writeFileSync(join(folder, 'agent.md'), id + ' role');
    return { id, name: id, path: folder, provider: 'codex', model: 'fixture' };
  });
  const job = { id: 'run', requestId: 'request', path, cwd, leaderId: 'leader', members, promptLanguage,
    prompt: 'Inspect the source', coordinationPrompt: '# Exact configured rule\n\nKeep "all" constraints.\n',
    harnessVersion: 1, leaderSubagentsEnabled: true, leaderSubagentSettings: { maxConcurrent: 2, model: 'fixture-helper', effort: 'low' } };
  const harness = { request: { id: 'request', rounds: 0, tasks: [], requiresWorkerAcceptance: false } };
  const conversation = [{ agentId: 'user', kind: 'task', text: job.prompt }];
  const create = (history = conversation) => createTeamPrompt(job, members[0], history, 'Coordinate this round using the current task, new messages and checkpoint.', harness);
  return { job, harness, conversation, create };
}

test('first Leader request is one JSON payload from the configured format with exact Markdown and runtime values', t => {
  const f = fixture(t), prompt = f.create(), raw = prompt.build({ seeded: false, cursor: 0 }), data = JSON.parse(raw);
  assert.equal(data.rules.content, f.job.coordinationPrompt);
  assert.equal(data.rules.format, 'markdown');
  assert.deepEqual(data.team.leader, { currentAgentId: 'leader', leaderID: 'leader' });
  assert.deepEqual(data.team.member, [{ id: 'worker', name: 'worker', agent_path: join(f.job.members[1].path, 'agent.md') }]);
  assert.equal(data.userTask.content, f.job.prompt);
  assert.equal(data.currentTurn.checkpoint.requestId, 'request');
  assert.equal(data.currentTurn.checkpoint.mode, 'replace');
  assert.deepEqual(data.currentTurn.checkpoint.tasks, []);
  assert.equal(data.subagents.maxConcurrent, 2); assert.equal(data.subagents.model, 'fixture-helper'); assert.equal(data.subagents.effort, 'low');
  assert.equal(data.subagents.enabled, true);
  assert.ok(!Object.hasOwn(data,'response'));
  assert.ok(!('checkpoint' in data)); assert.ok(!('sharedConversation' in data));
  assert.doesNotMatch(raw, /v11 bootstrap|You are the coordinator|SHARED CONVERSATION \(/);
  data.team.member[0].name = 'mutated';
  assert.equal(JSON.parse(f.create().build({})).team.member[0].name, 'worker');
  const follow = f.create().build({ seeded: true, cursor: 1, promptState: prompt.promptState });
  assert.doesNotMatch(follow, /TEAM:|SHARED COORDINATION RULE:/);
  assert.equal(JSON.parse(follow).sharedConversation.firstMessageIndex, 1);
});

test('first Leader English format contains English instructions while preserving user and rule data', t => {
  const f = fixture(t, 'en'), data = JSON.parse(f.create().build({}));
  assert.match(data.instruction, /userTask\.content/);
  assert.match(data.team.instruction, /read.*agent_path/i);
  assert.equal(data.rules.content, f.job.coordinationPrompt);
  assert.doesNotMatch(JSON.stringify(data), /[ăâđêôơưàảãạắằẳẵặấầẩẫậéèẻẽẹếềểễệíìỉĩịóòỏõọốồổỗộớờởỡợúùủũụứừửữựýỳỷỹỵ]/i);
});

test('first Leader includes useful history by reference and retains checkpoint evidence without embedding reports', t => {
  const f = fixture(t), report = 'EXACT WORKER REPORT '.repeat(300);
  f.harness.request.tasks.push({ id: 'inspect', memberId: 'worker', task: 'Inspect', acceptance: 'Cite source', status: 'reported', attempts: [{ report }] });
  const raw = f.create([...f.conversation, { agentId: 'worker', kind: 'reply', text: report }]).build({}), data = JSON.parse(raw);
  assert.ok(data.sharedConversation.path);
  assert.equal(JSON.parse(readFileSync(data.sharedConversation.path, 'utf8'))[1].text, report);
  assert.deepEqual(data.currentTurn.checkpoint.tasks[0].latest.report, { sharedMessageIndex: 1 });
  assert.ok(!raw.includes(report));
});

test('Leader API reads only the listed role files outside its workspace and cannot change them', t => {
  const f = fixture(t), file = join(f.job.members[1].path, 'agent.md');
  const call = (name, args, cwd = f.job.cwd) => workspaceTool(name, args, cwd, [], false, [], {}, undefined, undefined, [file]);
  assert.equal(call('read_file', { path: file }), 'worker role');
  writeFileSync(join(f.job.members[1].path, 'private.md'), 'PRIVATE');
  assert.match(call('read_file', { path: join(f.job.members[1].path, 'private.md') }), /denied/);
  assert.match(call('list_directory', { path: f.job.members[1].path }), /denied/);
  assert.match(call('write_file', { path: file, content: 'Changed' }, f.job.path), /denied/);
  assert.equal(readFileSync(file, 'utf8'), 'worker role');
});

test('first Leader API request can actually read the member role from the JSON prompt', async t => {
  const f = fixture(t), member = f.job.members[0], key = join(f.job.path, 'key.json'), bodies = [];
  writeFileSync(key, JSON.stringify({ provider: 'codex', apiKey: 'fixture-key' }));
  Object.assign(member, { connectionMode: 'api', scope: { values: { HARBOR_API_KEY_FILE: key } } });
  const runtime = createAgentSessions(f.job, { apiFetch: async (_url, options) => {
    const body = JSON.parse(options.body); bodies.push(body);
    const input = JSON.parse(body.messages.find(message => message.role === 'user').content);
    const message = bodies.length === 1
      ? { content: null, tool_calls: [{ id: 'read-role', type: 'function', function: { name: 'read_file', arguments: JSON.stringify({ path: input.team.member[0].agent_path }) } }] }
      : { content: JSON.stringify({ action: 'leader_result', assignments: [], reviews: [], result: 'Read member role' }) };
    return { ok: true, text: async () => JSON.stringify({ choices: [{ message }] }) };
  } });
  t.after(() => runtime.close());
  const prompt = f.create();
  await runtime.request(member, prompt.build, f.conversation.length, true, harnessSchema, prompt.promptState);
  assert.equal(bodies.length, 2);
  assert.equal(bodies[1].messages.at(-1).content, 'worker role');
  assert.ok(!JSON.stringify(bodies[0]).includes('worker role'));
  const parent=readPromptLog(f.job.path).entries.find(entry=>entry.purpose==='turn');
  const logged=readPromptLog(f.job.path,parent.id);
  assert.ok(!logged.payload?.outputSchema);
  const fallback=JSON.parse(logged.prompt).response;
  assert.ok(fallback.instruction);
  assert.ok(!Object.hasOwn(fallback,'schemaSource'));
  assert.deepEqual(fallback.shape.assignments,[{taskId:'string',memberId:'string',task:'string',acceptance:'string'}]);
});

test('first Leader preserves authenticated privilege guidance and recovery facts without exposing credentials', t => {
  const f = fixture(t);
  f.job.fullServerAccess = true;
  f.job.sudoEnvironment = { HARBOR_SUDO_WRAPPER: '/session/sudo', HARBOR_SUDO_TOKEN: 'PRIVATE_SESSION_TOKEN' };
  f.harness.recoveryEvidence = () => [{ taskId: 'inspect', status: 'failed', diagnostic: 'Interrupted tool' }];
  f.harness.denialEvidence = () => [{ taskId: 'inspect', recoveryRounds: 1, limit: 3, denials: [{ reason: 'Denied exact action' }] }];
  const raw = f.create().build({}), data = JSON.parse(raw);
  assert.equal(data.currentTurn.privileges.wrapper, '/session/sudo');
  assert.equal(data.currentTurn.failures.items[0].diagnostic, 'Interrupted tool');
  assert.equal(data.currentTurn.permissionDenials.items[0].denials[0].reason, 'Denied exact action');
  assert.ok(!raw.includes('PRIVATE_SESSION_TOKEN'));
});

test('typed JSON placeholders preserve exact user strings and values; unknown or partial placeholders fail closed',()=>{
  const literal='{{coordination}}\n"quoted"\\unicode Tiếng Việt';
  const value={nested:['{{unfilled}}',true,null,42,{markdown:literal}]};
  const template={content:'{{content}}',value:'{{value}}',flag:'{{flag}}',empty:'{{empty}}'};
  const actual=renderJsonTemplate(template,{content:literal,value,flag:false,empty:null});
  assert.deepEqual(actual,{content:literal,value,flag:false,empty:null});
  assert.notEqual(actual.value,value);
  assert.equal(template.content,'{{content}}');
  assert.throws(()=>renderJsonTemplate({x:'{{missing}}'},{}),/Missing JSON template value/);
  assert.throws(()=>renderJsonTemplate({x:'{{missing}}'},{missing:undefined}),/Missing JSON template value/);
  assert.throws(()=>renderJsonTemplate({x:'prefix {{value}}'},{value:'x'}),/whole value/);
  assert.throws(()=>renderJsonTemplate({x:'{{bad'},{}),/whole value/);
  assert.throws(()=>renderJsonTemplate({'{{key}}':'value'},{key:'x'}),/keys must be static/);
});

for(const language of ['vi','en'])for(const provider of ['codex','claude','gemini'])for(const connectionMode of ['cli','api'])
test('Leader response contract '+language+' '+provider+' '+connectionMode+' retains typed dynamic data and the proper schema source',t=>{
  const f=fixture(t,language),member=f.job.members[0];
  Object.assign(member,{provider,connectionMode});
  f.job.coordinationPrompt='# Exact {{value}}\n\n"quote" and newline.';
  f.job.prompt='Literal {{unfilled}}\n"quote"';
  f.conversation[0].text=f.job.prompt;
  const first=f.create(),raw=first.build({}),data=JSON.parse(raw);
  assert.equal(data.rules.content,f.job.coordinationPrompt);
  assert.equal(data.userTask.content,f.job.prompt);
  const native=connectionMode==='cli'&&['codex','claude'].includes(provider);
  assert.equal(providerResponseRoute(member,true),native?'send':'replace');
  assert.equal(data.currentTurn.checkpoint.requiresWorkerAcceptance,false);
  assert.equal(data.currentTurn.checkpoint.rounds,0);
  assert.ok(Array.isArray(data.team.member)&&Array.isArray(data.currentTurn.checkpoint.tasks));
  assert.equal(data.subagents.enabled,true);
  if(native)assert.ok(!Object.hasOwn(data,'response'));
  else assert.deepEqual(data.response.shape,{
    action:{enum:harnessSchema.properties.action.enum},
    assignments:[{taskId:'string',memberId:'string',task:'string',acceptance:'string'}],
    reviews:[{taskId:'string',passed:'boolean',evidence:'string'}],result:'string',estimate:{anyOf:[{lowSeconds:'integer',highSeconds:'integer'},null]},
  });
  // Template markers in supplied user text remain literal; all other markers
  // must have been replaced by actual JSON values.
  const copied={...data,rules:{...data.rules,content:''},userTask:{...data.userTask,content:''}};
  assert.doesNotMatch(JSON.stringify(copied),/\{\{[^{}]+\}\}/);
  const follow=JSON.parse(first.build({seeded:true,cursor:1,promptState:first.promptState}));
  for(const key of ['rules','team','taskRules','references','response','userTask','instruction'])assert.ok(!Object.hasOwn(follow,key));
  assert.ok(!Object.hasOwn(follow.currentTurn,'instruction'));
  assert.ok(!Object.hasOwn(follow.currentTurn.checkpoint,'instruction'));
});


test('provider routing is explicit; API/ACP and unstructured workers cannot send a transport schema',()=>{
  assert.deepEqual(providerResponseConfig,{codex:{response:'send'},claude:{response:'send'},antigravity:{response:'replace'},api:{response:'replace'}});
  for(const provider of ['codex','claude','gemini','antigravity']){
    assert.equal(providerResponseRoute({provider,connectionMode:'api'},true),'replace');
    assert.equal(providerResponseRoute({provider},false),'replace');
    assert.equal(providerTransportSchema({provider},false,harnessSchema),undefined);
    assert.equal(providerTransportSchema({provider,connectionMode:'api'},true,harnessSchema),undefined);
  }
  for(const provider of ['codex','claude']){
    assert.equal(providerTransportSchema({provider},true,harnessSchema),harnessSchema);
    assert.throws(()=>providerTransportSchema({provider},true,undefined),/Missing structured transport/);
  }
  for(const key of ['api','antigravity'])assert.throws(()=>validateProviderResponseConfig({...providerResponseConfig,[key]:{response:'send'}}),/Invalid provider response routing/);
  assert.throws(()=>validateProviderResponseConfig({...providerResponseConfig,codex:{response:'invalid'}}),/Invalid provider response routing/);
});

test('response route changes re-bootstrap schema shape and preserve acknowledged user task and checkpoint',t=>{
  const f=fixture(t),member=f.job.members[0];
  const first=f.create();assert.ok(!Object.hasOwn(JSON.parse(first.build({})),'response'));
  const saved={seeded:true,cursor:1,promptState:first.promptState};
  member.connectionMode='api';
  const changed=f.create(),payload=JSON.parse(changed.build(saved));
  assert.ok(payload.response.shape);assert.ok(payload.rules);assert.equal(payload.userTask.content,f.job.prompt);
  assert.notEqual(changed.promptState.context,first.promptState.context);
  const follow=JSON.parse(changed.build({seeded:true,cursor:1,promptState:changed.promptState}));
  assert.ok(!Object.hasOwn(follow,'response'));
});


test('typed source descriptors return only real arrays/objects, never render documentation placeholders or discard extra fields',()=>{
  const source={
    rows:{$template:'value',type:'array',items:{id:'{{exampleId}}',optional:'{{exampleOptional}}'},itemType:'object',instruction:'Source only',value:'{{rows}}'},
    object:{$template:'value',type:'object',object:{text:'{{exampleText}}'},variants:{alt:'{{neverResolved}}'},value:'{{object}}'},
  };
  const literal={id:'real',extra:['{{literal}}'],nested:{$template:'real-data',type:'array',value:'{{userText}}'}};
  const rows=[literal],object={text:'actual',optional:false};
  const rendered=renderJsonTemplate(source,{rows,object});
  assert.deepEqual(rendered,{rows,object});
  assert.notEqual(rendered.rows,rows);assert.notEqual(rendered.rows[0],literal);
  assert.throws(()=>renderJsonTemplate(source,{rows:'not an array',object}),/Wrong JSON template value type/);
  assert.throws(()=>renderJsonTemplate(source,{rows:[null],object}),/Wrong JSON template array item type/);
  assert.throws(()=>renderJsonTemplate(source,{rows,object:[]}),/Wrong JSON template value type/);
  assert.throws(()=>renderJsonTemplate(source,{rows}),/Missing JSON template value/);
  assert.throws(()=>renderJsonTemplate({x:{$template:'value',type:'array',items:{},value:'prefix {{rows}}'}},{rows}),/Invalid JSON template descriptor/);
  assert.throws(()=>renderJsonTemplate({x:{$template:'value',type:'unknown',object:{},value:'{{object}}'}},{object}),/Invalid JSON template descriptor/);
});
