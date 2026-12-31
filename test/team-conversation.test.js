import { teamQuestionImages } from '../apps/admin/src/features/teams/team-question-images.js';
import { teamProgressCards, renderRequestProgress } from '../apps/admin/src/features/teams/team-request-progress.js';
import { requestPreviewFiles, renderRequestPreviewLinks } from '../apps/admin/src/features/teams/team-result-links.js';
import { renderTeamHarness } from '../apps/admin/src/features/teams/team-harness.js';
import { renderTeamReportParts, renderTeamReportStatistics } from '../apps/admin/src/features/teams/team-report.js';
import { renderTeamLiveActivity } from '../apps/admin/src/features/teams/team-live-activity.js';
import { teamSessionPaused } from '../apps/admin/src/components/session-pause-notice.js';
import { appendTeamReply, createTeamReply, readTeamReply } from '../apps/admin/src/features/teams/team-message-reply.js';
import { renderTeamTime } from '../apps/admin/src/features/teams/team-time.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { teamConversationTimeline, localizeSteerStatus } from '../apps/admin/src/features/teams/team-conversation.js';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { conversationTurns } from '../apps/admin/src/components/chat-content.js';
import { ui, setLanguage } from '../apps/admin/src/app/i18n.js';

const task = text => ({ kind: 'task', text });
const report = (after, label) => ({ after, progress: { at: label, status: 'running' } });

test('status / text / working / status stays in submission order and keeps both snapshots', () => {
  const run = { status: 'running', messages: [task('test'), { kind: 'assignment', text: 'Inspect source' }] };
  const progress = [report(0, 'first'), report(2, 'second')];
  const timeline = teamConversationTimeline(run, progress, true);
  assert.deepEqual(timeline.map(item => item.type), ['progress', 'turn', 'progress']);
  assert.equal(timeline[0].progress.at, 'first'); assert.equal(timeline[1].question, 'test');
  assert.equal(timeline[1].working, true); assert.equal(timeline[2].progress.at, 'second');
  assert.equal(timeline[1].exchanges[0].index, 1);
});

test('steer and status are visible standalone entries in exact order, not final results', () => {
  const run = { status: 'running', messages: [task('original'), { kind: 'assignment', text: 'Work' }, { kind: 'steer', agentId: 'user', text: 'Check' }, { kind: 'steer_status', agentId: 'system', text: 'Deferred' }, { kind: 'reply', text: 'Finding' }] };
  const timeline = teamConversationTimeline(run, [], true);
  assert.deepEqual(timeline.map(item => item.type), ['turn', 'steer', 'steer_status', 'turn']);
  assert.equal(timeline[1].message.text, 'Check');
  assert.equal(timeline[2].message.text, 'Deferred');
  assert.deepEqual(timeline.filter(item => item.type === 'turn').flatMap(turn => turn.exchanges.map(message => message.kind)), ['assignment', 'reply']);
  assert.ok(timeline.filter(item => item.type === 'turn').every(turn => turn.answers.length === 0));
});

test('steer status localizes known system phrases but preserves the agent names', () => {
  const status = 'Đã lưu yêu cầu steer. Antigravity không hỗ trợ steer trực tiếp ở lượt hiện tại. Đợi lượt hiện tại kết thúc; Leader sẽ nhận khi điều phối tiếp. Không ngắt tác vụ đang chạy. Agent đang xử lý: Mặc định (Antigravity, 90 giây).';
  try {
    setLanguage('en');
    assert.match(localizeSteerStatus(status), /Antigravity does not support direct steering/);
    assert.match(localizeSteerStatus(status), /Mặc định \(Antigravity, 90 seconds\)/);
    const delivered = 'Đã chuyển steer trực tiếp đến Mặc định. Agent đã nhận yêu cầu; Leader vẫn sẽ nhận ngữ cảnh khi điều phối tiếp.';
    assert.match(localizeSteerStatus(delivered), /Steering delivered directly to Mặc định/);
    setLanguage('vi');
    assert.equal(localizeSteerStatus(status), status);
  } finally { setLanguage('en'); }
});

