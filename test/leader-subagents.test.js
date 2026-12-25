import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { setImmediate as tick } from 'node:timers/promises';
import { createLeaderApprover } from '../server/modules/teams/team-approval.js';
import { renderLeaderSubagents } from '../apps/admin/src/features/teams/leader-subagents.js';
import { subagentSettings, subagentChoices, defaultSubagentSettings } from '../common/leader-subagent-settings.js';
import { setLanguage } from '../apps/admin/src/app/i18n.js';

function fixture(t, { enabled = true, fullServerAccess = false, badPlan = false, badReport = false, timeoutMs = 1000, settings, context, prompt = 'Review source' } = {}) {
  const path = mkdtempSync('/tmp/harbor-subagents-'), calls = [], gates = [], snapshots = [], events = [];
  const leader = { id: 'leader', name: 'Leader', provider: 'codex', model: 'configured', effort: 'high', instructions: 'Review the workspace', accessMode: 'full-access', accountId: 'account' };
  const pool = createLeaderApprover({ path, cwd: path, id: 'session', promptLanguage: 'en', prompt, leaderId: leader.id, members: [leader], fullServerAccess, sudoEnvironment: { SECRET: 'never inherit' }, leaderSubagentsEnabled: enabled, leaderSubagentSettings: settings, leaderSubagentModels: [{ id: 'fast', efforts: ['low'] }, { id: 'strong', efforts: ['high'] }] }, {
    timeoutMs, context, onChange: value => snapshots.push(value), event: (...args) => events.push(args),
    runtimeFactory(job) {
      assert.equal(job.fullServerAccess, false); assert.equal(job.sudoEnvironment, undefined);
      assert.equal(job.members[0].accessMode, 'default');
      const runtime = { closed: false, close() { this.closed = true; }, async request(member, prompt, _cursor, structured, schema) {
        assert.equal(structured, true);
        const input = prompt(); calls.push({ member, input, path: job.path, runtime });
        assert.equal(JSON.parse(input).event.evidenceSource, 'runtime');
        if (schema.properties.assignments) {
          const requests = JSON.parse(input).payload.requests;
          return JSON.stringify({ assignments: requests.map((request, i) => ({ requestId: request.requestId, model: badPlan ? 'unavailable-model' : i % 2 ? 'strong' : 'fast', effort: i % 2 ? 'high' : 'low', task: 'Inspect ' + request.worker })) });
        }
        return new Promise(resolve => gates.push(() => resolve(JSON.stringify(schema.properties.approved ? { approved: true, reason: 'Exact action checked' } : { passed: badReport ? 'yes' : true, evidence: 'Read source; worker test claims were not independently executed.' }))));
      } };
      return runtime;
    },
  });
  t.after(() => { pool.close(); rmSync(path, { recursive: true, force: true }); });
  const approve = id => pool.approve({ id, name: id }, { command: 'Inspect ' + id });
  const flush = async () => { await tick(); await tick(); };
  return { pool, approve, calls, gates, snapshots, events, flush };
}

test('full server access keeps worker approvals with the configured leader even when review helpers are enabled', async t => {
  const f = fixture(t, { fullServerAccess: true, settings: { model: 'fast', effort: 'low' } });
  const pending = [f.approve('one'), f.approve('two')];
  await f.flush(); f.gates.shift()();
  await f.flush(); f.gates.shift()();
  assert.deepEqual(await Promise.all(pending), [true, true]);
  assert.deepEqual(f.calls.map(({ member }) => [member.id, member.model, member.effort]), Array(2).fill(['leader', 'configured', 'high']));
  assert.ok(f.calls.every(call => JSON.parse(call.input).payload.request));
});

