import { test } from 'node:test';
import assert from 'node:assert/strict';
import { teamConversationTimeline } from '../src/features/teams/team-conversation.js';
import { renderTeamReport } from '../src/features/teams/team-report.js';
import { setLanguage } from '../src/app/i18n.js';

const member = (id, name, provider, model) => ({ id, name, provider, model });
const leader = member('lead', 'Codex Lead', 'codex', 'gpt-model');
const one = member('one', 'First Worker', 'claude', 'sonnet');
const two = member('two', 'Second Worker', 'gemini', 'flash');
const run = (messages, overrides) => ({ leaderId: 'lead', status: 'idle', members: [leader, one, two], messages, ...overrides });
const msg = (kind, agentId, text, target) => ({ kind, agentId, text, target });
const task = text => msg('task', 'user', text);
const final = text => msg('result', 'lead', text);
const report = value => teamConversationTimeline(value).flatMap(row => row.answers || []).filter(answer => answer.report).map(answer => answer.report);
const html = value => renderTeamReport(value, { esc: value => String(value).replaceAll('<', '&lt;'), text: value => '<section>' + String(value).replaceAll('<', '&lt;') + '</section>', badge: value => `<i data-provider="${value}"></i>` });

test('successful leader result quotes both assigned parallel workers and preserves exact source indices', () => {
  const [result] = report(run([
    task('task'), msg('assignment', 'lead', 'first', 'one'), msg('assignment', 'lead', 'second', 'two'),
    msg('reply', 'two', 'second response', 'lead'), msg('reply', 'one', 'first response [file](out.md)', 'lead'), final('finished [result](result.md)'),
  ]));
  assert.equal(result.outcome, 'complete');
  assert.deepEqual(result.leader.quote, { index: 5, kind: 'result', text: 'finished [result](result.md)' });
  assert.deepEqual(result.workers.map(row => [row.name, row.provider, row.model, row.evidence[0].index]), [['First Worker','claude','sonnet',4],['Second Worker','gemini','flash',3]]);
  setLanguage('en');
  const markup = html(result);
  assert.match(markup, /According to the Leader[^]*Codex Lead · Codex · gpt-model/);
  assert.match(markup, /According to the Worker[^]*First Worker · Claude · sonnet/);
  assert.match(markup, /Reports were received from 2\/2 Workers/);
  assert.match(markup, /Harbor did not independently verify/);
  assert.match(markup, /data-flow-message="4"/);
});

test('legacy incomplete prefix strips only its exact known wrapper, preserving Worker diagnostic without attributing it as a quote', () => {
  const [result] = report(run([
    task('task'), msg('assignment','lead','work','one'), msg('error','one','Worker CLI timed out','lead'),
    msg('error','lead','Báo cáo của Leader Old leader name (chưa hoàn tất):\n**unfinished at check**'),
  ]));
  assert.equal(result.outcome, 'incomplete'); assert.equal(result.leader.name, 'Old leader name');
  assert.equal(result.leader.quote.text, '**unfinished at check**'); assert.equal(result.workers[0].hasReport, false);
  assert.equal(result.workers[0].evidence[0].diagnostic, true);
  assert.match(html(result), /Diagnostic, not a Worker report/);
  assert.match(html(result), /No findings report was received/);
  assert.match(html(result), /The Leader reported the request incomplete/);
});

test('worker errors and steer are nonterminal; feedback never crosses a follow-up boundary', () => {
  const messages = [
    task('first'), msg('assignment','lead','older','one'), msg('reply','one','outside','lead'), final('old final'),
    task('second'), msg('assignment','lead','newer','two'), msg('error','two','intermediate failure','lead'),
    msg('steer','user','Clarify newer task'), msg('reply','two','actual newer reply','lead'), final('new final'),
  ];
  const results = report(run(messages)); assert.equal(results.length, 2);
  assert.deepEqual(results[1].workers.map(row => row.id), ['two']);
  assert.deepEqual(results[1].workers[0].evidence.map(row => row.index), [6,8]);
  assert.doesNotMatch(html(results[1]), /outside|old final/);
  assert.deepEqual(report(run(messages.slice(4,7), { status: 'running' })), []);
  assert.deepEqual(report(run([task('task'), msg('assignment','lead','work','two'),msg('error','two','legacy intermediate failure')], { status: 'running' })), []);
});

