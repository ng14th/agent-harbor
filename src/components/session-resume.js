import { ui } from '../app/i18n.js';
import { sessionConfigIcon } from './session-config-tabs.js';

// A saved session must challenge first. Never send a password for an ordinary
// resume, or infer a challenge from a generic conflict or localized string.
export async function resumeSessionWithPassword({ api, endpoint, openDialog, esc, sessionName, afterResume, getDialog = () => document.querySelector('#modal') }) {
  try { await api(endpoint, { method: 'POST' }); }
  catch (error) {
    if (error.status !== 409 || error.code !== 'SUDO_PASSWORD_REQUIRED') throw error;
    let password, dialog;
    const title = ui('Xác thực để tiếp tục phiên');
    const body = ui`<section class="resume-sudo-field"><div class="resume-sudo-identity">${sessionConfigIcon('lock',22)}<div><strong>${esc(sessionName || ui('Phiên làm việc'))}</strong><p>Quyền sudo của phiên đã hết hiệu lực. Nhập mật khẩu của tài khoản chạy agent trên máy chủ để tiếp tục.</p></div></div><label for="resume-sudo-password">Mật khẩu máy chủ</label><input id="resume-sudo-password" type="password" name="sudoPassword" autocomplete="off" autocapitalize="off" spellcheck="false" maxlength="1024" required><p class="directory-help">Mật khẩu chỉ dùng để xác thực phiên này và không được lưu.</p></section>`;
    openDialog(title, body, ui('Xác thực & tiếp tục'), async fields => {
      if (!password || !dialog?.open || typeof fields.sudoPassword !== 'string' || !fields.sudoPassword || fields.sudoPassword.length > 1024 || /[\r\n\0]/.test(fields.sudoPassword)) throw new Error(ui('Nhập mật khẩu của tài khoản chạy agent trên máy chủ đang thực thi.'));
      const controls = [...dialog.querySelectorAll('#close-dialog,#cancel-dialog')];
      const stopCancel = event => event.preventDefault();
      controls.forEach(control => { control.disabled = true; });
      password.disabled = true;
      dialog.addEventListener('cancel', stopCancel);
      try { await api(endpoint, { method: 'POST', body: JSON.stringify({ sudoPassword: fields.sudoPassword }) }); }
      finally {
        password.value = ''; password.disabled = false; delete fields.sudoPassword;
        dialog.removeEventListener('cancel', stopCancel);
        controls.forEach(control => { control.disabled = false; });
      }
      return afterResume;
    }, { canSubmit: fields => typeof fields.sudoPassword === 'string' && fields.sudoPassword.length > 0 && fields.sudoPassword.length <= 1024 });
    dialog = getDialog(); password = dialog?.querySelector('#resume-sudo-password');
    dialog?.addEventListener('close', () => { if (password) password.value = ''; }, { once: true });
    if (password) password.focus({ preventScroll: true });
    return;
  }
  return afterResume();
}
