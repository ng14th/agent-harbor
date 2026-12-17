import { ui } from '../../app/i18n.js';
import { usageRing, createUsagePopover } from '../../components/usage-indicator.js';
import { terminalQuota } from '../terminals/terminal-usage.js';
import { teamUsageAccounts } from './team-usage.js';

export function createTeamMemberUsage(api, onManage) {
  const cache = new Map(), pending = new Map();
  let mounted, activeId = null, popup = null, visible = false, disposed = false;
  const rows = () => [...(mounted?.root.querySelectorAll('[data-team-member]') || [])];
  const trigger = row => row.querySelector('.team-member-usage-trigger');
  function close() {
    activeId = null; popup?.remove(); popup = null;
    rows().forEach(row => trigger(row).setAttribute('aria-expanded', 'false'));
  }
  function position() {
    const row = rows().find(row => row.dataset.teamMember === activeId);
    if (!popup || !row) return;
    const rect = trigger(row).getBoundingClientRect(), width = document.documentElement.clientWidth, height = document.documentElement.clientHeight;
    popup.style.left = `${Math.max(8, Math.min(rect.right - popup.offsetWidth, width - popup.offsetWidth - 8))}px`;
    const top = rect.bottom + 8 + popup.offsetHeight <= height - 8 ? rect.bottom + 8 : rect.top - popup.offsetHeight - 8;
    popup.style.top = `${Math.max(8, top)}px`;
  }
  function renderPopup() {
    if (!activeId || !mounted?.root.isConnected) return;
    const agent = mounted.agents.find(agent => agent.id === activeId);
    if (!agent) { close(); return; }
    const entry = cache.get(agent.accountId);
    const next = createUsagePopover({
      usage: entry?.data, error: agent.accountId ? entry?.error : ui('Agent chưa có tài khoản để đọc usage.'),
      loading: pending.has(agent.accountId), provider: agent.provider, quota: terminalQuota(entry?.data), id: 'team-member-usage-popover',
      onManage: () => { close(); onManage?.(agent.accountId); },
    });
    next.classList.add('team-member-usage-popover');
    popup?.remove(); popup = next; document.body.append(popup); position();
  }
  function render() {
    if (disposed || !mounted?.root.isConnected) return;
    rows().forEach(row => {
      const agent = mounted.agents.find(agent => agent.id === row.dataset.teamMember);
      if (!agent) return;
      const quota = terminalQuota(cache.get(agent.accountId)?.data), button = trigger(row);
      row.querySelector('.team-member-usage').dataset.level = quota.level;
      button.innerHTML = usageRing(quota);
      button.setAttribute('aria-label', ui('Usage của agent') + ': ' + agent.name);
      button.setAttribute('aria-expanded', String(activeId === agent.id));
      button.onclick = () => { if (activeId === agent.id) close(); else { activeId = agent.id; render(); refresh(agent); } };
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
    if (!disposed && visible && mounted?.root.isConnected && !document.hidden) mounted.agents.forEach(refresh);
  }
  const outside = event => {
    if (popup && !popup.contains(event.target) && !rows().some(row => trigger(row).contains(event.target))) close();
  };
  const escape = event => {
    if (!popup || event.key !== 'Escape') return;
    event.preventDefault();
    const row = rows().find(row => row.dataset.teamMember === activeId);
    close(); if (row) trigger(row).focus();
  };
  const timer = setInterval(update, 60_000);
  document.addEventListener('pointerdown', outside);
  document.addEventListener('keydown', escape);
  document.addEventListener('scroll', position, true);
  document.addEventListener('visibilitychange', update);
  document.defaultView?.addEventListener('resize', position);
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
      close(); disposed = true; mounted = null; cache.clear(); clearInterval(timer);
      document.removeEventListener('pointerdown', outside); document.removeEventListener('keydown', escape);
      document.removeEventListener('scroll', position, true); document.removeEventListener('visibilitychange', update);
      document.defaultView?.removeEventListener('resize', position);
    },
  };
}
