import { ui, quotaLabel, usageSource, locale } from '../../app/i18n.js';

const quotaLevel = remaining => remaining === null ? 'unknown' : remaining <= 20 ? 'low' : remaining <= 60 ? 'medium' : 'good';

export function terminalQuota(usage, now = Date.now()) {
  const windows = (usage?.windows || []).filter(window => Number.isFinite(window.remainingPercent) && window.remainingPercent >= 0 && window.remainingPercent <= 100 && !window.expired && (!window.resetAt || Date.parse(window.resetAt) > now));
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
    const halves = [
      { id: 'five-hour', label: '5 giờ', path: 'M3.31 9.67 A9 9 0 0 1 20.69 9.67' },
      { id: 'weekly', label: '7 ngày', path: 'M3.31 14.33 A9 9 0 0 0 20.69 14.33' },
    ].map(half => {
      const remaining = quota.windows.find(window => window.label === half.label)?.remainingPercent ?? null;
      return `<g class="terminal-usage-half" data-window="${half.id}" data-level="${quotaLevel(remaining)}" stroke="currentColor"><path d="${half.path}" pathLength="100" opacity=".22"/>${remaining > 0 ? `<path d="${half.path}" pathLength="100" stroke-dasharray="${remaining} 100"/>` : ''}</g>`;
    }).join('');
    button.innerHTML = `<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke-width="3" stroke-linecap="round" aria-hidden="true">${halves}</svg>`;
    const popover = document.createElement('div'); popover.id = 'terminal-usage-popover'; popover.className = 'terminal-usage-popover'; popover.hidden = !opened;
    popover.setAttribute('role', 'dialog'); popover.setAttribute('aria-label', ui('Usage của agent'));
    const source = document.createElement('p'); source.className = 'terminal-usage-source';
    source.textContent = ui`Nguồn usage: ${quota.manual ? ui('Nhập tay') : usageSource(data?.usage?.source) || ui('Chưa có nguồn dữ liệu')}`;
    popover.append(source);
    const limits = quota.manual ? [{ ...quota.manual, label: ui('Nhập tay') }] : quota.windows;
    for (const [index, limit] of limits.entries()) {
      const row = document.createElement('div'); row.className = 'terminal-usage-limit'; row.tabIndex = 0;
      const label = document.createElement('span');
      label.textContent = limit.label === '5 giờ' ? ui('Giới hạn 5 giờ') : limit.label === '7 ngày' ? ui('Giới hạn tuần') : quotaLabel(limit.label);
      const remaining = document.createElement('span'); remaining.textContent = ui`${Math.round(limit.remainingPercent)}% còn lại`;
      const reset = document.createElement('span'); reset.id = `terminal-usage-reset-${index}`; reset.className = 'terminal-usage-reset'; reset.setAttribute('role', 'tooltip');
      row.setAttribute('aria-describedby', reset.id);
      const resetAt = Date.parse(limit.resetAt);
      if (Number.isFinite(resetAt)) {
        const minutes = Math.max(1, Math.ceil((resetAt - Date.now()) / 60_000)), hours = Math.floor(minutes / 60), days = Math.floor(hours / 24);
        const duration = days ? ui`${days} ngày ${hours % 24} giờ` : hours ? ui`${hours} giờ ${minutes % 60} phút` : ui`${minutes} phút`;
        reset.textContent = ui`Reset sau ${duration}`;
        const date = document.createElement('small'); date.textContent = new Date(resetAt).toLocaleString(locale(), { timeZoneName: 'short' }); reset.append(date);
      } else reset.textContent = ui('Chưa có thời gian reset');
      row.append(label, remaining, reset); popover.append(row);
    }
    if (!limits.length) {
      const empty = document.createElement('p'); empty.className = 'terminal-usage-message'; empty.textContent = ui(pending.has(sessionId) ? 'Đang tải usage…' : 'Chưa có dữ liệu quota.'); popover.append(empty);
    }
    if (mounted.provider === 'codex') {
      const credits = document.createElement('div'); credits.className = 'terminal-usage-limit';
      const label = document.createElement('span'); label.textContent = ui('Credits workspace');
      const value = document.createElement('span'); value.textContent = ui('Chưa khả dụng'); credits.append(label, value); popover.append(credits);
    }
    if (data?.error || data?.usage?.quotaError) {
      const error = document.createElement('p'); error.className = 'terminal-usage-message error'; error.textContent = data.error || data.usage.quotaError; popover.append(error);
    }
    const manage = document.createElement('button'); manage.type = 'button'; manage.className = 'terminal-usage-manage'; manage.textContent = ui('Quản lý usage');
    manage.onclick = () => { const accountId = mounted.accountId; opened = false; render(); onManage?.(accountId); };
    popover.append(manage);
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
