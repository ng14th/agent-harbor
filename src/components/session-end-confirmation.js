import { ui } from '../app/i18n.js';

export function sessionEndConfirmation(name, esc) {
  // A legacy session can use its first question, including line breaks, as its title.
  const title = String(name).replace(/\r\n?/g, '\n');
  const label = ui`Để xác nhận, nhập "${esc(title)}" vào ô bên dưới.`;
  const inputAttrs = 'id="session-end-confirmation" name="sessionConfirmation" autocomplete="off" autocapitalize="off" spellcheck="false" autofocus required';
  const input = title.includes('\n') ? `<textarea ${inputAttrs} rows="2"></textarea>` : `<input type="text" ${inputAttrs}>`;
  return {
    markup: `<div class="session-end-confirmation"><p>${label}</p><label class="sr-only" for="session-end-confirmation">${ui('Nhập tên phiên để xác nhận')}</label>${input}</div>`,
    options: { destructive: true, canSubmit: fields => fields.sessionConfirmation === title },
  };
}
