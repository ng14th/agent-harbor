import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, statSync, appendFileSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { startPromptLog, readPromptLog, promptLogPayload } from '../server/modules/teams/team-prompt-log.js';
import { sanitizeLiveActivity } from '../server/modules/agents/live-activity.js';
import { createAgentSessions } from '../server/modules/agents/agent-sessions.js';
import { fileURLToPath } from 'node:url';

test('prompt timeline preserves dispatch order across parallel completion and survives a partial append', t => {
  const path = mkdtempSync('/tmp/harbor-prompt-log-'); t.after(() => rmSync(path, { recursive: true, force: true }));
  assert.deepEqual(readPromptLog(path), { entries: [] });
  const text = 'ROLE\n\nRaw tiếng Việt\t<script>literal</script>\n' + 'Full prompt\n'.repeat(20_000);
  const leader = startPromptLog(path, { agentId: 'leader', role: 'leader' }, text, { outputSchema: { type: 'object' } });
  const first = startPromptLog(path, { agentId: 'a', role: 'worker' }, 'First worker');
  const second = startPromptLog(path, { agentId: 'b', role: 'worker' }, 'Second worker');
  second.finish('completed'); first.finish('failed'); leader.finish('completed');
  appendFileSync(join(path, 'prompt-log/timeline.jsonl'), '{"unfinished":');
  const { entries } = readPromptLog(path);
  assert.deepEqual(entries.map(entry => [entry.agentId, entry.status, entry.sequence]), [['leader', 'completed', 0], ['a', 'failed', 1], ['b', 'completed', 2]]);
  assert.ok(entries.every(entry => !Object.hasOwn(entry, 'prompt') && !Object.hasOwn(entry, 'payload')));
  const detail = readPromptLog(path, leader.id);
  assert.equal(detail.prompt, text); assert.equal(detail.bytes, Buffer.byteLength(text)); assert.deepEqual(detail.payload, { outputSchema: { type: 'object' } });
  assert.equal(statSync(join(path, 'prompt-log')).mode & 0o777, 0o700);
  for (const file of readdirSync(join(path, 'prompt-log'))) assert.equal(statSync(join(path, 'prompt-log', file)).mode & 0o777, 0o600);
  assert.throws(() => readPromptLog(path, '../state'), { status: 404 });
  assert.throws(() => readPromptLog(path, '00000000-0000-0000-0000-000000000000'), { status: 404 });
  assert.ok(!readFileSync(join(path, 'prompt-log/timeline.jsonl'), 'utf8').includes('ROLE'));
});

test('API audit omits image byte payloads while preserving raw instructions, tool data and the actual outgoing body', () => {
  const body = { messages: [{ content: [{ type: 'text', text: 'Raw instructions' }, { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'PRIVATE_IMAGE_BYTES' } }, { type: 'image_url', image_url: { url: 'data:image/png;base64,PRIVATE_IMAGE_BYTES' } }] }], contents: [{ parts: [{ inlineData: { mimeType: 'image/png', data: 'PRIVATE_IMAGE_BYTES' } }] }], tool: { data: 'preserve this raw tool field' } };
  const original = JSON.stringify(body), logged = promptLogPayload(body);
  assert.equal(JSON.stringify(body), original); assert.ok(!JSON.stringify(logged).includes('PRIVATE_IMAGE_BYTES'));
  assert.equal(logged.tool.data, body.tool.data); assert.equal(logged.messages[0].content[0].text, 'Raw instructions');
});

test('native turns and steering log exactly the submitted text without polluting the conversation', async t => {
  const path = mkdtempSync('/tmp/harbor-prompt-steer-');
  const member = { id: 'leader', name: 'Leader', provider: 'codex', model: 'default', command: process.execPath, args: [fileURLToPath(new URL('./fixtures/prompt-cli.cjs', import.meta.url))], scope: { unset: [], values: { CODEX_HOME: path } } };
  const runtime = createAgentSessions({ id: 'team', path, cwd: path, leaderId: member.id, members: [member] });
  t.after(() => { runtime.close(); rmSync(path, { recursive: true, force: true }); });
  const activity = []; runtime.onActivity = row => activity.push(row);
  runtime.requestId = 'request-steer';
  const pending = runtime.request(member, () => 'HOLD raw first prompt', 0, false, {});
  let steered = false;
  for (let n = 0; n < 100 && !steered; n++) { await new Promise(resolve => setTimeout(resolve, 20)); steered = await runtime.steer(member.id, 'Exact steering text\nTiếng Việt'); }
  assert.equal(steered, true); assert.equal(await pending, 'Steered result');
  const entries = readPromptLog(path).entries;
  assert.deepEqual(entries.map(entry => [entry.purpose, entry.status]), [['turn', 'completed'], ['steer', 'accepted']]);
  const observed = readFileSync(join(path, 'prompt-events.jsonl'), 'utf8').trim().split('\n').map(JSON.parse);
  assert.deepEqual(entries.map(entry => readPromptLog(path, entry.id).prompt), observed.map(entry => entry.prompt));
  assert.equal(readPromptLog(path, entries[0].id).response, 'Steered result');
  assert.equal(readPromptLog(path, entries[1].id).response, null);
  assert.equal(entries[0].responseAvailable, true);
  assert.equal(entries[1].responseAvailable, false);
  const responses = activity.filter(e => e.kind==='response');
  assert.equal(responses.length, 1);
  assert.deepEqual(responses[0].detail, {promptLogId:entries[0].id,responseRequestId:'request-steer'});
  const sanitized = sanitizeLiveActivity({requestId:'request-steer',events:responses},{requestId:'request-steer',agentIds:['leader']});
  assert.deepEqual(sanitized.events, responses);
  assert.doesNotMatch(JSON.stringify(activity), /Steered result/);
});

