import { ui, locale } from '../../app/i18n.js';
import { responseEntryMatches, responseText, responseExcerpt } from './team-response-link.js';
import { renderTeamTime } from './team-time.js';
import { teamCommandPreview, safeActivityCommandName, safeActivityToolName, safeActivitySkillName, safeActivityRuleName } from '../../../../../common/team-command-preview.js';

const activityLabels = {
  read: 'Đọc tệp', explore: 'Khám phá tệp', command: 'Chạy lệnh', edit: 'Chỉnh sửa tệp',
  tool: 'Sử dụng công cụ', processing: 'Xử lý yêu cầu', response: 'Agent trả lời',
};
const statusLabels = { started: 'Đang thực hiện', completed: 'Đã xong', failed: 'Có lỗi' };
const actionLabels = { read: 'Đọc tệp', listFiles: 'Liệt kê tệp', search: 'Tìm kiếm', unknown: 'Chạy lệnh' };
const knownTools = new Set(['Read','Glob','Grep','Edit','Write','MultiEdit','NotebookEdit','Bash','read_file','list_directory','write_file','commandExecution','fileChange','mcpToolCall','dynamicToolCall','webSearch','imageGeneration','collabAgentToolCall']);
const usesRtk = detail => typeof detail.commandName === 'string' && detail.commandName.split(' + ').some(name => /^rtk(?: |$)/.test(name));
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
    const d = item.detail || {};
    const toolName = safeActivityToolName(d.toolName), commandName = safeActivityCommandName(d.commandName);
    const preview = d.commandHidden === true ? {commandHidden:true} : teamCommandPreview(d.command, {cwd:run.cwd});
    const {skillName: _previewSkillName, skillEvidence: _previewSkillEvidence, ruleName: _previewRuleName, ruleEvidence: _previewRuleEvidence, ...commandPreview} = preview;
    // Accept provider evidence only for the corresponding validated name.
    // Older snapshots may have a name without proof of invocation or reading.
    const skillName = safeActivitySkillName(d.skillName) || safeActivitySkillName(preview.skillName);
    const ruleName = safeActivityRuleName(d.ruleName) || safeActivityRuleName(preview.ruleName);
    const skillEvidence = skillName === safeActivitySkillName(d.skillName) && ['read','invoked'].includes(d.skillEvidence) ? d.skillEvidence
      : skillName === safeActivitySkillName(preview.skillName) && preview.skillEvidence === 'read' ? 'read' : undefined;
    const ruleEvidence = ruleName === safeActivityRuleName(d.ruleName) && d.ruleEvidence === 'read' ? 'read'
      : ruleName === safeActivityRuleName(preview.ruleName) && preview.ruleEvidence === 'read' ? 'read' : undefined;
    const detail = {
      ...(item.kind !== 'processing' && knownTools.has(d.tool) ? {tool:d.tool} : {}),
      ...(item.kind !== 'processing' && toolName ? {toolName} : {}),
      ...(item.kind !== 'processing' && commandName ? {commandName} : {}),
      ...(item.kind !== 'processing' ? commandPreview : {}),
      ...(item.kind !== 'processing' && skillName ? {skillName, ...(skillEvidence ? {skillEvidence} : {})} : {}),
      ...(item.kind !== 'processing' && ruleName ? {ruleName, ...(ruleEvidence ? {ruleEvidence} : {})} : {}),
      ...(d.commandTruncated === true ? {commandTruncated:true} : {}),
      ...(Array.isArray(d.paths) ? {paths:d.paths.filter(safePath).slice(0,5)} : {}),
      ...(Array.isArray(d.actions) ? {actions:d.actions.filter(action => Object.hasOwn(actionLabels, action)).slice(0,20)} : {}),
      ...(item.kind === 'response' && item.status === 'completed' && typeof d.promptLogId === 'string' && d.promptLogId.length <= 180 && d.promptLogId && d.responseRequestId === requestId ? {promptLogId:d.promptLogId,responseRequestId:d.responseRequestId} : {}),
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
  // Request-scoped fallback: completed observations only, for the same
  // agent. This never claims the resource was used by the selected command.
  const observed = new Map();
  for (const event of events) {
    if (event.status !== 'completed') continue;
    const agent = observed.get(event.agentId) || {skills:new Map(),rules:new Map()};
    if (event.detail.skillName && ['read','invoked'].includes(event.detail.skillEvidence)) {
      const previous = agent.skills.get(event.detail.skillName);
      if (previous !== 'invoked') agent.skills.set(event.detail.skillName, event.detail.skillEvidence);
    }
    if (event.detail.ruleName && event.detail.ruleEvidence === 'read') agent.rules.set(event.detail.ruleName, 'read');
    observed.set(event.agentId, agent);
  }
  const row = (event, compact = true) => {
    const member = name(event.agentId), d = event.detail;
    const runtime = run.agentSessions?.find(session => session.id === event.agentId);
    const status = event.status === 'started' && runtime && runtime.status !== 'running' ? 'Đã bắt đầu' : statusLabels[event.status];
    const eventKey = key + ':' + event.id, duration = d.durationMs ?? (event.startedAt && event.endedAt ? Date.parse(event.endedAt) - Date.parse(event.startedAt) : null);
    const field = (label, value) => value == null || value === '' ? '' : '<div><dt>' + ui(label) + '</dt><dd>' + value + '</dd></div>';
    const preview = d.command || d.commandName || d.skillName || d.ruleName || d.toolName || d.paths?.[0] || d.tool;
    const rtkBadge = usesRtk(d) ? '<span class="team-live-rtk-badge">RTK</span>' : '';
    const previewMarkup = preview && event.kind !== 'processing'
      ? '<code class="team-live-preview">' + esc(preview.split(/\r?\n/,1)[0]) + '</code>'
      : '';
    const actionDetail = [
      d.actions?.length ? [...new Set(d.actions)].map(a => ui(actionLabels[a])).join(', ') : ui(activityLabels[event.kind]),
      d.paths?.length ? d.paths.map(path => '<code>' + esc(path) + '</code>').join('<br>') : '',
    ].filter(Boolean).join('<br>');
    const commandDetail = d.command ? '<pre class="team-live-command"><code>' + esc(d.command) + '</code></pre>' + (d.commandTruncated ? '<span class="team-live-command-note">' + ui('Lệnh dài đã được rút gọn.') + '</span>' : '')
      : (d.commandName ? '<code>' + esc(d.commandName) + '</code><br>' : '') + (d.commandHidden ? '<span class="team-live-command-note">' + ui('Đã ẩn lệnh có thể chứa thông tin nhạy cảm.') + '</span>' : event.kind === 'command' ? '<span class="team-live-command-note">' + ui('Provider chưa cung cấp câu lệnh.') + '</span>' : '');
    const resource = (name, evidence, category) => {
      if (!name) {
        const observations = observed.get(event.agentId)?.[category];
        const entries = observations ? [...observations].slice(-5) : [];
        return entries.length ? entries.map(([resourceName, proof]) =>
          '<code>' + esc(resourceName) + '</code> <span class="team-live-resource-evidence">(' + ui(proof === 'invoked' ? 'Đã gọi trong yêu cầu' : 'Đã đọc trong yêu cầu') + ')</span>'
        ).join('<br>') : '—';
      }
      const label = evidence === 'read' ? (event.status === 'completed' ? 'Đã đọc' : event.status === 'failed' ? 'Đọc không thành công' : 'Đang đọc')
        : evidence === 'invoked' ? (event.status === 'completed' ? 'Đã gọi' : event.status === 'failed' ? 'Gọi không thành công' : 'Đang gọi')
        : 'Được ghi nhận';
      return '<code>' + esc(name) + '</code> <span class="team-live-resource-evidence">(' + ui(label) + ')</span>';
    };
    const timing = '<div class="team-live-timing">' +
      field('Bắt đầu', event.startedAt ? renderTeamTime(event.startedAt, esc) : '—') +
      field('Kết thúc', event.endedAt ? renderTeamTime(event.endedAt, esc) : '—') +
      field(locale().startsWith('vi') ? 'Tổng' : 'Total', Number.isFinite(duration) && duration >= 0 ? esc(formatDuration(duration)) : '—') +
      '</div>';
    const details = [
      field('Agent', esc(member?.name || event.agentId)),
      field('Công cụ', (d.toolName || d.tool ? '<code>' + esc(d.toolName || d.tool) + '</code>' : '') + (rtkBadge ? ' ' + rtkBadge : '') || '—'),
      field('Thao tác', actionDetail),
      field('Lệnh CLI', commandDetail || '—'),
      field('Skill áp dụng', resource(d.skillName, d.skillEvidence, 'skills')),
      field('Rule áp dụng', resource(d.ruleName, d.ruleEvidence, 'rules')),
      timing,
      field('Mã thoát', Number.isSafeInteger(d.exitCode) ? esc(String(d.exitCode)) : '—'),
      field('Trạng thái', ui(status)),
      field('Trả lời', d.promptLogId ? '<span class="team-live-response" data-response-log-id="' + esc(d.promptLogId) + '" data-response-agent-id="' + esc(event.agentId) + '" data-response-request-id="' + esc(d.responseRequestId) + '"><span class="team-live-response-excerpt">' + ui('Đang tải phản hồi…') + '</span><button type="button" class="text-button team-live-response-source" hidden>' + ui('Xem nguồn') + '</button></span>' : '—'),
    ].join('');
    return `<li data-state="${event.status}"${compact ? ' data-live-compact' : ''}><details class="team-live-entry" data-exchanges="${esc(eventKey)}" ${expanded.has(eventKey) ? 'open' : ''}><summary><i class="team-live-mark" aria-hidden="true">${event.status === 'completed' ? '✓' : event.status === 'failed' ? '!' : '•'}</i><span class="team-live-action"><span class="team-live-action-title">${ui(activityLabels[event.kind])}${rtkBadge}</span>${previewMarkup}</span><small>${ui(status)}</small>${renderTeamTime(event.at, esc)}</summary><dl>${details}</dl></details></li>`;
  };
  const groups = new Map();
  for (const event of events) {
    if (!groups.has(event.agentId)) groups.set(event.agentId, []);
    groups.get(event.agentId).push(event);
  }
  const groupMarkup = [...groups].map(([id, rows]) => {
    const member = name(id), groupKey = key + ':agent:' + id;
    // Prioritize concrete execution details over generic message bookkeeping
    // in the collapsed view. Every event remains in the expanded history,
    // and each subset retains its actual chronological order.
    const meaningful = rows.filter(event => event.kind !== 'processing' && (
      event.detail.promptLogId || event.detail.command || event.detail.commandName || event.detail.commandHidden ||
      event.detail.skillName || event.detail.ruleName || event.detail.toolName || event.detail.paths?.length ||
      event.detail.actions?.length || ['Read','Glob','Grep','Edit','Write','Bash','read_file','list_directory','write_file'].includes(event.detail.tool)
    ));
    const visibleIds = new Set(meaningful.slice(-2).map(event => event.id));
    for (const event of rows.slice().reverse()) {
      if (visibleIds.size >= 2) break;
      visibleIds.add(event.id);
    }
    const rtkCount = rows.filter(event => usesRtk(event.detail)).length;
    const heading = `<span class="team-live-group-agent">${member?.provider ? badge(member.provider) : ''}<strong>${esc(member?.name || id)}</strong><span>· ${rows.length}</span>${rtkCount ? '<span class="team-live-rtk-badge">RTK · ' + rtkCount + '</span>' : ''}</span>`;
    // One ordered list (no duplicated activity IDs). The disclosure controls
    // visibility of older/generic rows, so expansion never reorders events.
    const listId = 'activity-' + encodeURIComponent(groupKey);
    return `<section class="team-live-group" data-live-agent="${esc(id)}" aria-label="${esc(member?.name || id)}">${rows.length > 2 ? `<details class="team-live-history" data-exchanges="${esc(groupKey)}" ${expanded.has(groupKey) ? 'open' : ''}><summary aria-controls="${esc(listId)}">${heading}<span class="team-live-show">${ui('Xem tất cả')}</span><span class="team-live-hide">${ui('Thu gọn')}</span></summary></details>` : `<header>${heading}</header>`}<ul id="${esc(listId)}" class="team-live-recent">${rows.map(event => row(event, visibleIds.has(event.id))).join('')}</ul></section>`;
  }).join('');
  const heading = ui`Hoạt động realtime · ${events.length}`;
  return `<section class="team-live-activity" aria-label="${ui('Hoạt động realtime')}" role="region"><header>${heading}</header>${groupMarkup}</section>`;
}


