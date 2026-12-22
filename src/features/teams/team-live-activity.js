import { ui } from '../../app/i18n.js';

const activityLabels = {
  read: 'Đọc tệp', explore: 'Khám phá tệp', command: 'Chạy lệnh', edit: 'Chỉnh sửa tệp',
  tool: 'Sử dụng công cụ', processing: 'Xử lý yêu cầu',
};
const statusLabels = { started: 'Đang thực hiện', completed: 'Đã xong', failed: 'Có lỗi' };

// Events come only from structured provider notifications, never from prompts
// or model/tool text. A request boundary prevents stale activity from bleeding
// into a follow-up. Keep the main chat compact and use Flow for history.
export function currentTeamActivity(run, limit = 8) {
  const activity = run.liveActivity, requestId = run.requestId || run.harness?.currentRequestId;
  if (run.status !== 'running' || !requestId || activity?.requestId !== requestId || !Array.isArray(activity.events)) return [];
  const events = new Map();
  for (const item of activity.events) {
    if (typeof item?.id !== 'string' || typeof item.agentId !== 'string' ||
      !Object.hasOwn(activityLabels, item.kind) || !Object.hasOwn(statusLabels, item.status) ||
      !Number.isFinite(Date.parse(item.at))) continue;
    events.set(item.id, { id: item.id, agentId: item.agentId, kind: item.kind, status: item.status, at: item.at });
  }
  return [...events.values()].sort((a, b) => Date.parse(a.at) - Date.parse(b.at)).slice(-limit);
}
export function renderTeamLiveActivity(run, { esc, badge }) {
  const events = currentTeamActivity(run);
  if (!events.length) return '';
  const name = id => run.members?.find(member => member.id === id);
  return ui`<section class="team-live-activity" aria-label="Hoạt động realtime" role="log"><header>Hoạt động realtime</header><ul>${events.map(event => {
    const member = name(event.agentId);
    const runtime = run.agentSessions?.find(session => session.id === event.agentId);
    const status = event.status === 'started' && runtime && runtime.status !== 'running' ? 'Đã bắt đầu' : statusLabels[event.status];
    return `<li data-state="${event.status}"><i class="team-live-mark" aria-hidden="true">${event.status === 'completed' ? '✓' : event.status === 'failed' ? '!' : '•'}</i><span class="team-live-agent">${member?.provider ? badge(member.provider) : ''}<span>${esc(member?.name || event.agentId)}</span></span><span class="team-live-action">${ui(activityLabels[event.kind])}</span><small>${ui(status)}</small></li>`;
  }).join('')}</ul></section>`;
}
