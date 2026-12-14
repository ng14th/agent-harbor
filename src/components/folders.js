import { ui } from '../app/i18n.js';
// Finder is only usable at the server; touch devices browse its folders over HTTP.
export function bindFolderPicker({ api, input, button, picker, onSelect, allowCreate = false, endpoint = '/directories/select' }) {
  let choosing = false;
  if (endpoint === '/directories/select' && globalThis.navigator?.maxTouchPoints > 0) {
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
      if (endpoint === '/directories/select') {
        // Linux containers cannot open Finder. Browse the execution host over HTTP instead.
        bindWebFolderPicker({ api, input, button, picker, onSelect, allowCreate });
        await button.onclick();
        return;
      }
      picker.hidden = false;
      const message = document.createElement('p'); message.className = 'folder-message error'; message.setAttribute('role', 'alert'); message.textContent = error.message;
      picker.replaceChildren(message);
    } finally { choosing = false; button.disabled = false; button.removeAttribute('aria-busy'); }
  };
}

function bindWebFolderPicker({ api, input, button, picker, onSelect, allowCreate }) {
  let current, loading = false;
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
    loading = true; picker.setAttribute('aria-busy', 'true');
    if (!current) {
      const toolbar = element('div', 'folder-toolbar', '');
      toolbar.append(action(ui('Thư mục chính'), () => browse()), action(ui('Đóng'), close));
      picker.replaceChildren(toolbar);
    }
    try {
      const result = await api('/directories' + (path ? '?path=' + encodeURIComponent(path) : ''));
      if (!picker.isConnected) return;
      current = result.path;
      const toolbar = element('div', 'folder-toolbar', '');
      toolbar.append(action(ui('Thư mục chính'), () => browse()), action(ui('Thư mục cha'), () => browse(result.parent)));
      toolbar.lastChild.disabled = !result.parent;
      const list = element('div', 'folder-list', '');
      for (const directory of result.directories) list.append(action(directory.name, () => browse(directory.path), 'folder-entry'));
      if (!result.directories.length) list.append(element('p', 'folder-message', ui('Không có thư mục con.')));
      const actions = element('div', 'folder-actions', '');
      actions.append(action(ui('Đóng'), close), action(ui('Chọn thư mục này'), async () => {
        if (loading) return;
        loading = true;
        try {
          await onSelect?.(current);
          if (!input.isConnected) return;
          input.value = current; close();
        } catch (error) { if (picker.isConnected) showError(error); }
        finally { loading = false; }
      }, 'primary'));
      picker.replaceChildren(toolbar, element('div', 'folder-current', current), list, actions);
      if (allowCreate) {
        const form = element('div', 'folder-create', '');
        const name = document.createElement('input'); name.placeholder = ui('Tên folder mới'); name.maxLength = 100; name.setAttribute('aria-label', ui('Tên folder mới'));
        form.append(name, action(ui('Tạo folder mới'), async () => {
          if (loading) return;
          loading = true;
          try {
            const created = await api('/directories', { method: 'POST', body: JSON.stringify({ parent: current, name: name.value }) });
            loading = false;
            if (picker.isConnected) await browse(created.path);
          } catch (error) { if (picker.isConnected) showError(error); }
          finally { loading = false; }
        }));
        picker.append(form);
      }
    } catch (error) { if (picker.isConnected) showError(error); }
    finally { loading = false; picker.removeAttribute('aria-busy'); }
  }
  function close() { picker.hidden = true; button.setAttribute('aria-expanded', 'false'); }
  button.onclick = () => {
    if (!picker.hidden) { close(); return; }
    picker.hidden = false; button.setAttribute('aria-expanded', 'true');
    return browse(current || input.value || undefined);
  };
}