test('opt-in leader planning chooses valid models and effort, uses isolated sessions and caps reviews at three', async t => {
  const f = fixture(t), requests = Array.from({ length: 5 }, (_, i) => f.approve('worker-' + i));
  await f.flush();
  assert.equal(f.pool.snapshot().running, 3); assert.equal(f.pool.snapshot().queued, 2);
  let reviews = f.calls.filter(call => call.member.selectionOverride);
  assert.deepEqual(reviews.map(call => [call.member.model, call.member.effort]), [['fast', 'low'], ['strong', 'high'], ['fast', 'low']]);
  assert.equal(new Set(f.calls.map(call => call.path)).size, f.calls.length);
  f.gates.splice(0).forEach(release => release()); await f.flush();
  assert.equal(f.pool.snapshot().running, 2); assert.equal(f.pool.snapshot().queued, 0);
  f.gates.splice(0).forEach(release => release());
  assert.deepEqual(await Promise.all(requests), Array(5).fill(true));
  assert.ok(f.snapshots.every(snapshot => snapshot.running <= 3));
  assert.ok(f.calls.every(call => call.runtime.closed));
  assert.equal(f.events.filter(([kind]) => kind === 'decision').length, 5);
});

test('disabled policy preserves sequential leader review and enabling does not restart in-flight work', async t => {
  const f = fixture(t, { enabled: false }), first = f.approve('one'), second = f.approve('two');
  await f.flush(); assert.equal(f.gates.length, 1); assert.equal(f.calls[0].member.id, 'leader');
  f.pool.configure(true, [{ id: 'fast', efforts: ['low'] }]); await f.flush();
  assert.equal(f.gates.length, 2); assert.equal(f.calls[0].runtime.closed, false);
  f.gates.splice(0).forEach(release => release()); assert.deepEqual(await Promise.all([first, second]), [true, true]);
});

test('disabling drains active helpers, then processes queued approvals through one leader', async t => {
  const f = fixture(t), requests = Array.from({ length: 5 }, (_, i) => f.approve('worker-' + i));
  await f.flush(); f.pool.configure(false); await f.flush();
  assert.equal(f.gates.length, 3); assert.equal(f.pool.snapshot().enabled, false);
  f.gates.splice(0).forEach(release => release()); await f.flush();
  assert.equal(f.gates.length, 1); assert.equal(f.calls.at(-1).member.id, 'leader');
  f.gates.shift()(); await f.flush(); assert.equal(f.gates.length, 1);
  f.gates.shift()(); assert.deepEqual(await Promise.all(requests), Array(5).fill(true));
});

test('invalid planner selections fall back to the configured leader model without using an invented model', async t => {
  const f = fixture(t, { badPlan: true }), requests = [f.approve('one'), f.approve('two')];
  await f.flush();
  assert.ok(f.calls.filter(call => call.member.selectionOverride).every(call => call.member.model === 'configured' && call.member.effort === 'high'));
  assert.ok(f.pool.snapshot().agents.every(agent => agent.note.includes('không hợp lệ')));
  f.gates.splice(0).forEach(release => release()); assert.deepEqual(await Promise.all(requests), [true, true]);
});

test('cancellation settles active and queued requests without granting or logging an approval', async t => {
  const f = fixture(t), requests = Array.from({ length: 5 }, (_, i) => f.approve('worker-' + i));
  await f.flush(); f.pool.close();
  assert.deepEqual(await Promise.all(requests), Array(5).fill(false));
  assert.equal(f.events.filter(([kind]) => kind === 'decision').length, 0);
  assert.ok(f.calls.every(call => call.runtime.closed));
});

test('report helpers provide evidence to the main leader and never mark the task accepted themselves', async t => {
  const f = fixture(t);
  const pending = f.pool.reviewReports(['one', 'two'].map(id => ({ member: { id }, task: 'Inspect ' + id, acceptance: 'Cite source files', report: 'Found references; tests not run' })));
  await f.flush(); f.gates.splice(0).forEach(release => release());
  const results = await pending;
  assert.equal(results.length, 2); assert.ok(results.every(result => result.passed && result.evidence.includes('not independently')));
  assert.ok(f.calls.filter(call => call.member.selectionOverride).every(call => call.input.includes('main leader makes final task acceptance')));
});

