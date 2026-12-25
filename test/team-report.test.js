import { test } from 'node:test';
import assert from 'node:assert/strict';
import { teamConversationTimeline } from '../apps/admin/src/features/teams/team-conversation.js';
import { renderTeamReport, renderTeamReportParts, renderTeamReportStatistics, formatTeamReportDuration } from '../apps/admin/src/features/teams/team-report.js';
import { setLanguage } from '../apps/admin/src/app/i18n.js';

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

test('successful report displays one Harbor result without duplicating Worker reports', () => {
  const [result] = report(run([
    task('task'), msg('assignment', 'lead', 'first', 'one'), msg('assignment', 'lead', 'second', 'two'),
    msg('reply', 'two', 'second response', 'lead'), msg('reply', 'one', 'first response [file](out.md)', 'lead'), final('finished [result](result.md)'),
  ]));
  assert.equal(result.outcome, 'complete');
  assert.deepEqual(result.leader.quote, { index: 5, kind: 'result', text: 'finished [result](result.md)' });
  assert.deepEqual(result.workers.map(row => [row.name, row.provider, row.model, row.evidence[0].index]), [['First Worker','claude','sonnet',4],['Second Worker','gemini','flash',3]]);
  setLanguage('en');
  const markup = html(result);
  assert.match(markup, /finished \[result\]\(result.md\)/);
  assert.doesNotMatch(markup, /According to the Leader|According to the Worker|first response|second response|team-report-debate/);
  assert.match(markup, /Reports were received from 2\/2 Workers/);
  assert.match(markup, /complete according to the team report/);
  assert.match(markup, /data-flow-message="5"/);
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
  assert.match(html(result), /The request is incomplete/);
  assert.match(html(result), /<details class="team-report-debate-entry"[^>]*>/);
  assert.doesNotMatch(html(result), /<details class="team-report-debate-entry"[^>]*\sopen[ >]/);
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
  assert.doesNotMatch(html(value),/complete according to the team report/);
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

test('failure shows only the last relevant debate, expanded state is keyed by turn, success hides recovered failures', () => {
  const messages = [
    task('work'), msg('assignment','lead','old','one'), msg('reply','one','older unrelated report','lead'),
    msg('assignment','lead','retry','two'), msg('consultation_request','two','{"action":"consult_leader","question":"Final blocker?","reason":"Missing tool"}','lead'),
    msg('error','two','latest error','lead'), msg('error','lead','Báo cáo của Leader Codex Lead (chưa hoàn tất):\nUseful partial output'),
  ];
  const [failed] = report(run(messages));
  assert.equal(failed.debate.key,'debate:0');
  assert.deepEqual(failed.debate.workers.map(row=>row.id),['two']);
  assert.match(html(failed),/Useful partial output/); assert.match(html(failed),/latest error/);
  assert.doesNotMatch(html(failed),/older unrelated report/);
  const expanded = renderTeamReport(failed,{esc:String,text:String,badge:()=>'',expanded:new Set(['debate:0:worker:two'])});
  assert.match(expanded, /<details class="team-report-debate-entry"[^>]* open>/);
  const [success] = report(run([...messages.slice(0,-1),final('Recovered and completed')]));
  assert.equal(success.debate,null); assert.doesNotMatch(html(success),/latest error|team-report-debate/);
});

test('Harbor failure conclusion includes concrete worker findings, blocker and next option after individually collapsed debate rows', () => {
  const [value] = report(run([
    task('Make video'), msg('assignment','lead','Render video','one'),
    msg('consultation_request','one','{"action":"consult_leader","question":"Missing video tool","reason":"Input validated; no generator installed and service cost not approved","recommendation":"Ask client to authorize paid generation or supply clips"}','lead'),
    msg('error','lead','Báo cáo của Leader Codex Lead (chưa hoàn tất):\nVideo not generated'),
  ]));
  assert.deepEqual(value.facts.blockers,['Input validated; no generator installed and service cost not approved']);
  assert.deepEqual(value.facts.options,['Ask client to authorize paid generation or supply clips']);
  const markup=html(value);
  const main=markup.slice(markup.indexOf('class="team-report-main"'));
  assert.match(main,/Video not generated/);assert.match(main,/Input validated; no generator installed/);assert.match(main,/Ask client to authorize paid generation or supply clips/);
  assert.equal((markup.match(/<details class="team-report-debate-entry"/g)||[]).length,2);
  assert.ok(markup.indexOf('team-report-debate-entry')<markup.indexOf('team-report-main'));
});

test('report duration uses this request start and final timestamp, not earlier turns or steer/queue times', () => {
  const stamped = (message, at) => ({...message, at});
  const results = report(run([
    stamped(task('old'), '2026-12-22T01:00:00Z'), stamped(final('old'), '2026-12-22T01:00:10Z'),
    stamped(task('new'), '2026-12-22T06:21:36.557Z'),
    stamped(msg('steer','user','clarify'), '2026-12-22T06:25:00Z'),
    stamped(msg('error','one','worker failed','lead'),'2026-12-22T06:26:00Z'),
    stamped(final('done'), '2026-12-22T06:29:52.411Z'),
  ]));
  assert.equal(results[0].durationMs,10000);
  assert.equal(results[1].durationMs,495854);
  setLanguage('vi');
  assert.match(html(results[1]), /Thống kê[^]*8 phút 16 giây/);
  setLanguage('en');
  assert.match(html(results[1]), /Statistics[^]*8 minutes 16 seconds/);
  assert.equal(formatTeamReportDuration(3660000),'1 hour 1 minute');
  assert.equal(formatTeamReportDuration(500),'0.5 seconds');
  const [failure]=report(run([stamped(task('fail'),'2026-12-22T06:00:00Z'), stamped(msg('error','system','failure'),'2026-12-22T06:01:02Z')],{status:'failed'}));
  assert.equal(failure.durationMs,62000);
  assert.match(html(failure), /1 minute 2 seconds/);
});
test('legacy missing, invalid, or reversed timestamps do not invent a processing time', () => {
  for (const [start,end] of [[undefined,undefined],['invalid','2026-12-22T00:01:00Z'],['2026-12-22T00:02:00Z','2026-12-22T00:01:00Z']]) {
    const [result]=report(run([{...task('legacy'),at:start},{...final('done'),at:end}]));
    assert.equal(result.durationMs,null);
    assert.doesNotMatch(html(result), /team-report-duration/);
  }
});
test('request report shows each agent logo, name and actual token totals, no guessed zero',()=>{
 setLanguage('en');
 const [result]=report(run([task('task'),final('done')],{requestTokenUsage:{1:[{id:'lead',name:'Codex Lead',provider:'codex',category:'agent',inputTokens:1000,outputTokens:51,totalTokens:1051,partial:false},{id:'one',name:'Claude Worker',provider:'claude',category:'agent',inputTokens:null,outputTokens:null,totalTokens:null},{id:'two',name:'Anti Worker',provider:'gemini',category:'agent',inputTokens:20,outputTokens:3,totalTokens:23,partial:true}]}}));
 const markup=html(result);
 assert.match(markup,/<h4>Token<\/h4>/);
 assert.match(markup,/data-provider="codex"[^]*Codex Lead[^]*1,051 token/);
 assert.match(markup,/data-provider="claude"[^]*Claude Worker[^]*Recorded|data-provider="claude"[^]*Claude Worker[^]*Not recorded/i);
 assert.match(markup,/Anti Worker[^]*23 token[^]*Incomplete data/);
});

test('statistics collapsed shows total and opens time and agent token rows without Harness',()=>{
 setLanguage('en');
 const value=run([{...task('request'),at:'2026-12-22T06:00:00Z'},{...final('done'),at:'2026-12-22T06:03:49Z'}],{
 requestTokenUsage:{1:[{id:'lead',name:'Codex Lead',provider:'codex',category:'agent',leader:true,inputTokens:399,outputTokens:0,totalTokens:399},{id:'lead',name:'Codex Lead',provider:'codex',category:'harness',inputTokens:1,outputTokens:0,totalTokens:1},{id:'one',name:'Claude Worker',provider:'claude',category:'agent',inputTokens:600,outputTokens:20,totalTokens:620}]},
 requestStatistics:{1:{agentTimes:[{id:'lead',name:'Codex Lead',provider:'codex',durationMs:87000},{id:'one',name:'Claude Worker',provider:'claude',durationMs:140000}],harborMs:2000,totalMs:229000}}});
 const [result]=report(value);
 const markup=html(result);
 assert.match(markup,/class="team-report-statistics" data-exchanges="statistics:1"\s*>/);
 assert.match(markup,/Statistics: <strong>3 minutes 49 seconds/);
 assert.match(markup,/<h4>Token<\/h4>[^]*Codex Lead[^]*team-report-leader-tag[^]*399 token[^]*Claude Worker[^]*620 token/);
 assert.doesNotMatch(markup,/>1 token<|SESSION HARNESS · TEAM RUNNER|Harness uses the Leader model/);
 assert.match(markup,/Harbor \(non-agent time\)[^]*2 seconds/);
 assert.match(markup,/<img class="harbor-app-logo" src="\/icons\/agent-harbor-192.png"[^>]*>[^]*Harbor \(non-agent time\)/);
 assert.match(markup,/<h4>Time<\/h4>[^]*Codex Lead[^]*team-report-leader-tag[^]*1 minute 27 seconds/);
 assert.match(markup,/399 token<small[^>]*>Input: 399 · Output: 0/);
 assert.match(markup,/620 token<small[^>]*>Input: 600 · Output: 20/);
 const opened=renderTeamReport(result,{esc:String,text:String,badge:()=>'',expanded:new Set(['statistics:1'])});
 assert.match(opened,/data-exchanges="statistics:1" open/);
 const relocated=renderTeamReportStatistics(result,{esc:String,badge:()=>'',expanded:new Set(['statistics:1'])});
 assert.match(relocated,/Statistics: <strong>3 minutes 49 seconds/);
 assert.match(relocated,/data-exchanges="statistics:1" open/);
 assert.match(relocated,/399 token<small[^>]*>Input: 399 · Output: 0/);
 const withoutStatistics=renderTeamReport(result,{esc:String,text:String,badge:()=>'',includeStatistics:false});
 assert.doesNotMatch(withoutStatistics,/class="team-report-statistics"/);
 assert.match(withoutStatistics,/done/);
});

test('no standalone Harness row appears either for known zero calls or absent token data',()=>{
 setLanguage('en');
 const [known]=report(run([task('x'),final('ok')],{requestStatistics:{1:{harnessSeparateCallsKnownAbsent:true}},requestTokenUsage:{1:[{id:'lead',provider:'codex',name:'Leader',category:'agent',leader:true,totalTokens:400}]}}));
 assert.match(html(known),/400 token/);
 assert.doesNotMatch(html(known),/SESSION HARNESS · TEAM RUNNER|No separate call|Harness uses the Leader model/);
 const [unknown]=report(run([task('x'),final('ok')]));
 assert.match(html(unknown),/No agent-specific tokens recorded/);
 assert.doesNotMatch(html(unknown),/SESSION HARNESS · TEAM RUNNER/);
});

test('a canceled team turn displays a separate Harbor cancellation, not a successful or failed report',()=>{
  const run={status:'idle',lastStatus:'cancelled',messages:[{agentId:'user',kind:'task',text:'work'},{agentId:'system',kind:'cancelled',text:'Cancelled'}]};
  const timeline=teamConversationTimeline(run,[],false,{compact:true});
  assert.equal(timeline.filter(row=>row.type==='cancelled').length,1);
  assert.equal(timeline.flatMap(row=>row.answers||[]).length,0);
});



test('Team result separates actual conclusion from issue-only content; existing debate IDs remain scoped',()=>{
  setLanguage('en');
  const [first, second] = report(run([
    task('First'), msg('assignment','lead','Render video','one'),
    msg('consultation_request','one','{"action":"consult_leader","question":"Missing tool","reason":"Input validated; generator missing","recommendation":"Supply clips"}','lead'),
    msg('error','lead','Báo cáo của Leader Codex Lead (chưa hoàn tất):\nVideo not generated'),
    task('Second'), msg('assignment','lead','Retry another task','two'),
    msg('error','two','Tool failed','lead'),
    msg('error','lead','Báo cáo của Leader Codex Lead (chưa hoàn tất):\nNo valid output'),
  ]));
  const opts={esc:String,text:String,badge:()=>'',includeStatistics:false};
  const parts=renderTeamReportParts(first,opts);
  assert.match(parts.summary,/Video not generated/);
  assert.match(parts.summary,/The request is incomplete/);
  assert.match(parts.summary,/data-flow-message="3"/);
  assert.doesNotMatch(parts.summary,/team-report-debate|Causes and remaining blockers|generator missing|Supply clips/);
  assert.match(parts.issues,/Final discussion when an issue occurred[^]*Causes and remaining blockers[^]*generator missing[^]*Supply clips/);
  assert.doesNotMatch(parts.issues,/team-report-main|team-report-conclusion/);
  const expanded=new Set(['debate:0:worker:one']);
  assert.match(renderTeamReportParts(first,{...opts,expanded}).issues,/data-exchanges="debate:0:worker:one" open/);
  assert.doesNotMatch(renderTeamReportParts(second,{...opts,expanded}).issues,/class="team-report-debate-entry"[^>]* open>/);
  const blockersOnly=renderTeamReportParts({...first,debate:null},opts);
  assert.match(blockersOnly.issues,/Causes and remaining blockers/);
  assert.doesNotMatch(blockersOnly.issues,/Final discussion when an issue occurred/);
  const [success]=report(run([task('OK'),final('Output ready')]));
  assert.equal(renderTeamReportParts(success,opts).issues,'');
});

test('direct Leader warning uses the exact request ledger and never borrows another turn',()=>{
  const messages=[{...task('delegated'),requestId:'a'},msg('assignment','lead','work','one'),msg('leader_result','lead','partial'),
    {...task('solo'),requestId:'b'},msg('leader_result','lead','direct')];
  const [delegated,solo]=report(run(messages,{harness:{requests:[{id:'a',requiresWorkerAcceptance:true,tasks:[{}]},{id:'b',requiresWorkerAcceptance:false,tasks:[]}]}}));
  assert.equal(delegated.workerAcceptanceRequired,true);assert.equal(solo.workerAcceptanceRequired,false);
  assert.match(html(delegated),/did not go through Worker acceptance/);
  assert.doesNotMatch(html(solo),/did not go through Worker acceptance/);
  assert.match(html(solo),/The Leader returned this result directly/);
  const [ledgerOnly]=report(run([{...task('delegate'),requestId:'a'},msg('leader_result','lead','direct')],{harness:{requests:[{id:'a',requiresWorkerAcceptance:true,tasks:[]}]}}));
  assert.equal(ledgerOnly.workerAcceptanceRequired,true);
});
