import { ui } from '../../app/i18n.js';
import { renderSubagentSettings, bindSubagentSettings } from '../teams/leader-subagent-settings.js';

const unavailable = 'CLI này chưa hỗ trợ cấu hình subagents trong terminal. Dùng phiên team để chọn model, effort và giới hạn.';
export const terminalSubagentFields = (configuration, esc) => renderSubagentSettings({ leaderSubagentsEnabled: configuration?.enabled, leaderSubagentSettings: configuration?.settings }, esc, { terminal: true });

export function bindTerminalSubagents(root, { api, esc, account, provider }) {
  const controls = bindSubagentSettings(root, { api, esc, catalogPath: model => {
    const id = account()?.id || `mac-${provider()}`;
    return `/accounts/${encodeURIComponent(id)}/subagent-models${model ? `?model=${encodeURIComponent(model)}` : ''}`;
  } });
  function supported() {
    root.hidden = provider() === 'shell';
    const section = root.closest('[data-terminal-subagent-section]');
    if (section) { section.dataset.unavailable = String(root.hidden); section.dispatchEvent(new Event('session-config-availability', { bubbles: true })); }
    const allowed = account()?.connectionMode !== 'api' && ['codex', 'claude'].includes(provider());
    controls.setSupported(allowed, root.hidden || allowed ? '' : unavailable);
  }
  supported();
  return { value: controls.value, refreshAccount() { supported(); controls.refreshLeader(); } };
}

export async function editTerminalSession(session, { api, esc, openDialog, toast, refresh, agentLabel = session.provider }) {
  try {
    const configuration = await api(`/sessions/${session.id}/configuration`);
    let controls;
    openDialog(ui('Thông tin phiên'), ui`<section class="session-config-section terminal-edit-details"><h3>Thông tin phiên</h3><dl class="session-config-summary"><dt>Tên phiên</dt><dd>${esc(session.name || session.id)}</dd><dt>Agent</dt><dd>${esc(agentLabel)}</dd><dt>Folder project</dt><dd>${esc(session.cwd || '')}</dd></dl></section><section class="session-config-section"><h3>Subagents</h3>${terminalSubagentFields(configuration, esc)}</section>`, ui('Lưu cấu hình'), async fields => {
      await api(`/sessions/${session.id}/configuration`, { method: 'PUT', body: JSON.stringify({ enabled: fields.leaderSubagentsEnabled === 'on', settings: controls.value(), revision: configuration.revision }) });
      await refresh(); toast(ui('Đã lưu thông tin phiên. Cấu hình subagents áp dụng khi khôi phục phiên.'));
    });
    controls = bindTerminalSubagents(document.querySelector('#dialog-form .subagent-settings'), { api, esc, account: () => ({ id: session.accountId, connectionMode: configuration.supported ? 'cli' : 'api' }), provider: () => session.provider });
  } catch (error) { toast(error.message.includes('API') && /404|tìm thấy|not found/i.test(error.message) ? ui('Máy chủ chưa có API subagents terminal. Cập nhật và khởi động lại Agent Harbor trên máy chủ đang chọn.') : error.message); }
}
