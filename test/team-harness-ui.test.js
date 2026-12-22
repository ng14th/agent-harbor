import { test } from 'node:test';
import assert from 'node:assert/strict';
import { renderTeamHarness, readTeamProgress, renderTeamProgress } from '../src/features/teams/team-harness.js';
import { setLanguage } from '../src/app/i18n.js';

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
