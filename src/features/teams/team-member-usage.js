import { ui, locale } from '../../app/i18n.js';
import { sessionConfigIcon } from '../../components/session-config-tabs.js';
import { usageRing, createUsagePopover } from '../../components/usage-indicator.js';
import { terminalQuota } from '../terminals/terminal-usage.js';
import { teamUsageAccounts } from './team-usage.js';

export function createTeamMemberUsage(api, onManage, badge = () => '') {
  const cache = new Map(), pending = new Map(), tokenCache = new Map(), tokenPending = new Map();
  let mounted, activeId = null, activeControl = null, popup = null, visible = false, disposed = false;
  const rows = () => [...(mounted?.root.querySelectorAll('[data-team-member]') || [])];
  const trigger = row => row.querySelector('.team-member-usage-trigger');
  function close() {
    activeId = null; activeControl = null; popup?.close(); popup?.remove(); popup = null;
    rows().forEach(row => { trigger(row).setAttribute('aria-expanded', 'false'); row.querySelector('.team-header-member-info')?.setAttribute('aria-expanded', 'false'); });
  }
  function dismiss() {
    const row = rows().find(row => row.dataset.teamMember === activeId);
    const target = row && (activeControl === 'info' ? row.querySelector('.team-header-member-info') : trigger(row));
    close(); target?.focus();
  }
  function renderPopup() {
    if (!activeId || !mounted?.root.isConnected) return;
    const agent = mounted.agents.find(agent => agent.id === activeId);
    if (!agent) { close(); return; }
    const entry = cache.get(agent.accountId);
    const tokenKey = JSON.stringify([mounted.sessionId, agent.id]), tokens = tokenCache.get(tokenKey);
    const configuration = tokens?.data?.configuration;
    const focusedControl = popup?.contains(document.activeElement) ? document.activeElement.dataset.usageControl : null;
    const scrollTop = popup?.dataset.agentId === agent.id ? popup.scrollTop : 0;
    const roleOpen = popup?.dataset.agentId === agent.id && popup.querySelector('.team-member-role')?.open;
    const next = createUsagePopover({
      usage: entry?.data, error: agent.accountId ? entry?.error : ui('Agent chưa có tài khoản để đọc usage.'),
      loading: pending.has(agent.accountId), provider: agent.provider, quota: terminalQuota(entry?.data, undefined, configuration?.model || agent.model), id: 'team-member-usage-popover', modal: true,
      onManage: () => { close(); onManage?.(agent.accountId); },
    });
    next.dataset.agentId = agent.id;
    next.setAttribute('aria-label', ui('Thông tin agent') + ': ' + agent.name);
    next.children[next.children.length - 1].dataset.usageControl = 'manage';
    const header = document.createElement('header'); header.className = 'team-member-usage-heading';
    const identity = document.createElement('div'); identity.className = 'team-member-usage-identity'; identity.innerHTML = badge(agent.provider);
    const caption = document.createElement('span'); caption.textContent = ui('Thông tin agent');
    const name = document.createElement('h3'); name.textContent = agent.name;
    const details = document.createElement('div'); details.append(caption, name); identity.append(details);
    const dismissButton = document.createElement('button'); dismissButton.type = 'button'; dismissButton.className = 'icon-button team-member-usage-close';
    dismissButton.dataset.usageControl = 'close'; dismissButton.setAttribute('aria-label', ui('Đóng')); dismissButton.title = ui('Đóng'); dismissButton.onclick = dismiss;
    dismissButton.innerHTML = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" aria-hidden="true"><path d="m6 6 12 12M6 18 18 6"/></svg>';
    header.append(identity, dismissButton);
    const context = document.createElement('p'); context.className = 'team-member-session-name';
    context.textContent = tokens?.data?.sessionName ? ui`Phiên: ${tokens.data.sessionName}` : ui('Cấu hình của phiên đang mở');
    const info = document.createElement('dl'); info.className = 'team-member-session-info';
    const access = configuration && (configuration.accessMode === 'full-access' ? 'Full access' : configuration.accessMode === 'ask-leader' ? 'Ask leader' : configuration.readOnly ? 'Chỉ đọc' : 'Mặc định');
    for (const [label, value] of [
      ['Vai trò', configuration && ui(configuration.role === 'leader' ? 'Trưởng nhóm' : 'Thành viên')],
      ['Model', configuration && (configuration.model === 'default' ? ui('Mặc định') : configuration.model)],
      ['Effort', configuration && (configuration.effort || ui('Mặc định'))],
      ['Quyền', access && ui(access)],
    ]) {
      const row = document.createElement('div'), term = document.createElement('dt'), detail = document.createElement('dd');
      term.textContent = ui(label);
      if (label === 'Model' || label === 'Effort') { const mark = document.createElement('span'); mark.className = 'team-member-metric-icon'; mark.innerHTML = sessionConfigIcon(label.toLowerCase(), 14); term.className = 'model-effort-label'; term.prepend(mark); }
      detail.textContent = value || '—'; row.append(term, detail); info.append(row);
    }
    const role = document.createElement('details'); role.className = 'team-member-role'; role.open = Boolean(roleOpen);
    const roleTitle = document.createElement('summary'); roleTitle.dataset.usageControl = 'role'; roleTitle.textContent = ui('Vai trò · agent.md');
    const instructions = document.createElement('pre'); instructions.textContent = configuration?.instructions || ui('Chưa có hướng dẫn vai trò của phiên.');
    role.append(roleTitle, instructions);
    const section = document.createElement('section'); section.className = 'team-session-tokens';
    const title = document.createElement('h4'); title.textContent = ui('Token của agent trong phiên này');
    const totals = document.createElement('dl');
    for (const [label, value] of [['Token input', tokens?.data?.inputTokens], ['Token output', tokens?.data?.outputTokens]]) {
      const row = document.createElement('div'), heading = document.createElement('dt'), amount = document.createElement('dd');
      heading.textContent = ui(label); amount.textContent = Number.isSafeInteger(value) && value >= 0 ? value.toLocaleString(locale()) : '—';
      row.append(heading, amount); totals.append(row);
    }
    section.append(title, totals);
    const latest = tokens?.data?.lastCall;
    if (latest) {
      const heading = document.createElement('h4'); heading.textContent = ui('Lượt gọi model gần nhất');
      const values = document.createElement('dl'); values.className = 'team-agent-last-call';
      for (const [label, value] of [['Token input', latest.inputTokens], ['Token output', latest.outputTokens], ['Input đọc từ cache', latest.cachedInputTokens], ['Input ngoài cache', latest.uncachedInputTokens]]) {
        const row = document.createElement('div'), term = document.createElement('dt'), amount = document.createElement('dd');
        term.textContent = ui(label); amount.textContent = Number.isSafeInteger(value) && value >= 0 ? value.toLocaleString(locale()) : '—';
        row.append(term, amount); values.append(row);
      }
      section.append(heading, values);
    }
    const note = document.createElement('p');
    note.textContent = tokens?.error || ui(tokenPending.has(tokenKey) ? 'Đang đọc token phiên…' : tokens?.data?.partial ? 'Chưa đủ transcript; số liệu hiện có có thể thiếu.' : tokens?.data?.inputTokens == null ? 'Chưa có số liệu token của phiên này.' : 'Token phiên là tổng tích lũy qua các lượt, gồm ngữ cảnh, lịch sử và input cache được CLI báo cáo; không phải riêng prompt cuối.');
    const quotaTitle = document.createElement('h4'); quotaTitle.className = 'team-member-quota-title'; quotaTitle.textContent = ui('Quota tài khoản dùng chung');
    section.append(note); next.prepend(header, context, info, role, section, quotaTitle);
    next.classList.add('team-member-usage-popover');
    if (popup) {
      popup.dataset.agentId = agent.id; popup.setAttribute('aria-label', next.getAttribute('aria-label'));
      popup.replaceChildren(...next.childNodes);
    } else {
      popup = next;
      popup.oncancel = event => { event.preventDefault(); dismiss(); };
      popup.onpointerdown = event => {
        if (event.target !== popup) return;
        const rect = popup.getBoundingClientRect();
        if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) {
          event.preventDefault(); event.stopPropagation(); dismiss();
        }
      };
      document.body.append(popup); popup.showModal();
    }
    popup.scrollTop = scrollTop;
    if (focusedControl) popup.querySelector(`[data-usage-control="${focusedControl}"]`)?.focus({ preventScroll: true });
  }
  function render() {
    if (disposed || !mounted?.root.isConnected) return;
    rows().forEach(row => {
      const agent = mounted.agents.find(agent => agent.id === row.dataset.teamMember);
      if (!agent) return;
      const quota = terminalQuota(cache.get(agent.accountId)?.data, undefined, tokenCache.get(JSON.stringify([mounted.sessionId, agent.id]))?.data?.configuration?.model || agent.model), button = trigger(row);
      row.querySelector('.team-member-usage').dataset.level = quota.level;
      button.innerHTML = usageRing(quota);
      button.setAttribute('aria-label', ui('Usage của agent') + ': ' + agent.name);
      button.setAttribute('aria-expanded', String(activeId === agent.id));
      const info = row.querySelector('.team-header-member-info');
      info?.setAttribute('aria-expanded', String(activeId === agent.id));
      const toggle = control => { if (activeId === agent.id) close(); else { activeId = agent.id; activeControl = control; render(); refresh(agent); refreshTokens(agent, true); } };
      button.onclick = () => toggle('ring');
      if (info) info.onclick = () => toggle('info');
    });
    renderPopup();
  }
  function refresh(agent) {
    const cached = cache.get(agent.accountId);
    if (disposed || !agent.accountId || pending.has(agent.accountId) || cached && Date.now() - cached.at < 60_000) return;
    const request = api(`/accounts/${encodeURIComponent(agent.accountId)}/usage`)
      .then(data => { cache.set(agent.accountId, { data, at: Date.now() }); })
      .catch(error => { cache.set(agent.accountId, { data: cached?.data, error: error.message, at: Date.now() }); })
      .finally(() => { pending.delete(agent.accountId); render(); });
    pending.set(agent.accountId, request); render();
  }
  function update() {
    if (!disposed && visible && mounted?.root.isConnected && !document.hidden) {
      mounted.agents.forEach(refresh);
      const agent = mounted.agents.find(agent => agent.id === activeId);
      if (agent) refreshTokens(agent);
    }
  }
  function refreshTokens(agent, force = false) {
    const sessionId = mounted.sessionId, key = JSON.stringify([sessionId, agent.id]), cached = tokenCache.get(key);
    if (disposed || tokenPending.has(key) || !force && cached && Date.now() - cached.at < 5000) return;
    const request = api(`/team-runs/${encodeURIComponent(sessionId)}/agents/${encodeURIComponent(agent.id)}/usage`)
      .then(data => { tokenCache.set(key, { data, at: Date.now() }); })
      .catch(error => { tokenCache.set(key, { data: cached?.data, error: error.message, at: Date.now() }); })
      .finally(() => { tokenPending.delete(key); if (mounted?.sessionId === sessionId && activeId === agent.id) renderPopup(); });
    tokenPending.set(key, request); renderPopup();
  }
  const outside = event => {
    if (popup && !popup.contains(event.target) && !rows().some(row => trigger(row).contains(event.target) || row.querySelector('.team-header-member-info')?.contains(event.target))) close();
  };
  const escape = event => {
    if (!popup || event.key !== 'Escape') return;
    event.preventDefault();
    dismiss();
  };
  const timer = setInterval(update, 5000);
  document.addEventListener('pointerdown', outside);
  document.addEventListener('keydown', escape);
  document.addEventListener('visibilitychange', update);
  return {
    bind(root, members, accounts, sessionId) {
      if (disposed) return;
      if (mounted?.sessionId !== sessionId) close();
      mounted = { root, sessionId, agents: teamUsageAccounts(members, accounts) };
      render(); update();
    },
    setOpen(open) { visible = open; if (open) update(); else close(); },
    get opened() { return Boolean(popup); },
    contains(target) { return Boolean(popup?.contains(target)); },
    close,
    dispose() {
      close(); disposed = true; mounted = null; cache.clear(); tokenCache.clear(); clearInterval(timer);
      document.removeEventListener('pointerdown', outside); document.removeEventListener('keydown', escape);
      document.removeEventListener('visibilitychange', update);
    },
  };
}