test('planner and review helpers preserve long reports once, with valid context references and complete neighboring evidence', async t => {
  const report = 'Exact evidence with "quoted values", file paths and test limitations.\n'.repeat(500);
  const task = 'Inspect the source and verify the cited behavior. '.repeat(20);
  const neighbor = 'Do not lose neighboring user constraints. '.repeat(800);
  const messages = [{ agentId: 'user', kind: 'steer', text: neighbor }, { agentId: 'one', kind: 'reply', text: report }];
  const f = fixture(t, { context: () => messages });
  const pending = f.pool.reviewReports(['one', 'two'].map(id => ({ member: { id }, task, acceptance: 'Cite complete evidence for ' + id, report })));
  await f.flush();
  const planner = f.calls.find(call => !call.member.selectionOverride);
  const [first, second] = JSON.parse(planner.input).payload.requests;
  assert.equal(first.request.report, report);
  assert.equal(first.request.task, task);
  assert.equal(second.request.report?.sameAsRequestId, first.requestId);
  assert.deepEqual(second.request.task, { sameAsRequestId: first.requestId });
  assert.equal(planner.input.split(JSON.stringify(report)).length - 1, 1);
  assert.equal(first.request.acceptance, 'Cite complete evidence for one');
  assert.equal(second.request.acceptance, 'Cite complete evidence for two');
  for (const call of f.calls) {
    const context = JSON.parse(readFileSync(JSON.parse(call.input).payload.context.sharedConversation.path, 'utf8'));
    assert.equal(context[0].text, neighbor, 'large neighboring messages are not sliced mid-JSON');
    if (call === planner || call.input.includes('Inspect one')) {
      assert.equal(context[1].text.field, 'report');
      assert.equal(context[1].text.reviewRequest, first.requestId);
    } else assert.equal(context[1].text, report, 'another worker report cannot be aliased to this helper request');
    if (call !== planner) {
      const request = JSON.parse(call.input).payload.request;
      assert.equal(request.report, report);
      assert.equal(request.task, task);
      assert.equal(request.acceptance, 'Cite complete evidence for ' + (call.input.includes('Inspect one') ? 'one' : 'two'));
    }
  }
  f.gates.splice(0).forEach(release => release());
  assert.ok((await pending).every(result => result.passed));
  assert.deepEqual(messages[1].text, report, 'the saved conversation is unchanged');
});

test('review prompts reuse only the matching original task and worker assignment', async t => {
  const prompt = 'User task with exact limits. '.repeat(20), task = 'Inspect source with exact acceptance constraints. '.repeat(20);
  const report = 'See attached evidence. '.repeat(20) + '![Evidence](harbor-image:08f59e6f-6943-4e70-97ad-f15954236cf1)';
  const messages = [
    { agentId: 'user', kind: 'task', text: prompt },
    { agentId: 'user', kind: 'steer', text: prompt },
    { agentId: 'leader', kind: 'assignment', target: 'one', text: task },
    { agentId: 'leader', kind: 'assignment', target: 'other', text: task },
  ];
  const f = fixture(t, { prompt, context: () => messages });
  const pending = f.pool.reviewReports(['one', 'two'].map(id => ({ member: { id }, task, acceptance: 'Exact acceptance', report })));
  await f.flush();
  const planner = f.calls.find(call => !call.member.selectionOverride);
  const requests = JSON.parse(planner.input).payload.requests, [first] = requests;
  assert.ok(requests.every(item => item.request.report === report), 'inline attachments stay in every request that includes them');
  for (const call of f.calls) {
    const context = JSON.parse(readFileSync(JSON.parse(call.input).payload.context.sharedConversation.path, 'utf8'));
    assert.deepEqual(context.map(row => row.text), [{ userTask: true }, prompt, call === planner || call.input.includes('Inspect one') ? { reviewRequest: first.requestId, field: 'task' } : task, task]);
  }
  f.gates.splice(0).forEach(release => release());
  assert.ok((await pending).every(result => result.passed));
});

test('review timeouts deny the pending action and release its slot', async t => {
  const f = fixture(t, { timeoutMs: 5 });
  assert.equal(await f.approve('one'), false); assert.equal(f.pool.snapshot().running, 0);
  assert.equal(f.pool.snapshot().agents[0].status, 'failed');
});

