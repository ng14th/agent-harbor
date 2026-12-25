import { test } from 'node:test';
import assert from 'node:assert/strict';
import { renderTeamHarness, readTeamProgress, renderTeamProgress } from '../apps/admin/src/features/teams/team-harness.js';
import { setLanguage } from '../apps/admin/src/app/i18n.js';

const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
const run = () => ({
  status: 'idle', members: [{ id: 'worker', name: 'Worker <name>' }],
  harness: { currentRequestId: 'request', requests: [{
    id: 'request', status: 'completed', rounds: 2,
    tasks: [{ id: 'task', memberId: 'worker', task: 'Inspect <script>code</script>', acceptance: 'Explain & cite source', status: 'accepted',
      attempts: [{ report: '<img src=x onerror=alert(1)>', error: null }], review: { evidence: 'Source references checked <review>' } }],
  }] },
});

test('session task progress renders accepted counts, criteria, reports and review provenance in both languages', () => {
  for (const language of ['en', 'vi']) {
    setLanguage(language);
    const html = renderTeamHarness(run(), esc, new Set(['harness:request']));
    assert.match(html, /data-exchanges="harness:request" open/);
    assert.match(html, /1\/1/); assert.match(html, /2\/12/);
    assert.match(html, /Worker &lt;name&gt;/); assert.match(html, /Explain &amp; cite source/);
    assert.match(html, /Source references checked &lt;review&gt;/);
    assert.doesNotMatch(html, /<script>|<img/);
    assert.ok(html.includes(language === 'en' ? 'Task progress' : 'Tiến độ công việc'));
    assert.ok(html.includes(language === 'en' ? 'does not run independent verification' : 'chưa tự chạy kiểm chứng độc lập'));
  }
});

test('progress uses the current request and saved sessions do not display in-flight work as running', () => {
  setLanguage('en');
  const value = run();
  value.status = 'stopped'; value.harness.requests[0].status = 'running'; value.harness.requests[0].tasks[0].status = 'running';
  value.harness.requests.unshift({ id: 'old', status: 'completed', tasks: [{ task: 'Old request should stay separate' }] });
  const html = renderTeamHarness(value, esc);
  assert.match(html, /Interrupted/); assert.match(html, /data-task-state="interrupted"/);
  assert.doesNotMatch(html, /Old request should stay separate/);
  assert.doesNotMatch(html, /data-exchanges="harness:request" open/);
});

test('legacy sessions omit task progress and new sessions explain planning before dispatch', () => {
  assert.equal(renderTeamHarness({}, esc), '');
  const value = run(); value.harness.requests[0].tasks = [];
  const html = renderTeamHarness(value, esc);
  assert.match(html, /preparing the task list/); assert.match(html, /0\/0/);
});


test('direct Leader completion never appears as Worker-accepted progress', async () => {
  setLanguage('en');
  const state = run(), request = state.harness.requests[0];
  request.resultVerification = 'leader-unverified';
  request.tasks[0].status = 'failed';
  const markup = renderTeamHarness(state, esc);
  assert.match(markup,/0\/1 · Leader result · No Worker acceptance/);
  assert.match(markup,/does not change the acceptance status of Worker tasks/);
  const progress = await readTeamProgress(async () => state, 'test');
  assert.equal(progress.resultVerification,'leader-unverified');
  assert.match(renderTeamProgress(progress,esc),/Leader result · No Worker acceptance/);
});

test('status snapshots collapse by default with localized status, counts and time still visible', () => {
  const progress = {
    at: '2026-12-22T06:09:00.000Z', status: 'running', rounds: 2, active: ['Worker <name>'],
    tasks: [
      { status: 'accepted', member: 'Leader', task: 'Read source' },
      { status: 'running', member: 'Worker <name>', task: 'Inspect <source>', error: 'Task <error>' },
    ], error: 'Session <error>',
  };
  for (const language of ['en', 'vi']) {
    setLanguage(language);
    const markup = renderTeamProgress(progress, esc, { key: 'status:<unique>' });
    assert.match(markup, /^<details class="team-progress-reply chat-assistant-message" data-exchanges="status:&lt;unique&gt;">/);
    const summary = markup.match(/<summary>(.*?)<\/summary>/s)?.[1];
    assert.ok(summary.includes(language === 'en' ? 'Current progress' : 'Tiến độ hiện tại'));
    assert.ok(summary.includes(language === 'en' ? 'Working' : 'Đang làm việc'));
    assert.match(summary, /<time datetime="2026-12-22T06:09:00\.000Z">[^<]+<\/time>/);
    assert.match(summary, /1\/2 · 2\/12/);
    assert.doesNotMatch(summary, /Inspect|Worker &lt;name&gt;|error&gt;/);
    const body = markup.match(/<div class="team-progress-body">(.*?)<\/div><\/details>/s)?.[1];
    assert.match(body, /Worker &lt;name&gt;/);
    assert.match(body, /Inspect &lt;source&gt;/);
    assert.match(body, /Task &lt;error&gt;/);
    assert.match(body, /Session &lt;error&gt;/);
    assert.match(renderTeamProgress(progress, esc, { key: 'status:<unique>', open: true }), /data-exchanges="status:&lt;unique&gt;" open>/);
  }
  assert.equal(renderTeamProgress(null, esc), '');
});

test('Leader-only completed progress has no missing Worker warning',async()=>{
  setLanguage('en');
  const state=run(),request=state.harness.requests[0];
  Object.assign(request,{resultVerification:'leader-unverified',requiresWorkerAcceptance:false,tasks:[],rounds:0});
  const markup=renderTeamHarness(state,esc);
  assert.match(markup,/Leader result/);assert.doesNotMatch(markup,/No Worker acceptance/);
  const progress=await readTeamProgress(async()=>state,'test');
  assert.equal(progress.workerAcceptanceRequired,false);
  assert.doesNotMatch(renderTeamProgress(progress,esc),/No Worker acceptance/);
});
