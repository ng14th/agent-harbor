import { ui } from '../../app/i18n.js';
export function canReadAccountQuota(account, sessions, processing = new Set()) {
  return ['codex', 'gemini'].includes(account.provider) && !account.archivedAt && account.installed
    && account.authMode !== 'api-key' && account.connectionMode !== 'api' && account.status !== 'logged-out'
    && !processing.has(account.id)
    && !sessions.some(session => session.accountId === account.id && ['login', 'logout', 'check', 'install'].includes(session.kind) && (session.status === 'running' || session.statusKnown === false));
}

export function renderAccountQuota(data, provider, esc, date) {
  const windows = provider === 'gemini' ? (data?.windows || []).map(window => ({ label: window.label, data: window })) : ['5 giờ', '7 ngày'].map(label => ({ label, data: data?.windows?.find(window => window.label === label) }));
  if (provider !== 'codex' && !windows.some(window => window.data)) return '';
  return windows.map(({ label, data: window }) => {
    const percent = Number.isFinite(window?.remainingPercent) ? Math.max(0, Math.min(100, window.remainingPercent)) : null;
    const reset = window?.resetAt && Number.isFinite(Date.parse(window.resetAt)) ? window.resetAt : null;
    return ui`<section class="account-quota-window${window?.expired ? ' is-stale' : ''}"><div class="account-quota-line"><span>${window?.group ? `${esc(window.group)} · ` : ''}${esc(ui(label))}</span><strong>${percent == null ? '—' : `${percent}%`} <small>còn lại</small></strong></div><div class="account-quota-progress"><span style="width:${percent ?? 0}%"></span></div><p class="account-quota-reset">Reset ${reset ? `<time datetime="${esc(reset)}">${esc(date(reset))}</time>` : '—'}</p></section>`;
  }).join('');
}
