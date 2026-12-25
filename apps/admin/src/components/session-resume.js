import { ui } from '../app/i18n.js';
import { sessionConfigIcon } from './session-config-tabs.js';

// A saved session must challenge first. Never send a password for an ordinary
// resume, or infer a challenge from a generic conflict or localized string.
export async function resumeSessionWithPassword({ api, endpoint, openDialog, esc, sessionName, afterResume, serverManaged = false, getDialog = () => document.querySelector('#modal') }) {
  try { await api(endpoint, { method: 'POST' }); }
  catch (error) {
    if (serverManaged) throw error;
    if (error.status !== 409 || error.code !== 'SUDO_PASSWORD_REQUIRED') throw error;
    let password, dialog, reveal;
    const title = `<span class="resume-sudo-heading-icon">${sessionConfigIcon('shield', 24)}</span><span>${ui('Xác thực để tiếp tục phiên')}</span>`;
    const play = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" aria-hidden="true"><path d="M7 4v16l13-8Z"/></svg>';
    const body = ui`<section class="resume-sudo-field"><div class="resume-sudo-identity"><span class="resume-sudo-lock-tile">${sessionConfigIcon('lock',22)}</span><div><strong>${esc(sessionName || ui('Phiên làm việc'))}</strong><p>Quyền sudo của phiên đã hết hiệu lực. Nhập mật khẩu của tài khoản chạy agent trên máy chủ để tiếp tục.</p></div></div><label for="resume-sudo-password">Mật khẩu máy chủ</label><div class="resume-sudo-input"><span class="resume-sudo-input-lock">${sessionConfigIcon('lock',18)}</span><input id="resume-sudo-password" type="password" name="sudoPassword" autocomplete="off" autocapitalize="off" spellcheck="false" maxlength="1024" required><button type="button" class="resume-sudo-reveal" aria-controls="resume-sudo-password" aria-label="Hiện mật khẩu" aria-pressed="false">${sessionConfigIcon('eyeOff',19)}</button></div><p class="directory-help">${sessionConfigIcon('info',16)}<span>Mật khẩu chỉ dùng để xác thực phiên này và không được lưu.</span></p></section>`;
    function mask() {
      if (!password) return;
      password.type = 'password';
      if (reveal) {
        reveal.innerHTML = sessionConfigIcon('eyeOff',19);
        reveal.setAttribute('aria-label', ui('Hiện mật khẩu'));
        reveal.setAttribute('aria-pressed', 'false');
      }
    }
    function clear() {
      if (password) password.value = '';
      mask();
    }
    openDialog(title, body, play + '<span>' + ui('Xác thực & tiếp tục') + '</span>', async fields => {
      if (!password || !dialog?.open || typeof fields.sudoPassword !== 'string' || !fields.sudoPassword || fields.sudoPassword.length > 1024 || /[\r\n\0]/.test(fields.sudoPassword)) {
        clear(); delete fields.sudoPassword;
        throw new Error(ui('Nhập mật khẩu của tài khoản chạy agent trên máy chủ đang thực thi.'));
      }
      const controls = [...dialog.querySelectorAll('#close-dialog,#cancel-dialog')];
      const stopCancel = event => event.preventDefault();
      controls.forEach(control => { control.disabled = true; });
      mask(); password.disabled = true;
      if (reveal) reveal.disabled = true;
      dialog.addEventListener('cancel', stopCancel);
      try { await api(endpoint, { method: 'POST', body: JSON.stringify({ sudoPassword: fields.sudoPassword }) }); }
      finally {
        clear(); password.disabled = false; delete fields.sudoPassword;
        if (reveal) reveal.disabled = false;
        dialog.removeEventListener('cancel', stopCancel);
        controls.forEach(control => { control.disabled = false; });
      }
      return afterResume;
    }, { canSubmit: fields => typeof fields.sudoPassword === 'string' && fields.sudoPassword.length > 0 && fields.sudoPassword.length <= 1024 });
    dialog = getDialog(); password = dialog?.querySelector('#resume-sudo-password');
    reveal = dialog?.querySelector('.resume-sudo-reveal');
    if (reveal) reveal.onclick = () => {
      if (!password || password.disabled || !dialog?.open) return;
      if (password.type === 'text') return mask();
      password.type = 'text';
      reveal.innerHTML = sessionConfigIcon('eye',19);
      reveal.setAttribute('aria-label', ui('Ẩn mật khẩu'));
      reveal.setAttribute('aria-pressed', 'true');
    };
    const clearOnCancel = () => { if (!password?.disabled) clear(); };
    for (const control of dialog?.querySelectorAll('#close-dialog,#cancel-dialog') || []) {
      control.addEventListener?.('click', clearOnCancel);
    }
    dialog?.addEventListener('cancel', clearOnCancel);
    dialog?.addEventListener('close', () => {
      clear();
      dialog.removeEventListener('cancel', clearOnCancel);
    }, { once: true });
    if (password) password.focus({ preventScroll: true });
    return;
  }
  return afterResume();
}
