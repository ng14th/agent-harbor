import { handleTerminalCopy } from './terminal-input.js';

export function bindTerminalClipboard(terminal, { copy, copied, active }) {
  const document = terminal.element.ownerDocument;
  let nativeCopied = false, copying = false, copyText = '';
  function eligible(event) {
    if (!active()) return false;
    const target = event.target === document ? document.activeElement : event.target;
    if (target === terminal.textarea) return true;
    if (target?.isContentEditable || target?.closest?.('dialog')) return false;
    if (['INPUT', 'TEXTAREA', 'SELECT'].includes(target?.tagName)) {
      return target.id === 'terminal-command' && target.selectionStart === target.selectionEnd;
    }
    const selection = document.getSelection();
    if (selection && !selection.isCollapsed && !terminal.element.contains(selection.anchorNode)) return false;
    return true;
  }
  function copyLocal(text = terminal.getSelection()) {
    if (!active() || !text) return;
    nativeCopied = false;
    // xterm's highlighted cells are not a DOM selection. Give native Copy a
    // real selected field, including when xterm's input is read-only.
    const focused = document.activeElement, field = document.createElement('textarea');
    field.value = text; field.readOnly = true;
    field.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0';
    document.body.append(field);
    copying = true; copyText = text;
    try { field.focus({ preventScroll: true }); field.select(); document.execCommand('copy'); } catch {}
    finally { copying = false; copyText = ''; field.remove(); focused?.focus?.({ preventScroll: true }); }
    if (!nativeCopied) copy(text);
  }
  const onCopy = event => {
    if (copying && event.clipboardData) {
      event.clipboardData.setData('text/plain', copyText); event.preventDefault(); event.stopImmediatePropagation();
      nativeCopied = true; copied();
    } else if (eligible(event) && handleTerminalCopy(event, terminal)) { nativeCopied = true; copied(); }
  };
  const onKey = event => {
    if (eligible(event)) handleTerminalCopy(event, terminal, copyLocal);
  };
  document.addEventListener('keydown', onKey, true);
  document.addEventListener('copy', onCopy, true);
  return { copy: copyLocal, dispose() {
    document.removeEventListener('keydown', onKey, true);
    document.removeEventListener('copy', onCopy, true);
  } };
}
