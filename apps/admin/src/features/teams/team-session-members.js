import { agentProbeMessage } from '../accounts/agent-probe-ui.js';
import { sessionModelOverride, bindSessionMemberModels } from './team-session-models.js';
import { ui } from '../../app/i18n.js';
import { sessionConfigIcon } from '../../components/session-config-tabs.js';
import { defaultAgentTimeoutSeconds, maxAgentTimeoutSeconds } from '../../../../../common/team-member-settings.js';
const accessModes = ['default', 'full-access', 'ask-leader'];
const accessLabel = mode => mode === 'full-access' ? 'Full Access' : mode === 'ask-leader' ? 'Ask Leader' : ui('Mặc định');
const validTimeout = value => Number.isSafeInteger(value) && value >= 1 && value <= maxAgentTimeoutSeconds;
const memberTimeout = member => validTimeout(member.timeoutSeconds) ? member.timeoutSeconds : defaultAgentTimeoutSeconds;
const memberAccess = member => accessModes.includes(member.accessMode) ? member.accessMode : 'default';
const clockIcon = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>';
const infoIcon = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 11v5m0-8h.01"/></svg>';

export function getSessionMembers(configuration, library = {}) {
  const catalog = library.agents || [], snapshot = configuration?.members || [];
  if (!configuration) return catalog;
  const selectedIds = configuration.agentIds || snapshot.map(member => member.id);
  const byId = new Map(catalog.map(member => [member.id, { ...member, savedSessionMember: selectedIds.includes(member.id) }]));
  for (const member of snapshot) {
    const previousCatalog = byId.get(member.id);
    if (!configuration.configurationLocked && !previousCatalog) continue;
    const formerLeader = !configuration.configurationLocked && library.leaderId && library.leaderId !== configuration.leaderId && member.id === configuration.leaderId;
    byId.set(member.id, { ...previousCatalog, ...member, savedSessionMember: true, ...(formerLeader ? { accessMode: memberAccess(previousCatalog || {}) } : {}) });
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
  const description = locked ? ui('Model, effort, quyền, timeout và thành viên áp dụng từ yêu cầu tiếp theo; không ngắt lượt đang chạy.') : editing ? ui(fixedLeader ? 'Chọn 2–10 agents. Không thể gỡ Leader; thay đổi áp dụng từ yêu cầu tiếp theo.' : 'Chọn Leader và các agents còn hoạt động; thay đổi áp dụng từ yêu cầu tiếp theo.') : fixedLeader ? ui('Leader luôn tham gia. Đổi Leader trong Cấu hình team & agent.') : ui('Chưa chọn Leader cho team. Phiên mới dùng thành viên đầu tiên được chọn.');
  const timeoutLabel = ui('Timeout (giây)');
  const hint = ui('Timeout tính theo giây cho mỗi lượt xử lý (1–86400). Mặc định: 1800 giây.');
  return ui`<fieldset class="team-session-agents team-session-member-roster"><legend>${label}</legend><p class="directory-help">${description}</p>${ordered.map((member, index) => {
    const joined = initial.has(member.id), isLeader = member.id === leaderId, access = memberAccess(member);
    const title = esc(member.name || member.id), subtitle = esc(providerNames[member.provider] || member.provider || '') + ' · ' + esc(member.model || ui('Mặc định'));
    const info = `<span class="session-member-provider-tile" aria-hidden="true">${badge(member.provider)}</span><span class="session-agent-info"><span class="session-member-title"><strong title="${title}">${title}</strong></span><small title="${subtitle}">${subtitle}</small><span class="session-leader-label" data-session-member-leader ${isLeader ? '' : 'hidden'}>Leader</span></span>`;
    const probeRow = editing ? '' : `<div class="session-member-probe-row"><button type="button" class="session-member-probe" data-session-agent-probe="${esc(member.id)}" data-probe-tone="neutral" aria-busy="false" title="${esc(ui('Kiểm tra theo cấu hình Team đã lưu'))}" aria-label="${esc(ui('Kiểm tra phản hồi agent')+': '+(member.name||member.id))}" ${member.metadataPending?'disabled':''}>${sessionConfigIcon('activity',16)}<span>${ui('Kiểm tra')}</span></button><span class="agent-probe-status" data-session-agent-probe-result role="status" hidden></span></div>`;
    const membershipLocked = member.id === fixedLeader || editing && (isLeader || (joined ? count <= 2 : count >= 10));
    const checkbox = `<input type="checkbox" role="switch" class="session-switch" name="sessionAgent" value="${esc(member.id)}" ${joined ? 'checked' : ''} ${membershipLocked ? 'disabled' : ''} ${editing ? 'data-session-member-editing="true"' : ''} aria-label="${title}">`;
    const fieldId = 'session-member-timeout-' + index, hintId = fieldId + '-hint';
    const timeoutField = ui`<div class="session-member-timeout-field"><div class="session-member-timeout-caption"><label for="${fieldId}">${clockIcon}<span>Timeout</span><span class="session-member-timeout-unit">${esc(timeoutLabel.slice(7).trim())}</span></label><details class="session-member-timeout-help"><summary aria-label="${esc(hint)}" aria-describedby="${hintId}" title="${esc(hint)}">${infoIcon}</summary><span id="${hintId}" class="session-member-timeout-tooltip" role="tooltip">${esc(hint)}</span></details></div><input id="${fieldId}" type="number" min="1" max="${maxAgentTimeoutSeconds}" step="1" inputmode="numeric" required aria-label="${esc(timeoutLabel)}" aria-describedby="${hintId}" data-session-member-timeout value="${memberTimeout(member)}" ${joined ? '' : 'disabled'}></div>`;
    const model = member.model || 'default', effort = member.effort || '';
    const modelCaption = `<span class="session-member-field-caption">${sessionConfigIcon('model',14)}<span>Model</span></span>`, effortCaption = `<span class="session-member-field-caption">${sessionConfigIcon('effort',14)}<span>Effort</span></span>`;
    const savedMember = editing && member.savedSessionMember !== false;
    const revision = savedMember ? member.modelRevision : member.revision;
    const editable = !editing || (!savedMember ? Boolean(revision) : member.modelEditable === true && Boolean(revision));
    const warning = !editable ? member.modelEditWarning || ui('Model và effort của phiên này chưa thể chỉnh sửa.') : '';
    const modelFields = !editable
      ? ui`<label class="session-member-model-field">${modelCaption}<input value="${esc(model)}" readonly title="${esc(model)}"></label><label class="session-member-effort-field">${effortCaption}<input value="${esc(effort || ui('Mặc định'))}" readonly title="${esc(effort || ui('Mặc định'))}"></label>`
      : ui`<label class="session-member-model-field">${modelCaption}<select data-session-member-model disabled><option value="${esc(model)}">${esc(model)}</option></select></label><label class="session-member-effort-field">${effortCaption}<select data-session-member-effort disabled><option value="${esc(effort)}">${esc(effort || ui('Mặc định'))}</option></select></label>`;
    const status = editable ? '<p class="directory-help session-member-model-status" data-session-model-status role="status"></p>' : `<p class="directory-help session-member-model-status">${esc(ui(warning))}</p>`;
    return ui`<div class="session-agent-row session-member-card" data-session-member="${esc(member.id)}" data-initial-model="${esc(model)}" data-initial-effort="${esc(effort)}" data-model-revision="${esc(revision || '')}" data-saved-session-member="${savedMember}" data-model-connection="${esc(member.connectionMode || 'cli')}"><div class="session-member-header"><label class="agent-pick">${info}${checkbox}</label></div>${probeRow}<div class="session-member-options">${modelFields}${timeoutField}${status}${editing ? ui`<div class="session-member-access-field"><span class="session-member-field-caption">${sessionConfigIcon('shield',14)}<span>Quyền thực thi</span></span><input type="hidden" data-session-member-access data-worker-access="${access}" value="${isLeader ? 'full-access' : access}"><div class="agent-access-choices" data-session-member-access-group role="radiogroup" aria-label="${esc(ui('Quyền thực thi') + ': ' + (member.name || member.id))}" aria-disabled="${!joined || isLeader}">${accessModes.map(mode => `<button type="button" role="radio" data-session-member-access-choice="${mode}" aria-checked="${mode === (isLeader ? 'full-access' : access)}" tabindex="${mode === (isLeader ? 'full-access' : access) && joined && !isLeader ? 0 : -1}" ${!joined || isLeader ? 'disabled' : ''}>${esc(accessLabel(mode))}</button>`).join('')}</div></div>` : `<input type="hidden" data-session-member-access data-worker-access="${access}" value="${isLeader ? 'full-access' : access}">`}</div></div>`;
  }).join('')}</fieldset>`;
}

// Probe controls never change membership or unsaved session model/timeout values.
export function bindSessionMemberProbes(form,{request,getProbe=()=>null}) {
  for(const button of form.querySelectorAll?.('[data-session-agent-probe]')||[]){
    const id=button.dataset.sessionAgentProbe,status=button.parentElement.querySelector('[data-session-agent-probe-result]');
    const unavailable=button.disabled;
    const render=(probe,busy=false,error='')=>{
      const tone=busy?'processing':error?'error':!probe?'neutral':probe.status==='responded'?(probe.verified?'complete':'warning'):'error';
      button.dataset.probeTone=tone;button.disabled=unavailable||busy;button.setAttribute('aria-busy',String(busy));
      status.dataset.probeTone=tone;status.textContent=busy?ui('Đang kiểm tra…'):error||agentProbeMessage(probe);status.hidden=!status.textContent;
    };
    render(getProbe(id));
    button.onclick=async()=>{
      if(button.disabled)return;render(null,true);
      try{const result=await request(id);render(result.probe);}
      catch(error){render(null,false,error.message||ui('Không kiểm tra được agent.'));}
    };
  }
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
  const accessChoices = row => [...(row.querySelectorAll?.('[data-session-member-access-choice]') || [])];
  function syncAccessChoices(row, access) {
    const group = row.querySelector('[data-session-member-access-group]');
    group?.setAttribute('aria-disabled', String(access.disabled));
    for (const choice of accessChoices(row)) {
      const selected = choice.dataset.sessionMemberAccessChoice === access.value;
      choice.disabled = access.disabled;
      choice.tabIndex = selected && !access.disabled ? 0 : -1;
      choice.setAttribute('aria-checked', String(selected));
    }
  }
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
      syncAccessChoices(row, access);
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
    access.addEventListener('change', () => {
      if (checkbox.value !== getLeader()) access.dataset.workerAccess = access.value;
      syncAccessChoices(row, access);
    });
    const choices = accessChoices(row);
    const choose = choice => {
      if (choice.disabled || access.disabled || !checkbox.checked || checkbox.value === getLeader()) return;
      const mode = choice.dataset.sessionMemberAccessChoice;
      if (!accessModes.includes(mode)) return;
      access.value = mode;
      access.dispatchEvent(new Event('change', { bubbles: true }));
      choice.focus?.({ preventScroll: true });
      form?.dispatchEvent?.(new Event('input', { bubbles: true }));
    };
    for (const choice of choices) {
      choice.addEventListener('click', () => choose(choice));
      choice.addEventListener('keydown', event => {
        if (!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown','Home','End'].includes(event.key) || choice.disabled) return;
        const enabled = choices.filter(item => !item.disabled), index = enabled.indexOf(choice);
        if (!enabled.length || index < 0) return;
        event.preventDefault();
        const target = event.key === 'Home' ? enabled[0] : event.key === 'End' ? enabled.at(-1) :
          enabled[(index + (['ArrowRight','ArrowDown'].includes(event.key) ? 1 : -1) + enabled.length) % enabled.length];
        choose(target);
      });
    }
  }
  update();
  return { update };
}
