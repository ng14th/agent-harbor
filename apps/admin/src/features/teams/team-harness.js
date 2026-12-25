import { requestNeedsUserAcceptance } from '../../../../../common/team-request-review.js';
import { workerAcceptanceRequired } from '../../../../../common/team-worker-acceptance.js';
import { ui, locale } from '../../app/i18n.js';

const stateLabels = () => ({
  running: ui('Đang làm việc'), reported: ui('Chờ nghiệm thu'), accepted: ui('Đã nghiệm thu'), rejected: ui('Cần sửa lại'),
  blocked: ui('Đang bị chặn'), failed: ui('Có lỗi'), interrupted: ui('Đã ngắt'), cancelled: ui('Đã hủy yêu cầu'), paused: ui('Tạm dừng'), stopped: ui('Tạm dừng'),
  completed: ui('Đã hoàn tất'), incomplete: ui('Chưa hoàn tất'), 'needs-review':ui('Cần nghiệm thu'), idle: ui('Chờ lệnh'), pausing: ui('Đang tạm dừng…'),
});

export const isDirectLeaderRequest = request => request?.status === 'completed' && (request?.resultVerification === 'leader-unverified' || request?.stopReason === 'leader_result_unverified');

export function renderTeamHarness(run, esc, expanded = new Set(), selected) {
  const harness = run.harness, request = selected || harness?.requests?.find(item => item.id === harness.currentRequestId);
  if (!request) return '';
  const labels = stateLabels();
  const current = request.id === harness?.currentRequestId;
  const offline = current && ['stopped', 'hibernated'].includes(run.status);
  const review=requestNeedsUserAcceptance(request);
  const status = value => {
    if(review && ['incomplete','reported','rejected'].includes(value))return 'needs-review';
    if (value !== 'running') return value;
    if (offline) return 'interrupted';
    return current && ['paused', 'pausing'].includes(run.status) ? run.status : value;
  };
  const direct = isDirectLeaderRequest(request);
  const needsAcceptance = workerAcceptanceRequired(request);
  const accepted = request.tasks.filter(task => task.status === 'accepted').length;
  const key = 'harness:' + request.id;
  const name = id => run.members?.find(member => member.id === id)?.name || id;
  return ui`<details class="team-harness" data-exchanges="${esc(key)}" ${expanded.has(key) ? 'open' : ''}><summary><strong>Tiến độ công việc</strong><span>${accepted}/${request.tasks.length} · ${esc(direct ? ui(needsAcceptance ? 'Leader trả kết quả · Chưa nghiệm thu qua Worker' : 'Leader trả kết quả') : labels[status(request.status)] || request.status)}</span></summary><p>${ui`${request.rounds}/12 lượt phân công`}</p>${request.tasks.length ? `<ol>${request.tasks.map(task => {
    const attempt = task.attempts?.at(-1);
    return ui`<li data-task-state="${esc(status(task.status))}"><strong>${esc(task.task)}</strong><span>${esc(name(task.memberId))} · ${esc(labels[status(task.status)] || task.status)} · ${ui`${(task.attempts?.length || 0)} lần thực hiện`}</span><dl><dt>Tiêu chí nghiệm thu</dt><dd>${esc(task.acceptance)}</dd>${attempt?.report ? ui`<dt>Báo cáo của agent</dt><dd>${esc(attempt.report)}</dd>` : ''}${attempt?.error ? ui`<dt>Lỗi gần nhất</dt><dd>${esc(attempt.error)}</dd>` : ''}${task.review ? ui`<dt>Nhận xét của trưởng nhóm</dt><dd>${esc(task.review.evidence)}</dd>` : ''}</dl></li>`;
  }).join('')}</ol>` : direct ? '' : ui('<p>Trưởng nhóm đang lập danh sách nhiệm vụ.</p>')}${direct ? (needsAcceptance ? ui('<p>Kết quả trực tiếp của Leader không thay đổi trạng thái nghiệm thu của các nhiệm vụ Worker.</p>') : '') : ui('<p>Nghiệm thu dựa trên báo cáo của agent và đánh giá của trưởng nhóm; hệ thống chưa tự chạy kiểm chứng độc lập.</p>')}</details>`;
}

