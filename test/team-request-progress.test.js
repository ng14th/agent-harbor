import { test } from 'node:test';
import assert from 'node:assert/strict';
import { estimateTeamRemaining, teamRequestOverview, teamProgressCards, renderRequestProgress, teamRequestCancelSlot, teamProgressStepKind } from '../apps/admin/src/features/teams/team-request-progress.js';
import { teamConversationTimeline } from '../apps/admin/src/features/teams/team-conversation.js';
import { setLanguage } from '../apps/admin/src/app/i18n.js';

const stamp = new Date('2026-12-22T10:00:00Z').getTime();
const date = ms => new Date(ms).toISOString();
const task = (status = 'running', memberId = 'worker', name = 'Inspect <source>') => ({ id: 'task', memberId, task: name, status, attempts: [{ status }] });
const request = (id, start, duration, tasks = [task('accepted')]) => ({ id, status: duration ? 'completed' : 'running', startedAt: date(start), ...(duration && { finishedAt: date(start + duration), result: 'Done', resultVerification: 'worker-accepted' }), tasks });
const current = request('now', stamp, null, [task()]);
const history = [request('old-a', stamp-900000, 60000), request('old-b', stamp-700000, 90000), request('old-c', stamp-400000, 120000)];
const run = { status: 'running', requestId: 'now', activity: { agentId: 'worker', phase: 'working' }, harness: { currentRequestId: 'now', requests: [...history, current] } };
const overview = (opts = {}) => teamRequestOverview({run, request: current, current: true, questionReceived: true, working: true, now: stamp+30000, ...opts});
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' })[c]);

test('known scope ETA uses comparable completed history and clearly marks overdue', () => {
  assert.deepEqual(estimateTeamRemaining(run.harness,current,stamp+30000),{source:'history',samples:3,elapsedMs:30000,totalLowMs:60000,totalHighMs:120000,lowMs:30000,highMs:90000,overdue:false});
  assert.deepEqual(estimateTeamRemaining(run.harness,current,stamp+120000),{source:'history',samples:3,elapsedMs:120000,totalLowMs:60000,totalHighMs:120000,overdue:true});
  assert.equal(estimateTeamRemaining({requests:history.slice(0,2)},current,stamp+30000),null);
  assert.equal(estimateTeamRemaining(run.harness,{...current,tasks:[task('running','other')]},stamp+30000),null);
  assert.equal(estimateTeamRemaining(run.harness,{...current,tasks:[{...task(),attempts:[{},{}]}]},stamp+30000),null);
  assert.equal(estimateTeamRemaining(run.harness,{...current,tasks:[]},stamp+30000),null);
  assert.equal(overview({run:{...run,status:'paused'}}).eta,null);
  assert.equal(overview({run:{...run,activity:{phase:'approving'}}}).eta.totalHighMs,120000);
});

test('only accepted tasks and observed milestones count as done, not reports or retries', () => {
  const active=overview();
  assert.deepEqual([active.completed,active.total,active.accepted,active.totalTasks],[2,4,0,1]);
  assert.deepEqual(active.steps.map(step=>step.state),['done','done','running','pending']);
  const report=overview({request:{...current,tasks:[task('reported')]}});
  assert.equal(report.completed,2);assert.equal(report.steps[2].state,'reported');
  const accepted=overview({request:{...current,tasks:[task('accepted')]}});
  assert.equal(accepted.completed,3);assert.equal(accepted.steps.at(-1).state,'running');
  const retry=overview({request:{...current,tasks:[{...task(),attempts:[{},{}]}]}});
  assert.equal(retry.completed,2);assert.equal(retry.steps[2].attempts,2);
  const finish=overview({request:{...current,status:'completed',result:'Done',tasks:[task('accepted')]},run:{...run,status:'idle'}});
  assert.deepEqual([finish.completed,finish.total],[4,4]);
});

