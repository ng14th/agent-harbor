import { ui, locale } from '../../app/i18n.js';
import { renderTeamTime } from './team-time.js';

const activityLabels = {
  read: 'Đọc tệp', explore: 'Khám phá tệp', command: 'Chạy lệnh', edit: 'Chỉnh sửa tệp',
  tool: 'Sử dụng công cụ', processing: 'Xử lý yêu cầu',
};
const statusLabels = { started: 'Đang thực hiện', completed: 'Đã xong', failed: 'Có lỗi' };
const actionLabels = { read: 'Đọc tệp', listFiles: 'Liệt kê tệp', search: 'Tìm kiếm', unknown: 'Chạy lệnh' };
const knownTools = new Set(['Read','Glob','Grep','Edit','Write','MultiEdit','NotebookEdit','Bash','read_file','list_directory','write_file','commandExecution','fileChange','agentMessage','mcpToolCall','dynamicToolCall','webSearch','imageGeneration','collabAgentToolCall']);
const validTime = value => typeof value === 'string' && Number.isFinite(Date.parse(value));
const safePath = value => typeof value === 'string' && value.length <= 180 && /^[\p{L}\p{N} _./()@+-]+$/u.test(value)
  && !value.startsWith('/') && !value.split('/').some(part => part !== '.' && (part.startsWith('.') || /secret|credential|token|password|auth|api[-_]?key|id_rsa|id_ed25519|\.pem$|\.key$/i.test(part)));

// Only bounded, structured provider metadata is rendered. Old runners without
// details remain compatible; don't invent start times or tool information.
export function currentTeamActivity(run, limit = 100) {
  const activity = run.liveActivity, requestId = run.requestId || run.harness?.currentRequestId;
  if (run.status !== 'running' || !requestId || activity?.requestId !== requestId || !Array.isArray(activity.events)) return [];
  const events = new Map();
  for (const item of activity.events) {
    if (typeof item?.id !== 'string' || typeof item.agentId !== 'string' ||
      !Object.hasOwn(activityLabels, item.kind) || !Object.hasOwn(statusLabels, item.status) || !validTime(item.at)) continue;
    const d = item.detail || {}, detail = {
      ...(knownTools.has(d.tool) ? {tool:d.tool} : {}),
      ...(Array.isArray(d.paths) ? {paths:d.paths.filter(safePath).slice(0,5)} : {}),
      ...(Array.isArray(d.actions) ? {actions:d.actions.filter(action => Object.hasOwn(actionLabels, action)).slice(0,20)} : {}),
      ...(Number.isSafeInteger(d.exitCode) ? {exitCode:d.exitCode} : {}),
      ...(Number.isSafeInteger(d.durationMs) && d.durationMs >= 0 ? {durationMs:d.durationMs} : {}),
    };
    events.set(item.id, { id: item.id, agentId: item.agentId, kind: item.kind, status: item.status, at: item.at,
      ...(validTime(item.startedAt) ? {startedAt:item.startedAt} : {}), ...(validTime(item.endedAt) ? {endedAt:item.endedAt} : {}), detail });
  }
  return [...events.values()].sort((a, b) => Date.parse(a.at) - Date.parse(b.at)).slice(-limit);
}
export function renderTeamLiveActivity(run, { esc, badge, expanded = new Set() }) {
  const events = currentTeamActivity(run);
  if (!events.length) return '';
  const key = 'live:' + (run.requestId || run.harness?.currentRequestId);
  const formatDuration = ms => new Intl.NumberFormat(locale(), { style:'unit', unit:'second', maximumFractionDigits:2 }).format(ms / 1000);
  const name = id => run.members?.find(member => member.id === id);
  const row = event => {
    const member = name(event.agentId), d = event.detail;
    const runtime = run.agentSessions?.find(session => session.id === event.agentId);
    const status = event.status === 'started' && runtime && runtime.status !== 'running' ? 'Đã bắt đầu' : statusLabels[event.status];
    const eventKey = key + ':' + event.id, duration = d.durationMs ?? (event.startedAt && event.endedAt ? Date.parse(event.endedAt) - Date.parse(event.startedAt) : null);
    const field = (label, value) => value == null || value === '' ? '' : '<div><dt>' + ui(label) + '</dt><dd>' + value + '</dd></div>';
    const details = [
      field('Agent', esc(member?.name || event.agentId)),
      field('Công cụ', d.tool ? '<code>' + esc(d.tool) + '</code>' : ''),
      field('Thao tác', d.actions?.length ? [...new Set(d.actions)].map(a => ui(actionLabels[a])).join(', ') : ''),
      field('Tệp trong project', d.paths?.length ? d.paths.map(path => '<code>' + esc(path) + '</code>').join('<br>') : ''),
      field('Bắt đầu', event.startedAt ? renderTeamTime(event.startedAt, esc) : ''),
      field('Kết thúc', event.endedAt ? renderTeamTime(event.endedAt, esc) : ''),
      field('Cập nhật', renderTeamTime(event.at, esc)),
      field('Thời lượng', Number.isFinite(duration) && duration >= 0 ? esc(formatDuration(duration)) : ''),
      field('Mã thoát', Number.isSafeInteger(d.exitCode) ? esc(String(d.exitCode)) : ''),
      field('Trạng thái', ui(status)),
    ].join('');
    return `<li data-state="${event.status}"><details class="team-live-entry" data-exchanges="${esc(eventKey)}" ${expanded.has(eventKey) ? 'open' : ''}><summary><i class="team-live-mark" aria-hidden="true">${event.status === 'completed' ? '✓' : event.status === 'failed' ? '!' : '•'}</i><span class="team-live-agent">${member?.provider ? badge(member.provider) : ''}<span>${esc(member?.name || event.agentId)}</span></span><span class="team-live-action">${ui(activityLabels[event.kind])}</span><small>${ui(status)}</small>${renderTeamTime(event.at, esc)}</summary><dl>${details}</dl></details></li>`;
  };
  const older = events.slice(0,-2), recent = events.slice(-2);
  const heading = ui`Hoạt động realtime · ${events.length}`;
  return `<section class="team-live-activity" aria-label="${ui('Hoạt động realtime')}" role="region">${older.length ? `<details class="team-live-history" data-exchanges="${esc(key)}" ${expanded.has(key) ? 'open' : ''}><summary>${heading}<span class="team-live-show">${ui('Xem tất cả')}</span><span class="team-live-hide">${ui('Thu gọn')}</span></summary><ul>${older.map(row).join('')}</ul></details>` : `<header>${heading}</header>`}<ul class="team-live-recent">${recent.map(row).join('')}</ul></section>`;
}
