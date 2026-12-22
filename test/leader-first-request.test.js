import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createTeamPrompt } from '../server/modules/teams/team-prompts.js';
import { harnessSchema } from '../server/modules/teams/team-harness.js';
import { workspaceTool } from '../server/modules/agents/api-agent.js';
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
  assert.deepEqual(data.response.schema, harnessSchema);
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
