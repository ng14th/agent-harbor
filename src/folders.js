// Browse directories on the server Mac, including when the web client is remote.
export function bindFolderPicker({ api, esc, icon, input, button, picker, onSelect, allowCreate = false }) {
  let requestId = 0;
  function hide() {
    requestId++;
    picker.hidden = true;
    button.setAttribute('aria-expanded', 'false');
    button.focus();
  }
  async function load(path) {
    const id = ++requestId;
    picker.hidden = false;
    button.setAttribute('aria-expanded', 'true');
    picker.innerHTML = '<p class="folder-message" role="status">Đang đọc thư mục trên máy chủ…</p>';
    try {
      const listing = await api('/directories' + (path == null ? '' : `?path=${encodeURIComponent(path)}`));
      if (id !== requestId || !picker.isConnected) return;
      picker.innerHTML = `<div class="folder-toolbar"><button type="button" class="text-button" data-home>Thư mục nhà</button><button type="button" class="text-button" data-root>Ổ gốc /</button><button type="button" class="text-button" data-parent ${listing.parent ? '' : 'disabled'}>Lên một cấp</button></div><p class="folder-current" title="${esc(listing.path)}">${icon('folder', 16)}<span>${esc(listing.path)}</span></p><div class="folder-list" aria-label="Thư mục con">${listing.directories.length ? listing.directories.map(folder => `<button type="button" class="folder-entry" data-folder="${esc(folder.path)}" aria-label="Mở thư mục ${esc(folder.name)}">${icon('folder', 17)}<span>${esc(folder.name)}</span></button>`).join('') : '<p class="folder-message">Không có thư mục con. Bạn có thể chọn thư mục hiện tại.</p>'}</div><div class="folder-actions"><button type="button" class="text-button" data-cancel>Hủy chọn</button><button type="button" class="secondary" data-select>Dùng thư mục này</button></div>`;
      picker.querySelector('[data-home]').onclick = () => load();
      picker.querySelector('[data-root]').onclick = () => load('/');
      picker.querySelector('[data-parent]').onclick = () => load(listing.parent);
      picker.querySelectorAll('[data-folder]').forEach(entry => { entry.onclick = () => load(entry.dataset.folder); });
      picker.querySelector('[data-cancel]').onclick = hide;
      if (allowCreate) {
        picker.querySelector('.folder-list').insertAdjacentHTML('afterend', '<div class="folder-create"><input data-folder-name aria-label="Tên folder mới" placeholder="Tên folder mới" maxlength="100"><button type="button" class="secondary" data-create>Tạo folder mới</button><p class="error" data-create-error role="alert"></p></div>');
        const create = picker.querySelector('[data-create]'), name = picker.querySelector('[data-folder-name]');
        create.onclick = async () => {
          create.disabled = true;
          try {
            const result = await api('/directories', { method: 'POST', body: JSON.stringify({ parent: listing.path, name: name.value }) });
            if (id === requestId && picker.isConnected) await load(result.path);
          } catch (error) { if (id === requestId && picker.isConnected) picker.querySelector('[data-create-error]').textContent = error.message; }
          finally { if (create.isConnected) create.disabled = false; }
        };
        name.onkeydown = event => { if (event.key === 'Enter') { event.preventDefault(); if (!create.disabled) create.click(); } };
      }
      picker.querySelector('[data-select]').onclick = async event => {
        event.currentTarget.disabled = true;
        try {
          await onSelect?.(listing.path);
          if (id !== requestId || !picker.isConnected) return;
          input.value = listing.path;
          hide(); input.focus();
        } catch (error) {
          if (id !== requestId || !picker.isConnected) return;
          showError(error.message);
        }
      };
    } catch (error) {
      if (id !== requestId || !picker.isConnected) return;
      showError(error.message);
    }
  }
  function showError(message) {
    picker.innerHTML = `<p class="folder-message error" role="alert">${esc(message)}</p><div class="folder-actions"><button type="button" class="text-button" data-cancel>Đóng</button><button type="button" class="secondary" data-home>Về thư mục nhà</button></div>`;
    picker.querySelector('[data-cancel]').onclick = hide;
    picker.querySelector('[data-home]').onclick = () => load();
  }
  button.onclick = () => picker.hidden ? load(input.value || undefined) : hide();
}
