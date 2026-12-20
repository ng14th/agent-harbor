import { handleTerminalCopy } from './terminal-input.js';

export function bindTerminalClipboard(terminal, { copy, copied, active, selectionChanged, selectAll }) {
  const document = terminal.element.ownerDocument;
  let nativeCopied = false, copying = false, copyText = '';
  function selectedText() {
    const selection = document.getSelection();
    return selection && !selection.isCollapsed && terminal.element.contains(selection.anchorNode) && terminal.element.contains(selection.focusNode) ? selection.toString() : terminal.getSelection();
  }
  function eligible(event) {
    if (!active()) return false;
    const selection = document.getSelection();
    if (selection && !selection.isCollapsed) return false;
    const target = event.target === document ? document.activeElement : event.target;
    if (target === terminal.textarea) return true;
    if (target?.isContentEditable || target?.closest?.('dialog')) return false;
    if (['INPUT', 'TEXTAREA', 'SELECT'].includes(target?.tagName)) {
      return target.id === 'terminal-command' && target.selectionStart === target.selectionEnd;
    }
    return true;
  }
  function copyLocal(text = selectedText()) {
    if (!active() || !text) return;
    nativeCopied = false;
    // xterm's highlighted cells are not a DOM selection. Give native Copy a
    // real selected field, including when xterm's input is read-only.
    const focused = document.activeElement, field = document.createElement('textarea'), selection = document.getSelection();
    const ranges = selection && !selection.isCollapsed && terminal.element.contains(selection.anchorNode) ? Array.from({ length: selection.rangeCount }, (_, index) => selection.getRangeAt(index).cloneRange()) : [];
    field.value = text; field.readOnly = true;
    field.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0';
    document.body.append(field);
    copying = true; copyText = text;
    try { field.focus({ preventScroll: true }); field.select(); document.execCommand('copy'); } catch {}
    finally {
      copying = false; copyText = ''; field.remove(); focused?.focus?.({ preventScroll: true });
      if (ranges.length) { selection.removeAllRanges(); for (const range of ranges) selection.addRange(range); }
    }
    if (!nativeCopied) copy(text);
  }
  const onCopy = event => {
    const selection = document.getSelection();
    if (copying && event.clipboardData) {
      event.clipboardData.setData('text/plain', copyText); event.preventDefault(); event.stopImmediatePropagation();
      nativeCopied = true; copied();
    } else if (active() && (event.target === terminal.textarea || terminal.element.contains(event.target)) && selection && !selection.isCollapsed) {
      // Keep browser Copy as the default while bypassing xterm's stale canvas range.
      event.stopImmediatePropagation();
    } else if (eligible(event) && handleTerminalCopy(event, terminal)) { nativeCopied = true; copied(); }
  };
  const onKey = event => {
    if (eligible(event)) handleTerminalCopy(event, terminal, copyLocal);
  };
  const onSelection = () => selectionChanged?.(Boolean(selectedText()));
  document.addEventListener('keydown', onKey, true);
  document.addEventListener('copy', onCopy, true);
  document.addEventListener('selectionchange', onSelection);
  return { copy: copyLocal, hasSelection: () => Boolean(selectedText()), selectAll() {
    const selection = document.getSelection();
    if (selection && terminal.element.contains(selection.anchorNode)) selection.removeAllRanges();
    if (selectAll) selectAll(); else terminal.selectAll();
  }, dispose() {
    document.removeEventListener('keydown', onKey, true);
    document.removeEventListener('copy', onCopy, true);
    document.removeEventListener('selectionchange', onSelection);
  } };
}
