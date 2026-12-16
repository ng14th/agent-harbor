import { ui, quotaLabel, usageSource, locale } from '../../app/i18n.js';

export function terminalQuota(usage, now = Date.now()) {
  const windows = (usage?.windows || []).filter(window => Number.isFinite(window.remainingPercent) && window.remainingPercent >= 0 && window.remainingPercent <= 100 && !window.expired && (!window.resetAt || Date.parse(window.resetAt) > now));
  const manual = !windows.length && Number.isFinite(usage?.manual?.remainingPercent) && usage.manual.remainingPercent >= 0 && usage.manual.remainingPercent <= 100 && (!usage.manual.resetAt || Date.parse(usage.manual.resetAt) > now) ? usage.manual : null;
  const remaining = windows.length ? Math.min(...windows.map(window => window.remainingPercent)) : manual?.remainingPercent ?? null;
  return { remaining, windows, manual, level: remaining === null ? 'unknown' : remaining <= 20 ? 'low' : remaining <= 60 ? 'medium' : 'good' };
}

export function createTerminalUsage(api) {
  const cache = new Map(), pending = new Map();
  let mounted, opened = false, disposed = false;
  function render() {
    if (disposed || !mounted?.root.isConnected) return;
    const { root, sessionId } = mounted, data = cache.get(sessionId), quota = terminalQuota(data?.usage);
    root.className = 'terminal-usage'; root.dataset.level = quota.level;
    root.classList.toggle('is-open', opened);
    const button = document.createElement('button'); button.type = 'button'; button.className = 'icon-button';
    button.setAttribute('aria-label', ui('Usage của agent')); button.setAttribute('aria-expanded', String(opened));
    button.setAttribute('aria-describedby', 'terminal-usage-tooltip');
    const progress = quota.remaining === null ? 0 : quota.remaining / 100 * 56.55;
    button.innerHTML = `<svg width="24" height="24" viewBox="0 0 24 24" fill="none" aria-hidden="true"><circle cx="12" cy="12" r="9" stroke="currentColor" stroke-width="3" opacity=".22"/><circle cx="12" cy="12" r="9" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-dasharray="${progress} 56.55" transform="rotate(-90 12 12)"/></svg>`;
    const tooltip = document.createElement('div'); tooltip.id = 'terminal-usage-tooltip'; tooltip.className = 'terminal-usage-tooltip'; tooltip.setAttribute('role', 'tooltip');
    const reset = value => `Reset · ${value && Number.isFinite(Date.parse(value)) ? new Date(value).toLocaleString(locale(), { timeZoneName: 'short' }) : '—'}`;
    const lines = quota.windows.flatMap(window => [`${quotaLabel(window.label)} · ${Math.round(window.remainingPercent)}% ${ui('còn lại')}`, reset(window.resetAt)]);
    if (quota.manual) lines.push(`${ui('Nhập tay')} · ${Math.round(quota.remaining)}% ${ui('còn lại')}`, reset(quota.manual.resetAt));
    if (!lines.length) lines.push(ui(pending.has(sessionId) ? 'Đang tải usage…' : 'Chưa có dữ liệu quota.'));
    if (data?.usage?.source && !quota.manual) lines.push(usageSource(data.usage.source));
    const observedAt = quota.manual?.observedAt || data?.usage?.observedAt;
    if (observedAt) lines.push(new Date(observedAt).toLocaleString());
    if (data?.error) lines.push(data.error);
    for (const line of lines) { const row = document.createElement('p'); row.textContent = line; tooltip.append(row); }
    button.onclick = () => { opened = !opened; render(); if (opened) refresh(sessionId, true); };
    root.replaceChildren(button, tooltip);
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
  const update = () => {
    if (mounted?.root.isConnected && !mounted.root.closest('[hidden]') && !document.hidden) refresh(mounted.sessionId);
  };
  const timer = setInterval(update, 60_000);
  document.addEventListener('pointerdown', outside);
  document.addEventListener('visibilitychange', update);
  return {
    mount(root, session) {
      if (!root) return;
      if (session?.kind !== 'agent' || session.provider === 'shell') { root.replaceChildren(); mounted = null; opened = false; return; }
      const sessionId = session.id;
      if (mounted?.sessionId !== sessionId) opened = false;
      mounted = { root, sessionId, accountId: session.accountId || `mac-${session.provider}` }; render(); refresh(sessionId);
    },
    dispose() { disposed = true; mounted = null; clearInterval(timer); document.removeEventListener('pointerdown', outside); document.removeEventListener('visibilitychange', update); },
  };
}
