import { sessionModelOverride, bindSessionMemberModels } from './team-session-models.js';
import { ui } from '../../app/i18n.js';
import { sessionConfigIcon } from '../../components/session-config-tabs.js';
import { defaultAgentTimeoutSeconds, maxAgentTimeoutSeconds } from '../../../shared/team-member-settings.js';
const accessModes = ['default', 'full-access', 'ask-leader'];
const accessLabel = mode => mode === 'full-access' ? 'Full Access' : mode === 'ask-leader' ? 'Ask Leader' : ui('Mặc định');
const validTimeout = value => Number.isSafeInteger(value) && value >= 1 && value <= maxAgentTimeoutSeconds;
const memberTimeout = member => validTimeout(member.timeoutSeconds) ? member.timeoutSeconds : defaultAgentTimeoutSeconds;
const memberAccess = member => accessModes.includes(member.accessMode) ? member.accessMode : 'default';
const clockIcon = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>';
const crownIcon = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m3 6 4 4 5-6 5 6 4-4-2 11H5L3 6ZM5 20h14"/></svg>';
const infoIcon = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 11v5m0-8h.01"/></svg>';

export function getSessionMembers(configuration, library = {}) {
  const catalog = library.agents || [], snapshot = configuration?.members || [];
  if (!configuration) return catalog;
  const selectedIds = configuration.agentIds || snapshot.map(member => member.id);
  const byId = new Map(catalog.map(member => [member.id, member]));
  for (const member of snapshot) {
    const previousCatalog = byId.get(member.id);
    const formerLeader = !configuration.configurationLocked && library.leaderId && library.leaderId !== configuration.leaderId && member.id === configuration.leaderId;
    byId.set(member.id, { ...previousCatalog, ...member, ...(formerLeader ? { accessMode: memberAccess(previousCatalog || {}) } : {}) });
  }
  // Current session membership first; available agents follow only when configuration is unlocked.
  const ids = [...new Set([...selectedIds, ...(!configuration.configurationLocked ? catalog.map(member => member.id) : [])])];
  return ids.map(id => byId.get(id)).filter(Boolean);
}

export function renderSessionMemberRoster({ members, initial, leaderId, fixedLeader, editing, locked, esc, badge, providerNames }) {
  if (!members.length) return '';
  const count = initial.size;
  const ordered = [...members].sort((a, b) => Number(b.id === leaderId) - Number(a.id === leaderId));
  const label = editing ? ui('Thành viên trong phiên') : ui('Agents tham gia phiên · chọn 2–10');
  const description = locked ? ui('Quyền, timeout và thành viên áp dụng từ yêu cầu tiếp theo; không ngắt lượt đang chạy.') : editing ? ui('Chọn 2–10 agents. Không thể gỡ Leader; thay đổi áp dụng từ yêu cầu tiếp theo.') : fixedLeader ? ui('Leader luôn tham gia. Đổi Leader trong Cấu hình team & agent.') : ui('Chưa chọn Leader cho team. Phiên mới dùng thành viên đầu tiên được chọn.');
  const timeoutLabel = ui('Timeout (giây)');
  const hint = ui('Timeout tính theo giây cho mỗi lượt xử lý (1–86400). Mặc định: 1800 giây.');
  return ui`<fieldset class="team-session-agents team-session-member-roster"><legend>${label}</legend><p class="directory-help">${description}</p>${ordered.map((member, index) => {
    const joined = initial.has(member.id), isLeader = member.id === leaderId, access = memberAccess(member);
    const title = esc(member.name || member.id), subtitle = esc(providerNames[member.provider] || member.provider || '') + ' · ' + esc(member.model || ui('Mặc định'));
    const info = `<span class="session-member-provider-tile" aria-hidden="true">${badge(member.provider)}</span><span class="session-agent-info"><span class="session-member-title"><strong title="${title}">${title}</strong></span><small title="${subtitle}">${subtitle}</small><span class="session-leader-label" data-session-member-leader ${isLeader ? '' : 'hidden'}>${crownIcon}Leader</span></span>`;
    const membershipLocked = member.id === fixedLeader || editing && (isLeader || (joined ? count <= 2 : count >= 10));
    const checkbox = `<input type="checkbox" role="switch" class="session-switch" name="sessionAgent" value="${esc(member.id)}" ${joined ? 'checked' : ''} ${membershipLocked ? 'disabled' : ''} ${editing ? 'data-session-member-editing="true"' : ''} aria-label="${title}">`;
    const fieldId = 'session-member-timeout-' + index, hintId = fieldId + '-hint';
    const timeoutField = ui`<div class="session-member-timeout-field"><div class="session-member-timeout-caption"><label for="${fieldId}">${clockIcon}<span>Timeout</span><span class="session-member-timeout-unit">${esc(timeoutLabel.slice(7).trim())}</span></label><details class="session-member-timeout-help"><summary aria-label="${esc(hint)}" aria-describedby="${hintId}" title="${esc(hint)}">${infoIcon}</summary><span id="${hintId}" class="session-member-timeout-tooltip" role="tooltip">${esc(hint)}</span></details></div><input id="${fieldId}" type="number" min="1" max="${maxAgentTimeoutSeconds}" step="1" inputmode="numeric" required aria-label="${esc(timeoutLabel)}" aria-describedby="${hintId}" data-session-member-timeout value="${memberTimeout(member)}" ${joined ? '' : 'disabled'}></div>`;
    const model = member.model || 'default', effort = member.effort || '';
    const modelCaption = `<span class="session-member-field-caption">${sessionConfigIcon('model',14)}<span>Model</span></span>`, effortCaption = `<span class="session-member-field-caption">${sessionConfigIcon('effort',14)}<span>Effort</span></span>`;
    const modelFields = editing
      ? ui`<label class="session-member-model-field">${modelCaption}<input value="${esc(model)}" readonly title="${esc(model)}"></label><label class="session-member-effort-field">${effortCaption}<input value="${esc(effort || ui('Mặc định'))}" readonly title="${esc(effort || ui('Mặc định'))}"></label>`
      : ui`<label class="session-member-model-field">${modelCaption}<select data-session-member-model disabled><option value="${esc(model)}">${esc(model)}</option></select></label><label class="session-member-effort-field">${effortCaption}<select data-session-member-effort disabled><option value="${esc(effort)}">${esc(effort || ui('Mặc định'))}</option></select></label>`;
    const status = editing ? '' : '<p class="directory-help session-member-model-status" data-session-model-status role="status"></p>';
    return ui`<div class="session-agent-row session-member-card" data-session-member="${esc(member.id)}" data-initial-model="${esc(model)}" data-initial-effort="${esc(effort)}" data-model-revision="${esc(member.revision || '')}" data-model-connection="${esc(member.connectionMode || 'cli')}"><div class="session-member-header"><label class="agent-pick">${info}${checkbox}</label></div><div class="session-member-options">${modelFields}${timeoutField}${status}${editing ? ui`<label class="session-member-access-field">Quyền thực thi<select data-session-member-access data-worker-access="${access}" ${joined && !isLeader ? '' : 'disabled'}>${accessModes.map(mode => `<option value="${mode}" ${mode === (isLeader ? 'full-access' : access) ? 'selected' : ''}>${accessLabel(mode)}</option>`).join('')}</select></label>` : `<input type="hidden" data-session-member-access data-worker-access="${access}" value="${isLeader ? 'full-access' : access}">`}</div></div>`;
  }).join('')}</fieldset>`;
}

