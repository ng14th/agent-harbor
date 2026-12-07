// The native chooser opens on the selected server, not on the browser device.
export function bindFolderPicker({ api, input, button, picker, onSelect }) {
  let choosing = false;
  button.removeAttribute('aria-expanded');
  button.removeAttribute('aria-controls');
  button.setAttribute('aria-haspopup', 'dialog');
  button.onclick = async () => {
    if (choosing) return;
    choosing = true; button.disabled = true; button.setAttribute('aria-busy', 'true'); picker.hidden = true;
    try {
      const result = await api('/directories/select', { method: 'POST', body: JSON.stringify({ path: input.value || undefined }) });
      if (!input.isConnected || result.cancelled) return;
      await onSelect?.(result.path);
      if (!input.isConnected) return;
      input.value = result.path; input.focus({ preventScroll: true });
    } catch (error) {
      if (!picker.isConnected) return;
      picker.hidden = false;
      const message = document.createElement('p'); message.className = 'folder-message error'; message.setAttribute('role', 'alert'); message.textContent = error.message;
      picker.replaceChildren(message);
    } finally { choosing = false; button.disabled = false; button.removeAttribute('aria-busy'); }
  };
}
