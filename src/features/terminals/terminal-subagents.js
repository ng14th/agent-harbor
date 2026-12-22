import { ui } from '../../app/i18n.js';
import { sessionConfigIcon as glyph } from '../../components/session-config-tabs.js';
import { renderSubagentSettings, bindSubagentSettings } from '../teams/leader-subagent-settings.js';

const unavailable = 'CLI này chưa hỗ trợ cấu hình subagents trong terminal. Dùng phiên team để chọn model, effort và giới hạn.';
export const terminalSubagentFields = (configuration, esc) => renderSubagentSettings({ leaderSubagentsEnabled: configuration?.enabled, leaderSubagentSettings: configuration?.settings }, esc, { terminal: true });

export function terminalSudoFields(configuration = {}, esc) {
  return ui`<div class="terminal-sudo-settings"><label class="agent-pick sudo-enable-card"><input type="checkbox" role="switch" class="session-switch" name="fullServerAccess" ${configuration.fullServerAccess ? 'checked' : ''}><span class="sudo-enable-copy"><strong>${glyph('shield')}Cho phép terminal agent dùng sudo</strong><small>Cấp quyền sudo để cài đặt, thay đổi hệ thống hoặc thực thi tác vụ cần quyền cao.</small></span></label><div class="session-option-fields" data-terminal-sudo-password aria-disabled="${!configuration.fullServerAccess}"><label><span class="session-config-field-label">${glyph('lock')}Mật khẩu sudo của tài khoản trên máy chủ đang thực thi</span><input type="password" name="sudoPassword" autocomplete="off" maxlength="1024" placeholder="${esc(configuration.sudoAuthorized ? ui('Để trống để giữ quyền sudo hiện tại') : ui('Nhập mật khẩu để cấp quyền sudo'))}" disabled></label><p class="directory-help sudo-info">${glyph('info',16)}<span>Mật khẩu chỉ giữ trong bộ nhớ trên máy chủ đang chọn. Quyền sudo bị thu hồi khi tắt, tạm dừng, kết thúc phiên hoặc khởi động lại dịch vụ.</span></p>${configuration.sudoBridge === false ? ui('<p class="directory-help">Terminal cũ sẽ được khôi phục đúng hội thoại khi đang rảnh để nhận cấu hình sudo.</p>') : ''}</div></div>`;
}

export function bindTerminalSudo(form, configuration = {}) {
  const checkbox = form.querySelector('[name="fullServerAccess"]'), password = form.querySelector('[name="sudoPassword"]');
  const section = form.querySelector('.terminal-sudo-settings'), fields = form.querySelector('[data-terminal-sudo-password]');
  function sync() {
    fields.setAttribute('aria-disabled', String(!checkbox.checked));
    password.disabled = !checkbox.checked; password.required = checkbox.checked && !configuration.sudoAuthorized;
    if (!checkbox.checked) password.value = '';
  }
  checkbox.onchange = sync; sync();
  return { setSupported(supported) { section.hidden = !supported; checkbox.disabled = !supported; if (!supported) checkbox.checked = false; sync(); } };
}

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
    openDialog(ui('Thông tin phiên'), ui`<section class="session-config-section terminal-edit-details"><h3>Thông tin phiên</h3><dl class="session-config-summary"><dt>Tên phiên</dt><dd>${esc(session.name || session.id)}</dd><dt>Agent</dt><dd>${esc(agentLabel)}</dd><dt>Folder project</dt><dd>${esc(session.cwd || '')}</dd></dl>${terminalSudoFields(configuration, esc)}</section><section class="session-config-section"><h3>Subagents</h3>${terminalSubagentFields(configuration, esc)}</section>`, ui('Lưu cấu hình'), async fields => {
      try { await api(`/sessions/${session.id}/configuration`, { method: 'PUT', body: JSON.stringify({ enabled: fields.leaderSubagentsEnabled === 'on', settings: controls.value(), fullServerAccess: fields.fullServerAccess === 'on', sudoPassword: fields.sudoPassword, revision: configuration.revision }) }); }
      finally { const password = document.querySelector('#dialog-form [name="sudoPassword"]'); if (password) password.value = ''; }
      await refresh(); toast(ui('Đã lưu thông tin phiên. Cấu hình subagents áp dụng khi khôi phục phiên.'));
    });
    bindTerminalSudo(document.querySelector('#dialog-form'), configuration).setSupported(configuration.sudoSupported);
    controls = bindTerminalSubagents(document.querySelector('#dialog-form .subagent-settings'), { api, esc, account: () => ({ id: session.accountId, connectionMode: configuration.supported ? 'cli' : 'api' }), provider: () => session.provider });
  } catch (error) { toast(error.message.includes('API') && /404|tìm thấy|not found/i.test(error.message) ? ui('Máy chủ chưa có API subagents terminal. Cập nhật và khởi động lại Agent Harbor trên máy chủ đang chọn.') : error.message); }
}
