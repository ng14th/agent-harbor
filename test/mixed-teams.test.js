import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, statSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { createServer } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';
import { createMonitor } from '../server/index.js';

const directory = mkdtempSync('/tmp/tm-mixed-');
const bin = join(directory, 'bin'), savedPath = process.env.PATH;
let monitor, base, cookie, port, team, agents, sources;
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
  monitor = await createMonitor({ port, dataDir: directory, noVite: true, usageHome: directory });
  await new Promise(resolve => monitor.server.listen(port, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${port}`;
}
async function until(predicate) {
  for (let n = 0; n < 250; n++) { if (await predicate()) return; await delay(30); }
  throw new Error('Timed out waiting for mixed team');
}
const credential = (provider, home) => join(home, provider === 'codex' ? 'auth.json' : provider === 'claude' ? '.credentials.json' : '.gemini/oauth_creds.json');
before(async () => {
  mkdirSync(bin);
  const script = `#!${process.execPath}
const fs=require('node:fs'),path=require('node:path');
const provider=path.basename(process.argv[1]),args=process.argv.slice(2);
const home=process.env[({codex:'CODEX_HOME',claude:'CLAUDE_CONFIG_DIR',gemini:'GEMINI_CLI_HOME'})[provider]];
if(args.includes('status')){console.log(provider==='claude'?JSON.stringify({loggedIn:true}):'Logged in using ChatGPT');process.exit(0);}
if(args.includes('app-server')){let pending='';process.stdin.on('data',chunk=>{pending+=chunk;const lines=pending.split('\\n');pending=lines.pop();for(const line of lines){const m=JSON.parse(line);if(m.id!==undefined)console.log(JSON.stringify({id:m.id,...(m.method==='initialize'?{result:{}}:{error:{code:-32601,message:'Fixture unsupported'}})}));}});}
else {let input='';process.stdin.on('data',chunk=>input+=chunk);process.stdin.on('end',()=>{
 const leader=provider==='codex'?args.includes('--output-schema'):provider==='claude'?args.includes('--json-schema'):args[args.indexOf('--approval-mode')+1]==='plan';
 const expected=leader?'plan':provider==='claude'?'acceptEdits':'auto_edit';
 if(!home||!home.includes('/auth')||process.env[({codex:'OPENAI_API_KEY',claude:'ANTHROPIC_API_KEY',gemini:'GEMINI_API_KEY'})[provider]])process.exit(8);
 if(provider==='claude'&&(args[args.indexOf('--permission-mode')+1]!==expected||leader&&args[args.indexOf('--tools')+1]!=='Read,Glob,Grep'))process.exit(9);
 if(provider==='gemini'&&args[args.indexOf('--approval-mode')+1]!==expected)process.exit(10);
 if(provider==='claude'&&args[args.indexOf('--permission-prompts')+1]!=='none')process.exit(12);
 if(args.some(a=>/bypass|yolo/.test(a)))process.exit(11);
 fs.appendFileSync(path.join(process.cwd(),'mixed-calls.jsonl'),JSON.stringify({provider,home,leader})+'\\n');
 const task=input.match(/USER TASK:\\n([\\s\\S]*?)\\n\\nTEAM:/)[1];
 if(!leader&&task==='HOLD_WORKER'){fs.writeFileSync(path.join(process.cwd(),'mixed-held-pid'),String(process.pid));setInterval(()=>{},1000);return;}
 if(!leader&&provider==='claude'&&task==='FAIL_CLAUDE'){console.log(JSON.stringify({is_error:true,result:'PRIVATE_SECRET'}));return;}
 let result=provider+'_WORKER_OK';
 if(leader){const roster=JSON.parse(input.match(/TEAM: ([^\\n]+)/)[1]),id=JSON.parse(input.match(/^You are agent (\"[^\"]+\")/)[1]);
 const conversation=JSON.parse(input.match(/SHARED CONVERSATION[^\\n]*\\n([^\\n]+)/)[1]);
 const history=conversation.slice(conversation.findLastIndex(m=>m.kind==='task'));
 const next=roster.find(m=>m.id!==id&&!history.some(reply=>reply.kind==='reply'&&reply.agentId===m.id));
 result=next?{action:'delegate',memberId:next.id,task:'Complete fixture assignment',result:''}:{action:'finish',memberId:'',task:'',result:provider+'_TEAM_OK'};
 }
 if(provider==='codex'){const text=leader?JSON.stringify(result):result;fs.writeFileSync(args[args.indexOf('-o')+1],text);console.log(JSON.stringify({type:'item.completed',item:{type:'agent_message',text}}));}
 else if(provider==='claude')console.log(JSON.stringify(leader?{structured_output:result,is_error:false}:{result,is_error:false}));
 else console.log(JSON.stringify({response:leader?'\x60\x60\x60json\\n'+JSON.stringify(result)+'\\n\x60\x60\x60':result}));
});}
`;
  for (const provider of ['codex', 'claude', 'gemini']) writeFileSync(join(bin, provider), script, { mode: 0o700 });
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
    assert.deepEqual(readFileSync(to), readFileSync(from)); assert.notEqual(statSync(to).ino, statSync(from).ino);
    assert.equal(statSync(to).mode & 0o777, 0o600);
    if (agent.provider === 'codex') continue;
    const models = await request(`/agents/${agent.id}/models?teamId=${team.id}`);
    assert.equal(models.status, 200); assert.equal(models.body.custom, true);
    const edit = { revision: agent.revision, instructions: `ROLE_${agent.provider}`, model: agent.provider === 'claude' ? 'sonnet' : 'gemini-fixture', effort: agent.provider === 'claude' ? 'high' : null };
    if (agent.provider === 'gemini') assert.equal((await request(`/agents/${agent.id}?teamId=${team.id}`, 'PUT', { ...edit, effort: 'high' })).status, 400);
    const saved = await request(`/agents/${agent.id}?teamId=${team.id}`, 'PUT', edit);
    assert.equal(saved.status, 200); assert.equal(saved.body.model, edit.model);
  }
  assert.ok(!JSON.stringify(team).includes('PRIVATE_SECRET'));
  await monitor.close(); await start();
  assert.equal((await request('/teams/import', 'POST', { path: team.path })).body.members.length, 3);
  agents = (await request(`/agents?teamId=${team.id}`)).body.agents;
});

async function launch(provider, prompt = 'Complete mixed fixture') {
  const leader = agents.find(row => row.provider === provider);
  const result = await request('/team-runs', 'POST', { name: 'Mixed run', teamId: team.id, cwd: directory, prompt, coordinationPrompt: 'Delegate to each worker then summarize.', leaderId: leader.id, agentIds: agents.map(row => row.id) });
  assert.equal(result.status, 201, JSON.stringify(result.body));
  assert.equal(result.body.session.provider, provider);
  return result.body.session.id;
}
async function idle(id) { await until(async () => (await request(`/team-runs/${id}`)).body.status === 'idle'); return (await request(`/team-runs/${id}`)).body; }

test('each CLI can coordinate a mixed team and accept follow-ups across service restarts', async () => {
  for (const provider of ['codex', 'claude', 'gemini']) {
    const id = await launch(provider);
    let state = await idle(id);
    assert.equal(state.lastStatus, 'completed', JSON.stringify(state)); assert.equal(state.result, `${provider}_TEAM_OK`);
    assert.equal(state.messages.filter(row => row.kind === 'reply').length, 2);
    await monitor.close(); await start();
    assert.equal((await request(`/team-runs/${id}/messages`, 'POST', { prompt: 'Follow up mixed task' })).status, 202);
    await until(async () => { const state = (await request(`/team-runs/${id}`)).body; return state.status === 'idle' && state.messages.filter(row => row.kind === 'task').length === 2; });
    state = (await request(`/team-runs/${id}`)).body;
    assert.equal(state.result, `${provider}_TEAM_OK`); assert.equal(state.messages.filter(row => row.kind === 'reply').length, 4);
    await request(`/sessions/${id}`, 'DELETE');
  }
  const calls = readFileSync(join(directory, 'mixed-calls.jsonl'), 'utf8').trim().split('\n').map(JSON.parse);
  for (const provider of ['codex', 'claude', 'gemini']) {
    assert.ok(calls.some(row => row.provider === provider && row.leader));
    assert.ok(calls.some(row => row.provider === provider && !row.leader));
    assert.ok(calls.filter(row => row.provider === provider).every(row => row.home.includes('/auth')));
  }
});

test('native CLI failures keep a safe transcript and allow retry in the same conversation', async () => {
  const id = await launch('gemini', 'FAIL_CLAUDE');
  const failed = await idle(id);
  assert.equal(failed.lastStatus, 'failed'); assert.match(failed.error, /claude: CLI báo lỗi/);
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
