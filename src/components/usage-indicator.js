import { ui, quotaLabel, usageSource, locale } from '../app/i18n.js';

export const quotaLevel = remaining => remaining === null ? 'unknown' : remaining <= 20 ? 'low' : remaining <= 60 ? 'medium' : 'good';

export function usageRing(quota) {
  const halves = [
    { id: 'five-hour', label: '5 giờ', path: 'M3.31 9.67 A9 9 0 0 1 20.69 9.67' },
    { id: 'weekly', label: '7 ngày', path: 'M3.31 14.33 A9 9 0 0 0 20.69 14.33' },
  ].map(half => {
    const matches = quota.windows.filter(window => window.label === half.label);
    const remaining = matches.length ? Math.min(...matches.map(window => window.remainingPercent)) : null;
    return `<g class="terminal-usage-half" data-window="${half.id}" data-level="${quotaLevel(remaining)}" stroke="currentColor"><path d="${half.path}" pathLength="100" opacity=".22"/>${remaining > 0 ? `<path d="${half.path}" pathLength="100" stroke-dasharray="${remaining} 100"/>` : ''}</g>`;
  }).join('');
  return `<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke-width="3" stroke-linecap="round" aria-hidden="true">${halves}</svg>`;
}

export function createUsagePopover({ usage, error, loading, provider, quota, id, onManage, modal = false }) {
  const popover = document.createElement(modal ? 'dialog' : 'div'); popover.id = id; popover.className = 'terminal-usage-popover';
  popover.setAttribute('role', 'dialog'); popover.setAttribute('aria-label', ui('Usage của agent'));
  const source = document.createElement('p'); source.className = 'terminal-usage-source';
  source.textContent = ui`Nguồn usage: ${quota.manual ? ui('Nhập tay') : usageSource(usage?.source) || ui('Chưa có nguồn dữ liệu')}`;
  popover.append(source);
  const limits = quota.manual ? [{ ...quota.manual, label: ui('Nhập tay') }] : quota.windows;
  for (const [index, limit] of limits.entries()) {
    const row = document.createElement('div'); row.className = 'terminal-usage-limit'; row.tabIndex = 0;
    const label = document.createElement('span');
    label.textContent = limit.label === '5 giờ' ? ui('Giới hạn 5 giờ') : limit.label === '7 ngày' ? ui('Giới hạn tuần') : quotaLabel(limit.label);
    if (limit.group) label.textContent = limit.group + ' · ' + label.textContent;
    const remaining = document.createElement('span'); remaining.textContent = ui`${Math.round(limit.remainingPercent)}% còn lại`;
    const reset = document.createElement('span'); reset.id = `${id}-reset-${index}`; reset.className = 'terminal-usage-reset'; reset.setAttribute('role', 'tooltip');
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
    const empty = document.createElement('p'); empty.className = 'terminal-usage-message'; empty.textContent = ui(loading ? 'Đang tải usage…' : 'Chưa có dữ liệu quota.'); popover.append(empty);
  }
  if (provider === 'codex') {
    const credits = document.createElement('div'); credits.className = 'terminal-usage-limit';
    const label = document.createElement('span'); label.textContent = ui('Credits workspace');
    const value = document.createElement('span'); value.textContent = ui('Chưa khả dụng'); credits.append(label, value); popover.append(credits);
  }
  if (error || usage?.quotaError) {
    const message = document.createElement('p'); message.className = 'terminal-usage-message error'; message.textContent = error || usage.quotaError; popover.append(message);
  }
  const manage = document.createElement('button'); manage.type = 'button'; manage.className = 'terminal-usage-manage'; manage.textContent = ui('Quản lý usage');
  manage.onclick = () => onManage?.();
  popover.append(manage);
  return popover;
}