test('unplanned, direct, failed, paused, cancelled and queued work remain truthful', () => {
  const noPlan=overview({request:{...current,tasks:[]}});
  assert.deepEqual([noPlan.completed,noPlan.total,noPlan.planKnown,noPlan.eta],[1,2,false,null]);
  const direct=overview({request:{...current,status:'completed',result:'Done',resultVerification:'leader-unverified',tasks:[task('failed')]},final:{kind:'leader_result'}});
  assert.equal(direct.direct,true);assert.equal(direct.accepted,0);assert.equal(direct.completed,3);assert.equal(direct.steps[2].state,'failed');
  assert.equal(overview({request:{...current,status:'cancelled'}}).status,'cancelled');
  assert.equal(overview({request:{...current,status:'cancelled'}}).steps[2].state,'cancelled');
  assert.equal(overview({run:{...run,status:'paused'}}).steps[2].state,'paused');
  assert.equal(overview({run:{...run,status:'stopped'}}).steps[2].state,'interrupted');
  assert.equal(overview({run:{...run,status:'idle',pending:true}}).status,'pending');
  assert.equal(overview({final:{kind:'error'}}).status,'failed');
});

test('request cards map exact request IDs, keep independent history and never borrow a later checkpoint', () => {
  const messages=[{kind:'task',requestId:'old-a',text:'Old'},{kind:'result',text:'Done'},
    {kind:'task',requestId:'now',text:'Current'},{kind:'assignment',text:'Inspect',target:'worker'},
    {kind:'steer',text:'Change'},{kind:'reply',text:'Report',target:'leader'}];
  const rows=[...teamProgressCards({...run,messages},teamConversationTimeline({...run,messages},[],true,{compact:true})).values()];
  assert.equal(rows.length,2);assert.equal(rows[0].request.id,'old-a');assert.equal(rows[0].overview.status,'completed');assert.equal(rows[1].request.id,'now');
  assert.equal(rows[1].group.exchanges.length,2); assert.equal(rows[1].working,true);
  const legacy={...run,messages:[{kind:'task',text:'Unmatched'}]};
  assert.equal([...teamProgressCards(legacy,teamConversationTimeline(legacy,[],true)).values()][0].request,null);
  const cancelled={...run,messages:[{kind:'task',requestId:'now',text:'Work'},{kind:'cancelled',requestId:'now',text:'Cancelled'}],status:'idle'};
  assert.equal([...teamProgressCards(cancelled,teamConversationTimeline(cancelled,[],false,{compact:true})).values()][0].overview.status,'cancelled');
});

test('default overview hides details, shows labels and escapes untrusted task text in both languages', () => {
  for (const lang of ['en','vi']) {
    setLanguage(lang);
    const card={key:'request-progress:4',overview:overview()};
    const html=renderRequestProgress(card,{esc,detailMarkup:'<p>Actual CLI detail</p>'});
    assert.match(html,/data-detail-open="false"/);
    assert.match(html,/class="team-request-detail" hidden/);
    assert.match(html,/Inspect &lt;source&gt;/);assert.doesNotMatch(html,/Inspect <source>/);
    assert.ok(html.includes(lang==='en'?'EST (total duration)':'EST (tổng thời gian)'));
    assert.ok(html.includes(lang==='en'?'milestones completed':'mốc đã hoàn tất'));
    const open=renderRequestProgress(card,{esc,open:true});
    assert.match(open,/class="team-request-overview" hidden/);
    assert.match(open,/data-detail-open="true"/);
  }
  setLanguage('en');
});

test('cancel slot only belongs to the current running logical request before any plan exists', () => {
  const history = {dataset:{teamCancelSlot:'old'}}, currentSlot = {dataset:{teamCancelSlot:'now'}};
  const root = {querySelectorAll:()=>[history,currentSlot]};
  const session={...run,sessionId:'team',harness:{currentRequestId:'now',requests:[]}};
  const queue={processing:true,active:{id:'new-queue-id',continuationOf:'now'}};
  assert.equal(teamRequestCancelSlot(root,session,'team',queue),currentSlot);
  assert.equal(teamRequestCancelSlot(root,session,'team',{...queue,active:{id:'old'}}),null);
  assert.equal(teamRequestCancelSlot(root,session,'other',queue),null);
  assert.equal(teamRequestCancelSlot(root,{...session,status:'paused'},'team',queue),null);
  assert.equal(teamRequestCancelSlot(root,session,'team',{...queue,pausing:true}),null);
  assert.equal(teamRequestCancelSlot(root,session,'team',{...queue,active:null}),null);
  const marker={kind:'task',requestId:'now',text:'New user request'};
  const newRun={...session,messages:[marker]};
  const card=[...teamProgressCards(newRun,teamConversationTimeline(newRun,[],true)).values()][0];
  assert.match(renderRequestProgress(card,{esc}),/data-team-cancel-slot="now"/);
  assert.doesNotMatch(renderRequestProgress({...card,current:false},{esc}),/data-team-cancel-slot=/);
});