test('future replies stay after an earlier status even when they belong to the same running request', () => {
  const progress = [report(1, 'before worker'), report(2, 'before reply')];
  const run = { status: 'idle', messages: [task('test'), { kind: 'assignment', text: 'Inspect source' }, { kind: 'reply', text: 'Findings' }, { kind: 'result', text: 'Done' }] };
  const timeline = teamConversationTimeline(run, progress);
  assert.deepEqual(timeline.map(item => item.type), ['turn', 'progress', 'turn', 'progress', 'turn']);
  assert.equal(timeline[0].question, 'test');
  assert.equal(timeline[2].question, null); assert.equal(timeline[2].exchanges[0].text, 'Inspect source');
  assert.equal(timeline[4].question, null); assert.equal(timeline[4].exchanges[0].text, 'Findings');
  assert.equal(timeline[4].answers[0].text, 'Done');
  assert.equal(timeline.filter(item => item.question === 'test').length, 1);
});

test('status positions survive new requests, live refreshes and captured browser state', () => {
  const original = { status: 'idle', messages: [task('first'), { kind: 'result', text: 'First answer' }] };
  const progress = [report(2, 'between requests'), report(2, 'same boundary')];
  const next = { status: 'running', messages: [...original.messages, task('second')] };
  const timeline = teamConversationTimeline(next, JSON.parse(JSON.stringify(progress)), true);
  assert.deepEqual(timeline.map(item => item.type), ['turn', 'progress', 'progress', 'turn']);
  assert.equal(timeline[0].answers[0].text, 'First answer'); assert.equal(timeline[3].question, 'second');
  assert.equal(timeline[1].progress.at, 'between requests'); assert.equal(timeline[2].progress.at, 'same boundary');
  assert.deepEqual(progress, [report(2, 'between requests'), report(2, 'same boundary')]);
});

test('empty and legacy conversations preserve saved answers without creating duplicate questions', () => {
  assert.deepEqual(teamConversationTimeline({}), []);
  assert.equal(teamConversationTimeline({}, [report(0, 'empty')])[0].type, 'progress');
  const timeline = teamConversationTimeline({ messages: [task('saved')], result: 'Saved answer', status: 'idle' }, [report(1, 'after saved answer')]);
  assert.equal(timeline[0].answers[0].text, 'Saved answer'); assert.equal(timeline[1].type, 'progress');
});

