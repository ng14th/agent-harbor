import { ui } from '../app/i18n.js';

export function createTextCopier({ openDialog, toast }) {
  return async text => {
    if (!text) return;
    const focused = document.activeElement;
    const dialog = document.querySelector('dialog[open]');
    const field = document.createElement('textarea');
    field.value = text; field.readOnly = true;
    field.style.cssText = 'position:fixed;left:0;top:0;opacity:0;font-size:16px';
    (dialog || document.body).append(field);
    let copied = false;
    const onCopy = event => {
      if (document.activeElement !== field || !event.clipboardData) return;
      event.clipboardData.setData('text/plain', text); event.preventDefault(); copied = true;
    };
    document.addEventListener('copy', onCopy, true);
    try { field.focus({ preventScroll: true }); field.select(); document.execCommand('copy'); } catch {}
    finally {
      document.removeEventListener('copy', onCopy, true);
      field.remove(); focused?.focus?.({ preventScroll: true });
    }
    if (!copied) {
      try { await navigator.clipboard.writeText(text); copied = true; } catch {}
    }
    if (copied) { toast(ui('Đã sao chép vào clipboard của thiết bị này.')); return; }
    if (document.querySelector('dialog[open]') !== dialog) return;
    openDialog(ui('Sao chép'), ui('<p class="dialog-description">Giữ trên chữ trong ô bên dưới để chọn và sao chép bằng menu của thiết bị.</p><textarea id="copy-text" aria-label="Nội dung sao chép" rows="10" readonly spellcheck="false"></textarea>'), ui('Đóng'), () => {});
    const fallbackField = document.querySelector('#copy-text');
    if (!fallbackField.isConnected) return;
    fallbackField.value = text;
    fallbackField.focus(); fallbackField.select();
    fallbackField.setSelectionRange(0, text.length);
  };
}
