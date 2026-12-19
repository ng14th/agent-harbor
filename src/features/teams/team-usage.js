import { ui, locale, usageSource, quotaLabel } from '../../app/i18n.js';
const providers = { codex: 'Codex', claude: 'Claude', gemini: 'Antigravity' };
const number = value => Number.isFinite(value) ? value.toLocaleString(locale()) : '—';
const date = value => value && Number.isFinite(new Date(value).getTime()) ? new Date(value).toLocaleString(locale()) : ui('Chưa ghi nhận');

export function teamUsageAccounts(agents, accounts) {
  const byId = new Map(accounts.map(account => [account.id, account]));
  return agents.map(agent => {
    const account = byId.get(agent.accountId);
    const accountId = account?.rootAccountId || account?.sourceAccountId || agent.accountId;
    const parent = byId.get(accountId);
    return { ...agent, accountId, accountName: parent?.name || (accountId === agent.accountId ? agent.accountName : '') };
  });
}

export function renderTeamUsage(agents, usage, errors, esc, badge = () => '') {
  if (!agents.length) return ui('<p class="team-empty">Team chưa có agent để xem usage.</p>');
  const byAccount = new Map(usage.map(row => [row.accountId, row]));
  return agents.map(agent => {
    const data = byAccount.get(agent.accountId), manual = data?.manual;
    const error = errors.get(agent.accountId) || data?.quotaError;
    let tokens = null, tokenLabel = ui('Token thống kê'), tokenDate = null;
    if (data?.accountTokens?.lifetimeTokens != null) {
      tokens = data.accountTokens.lifetimeTokens; tokenLabel = ui('Tokens tài khoản · Codex API'); tokenDate = data.observedAt;
    } else if (data?.provider === 'codex' && data.tokens?.total_tokens != null) {
      tokens = data.tokens.total_tokens; tokenLabel = ui('Tokens · phiên ghi nhận mới nhất'); tokenDate = data.tokens.observedAt;
    } else if (data?.provider === 'claude' && data.tokens?.models) {
      tokens = Object.values(data.tokens.models).reduce((total, model) => total + (model.inputTokens || 0) + (model.outputTokens || 0) + (model.cacheReadInputTokens || 0) + (model.cacheCreationInputTokens || 0), 0);
      tokenLabel = ui('Tokens · cache Claude, có thể chưa cập nhật'); tokenDate = data.tokens.observedAt;
    }
    return ui`<article class="usage-card team-agent-usage"><div class="usage-card-heading">${badge(agent.provider)}<div><h2>${esc(agent.name)}</h2><p class="usage-account-name">${esc(providers[agent.provider] || agent.provider)} · ${esc(agent.accountName || data?.accountName || ui('Chưa gắn tài khoản'))}</p></div></div><div class="team-usage-quota"><h4>QUOTA CÒN LẠI</h4>${data?.windows?.length ? data.windows.map(window => {
      const percent = Number.isFinite(window.remainingPercent) ? Math.max(0, Math.min(100, window.remainingPercent)) : null;
      return `<section class="team-usage-window"><div class="quota-line"><span>${window.group ? `${esc(window.group)} · ` : ''}${esc(quotaLabel(window.label))}${window.expired ? ui(' · Đã qua kỳ reset') : ''}</span><strong>${number(percent)}${percent == null ? '' : '%'}</strong></div><div class="progress ${window.expired ? 'stale' : ''}"><span style="width:${percent ?? 0}%"></span></div><p class="metric-note">Reset ${date(window.resetAt)}</p></section>`;
    }).join('') : ui('<p class="metric-note">Chưa có dữ liệu quota tự động.</p>')}<p class="source-label">${data?.source ? `${esc(usageSource(data.source))} · ${date(data.observedAt)}` : ui('Chưa có nguồn quota tự động.')}</p>${error ? `<p class="error" role="status">${esc(error)}</p>` : ''}${manual?.remainingPercent != null ? ui`<div class="manual-quota"><span>Quota nhập tay</span><strong>${number(manual.remainingPercent)}% còn lại</strong><small>Reset ${date(manual.resetAt)} · Cập nhật ${date(manual.observedAt)}</small></div>` : ''}</div><div class="team-usage-tokens"><div class="token-summary"><span>${tokenLabel}</span><strong>${number(tokens)}</strong><small>${tokens == null ? ui('Chưa có nguồn dữ liệu token.') : date(tokenDate)}</small></div>${manual?.apiCostUsd != null || manual?.apiBudgetUsd != null ? ui`<p class="metric-note">Chi phí API · nhập tay: ${number(manual.apiCostUsd)} / ${number(manual.apiBudgetUsd)} USD</p>` : ''}${!agent.accountId ? ui('<p class="metric-note">Agent chưa có tài khoản để đọc usage.</p>') : ''}</div></article>`;
  }).join('');
}
