import { ui } from '../app/i18n.js';
// Browse execution-host folders in the browser, including remote desktops.
export function bindFolderPicker({ api, input, button, picker, onSelect, allowCreate = true, endpoint = '/directories/select' }) {
  let choosing = false;
  if (endpoint === '/directories/select') {
    bindWebFolderPicker({ api, input, button, picker, onSelect, allowCreate });
    return;
  }
  button.removeAttribute('aria-expanded');
  button.removeAttribute('aria-controls');
  button.setAttribute('aria-haspopup', 'dialog');
  button.onclick = async () => {
    if (choosing) return;
    choosing = true; button.disabled = true; button.setAttribute('aria-busy', 'true'); picker.hidden = true;
    try {
      const result = await api(endpoint, { method: 'POST', body: JSON.stringify({ path: input.value || undefined }) });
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

function bindWebFolderPicker({ api, input, button, picker, onSelect, allowCreate }) {
  let current, loading = false, generation = 0;
  let overlay = null, anchor = null, observer = null, owner = null;
  const live = version => generation === version && picker.isConnected && !picker.hidden;
  function openFullscreen() {
    if (!document.body || typeof document.createComment !== 'function') return;
    const dialog = document.createElement('dialog');
    if (typeof dialog.showModal !== 'function') return;
    owner = button.closest('dialog');
    anchor = document.createComment('server-folder-picker');
    picker.before(anchor);
    overlay = dialog; dialog.className = 'server-folder-dialog';
    dialog.setAttribute('aria-label', ui('Chọn thư mục trên máy chủ'));
    const caption = document.createElement('header'); caption.className = 'server-folder-dialog-heading';
    const title = document.createElement('h2'); title.textContent = ui('Chọn thư mục trên máy chủ');
    caption.append(title, action(ui('Đóng'), close, 'secondary server-folder-dialog-close'));
    dialog.append(caption, picker); document.body.append(dialog);
    button.setAttribute('aria-haspopup', 'dialog');
    dialog.addEventListener('cancel', event => { event.preventDefault(); close(); });
    dialog.addEventListener('close', () => { if (overlay === dialog) close(); });
    owner?.addEventListener('close', close);
    if (globalThis.MutationObserver) {
      observer = new MutationObserver(() => { if (!button.isConnected || !anchor?.isConnected) close(); });
      observer.observe(document.body, { subtree: true, childList: true });
    }
    dialog.showModal();
  }
  button.setAttribute('aria-expanded', 'false');
  button.setAttribute('aria-controls', picker.id);
  button.removeAttribute('aria-haspopup');
  function element(tag, className, text) {
    const node = document.createElement(tag);
    node.className = className; node.textContent = text;
    return node;
  }
  function action(text, handler, className = 'text-button') {
    const node = element('button', className, text);
    node.type = 'button'; node.onclick = handler;
    return node;
  }
  function showError(error) {
    picker.querySelector('[role="alert"]')?.remove();
    const message = element('p', 'folder-message error', error.message);
    message.setAttribute('role', 'alert'); picker.append(message);
  }
  async function browse(path) {
    if (loading) return;
    const version = generation; loading = true; picker.setAttribute('aria-busy', 'true');
    if (!current) {
      const toolbar = element('div', 'folder-toolbar', '');
      toolbar.append(action(ui('Thư mục chính'), () => browse(), 'secondary folder-nav-button'), action(ui('Đóng'), close));
      picker.replaceChildren(toolbar);
    }
    try {
      const result = await api('/directories' + (path ? '?path=' + encodeURIComponent(path) : ''));
      if (!live(version)) return;
      current = result.path;
      const toolbar = element('div', 'folder-toolbar', '');
      toolbar.append(action(ui('Thư mục chính'), () => browse(), 'secondary folder-nav-button'), action(ui('Thư mục cha'), () => browse(result.parent), 'secondary folder-nav-button'));
      toolbar.lastChild.disabled = !result.parent;
      const list = element('div', 'folder-list', '');
      for (const directory of result.directories) {
        const entry = action(directory.name, () => browse(directory.path), 'folder-entry');
        if (directory.path === input.value) entry.setAttribute('aria-current', 'true');
        list.append(entry);
      }
      if (!result.directories.length) list.append(element('p', 'folder-message', ui('Không có thư mục con.')));
      const actions = element('div', 'folder-actions', '');
      actions.append(action(ui('Đóng'), close), action(ui('Chọn thư mục này'), async () => {
        if (loading) return;
        const selecting = generation; loading = true;
        try {
          await onSelect?.(current);
          if (!input.isConnected || !live(selecting)) return;
          input.value = current; input.dispatchEvent?.(new Event('input', { bubbles: true })); close();
        } catch (error) { if (live(selecting)) showError(error); }
        finally { if (generation === selecting) loading = false; }
      }, 'primary'));
      picker.replaceChildren(toolbar, element('div', 'folder-current', current), list, actions);
      if (allowCreate) {
        const form = element('div', 'folder-create', '');
        const name = document.createElement('input'); name.placeholder = ui('Tên folder mới'); name.maxLength = 100; name.setAttribute('aria-label', ui('Tên folder mới'));
        const create = async () => {
          if (loading || !name.value.trim()) return;
          const creating = generation; loading = true;
          try {
            const created = await api('/directories', { method: 'POST', body: JSON.stringify({ parent: current, name: name.value.trim() }) });
            if (live(creating)) { loading = false; await browse(created.path); }
          } catch (error) { if (live(creating)) showError(error); }
          finally { if (generation === creating) loading = false; }
        };
        name.onkeydown = event => { if (event.key === 'Enter' && !event.isComposing && event.keyCode !== 229) { event.preventDefault(); return create(); } };
        const nameField = element('span', 'server-folder-name-field', ''); nameField.append(name);
        form.append(nameField, action(ui('Tạo folder mới'), create, 'secondary'));
        toolbar.append(form);
      }
    } catch (error) { if (live(version)) showError(error); }
    finally { if (generation === version) { loading = false; picker.removeAttribute('aria-busy'); } }
  }
  function close() {
    generation++; loading = false;
    picker.hidden = true; picker.removeAttribute('aria-busy'); button.setAttribute('aria-expanded', 'false');
    if (!overlay) return;
    const dialog = overlay; overlay = null;
    observer?.disconnect(); observer = null;
    owner?.removeEventListener('close', close); owner = null;
    if (anchor?.isConnected) anchor.replaceWith(picker);
    anchor = null;
    if (dialog.open) dialog.close();
    dialog.remove();
    if (button.isConnected) button.focus({ preventScroll: true });
  }
  button.onclick = () => {
    if (!picker.hidden) { close(); return; }
    picker.hidden = false; button.setAttribute('aria-expanded', 'true');
    openFullscreen();
    return browse(current || input.value || undefined);
  };
}