test('malformed report reviews are discarded rather than passed to the main leader', async t => {
  const f = fixture(t, { badReport: true });
  const pending = f.pool.reviewReports(['one', 'two'].map(id => ({ member: { id }, task: 'Inspect', report: 'Report' })));
  await f.flush(); f.gates.splice(0).forEach(release => release());
  assert.deepEqual(await pending, [null, null]);
  assert.ok(f.pool.snapshot().agents.every(agent => agent.status === 'failed'));
});

test('subagent progress displays task/model/effort/results in both languages and escapes worker output', () => {
  const esc = value => String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
  const run = { leaderSubagentsEnabled: true, leaderSubagents: { running: 2, queued: 1, agents: [{ delegated: true, task: '<task>', worker: 'Worker', model: 'actual-model', effort: 'high', status: 'completed', result: '<script>untrusted</script>' }] } };
  for (const language of ['vi', 'en']) {
    setLanguage(language); const html = renderLeaderSubagents(run, esc, true);
    assert.ok(html.includes(language === 'vi' ? '2 đang chạy · 1 chờ' : '2 running · 1 queued'));
    assert.match(html, /actual-model · high/); assert.match(html, /&lt;script&gt;/); assert.doesNotMatch(html, /<script>/);
    assert.match(html, /data-exchanges="leader-subagents" open/);
  }
  assert.equal(renderLeaderSubagents({}, esc), '');
});


test('settings accept only bounded counts and provider-supported model/effort combinations', () => {
  assert.deepEqual(subagentSettings(), defaultSubagentSettings);
  for (const maxConcurrent of [0, 11, 1.5, '3', null]) assert.throws(() => subagentSettings({ maxConcurrent }));
  for (const value of [null, [], { extra: true }, { model: '' }, { effort: 5 }]) assert.throws(() => subagentSettings(value));
  const catalog = [{ id: 'fast', efforts: ['low'] }, { id: 'strong', efforts: ['high'] }];
  assert.deepEqual(subagentChoices(catalog, subagentSettings({ effort: 'high' })).map(model => model.id), ['strong']);
  assert.throws(() => subagentChoices(catalog, subagentSettings({ model: 'fast', effort: 'high' })));
});

test('a custom cap and explicit model/effort override invalid planner choices and survive fallback', async t => {
  const f = fixture(t, { settings: { maxConcurrent: 1, model: 'strong', effort: 'high' } });
  const pending = [f.approve('one'), f.approve('two')];
  await f.flush();
  assert.equal(f.pool.snapshot().limit, 1); assert.equal(f.pool.snapshot().running, 1); assert.equal(f.pool.snapshot().queued, 1);
  assert.deepEqual(f.calls.filter(call => call.member.selectionOverride).map(call => [call.member.model, call.member.effort]), [['strong', 'high']]);
  f.gates.shift()(); await f.flush(); f.gates.shift()();
  assert.deepEqual(await Promise.all(pending), [true, true]);
  assert.ok(f.calls.filter(call => call.member.selectionOverride).every(call => call.member.model === 'strong' && call.member.effort === 'high'));
});

test('reducing the cap drains existing reviews and reset restores automatic choices', async t => {
  const f = fixture(t, { settings: { maxConcurrent: 5, model: 'strong', effort: 'high' } });
  const pending = Array.from({ length: 7 }, (_, i) => f.approve('worker-' + i));
  await f.flush(); assert.equal(f.pool.snapshot().running, 5);
  f.pool.configure(true, [{ id: 'fast', efforts: ['low'] }, { id: 'strong', efforts: ['high'] }], { ...defaultSubagentSettings, maxConcurrent: 1 });
  await f.flush(); assert.equal(f.gates.length, 5); assert.equal(f.pool.snapshot().queued, 2);
  f.gates.splice(0).forEach(release => release()); await f.flush();
  assert.equal(f.pool.snapshot().running, 1); assert.equal(f.pool.snapshot().queued, 1);
  assert.equal(f.calls.at(-1).member.model, 'fast');
  f.gates.shift()(); await f.flush(); f.gates.shift()();
  assert.deepEqual(await Promise.all(pending), Array(7).fill(true));
});