// Responses stay out of realtime broadcasts. Retrieve the exact recorded
// response only when its visible activity detail is expanded.
export function createTeamLiveResponseBinder({api, openResponse, isCurrent}) {
  const cache = new Map();
  let cacheSession = '';
  return function bind(container, run) {
    const sessionId = run.sessionId, requestId = run.liveActivity?.requestId;
    if (!sessionId || !requestId) return;
    if (cacheSession !== sessionId + ':' + requestId) { cacheSession = sessionId + ':' + requestId; cache.clear(); }
    const load = async (holder, detail) => {
      const target = {sessionId, id:holder.dataset.responseLogId, agentId:holder.dataset.responseAgentId, requestId:holder.dataset.responseRequestId};
      if (!detail.open || !holder.isConnected || target.requestId !== requestId || !isCurrent(sessionId,requestId)) return;
      const excerpt = holder.querySelector('.team-live-response-excerpt'), button = holder.querySelector('.team-live-response-source');
      const key = JSON.stringify([sessionId,target.requestId,target.agentId,target.id]);
      if (!cache.has(key)) {
        const pending = Promise.resolve().then(() => api('/team-runs/' + encodeURIComponent(sessionId) + '/prompt-log/' + encodeURIComponent(target.id)))
          .then(entry => responseEntryMatches(entry,target) && responseText(entry) !== null ? responseExcerpt(responseText(entry)) : null)
          .catch(() => { cache.delete(key); return null; });
        cache.set(key,pending);
        if (cache.size > 100) cache.delete(cache.keys().next().value);
      }
      const text = await cache.get(key);
      if (!holder.isConnected || !container.contains(holder) || !isCurrent(sessionId,requestId)) return;
      if (text === null) { excerpt.textContent = ui('Chưa có phản hồi được ghi lại cho lượt này.'); button.hidden = true; return; }
      excerpt.textContent = text || ui('Phản hồi trống.');
      button.hidden = false;
      button.onclick = () => { if (isCurrent(sessionId,requestId)) openResponse(target); };
    };
    for (const holder of container.querySelectorAll('.team-live-response')) {
      const detail = holder.closest('details.team-live-entry');
      if (!detail) continue;
      detail.addEventListener('toggle', () => { if (detail.open) void load(holder, detail); });
      if (detail.open) void load(holder,detail);
    }
  };
}