test('response journal preserves exact non-secret text per dispatch, bounds and redacts credentials, does not guess legacy or mismatched sidecar',t=>{
  const path=mkdtempSync('/tmp/harbor-raw-response-');t.after(()=>rmSync(path,{recursive:true,force:true}));
  const a=startPromptLog(path,{agentId:'a',requestId:'req1'},'same');
  const b=startPromptLog(path,{agentId:'b',requestId:'req1'},'same');
  const c=startPromptLog(path,{agentId:'a',requestId:'req2'},'same');
  const exact='  Phản hồi thật\n\t<script>literal</script>\n  ';
  assert.equal(b.recordResponse('Second result'),true); b.finish('completed');
  assert.equal(a.recordResponse(exact),true); a.finish('completed');
  assert.equal(a.recordResponse('Cannot overwrite'),false);
  c.finish('failed');
  const d=startPromptLog(path,{agentId:'b',requestId:'req2'},'long');
  d.recordResponse('z'.repeat(65535)+'😀'+'x');d.finish('completed');
  const redacted=startPromptLog(path,{agentId:'a',requestId:'req3'},'redaction');
  redacted.recordResponse('Bearer transportsecret\ninternal: KNOWN_SECRET_123\nsk-fixture123456789',['KNOWN_SECRET_123']);redacted.finish('completed');
  assert.equal(readPromptLog(path,a.id).response,exact);
  assert.equal(readPromptLog(path,b.id).response,'Second result');
  assert.equal(readPromptLog(path,c.id).response,null);
  assert.equal(readPromptLog(path,c.id).responseAvailable,false);
  assert.equal(readPromptLog(path,d.id).response.length,65535);
  assert.equal(readPromptLog(path,d.id).responseTruncated,true);
  const filtered=readPromptLog(path,redacted.id);
  assert.equal(filtered.responseRedacted,true);assert.doesNotMatch(filtered.response,/transportsecret|KNOWN_SECRET|sk-fixture/);
  const index=readPromptLog(path).entries;
  assert.ok(index.every(e=>!Object.hasOwn(e,'response')));
  assert.doesNotMatch(readFileSync(join(path,'prompt-log/timeline.jsonl'),'utf8'),/Phản hồi thật|Second result|KNOWN_SECRET/);
  const sidecar=join(path,'prompt-log',a.id+'.response.json');
  assert.equal(statSync(sidecar).mode&0o777,0o600);
  const wrong=JSON.parse(readFileSync(sidecar,'utf8'));wrong.requestId='req2';writeFileSync(sidecar,JSON.stringify(wrong));
  assert.equal(readPromptLog(path,a.id).response,null);
  assert.equal(readPromptLog(path,a.id).responseAvailable,false);
});

test('direct API calls log only returned assistant text and link the exact parent final turn; tool-only call and failed turn have no response',async t=>{
  const path=mkdtempSync('/tmp/harbor-api-response-'),key=join(path,'fixture-key.json');
  t.after(()=>rmSync(path,{recursive:true,force:true}));
  writeFileSync(key,JSON.stringify({provider:'codex',apiKey:'PRIVATE_FIXTURE_KEY'}));
  writeFileSync(join(path,'fixture.txt'),'PRIVATE_TOOL_OUTPUT');
  const member={id:'worker',name:'Worker',provider:'codex',connectionMode:'api',model:'fixture',scope:{values:{HARBOR_API_KEY_FILE:key}}};
  const job={id:'session',requestId:'request-a',path,cwd:path,members:[member]};
  let calls=0;
  const apiFetch=async()=>({ok:true,text:async()=>JSON.stringify({choices:[{message:++calls===1?
    {content:null,tool_calls:[{id:'call',function:{name:'read_file',arguments:'{"path":"fixture.txt"}'}}],reasoning_content:'PRIVATE_THOUGHT'}:
    {content:'  Final visible answer\n',reasoning_content:'PRIVATE_THOUGHT'}}]})});
  const runtime=createAgentSessions(job,{apiFetch});t.after(()=>runtime.close());
  const events=[];runtime.onActivity=e=>events.push(e);
  assert.equal(await runtime.request(member,()=> 'read fixture',1,false,{}),'Final visible answer');
  const entries=readPromptLog(path).entries;
  assert.deepEqual(entries.map(e=>[e.purpose,e.responseAvailable]),[['turn',true],['api-call',false],['api-call',true]]);
  assert.equal(entries[1].parentId,entries[0].id);
  assert.equal(entries[2].parentId,entries[0].id);
  assert.equal(readPromptLog(path,entries[0].id).response,'  Final visible answer\n');
  assert.equal(readPromptLog(path,entries[2].id).response,'  Final visible answer\n');
  assert.equal(readPromptLog(path,entries[1].id).response,null);
  const event=events.find(e=>e.kind==='response');
  assert.deepEqual(event.detail,{promptLogId:entries[0].id,responseRequestId:'request-a'});
  assert.doesNotMatch(JSON.stringify(events),/Final visible answer|PRIVATE_TOOL_OUTPUT|PRIVATE_THOUGHT/);
  assert.doesNotMatch(JSON.stringify(entries.map(e=>readPromptLog(path,e.id).response)),/PRIVATE_TOOL_OUTPUT|PRIVATE_THOUGHT|PRIVATE_FIXTURE_KEY/);
});