test('the actual Team chat markup interleaves status snapshots, messages and working indicators', () => {
  setLanguage('vi');
  const run = { sessionId: 'session', status: 'running', members: [{ id: 'leader', name: 'Default on Mac', provider: 'codex' }, { id: 'worker', name: 'Default on Mac', provider: 'gemini' }], messages: [task('test'), { kind: 'assignment', text: 'Inspect source', agentId: 'leader', target: 'worker' }], canContinue: false };
  const progress = [report(0, 'first-status'), report(2, 'second-status')];
  const source = readFileSync(new URL('../apps/admin/src/features/teams/teams.js', import.meta.url), 'utf8');
  const start = source.indexOf('    const markup = ui`'), end = source.indexOf('    if (reuseComposer)', start);
  const textStart = source.indexOf('    const text = ', source.indexOf('  function renderRun(')), textEnd = source.indexOf('    const agentList', textStart);
  const render = value => vm.runInNewContext(source.slice(textStart, textEnd) + source.slice(start, end) + '\nmarkup', {
    library: { agents: [] },
    composerPaused: teamSessionPaused(value.status), resultMedia: [], teamQuestionImages, requestPreviewFiles, renderRequestPreviewLinks, ui, teamProgressCards, renderRequestProgress, renderTeamHarness, selectedProgress: new Map(), selectedResults: new Map(), renderTeamReportParts, renderTeamReportStatistics, renderTeamLiveActivity, renderTeamTime, createTeamReply, readTeamReply, sending: new Set(), run: value, header: '', turns: conversationTurns(value), timeline: teamConversationTimeline(value, progress, value.status === 'running', { compact: true }),
    expanded: new Set(), previousId: value.sessionId, paused: false, memberName: id => id, badge: provider => `<span data-provider="${provider}"></span>`, icon: () => '',
    renderMarkdown: value => `<p>${value}</p>`, esc: value => String(value), localizeSteerStatus, renderTeamProgress: value => `<pre>${value.at}</pre>`,
  });
  const html = render(run);
  assert.match(html, /team-exchange-participants[^]*Inspect source/);
  const order = ['first-status', '>test<', 'Team đang xử lý yêu cầu', 'second-status'].map(value => html.indexOf(value));
  assert.ok(order.every(value => value >= 0)); assert.deepEqual(order, [...order].sort((a, b) => a - b));
  assert.doesNotMatch(html, /chat-user-message[^]*?\/status/);
  assert.equal((html.match(/chat-user-message/g) || []).length, 1);
  assert.doesNotMatch(html, /chat-copy-message|data-copy-message|Sao chép/);
  const steered = render({ ...run, messages: [...run.messages, { kind: 'steer', agentId: 'user', text: 'Urgent check' }, { kind: 'steer_status', agentId: 'system', text: 'Deferred to next turn' }] });
  assert.match(steered, /team-steer-message[^]*Urgent check/);
  assert.match(steered, /team-steer-status" role="status"[^]*Deferred to next turn/);
  assert.equal((steered.match(/team-response-kind/g) || []).length, 0);
  const completed = render({ ...run, status: 'idle', messages: [...run.messages, { kind: 'result', text: 'Done after query', at: '2026-12-20T09:34:58.000Z' }] });
  assert.ok(completed.indexOf('second-status') < completed.indexOf('Done after query'));
  assert.match(completed, /class="team-request-result"[^>]*><div class="team-request-result-tabs"[^]*?data-result-tab="result"[^>]*>Kết quả<\/button>[^]*?<header class="team-request-result-meta"><time class="team-timestamp" datetime="2026-12-20T09:34:58.000Z"[^]*?<span class="team-response-kind">/);
  assert.doesNotMatch(completed, /class="chat-assistant-message [^"]*"/);
  assert.equal((completed.match(/Done after query/g) || []).length, 1);
  assert.equal((completed.match(/class="team-report-statistics"/g) || []).length, 1);
  assert.match(completed, /class="team-request-progress-heading"[^]*?class="team-report-statistics"[^]*?<\/header>/);
  assert.match(completed, /class="team-request-detail"[^]*?<\/div>\s*<\/section>\s*<section[^>]*class="team-request-result"/);
  assert.doesNotMatch(completed, /class="team-request-result"[^]*?class="team-report-statistics"/);
  const recovered = render({ ...run, status: 'idle', leaderId: 'leader', messages: [...run.messages,
    { kind: 'leader_report', agentId: 'leader', text: 'Progress from leader' },
    { kind: 'coordinator_validation', agentId: 'system', target: 'leader', text: 'Missing evidence' },
    { kind: 'error', agentId: 'leader', text: 'Final attributed error' },
  ] });
  assert.doesNotMatch(recovered, /team-leader-report/);
  assert.match(recovered, /chat-agent-exchanges[^]*Missing evidence/);
  assert.match(recovered, /class="team-request-result-tabs"[^]*?data-result-tab="result"[^>]*>Kết quả<\/button>[^]*?data-result-tab="issues"[^>]*>Chi tiết lỗi<\/button>[^]*?chat-error[^]*?Báo cáo tổng hợp[^]*?Final attributed error[^]*?team-report-conclusion[^]*?id="team-request-progress-0-result-issues"[^>]*hidden[^]*?team-report-debate[^]*?Theo Leader[^]*?Progress from leader/);
  assert.doesNotMatch(recovered, /Kết quả của team/);
  const denied = render({ ...run, leaderId: 'leader', messages: [
    task('Review a deployment'), { kind: 'approval_denied', agentId: 'system', text: 'Worker deployment denied: missing release approval.' },
  ] });
  assert.match(denied, /team-approval-denial[^]*?Leader đã từ chối thao tác[^]*?Worker deployment denied: missing release approval/);
  assert.doesNotMatch(denied, /chat-agent-exchanges|Kết quả của team/);
  const reply = appendTeamReply('Follow-up', createTeamReply('harbor', '<script>quoted</script>'));
  const markup = render({ ...run, status: 'idle', canContinue: true, messages: [task(reply), { kind: 'result', text: 'Response' }, { kind: 'error', text: 'internal' }] });
  assert.equal((markup.match(/data-team-reply="/g) || []).length, 2, 'only the user and final Harbor report can be replied to');
  assert.match(markup, /team-reply-cancel/);
  assert.match(markup, /Trả lời Agent Harbor/);
  assert.doesNotMatch(markup, /Reply context \(quoted message/);


  const direct = render({ ...run, status: 'idle', leaderId: 'leader', canContinue: true, messages: [
    task('Direct task'), { kind: 'leader_result', agentId: 'leader', text: 'A direct result with [a file](result.md)' },
  ] });
  assert.match(direct, /Leader trả kết quả/);
  assert.doesNotMatch(direct, /chưa nghiệm thu qua Worker/i);
  assert.match(direct, /team-report-main[^]*?A direct result/);
  assert.doesNotMatch(direct, /Theo Leader:|team-report-debate/);
  assert.equal((direct.match(/data-team-reply="/g) || []).length, 2);
  assert.doesNotMatch(direct, /Leader báo đã hoàn tất yêu cầu/);

  for (const [agentId, provider] of [['leader', 'codex'], ['worker', 'gemini']]) {
    const active = render({ ...run, activity: { agentId, phase: 'working' } });
    assert.match(active, /chat-working chat-working-active/);
    assert.match(active, /style="--processing-phase:-\d{1,4}ms"/);
    const paused = render({ ...run, status: 'paused', activity: { agentId, phase: 'working' } });
    assert.doesNotMatch(paused, /chat-working-active/);
    assert.match(active, new RegExp('chat-working[^]*?data-provider="' + provider + '"[^]*?đang xử lý'));
    const approving = render({ ...run, activity: { agentId, phase: 'approving' } });
    assert.match(approving, new RegExp('chat-working[^]*?data-provider="' + provider + '"[^]*?đang duyệt quyền thao tác'));
  }
});

test('live updates wait for native conversation selection and resume after it is cleared', () => {
  const source = readFileSync(new URL('../apps/admin/src/features/teams/teams.js', import.meta.url), 'utf8');
  const start = source.indexOf('  function renderRun('), end = source.indexOf('    const agentsOpen', start);
  const code = source.slice(start, end) + "    return 'render';\n  }\nrenderRun(run);";
  const inside = {}, outside = {}, run = { sessionId: 'one', revision: 2, members: [] };
  const render = (selection, sessionId = 'one') => vm.runInNewContext(code, {
    run, deletedRuns: new Set(), teamAgentName: value => value, requestTokenSnapshot: () => ({}), requestMediaSnapshot: () => [], onActivity() {},
    currentRun: { sessionId, revision: 1 }, allRuns: [], runVersion: '',
    root: { querySelector: () => ({ querySelector: () => ({ contains: node => node === inside }) }) },
    document: { getSelection: () => selection }, renderRunList() {},
  });
  assert.equal(render({ isCollapsed: false, anchorNode: inside, focusNode: inside }), undefined);
  assert.equal(render({ isCollapsed: false, anchorNode: outside, focusNode: inside }), undefined);
  assert.equal(render({ isCollapsed: true, anchorNode: inside }), 'render');
  assert.equal(render({ isCollapsed: false, anchorNode: outside, focusNode: outside }), 'render');
  assert.equal(render({ isCollapsed: false, anchorNode: inside }, 'another-session'), 'render');
});

test('session and message time render separately and missing legacy times stay blank', () => {
  const sent = '2026-12-21T01:04:31.000Z', received = '2026-12-21T01:04:43.000Z';
  const marks = teamConversationTimeline({ status: 'idle', messages: [
    { kind: 'task', text: 'Request', at: sent },
    { kind: 'result', text: 'Response', at: received },
    { kind: 'task', text: 'Legacy request' },
  ] });
  assert.equal(marks[0].questionAt, sent);
  assert.equal(marks[0].answers[0].at, received);
  assert.equal(marks[1].questionAt, null);
  const sessionTime = renderTeamTime(sent, String, { session: true });
  assert.match(sessionTime, /datetime="2026-12-21T01:04:31.000Z"/);
  assert.match(sessionTime, /class="session-stamp-clock">[^<]+<\/span><span class="session-stamp-day">[^<]+<\/span>/);
  assert.notEqual(renderTeamTime(sent, String), renderTeamTime(received, String));
  assert.equal(renderTeamTime('invalid', String), '');
  assert.equal(renderTeamTime(null, String), '');
});

test('leader reports stay visible and non-final; validation stays in exchanges and real terminal errors stay final', () => {
  const messages = [
    task('Check the build'),
    { kind: 'leader_report', agentId: 'leader', text: 'The first check passed.' },
    { kind: 'coordinator_validation', agentId: 'system', target: 'leader', text: 'Provide evidence for the second check.' },
    { kind: 'error', agentId: 'leader', text: 'The second check could not run.' },
  ];
  const timeline = teamConversationTimeline({ status: 'idle', messages });
  assert.deepEqual(timeline.map(item => item.type), ['turn', 'leader_report', 'turn']);
  assert.equal(timeline[1].message.agentId, 'leader');
  assert.equal(timeline[2].exchanges[0].kind, 'coordinator_validation');
  assert.deepEqual(timeline.flatMap(item => item.answers || []).map(message => message.kind), ['error']);
});

test('tool denial remains immediately visible and never becomes the final answer', () => {
  const messages = [
    task('Deploy'), { kind: 'approval_denied', agentId: 'system', text: 'The Leader denied the action.' },
    { kind: 'reply', agentId: 'worker', text: 'Work stopped.' },
  ];
  const timeline = teamConversationTimeline({ status: 'running', messages });
  assert.deepEqual(timeline.map(item => item.type), ['turn', 'approval_denied', 'turn']);
  assert.equal(timeline[1].message.agentId, 'system');
  assert.ok(timeline.every(item => !item.answers?.length));
});

test('compact timeline restores dialogue in collapsed exchanges without duplicate final answers, but retains the latest live denial and current progress', () => {
  const messages = [task('test'), {kind:'assignment',agentId:'lead',target:'worker',text:'Work'}, {kind:'approval_denied',agentId:'system',target:'worker',text:'Earlier denied'}, {kind:'approval_denied',agentId:'system',target:'worker',text:'Latest denial'}];
  const live = teamConversationTimeline({status:'running',messages}, [report(1,'snapshot')], true, {compact:true});
  assert.equal(live.filter(row=>row.type==='approval_denied').length,1);
  assert.equal(live.find(row=>row.type==='approval_denied').message.text,'Latest denial');
  assert.equal(live.find(row=>row.type==='progress').key,'status:1:snapshot');
  const closed = teamConversationTimeline({status:'idle',messages:[...messages,{kind:'reply',agentId:'worker',target:'lead',text:'Recovered'}, {kind:'result',agentId:'lead',text:'done'}]}, [], false,{compact:true});
  assert.equal(closed.flatMap(row=>row.answers||[]).length,1);
  assert.equal(closed.flatMap(row=>row.exchanges||[]).length,4);
  assert.equal(closed.some(row=>row.type==='approval_denied'),false);
});
