import { ui } from '../../app/i18n.js';
import { quotaLevel, usageRing, createUsagePopover } from '../../components/usage-indicator.js';
import { antigravityQuotaGroup } from '../../../../../common/antigravity-quota.js';


export function terminalQuota(usage, now = Date.now(), model = usage?.model) {
  const group = usage?.provider === 'gemini' || usage?.source?.startsWith('Antigravity') ? antigravityQuotaGroup(model) : null;
  const windows = (usage?.windows || []).filter(window => (!group || window.group === group) && Number.isFinite(window.remainingPercent) && window.remainingPercent >= 0 && window.remainingPercent <= 100 && !window.expired && (!window.resetAt || Date.parse(window.resetAt) > now));
  const manual = !windows.length && Number.isFinite(usage?.manual?.remainingPercent) && usage.manual.remainingPercent >= 0 && usage.manual.remainingPercent <= 100 && (!usage.manual.resetAt || Date.parse(usage.manual.resetAt) > now) ? usage.manual : null;
  const remaining = windows.length ? Math.min(...windows.map(window => window.remainingPercent)) : manual?.remainingPercent ?? null;
  return { remaining, windows, manual, level: quotaLevel(remaining) };
}

export function createTerminalUsage(api, onManage) {
  const cache = new Map(), pending = new Map();
  let mounted, opened = false, disposed = false;
  function render() {
    if (disposed || !mounted?.root.isConnected) return;
    const { root, sessionId } = mounted, data = cache.get(sessionId), quota = terminalQuota(data?.usage);
    root.className = 'terminal-usage'; root.dataset.level = quota.level;
    const button = mounted.button ||= document.createElement('button'); button.type = 'button'; button.className = 'icon-button';
    button.setAttribute('aria-label', ui('Usage của agent')); button.setAttribute('aria-expanded', String(opened));
    button.setAttribute('aria-haspopup', 'dialog'); button.setAttribute('aria-controls', 'terminal-usage-popover');
    button.innerHTML = usageRing(quota);
    const popover = createUsagePopover({ usage: data?.usage, error: data?.error, loading: pending.has(sessionId), provider: mounted.provider, quota, id: 'terminal-usage-popover', onManage: () => { const accountId = mounted.accountId; opened = false; render(); onManage?.(accountId); } });
    popover.hidden = !opened;
    button.onclick = () => { opened = !opened; render(); if (opened) refresh(sessionId, true); };
    if (root.firstElementChild === button) root.lastElementChild.replaceWith(popover);
    else root.replaceChildren(button, popover);
  }
  function refresh(sessionId, force = false) {
    const cached = cache.get(sessionId);
    if (disposed || pending.has(sessionId) || !force && cached && Date.now() - cached.at < 60_000) return;
    const accountId = mounted?.sessionId === sessionId ? mounted.accountId : null;
    const request = api(`/sessions/${encodeURIComponent(sessionId)}/usage`).catch(error => {
      if (error.code !== 'API_NOT_FOUND' || !accountId) throw error;
      return api(`/accounts/${encodeURIComponent(accountId)}/usage`);
    }).then(usage => {
      cache.set(sessionId, { usage, at: Date.now() });
    }).catch(error => { cache.set(sessionId, { usage: cached?.usage, error: error.message, at: Date.now() }); }).finally(() => {
      pending.delete(sessionId);
      if (mounted?.sessionId === sessionId) render();
    });
    pending.set(sessionId, request); render();
  }
  const outside = event => { if (opened && mounted && !mounted.root.contains(event.target)) { opened = false; render(); } };
  const escape = event => { if (opened && event.key === 'Escape') { event.preventDefault(); opened = false; render(); mounted?.button.focus(); } };
  const update = () => {
    if (mounted?.root.isConnected && !mounted.root.closest('[hidden]') && !document.hidden) refresh(mounted.sessionId);
  };
  const timer = setInterval(update, 60_000);
  document.addEventListener('pointerdown', outside);
  document.addEventListener('keydown', escape);
  document.addEventListener('visibilitychange', update);
  return {
    mount(root, session) {
      if (!root) return;
      if (session?.kind !== 'agent' || session.provider === 'shell') { root.replaceChildren(); mounted = null; opened = false; return; }
      const sessionId = session.id;
      if (mounted?.sessionId !== sessionId) opened = false;
      mounted = { root, sessionId, provider: session.provider, accountId: session.accountId || `mac-${session.provider}`, button: mounted?.root === root ? mounted.button : null }; render(); refresh(sessionId);
    },
    dispose() { disposed = true; mounted = null; clearInterval(timer); document.removeEventListener('pointerdown', outside); document.removeEventListener('keydown', escape); document.removeEventListener('visibilitychange', update); },
  };
}
