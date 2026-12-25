// Use the paste event's clipboard data; no async clipboard permission is needed.
export function pasteComposerText(input, event) {
  if (event.defaultPrevented || input.disabled || input.readOnly || input.isConnected === false) return false;
  const clipboard = event.clipboardData;
  const value = (clipboard?.getData?.('text/plain') || clipboard?.getData?.('text') || '').replace(/\r\n?/g, '\n');
  if (!value) return false;
  event.preventDefault();
  const start = input.selectionStart ?? input.value.length, end = input.selectionEnd ?? start;
  const maximum = input.maxLength >= 0 ? input.maxLength : Infinity;
  let inserted = value.slice(0, Math.max(0, maximum - input.value.length + end - start));
  if (/[\uD800-\uDBFF]$/.test(inserted)) inserted = inserted.slice(0, -1);
  if (!inserted) return true;
  if (input.setRangeText) input.setRangeText(inserted, start, end, 'end');
  else { input.value = input.value.slice(0, start) + inserted + input.value.slice(end); input.selectionStart = input.selectionEnd = start + inserted.length; }
  input.focus?.({ preventScroll: true });
  if (input.dispatchEvent) input.dispatchEvent(new Event('input', { bubbles: true }));
  else input.oninput?.({ inputType: 'insertFromPaste' });
  return true;
}