export const isTeamStatusQuery = value => /^\/status$/i.test(value.trim());

// A progress question only reads a fresh snapshot; it never enters the prompt queue.
export async function readTeamProgress(api, sessionId) {
  const run = await api(`/team-runs/${encodeURIComponent(sessionId)}`);
  const request = run.harness?.requests.find(item => item.id === run.harness.currentRequestId);
  const disconnected = ['stopped', 'hibernated'].includes(run.status);
  const name = id => run.members?.find(member => member.id === id)?.name || id;
  const active = disconnected ? [] : (run.agentSessions || []).filter(agent => agent.status === 'running').map(agent => name(agent.id));
  if (run.status === 'running' && run.activity?.agentId && !active.includes(name(run.activity.agentId))) active.push(name(run.activity.agentId));
  let status = run.status;
  if (disconnected) status = ['completed', 'incomplete', 'failed'].includes(request?.status) ? request.status : 'stopped';
  else if (status === 'idle') status = request?.status || run.lastStatus || 'idle';
  return {
    at: new Date().toISOString(), messageCount: run.messages?.length || 0, status,
    rounds: request?.rounds ?? null,
    ...(isDirectLeaderRequest(request) && { resultVerification: 'leader-unverified', workerAcceptanceRequired: workerAcceptanceRequired(request) }),
    active,
    tasks: (request?.tasks || []).map(task => ({ task: task.task, member: name(task.memberId), status: disconnected && task.status === 'running' ? 'interrupted' : task.status, error: task.attempts.at(-1)?.error || null })),
    error: run.error || null,
  };
}

export function renderTeamProgress(progress, esc, { key, open = false } = {}) {
  if (!progress) return '';
  const labels = stateLabels(), accepted = progress.tasks.filter(task => task.status === 'accepted').length;
  return ui`<details class="team-progress-reply chat-assistant-message"${key == null ? '' : ` data-exchanges="${esc(key)}"`}${open ? ' open' : ''}><summary><span class="team-progress-heading"><strong>Tiến độ hiện tại</strong><time datetime="${esc(progress.at)}">${esc(new Date(progress.at).toLocaleTimeString(locale()))}</time></span><span class="team-progress-status">${esc(progress.resultVerification === 'leader-unverified' ? ui((progress.workerAcceptanceRequired ?? workerAcceptanceRequired({ tasks: progress.tasks, rounds: progress.rounds })) ? 'Leader trả kết quả · Chưa nghiệm thu qua Worker' : 'Leader trả kết quả') : labels[progress.status] || progress.status)}${progress.rounds === null ? '' : ` · ${accepted}/${progress.tasks.length} · ${ui`${progress.rounds}/12 lượt phân công`}`}</span></summary><div class="team-progress-body">${progress.active.length ? ui`<p>Agent đang xử lý: ${esc(progress.active.join(', '))}</p>` : ''}${progress.tasks.length ? `<ul>${progress.tasks.map(task => `<li><strong>${esc(labels[task.status] || task.status)}</strong> · ${esc(task.member)}: ${esc(task.task)}${task.error ? `<pre>${esc(task.error)}</pre>` : ''}</li>`).join('')}</ul>` : progress.resultVerification === 'leader-unverified' ? '' : ui('<p>Chưa có danh sách nhiệm vụ trong checkpoint.</p>')}${progress.error ? `<pre>${esc(progress.error)}</pre>` : ''}<p class="subtle">Ảnh chụp tiến độ từ hệ thống; không thêm yêu cầu vào hàng đợi và không ngắt agent. Gõ /status để cập nhật.</p></div></details>`;
}
