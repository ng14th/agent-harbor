import { handleTerminalCopy } from './terminal-input.js';

export function bindTerminalClipboard(terminal, { copy, copied, active }) {
  const document = terminal.element.ownerDocument;
  let nativeCopied = false, copying = false;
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
    // A trusted Copy event works without async clipboard permissions or HTTPS.
    copying = true;
    try { document.execCommand('copy'); } catch {}
    finally { copying = false; }
    if (!nativeCopied) copy(text);
  }
  const onCopy = event => {
    if ((copying || eligible(event)) && handleTerminalCopy(event, terminal)) { nativeCopied = true; copied(); }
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