test('final result is a separate sibling card with statistics replacing ETA, only when actual output exists', () => {
  const card={key:'request-progress:3',overview:overview()};
  const running=renderRequestProgress(card,{esc});
  assert.doesNotMatch(running,/class="team-request-result"|Measured time/);
  assert.match(running,/class="team-request-estimate"/);
  const complete=renderRequestProgress({...card,overview:{...card.overview,status:'completed'}},{esc,resultMarkup:'<p>Verified answer</p>',statisticsMarkup:'<details class="team-report-statistics"><summary>Measured time</summary></details>'});
  assert.deepEqual([...complete.matchAll(/data-progress-tab="([^"]+)"/g)].map(m=>m[1]),['overview','detail']);
  assert.match(complete,/data-selected-tab="overview"/);
  assert.match(complete,/<section[^>]*aria-labelledby="team-request-progress-3-result-heading" class="team-request-result"[^>]*><div class="team-request-result-tabs"[^]*?data-result-tab="result"[^>]*>Result<\/button>/);
  assert.match(complete,/class="team-request-detail"[^]*?<\/div>\s*<\/section>\s*<section[^>]*class="team-request-result"/);
  assert.match(complete,/class="team-request-progress-heading"[^]*?Measured time[^]*?<\/header>/);
  assert.doesNotMatch(complete,/class="team-request-estimate"/);
  assert.doesNotMatch(complete,/class="team-request-result" hidden/);
  assert.equal((complete.match(/Verified answer/g)||[]).length,1);
  const selected=renderRequestProgress(card,{esc,resultMarkup:'<p>Verified answer</p>',selectedTab:'detail'});
  assert.match(selected,/data-selected-tab="detail"/);
  assert.match(selected,/class="team-request-statistics-unavailable">Statistics: <strong>Not recorded/);
  assert.match(selected,/data-progress-tab="detail" aria-selected="true"/);
  assert.match(selected,/class="team-request-overview" hidden/);
  assert.doesNotMatch(selected,/class="team-request-result" hidden/);
  assert.ok(selected.indexOf('class="team-request-detail"')<selected.indexOf('class="team-request-result"'));
  const legacySelection=renderRequestProgress(card,{esc,resultMarkup:'<p>Verified answer</p>',selectedTab:'result'});
  assert.match(legacySelection,/data-selected-tab="overview"/);
});

test('red X and yellow warning reflect actual terminal failure, preserve accepted parallel steps, never treat pause/cancel as failure',()=>{
  assert.equal(teamProgressStepKind('accepted','incomplete'),'complete');
  for(const state of ['failed','rejected','interrupted'])assert.equal(teamProgressStepKind(state,'incomplete'),'error');
  for(const state of ['blocked','pending','reported','incomplete'])assert.equal(teamProgressStepKind(state,'incomplete'),'warning');
  assert.equal(teamProgressStepKind('pending','running'),'neutral');
  assert.equal(teamProgressStepKind('interrupted','cancelled'),'neutral');
  assert.equal(teamProgressStepKind('interrupted','paused'),'neutral');
  const failed=overview({request:{...current,status:'incomplete',tasks:[task('failed'),task('blocked'),task('accepted')]}});
  const html=renderRequestProgress({key:'request-progress:5',overview:failed},{esc,resultMarkup:'Failure report'});
  setLanguage('vi');
  const localized=renderRequestProgress({key:'request-progress:5',overview:failed},{esc,resultMarkup:'Failure report'});
  assert.match(localized,/class="team-request-progress-status" role="status" data-status-tone="error">Có lỗi<\/span>/);
  assert.match(html,/data-step-state="failed" data-step-kind="error"/);
  assert.match(html,/data-step-state="blocked" data-step-kind="warning"/);
  assert.match(html,/data-step-state="accepted" data-step-kind="complete"/);
  assert.match(html,/data-step-state="incomplete" data-step-kind="warning"/);
});


test('result-only tabs are independently selected, accessible, and error is disabled on clean results',()=>{
  const card={key:'request-progress:7',overview:overview()};
  const resultMarkup='<p>Actual conclusion</p>',issueMarkup='<p>Actual blocker</p>';
  const complete=renderRequestProgress(card,{esc,resultMarkup,issueMarkup});
  assert.match(complete,/data-request-result="request-progress:7" data-selected-result-tab="result"/);
  assert.deepEqual([...complete.matchAll(/data-progress-tab="([^"]+)"/g)].map(m=>m[1]),['overview','detail']);
  assert.deepEqual([...complete.matchAll(/data-result-tab="([^"]+)"/g)].map(m=>m[1]),['result','issues']);
  assert.match(complete,/data-result-tab="result" aria-selected="true" aria-controls="team-request-progress-7-result-main" tabindex="0"/);
  assert.match(complete,/data-result-tab="issues" aria-selected="false" aria-controls="team-request-progress-7-result-issues" tabindex="-1"/);
  assert.match(complete,/id="team-request-progress-7-result-issues" role="tabpanel"[^>]*hidden>[^]*Actual blocker/);
  const selected=renderRequestProgress(card,{esc,resultMarkup,issueMarkup,selectedTab:'detail',selectedResultTab:'issues'});
  assert.match(selected,/data-selected-tab="detail"/);
  assert.match(selected,/data-selected-result-tab="issues"/);
  assert.match(selected,/id="team-request-progress-7-result-main" role="tabpanel"[^>]*hidden><p>Actual conclusion/);
  assert.doesNotMatch(selected,/id="team-request-progress-7-result-issues"[^>]*hidden/);
  const success=renderRequestProgress(card,{esc,resultMarkup,selectedResultTab:'issues'});
  assert.match(success,/data-result-tab="result" aria-selected="true" aria-controls="team-request-progress-7-result-main" tabindex="0"/);
  assert.match(success,/data-result-tab="issues" aria-selected="false" disabled aria-disabled="true" tabindex="-1"/);
  assert.doesNotMatch(success,/id="team-request-progress-7-result-issues"/);
});

test('request status tones distinguish incomplete, actual error, processing and success',()=>{
  setLanguage('vi');
  const rendered=(status,steps=[],direct=false)=>renderRequestProgress({key:'request-progress:9',overview:{...overview(),status,steps,direct,approving:false}},{esc});
  assert.match(rendered('incomplete',[{state:'pending',label:'Pending'}]),/data-status-tone="warning">Chưa hoàn tất/);
  assert.match(rendered('incomplete',[{state:'failed',label:'Failed'}]),/data-status-tone="error">Có lỗi/);
  assert.match(rendered('failed'),/data-status-tone="error">Có lỗi/);
  assert.match(rendered('running'),/data-status-tone="processing">.*Đang xử lý yêu cầu/);
  assert.match(rendered('completed'),/data-status-tone="complete">Đã hoàn tất/);
  assert.match(rendered('completed',[],true),/data-status-tone="complete">Đã có kết quả trực tiếp/);
  assert.match(rendered('paused',[{state:'interrupted',label:'Paused'}]),/data-status-tone="neutral">Tạm dừng/);
  assert.match(rendered('cancelled',[{state:'interrupted',label:'Cancelled'}]),/data-status-tone="neutral">Đã hủy yêu cầu/);
});

test('Leader ETA uses valid current plan with zero or one historical sample; sufficient history wins',()=>{
 const estimate={source:'leader',lowSeconds:60,highSeconds:180,planSignature:'actual-plan',estimatedAt:date(stamp+15000)};
 const req={...current,estimate};
 for(const requests of [[],[history[0]]]){
  assert.deepEqual(estimateTeamRemaining({requests},req,stamp+30000),{source:'leader',samples:0,elapsedMs:30000,totalLowMs:60000,totalHighMs:180000,lowMs:30000,highMs:150000,overdue:false});
 }
 assert.equal(estimateTeamRemaining(run.harness,req,stamp+30000).source,'history');
 assert.equal(estimateTeamRemaining(run.harness,{...req,estimateScopeChanged:true},stamp+30000).source,'leader');
 assert.deepEqual(estimateTeamRemaining({requests:[]},req,stamp+180000),{source:'leader',samples:0,elapsedMs:180000,totalLowMs:60000,totalHighMs:180000,overdue:true});
 for(const bad of [{...estimate,lowSeconds:-1},{...estimate,highSeconds:999999},{...estimate,lowSeconds:'60'},{...estimate,source:'untrusted'},{...estimate,estimatedAt:date(stamp+40000)},{...estimate,planSignature:''}])
   assert.equal(estimateTeamRemaining({requests:[]},{...req,estimate:bad},stamp+30000),null);
 const active=overview({run:{...run,harness:{requests:[req]},serverNow:stamp+30000},request:req});
 assert.equal(active.eta.source,'leader');assert.equal(active.elapsedMs,30000);
 const blocked={...req,tasks:[task('blocked')]};
 for(const o of [overview({run:{...run,status:'paused'},request:req}),overview({request:{...req,status:'cancelled'}})])
   assert.equal(o.timingVisible,false),assert.equal(o.eta,null);
 for(const o of [overview({run:{...run,harness:{requests:[req]},activity:{phase:'approving'}},request:req}),overview({run:{...run,harness:{requests:[req]},pending:true},request:req}),overview({request:blocked,run:{...run,harness:{requests:[req]}}})]){
   assert.equal(o.timingVisible,true);assert.equal(o.timingWaiting,true);assert.equal(o.eta.totalHighMs,180000);
 }
 for(const language of ['vi','en']){
  setLanguage(language);
  const shown=renderRequestProgress({key:'eta',request:req,current:true,overview:active},{esc});
  assert.match(shown,language==='vi'?/Leader ước tính/:/Leader estimate/);
  assert.match(shown,language==='vi'?/Đã xử lý/:/Elapsed/);
  const overdue=renderRequestProgress({key:'eta',request:req,current:true,overview:overview({run:{...run,harness:{requests:[req]}},request:req,now:stamp+200000})},{esc});
  assert.match(overdue,language==='vi'?/Quá dự kiến/:/Running beyond estimate/);
 }
 setLanguage('en');
});

test('total EST remains stable between planning, worker execution, review and overdue; elapsed is request-wide', () => {
 setLanguage('vi');
 const req={...current,estimate:{source:'leader',lowSeconds:90,highSeconds:180,planSignature:'total',estimatedAt:date(stamp+10000)}};
 for(const [ms,state,phase] of [[20000,'running','working'],[110000,'reported','approving'],[170000,'accepted','working'],[200000,'accepted','working']]){
   const currentRequest={...req,tasks:[task(state)]};
   const o=overview({run:{...run,harness:{requests:[req]},activity:{phase}},request:currentRequest,now:stamp+ms});
   assert.equal(o.eta.totalLowMs,90000);assert.equal(o.eta.totalHighMs,180000);assert.equal(o.elapsedMs,ms);
   const html=renderRequestProgress({key:'whole',request:currentRequest,current:true,overview:o},{esc});
   assert.match(html,/data-eta-value>[^<]*1[^<]*3[^<]*<\/strong>/);
   if(phase==='approving')assert.match(html,/Đang chờ/);
   if(ms>=180000)assert.match(html,/Quá dự kiến/);
 }
 setLanguage('en');
});

test('a received Worker result awaiting acceptance is yellow, not an execution error',()=>{
 setLanguage('vi');
 const delivered={...task('rejected'),attempts:[{status:'reported',report:'Video delivered; visual acceptance pending'}],review:{passed:false}};
 const reported={...delivered,status:'reported'};
 for(const pending of [delivered,reported]){
   const req={...current,status:'incomplete',stopReason:'leader_incomplete',result:'Result ready',tasks:[pending]};
   const o=overview({request:req,run:{...run,status:'idle'},final:{kind:'error',report:{outcome:'incomplete'}}});
   assert.equal(o.status,'needs-review');assert.equal(o.timingVisible,false);
   assert.deepEqual(o.steps.map(s=>s.state),['done','done','needs-review','needs-review']);
   const html=renderRequestProgress({key:'review',overview:o},{esc,resultMarkup:'<p>File available</p>',issueMarkup:'<p>Review details</p>'});
   assert.match(html,/data-status-tone="warning">Cần nghiệm thu/);
   assert.match(html,/data-step-state="needs-review" data-step-kind="warning"/);
   assert.match(html,/Chi tiết nghiệm thu/);assert.doesNotMatch(html,/data-step-kind="error"|Chi tiết lỗi/);
 }
 const failure=overview({request:{...current,status:'incomplete',stopReason:'leader_incomplete',tasks:[delivered,{...task('failed'),attempts:[{status:'failed',error:'render crashed'}]}]}});
 assert.equal(failure.status,'incomplete');
 assert.match(renderRequestProgress({key:'failure',overview:failure},{esc}),/data-status-tone="error"/);
 setLanguage('en');
});