test('system fallback keeps real interim leader report separate; consultation omits raw command and never counts as findings', () => {
  const [result] = report(run([
    task('request'), msg('assignment','lead','work','one'),
    msg('privileged_request','one','{"action":"request_privileged","reason":"Read validation metadata","cwd":"/private/demo","command":"never duplicate this"}','lead'),
    msg('consultation_request','one','{"action":"consult_leader","question":"Can we proceed?","reason":"Missing inputs","command":"untrusted raw command"}','lead'),
    msg('leader_report','lead','Try a read-only check'), msg('error','system','Chẩn đoán hệ thống: runner failed'),
  ], { status: 'failed' }));
  assert.equal(result.outcome, 'failure'); assert.equal(result.leader.interim, true);
  assert.equal(result.leader.quote.text, 'Try a read-only check'); assert.equal(result.system.text, 'Chẩn đoán hệ thống: runner failed');
  const markup = html(result);
  assert.match(markup,/Interim report, not a final result/);
  assert.match(markup,/Consultation with the Leader, not a findings report/);
  assert.doesNotMatch(markup,/raw command|never duplicate/);
  assert.match(markup,/Reports were received from 0\/1 Workers/);
  assert.match(markup,/Reason for requesting permission[^]*Read validation metadata/);
  assert.doesNotMatch(markup,/private\/demo|data-flow-message="2"/);
});

test('legacy saved text and diagnostic are never ascribed to today’s roster without evidence', () => {
  const [saved] = report(run([task('old'), msg('result','system','old text')]));
  assert.equal(saved.outcome,'unattributed'); assert.equal(saved.leader.name,null); assert.equal(saved.leader.quote,null);
  assert.equal(saved.system.text,'old text');
  const [failure] = report(run([], { status: 'idle', lastStatus: 'failed', error: 'actual failure' }));
  assert.deepEqual(report(run([task('new')], { status: 'running', lastStatus: 'failed', error: 'stale failure' })), []);
  assert.equal(failure.outcome, 'failure'); assert.equal(failure.leader.quote, null);
  assert.equal(failure.system.text, 'actual failure');
});


test('direct Leader result preserves actual quote but not Worker acceptance, even with Worker evidence', () => {
  const [value] = report(run([
    task('direct'), msg('assignment','lead','work','one'), msg('error','one','Worker could not run','lead'),
    msg('leader_result','lead','I reviewed [the file](file.md)'),
  ]));
  assert.equal(value.outcome,'leader-direct');
  assert.deepEqual(value.leader.quote,{index:3,kind:'leader_result',text:'I reviewed [the file](file.md)'});
  assert.equal(value.workers[0].hasReport,false);
  assert.match(html(value),/did not go through Worker acceptance[^]*You decide/);
  assert.doesNotMatch(html(value),/reported the request complete/);
});

test('fallback uses the saved direct Leader result without inferring the author from current configuration', () => {
  const value = run([task('latest'),msg('assignment','lead','work','one'),msg('error','one','failed attempt','lead')], {
    result: 'Only the stored final text remains', resultVerification: 'leader-unverified',
  });
  const [item] = report(value);
  assert.equal(item.outcome,'leader-direct'); assert.equal(item.leader.name,null);
  assert.equal(item.leader.quote.text,value.result); assert.equal(item.leader.quote.index,undefined);
  assert.equal(report(run([], { result: 'Direct legacy result', resultVerification: 'leader-unverified' }))[0].outcome, 'leader-direct');
  assert.deepEqual(report({ ...value, status:'running' }), []);
});