export function readSessionMemberSettings(form, leaderId) {
  const entries = [];
  for (const row of form?.querySelectorAll?.('[data-session-member]') || []) {
    const checkbox = row.querySelector('[name="sessionAgent"]');
    if (!checkbox?.checked) continue;
    const timeout = Number(row.querySelector('[data-session-member-timeout]').value);
    if (!validTimeout(timeout)) return null;
    const access = row.querySelector('[data-session-member-access]').value;
    if (!accessModes.includes(access)) return null;
    const override = sessionModelOverride(row);
    if (override === null) return null;
    entries.push([checkbox.value, { timeoutSeconds: timeout, accessMode: checkbox.value === leaderId ? 'full-access' : access, ...override }]);
  }
  return Object.fromEntries(entries);
}

export function bindSessionMemberRoster(form, { getLeader, syncLeader, onLeaderChange, modelCatalog }) {
  const rows = [...(form?.querySelectorAll?.('[data-session-member]') || [])];
  const modelControls = modelCatalog ? bindSessionMemberModels(form, modelCatalog) : null;
  const checkedCount = () => rows.filter(row => row.querySelector('[name="sessionAgent"]').checked).length;
  function update() {
    const leaderId = getLeader(), count = checkedCount();
    for (const row of rows) {
      const checkbox = row.querySelector('[name="sessionAgent"]'), joined = checkbox.checked, isLeader = checkbox.value === leaderId;
      const access = row.querySelector('[data-session-member-access]');
      row.querySelector('[data-session-member-timeout]').disabled = !joined;
      const marker = row.querySelector('[data-session-member-leader]');
      if (marker) marker.hidden = !isLeader;
      if (isLeader) access.value = 'full-access';
      else access.value = access.dataset.workerAccess;
      access.disabled = !joined || isLeader;
      if (checkbox.dataset?.sessionMemberEditing === 'true') checkbox.disabled = isLeader || (joined ? count <= 2 : count >= 10);
    }
    // A legacy team without a configured leader can promote another selected
    // member. Move the existing card (not its markup) to retain its draft.
    const leader = rows.find(row => row.querySelector('[name="sessionAgent"]').value === leaderId);
    const first = form.querySelector?.('[data-session-member]');
    if (leader && first && leader !== first && leader.parentNode && leader.parentNode === first.parentNode) {
      const focused = leader.ownerDocument?.activeElement;
      leader.parentNode.insertBefore(leader, first);
      if (focused && leader.contains(focused)) focused.focus({ preventScroll: true });
    }
    modelControls?.update();
  }
  const changed = () => {
    const previous = getLeader(); syncLeader(); update();
    if (getLeader() !== previous) onLeaderChange?.();
    form?.dispatchEvent?.(new Event('input'));
  };
  for (const row of rows) {
    const checkbox = row.querySelector('[name="sessionAgent"]'), access = row.querySelector('[data-session-member-access]');
    checkbox.addEventListener('change', changed);
    access.addEventListener('change', () => { if (checkbox.value !== getLeader()) access.dataset.workerAccess = access.value; });
  }
  update();
}
