import { ui } from '../../app/i18n.js';
import { attachmentBytes, attachmentChunk, binaryAttachmentChunk } from '../../../shared/attachment-limits.js';

const el = (tag, className, text = '') => {
  const node = document.createElement(tag);
  node.className = className;
  node.textContent = text;
  return node;
};

const waitToRetry = (ms, signal) => new Promise((resolve, reject) => {
  signal.throwIfAborted();
  const stop = () => { clearTimeout(timer); reject(signal.reason); };
  const timer = setTimeout(() => { signal.removeEventListener('abort', stop); resolve(); }, ms);
  signal.addEventListener('abort', stop, { once: true });
});
async function sendBinaryChunk(api, path, body, signal) {
  for (let retry = 0; ; retry++) {
    signal.throwIfAborted();
    try { return await api(path, { method: 'POST', signal, headers: { 'Content-Type': 'application/octet-stream' }, body }); }
    catch (error) {
      if (retry === 2 || (error.code !== 'NETWORK_ERROR' && error.status !== 429)) throw error;
      await waitToRetry((error.status === 429 ? 1000 : 250) * (retry + 1), signal);
    }
  }
}

export async function stageAttachment(api, item, id, signal, onProgress) {
  const send = payload => {
    signal.throwIfAborted();
    return api('/attachments/stage', { method: 'POST', signal, body: JSON.stringify({ id, name: item.storageName || item.name, ...payload }) });
  };
  if (item.hostPath || item.folder) {
    await send({ device: item.hostPath ? 'host' : 'client', kind: item.folder ? 'folder' : 'file', path: item.hostPath, ...(item.hostPath && { rootHost: true }) });
  } else {
    let file = item.blob;
    if (!file) {
      const bytes = Uint8Array.from(atob(item.dataUrl.split(',', 2)[1]), char => char.charCodeAt(0));
      file = new Blob([bytes]);
    }
    if (file.size > attachmentBytes) throw new Error(ui('Tệp phương tiện tối đa 64 MiB.'));
    onProgress(0);
    if (api.binaryMedia?.()) {
      let supported = true;
      for (let offset = 0; offset < file.size || offset === 0; offset += binaryAttachmentChunk) {
        signal.throwIfAborted();
        const chunk = file.slice(offset, offset + binaryAttachmentChunk);
        const query = new URLSearchParams({ id, name: item.storageName || item.name, offset, size: file.size, last: offset + chunk.size === file.size ? 1 : 0 });
        try {
          await sendBinaryChunk(api, '/attachments/stage-binary?' + query, chunk, signal);
        } catch (error) {
          if (offset === 0 && error.code === 'API_NOT_FOUND') { supported = false; break; }
          throw error;
        }
        onProgress(file.size ? Math.floor((offset + chunk.size) * 100 / file.size) : 100);
      }
      if (supported) return;
    }
    for (let offset = 0; offset < file.size || offset === 0; offset += attachmentChunk) {
      signal.throwIfAborted();
      const bytes = new Uint8Array(await file.slice(offset, offset + attachmentChunk).arrayBuffer());
      let binary = '';
      for (let start = 0; start < bytes.length; start += 8192) binary += String.fromCharCode(...bytes.subarray(start, start + 8192));
      await send({ device: 'client', kind: 'file', offset, size: file.size, last: offset + bytes.length === file.size, data: btoa(binary) });
      onProgress(file.size ? Math.floor((offset + bytes.length) * 100 / file.size) : 100);
    }
  }
}

export function pickClientFolderFallback(openPicker, addName) {
  const dialog = el('dialog', 'attachment-host-picker');
  const heading = el('h2', '', ui('Thư mục từ thiết bị'));
  dialog.setAttribute('aria-label', heading.textContent);
  const form = el('form', 'attachment-folder-name');
  const label = el('label', '', ui('Tên thư mục trống'));
  const name = el('input', ''); name.required = true; name.maxLength = 120;
  label.append(name);
  const actions = el('div', 'folder-actions');
  const choose = el('button', 'secondary', ui('Mở trình chọn thư mục'));
  choose.type = 'button';
  choose.onclick = () => { dialog.close(); openPicker(); };
  const add = el('button', 'primary', ui('Thêm tên thư mục'));
  actions.append(choose, add);
  form.append(label, actions);
  form.onsubmit = event => {
    event.preventDefault();
    if (!name.value.trim()) return;
    addName(name.value.trim()); dialog.close();
  };
  dialog.append(heading, form);
  dialog.addEventListener('close', () => dialog.remove(), { once: true });
  document.body.append(dialog);
  dialog.showModal();
}

export function pickClientAttachments(chooseFile, chooseFolder) {
  const dialog = el('dialog', 'attachment-host-picker');
  const heading = el('h2', '', ui('Tệp / thư mục từ thiết bị này'));
  dialog.setAttribute('aria-label', heading.textContent);
  const header = el('header', 'attachment-picker-header');
  const close = el('button', 'icon-button', '×');
  close.type = 'button';
  close.setAttribute('aria-label', ui('Đóng'));
  close.title = ui('Đóng');
  close.onclick = () => dialog.close();
  header.append(heading, close);
  const actions = el('div', 'attachment-picker-choices');
  for (const [label, choose] of [['Chọn tệp', chooseFile], ['Chọn thư mục', chooseFolder]]) {
    const button = el('button', 'secondary', ui(label));
    button.type = 'button';
    button.onclick = () => { dialog.close(); choose(); };
    actions.append(button);
  }
  dialog.append(header, actions);
  dialog.addEventListener('close', () => dialog.remove(), { once: true });
  document.body.append(dialog);
  dialog.showModal();
}

export function pickHostAttachments(api, { limit, onPick }) {
  const dialog = el('dialog', 'attachment-host-picker');
  const heading = el('h2', '', ui('Tệp / thư mục từ máy chủ gốc'));
  dialog.setAttribute('aria-label', heading.textContent);
  const picker = el('section', 'folder-picker');
  const toolbar = el('div', 'folder-toolbar'), path = el('div', 'folder-current');
  const list = el('div', 'folder-list'), error = el('p', 'folder-message error');
  error.setAttribute('role', 'alert'); error.hidden = true;
  const actions = el('div', 'folder-actions');
  const button = (label, handler, style = 'text-button') => {
    const control = el('button', style, label);
    control.type = 'button'; control.onclick = handler;
    return control;
  };
  const chosen = new Map();
  let current, loading = false;
  const home = button(ui('Thư mục chính'), () => browse());
  const parent = button(ui('Thư mục cha'), () => browse(current?.parent));
  const confirm = button('', () => {
    onPick([...chosen.values()].map(item => ({ name: item.name, hostPath: item.path, file: true, folder: item.folder })));
    dialog.close();
  }, 'primary');
  function render() {
    confirm.textContent = ui('Thêm mục đã chọn') + ' (' + chosen.size + ')';
    confirm.disabled = loading || !chosen.size;
    home.disabled = loading; parent.disabled = loading || !current?.parent;
    if (!current) return;
    path.textContent = current.path;
    const directoryRow = item => {
      const row = el('div', 'attachment-host-row');
      row.append(button(item.name, () => browse(item.path), 'folder-entry'), checkbox({ ...item, folder: true }));
      return row;
    };
    function checkbox(item) {
      const check = el('input', ''); check.type = 'checkbox';
      check.checked = chosen.has(item.path); check.disabled = loading;
      check.setAttribute('aria-label', ui('Chọn mục') + ': ' + item.name);
      check.onchange = () => {
        if (!check.checked) chosen.delete(item.path);
        else if (chosen.size < limit) chosen.set(item.path, item);
        else { check.checked = false; error.textContent = ui('Mỗi lượt hỗ trợ tối đa 10 đính kèm.'); error.hidden = false; }
        confirm.textContent = ui('Thêm mục đã chọn') + ' (' + chosen.size + ')';
        confirm.disabled = !chosen.size;
      };
      return check;
    }
    const rows = current.directories.map(directoryRow);
    const thisFolder = el('label', 'folder-entry attachment-host-current', ui('Chọn thư mục này'));
    thisFolder.prepend(checkbox({ path: current.path, name: current.path.split(/[\\/]/).filter(Boolean).at(-1) || current.path, folder: true }));
    rows.unshift(thisFolder);
    for (const item of current.files || []) {
      const row = el('label', 'folder-entry attachment-host-file', item.name);
      row.prepend(checkbox(item));
      rows.push(row);
    }
    list.replaceChildren(...rows);
  }
  async function browse(directory) {
    if (loading) return;
    loading = true; error.hidden = true; render();
    list.setAttribute('aria-busy', 'true');
    try {
      const query = new URLSearchParams({ files: '1' });
      if (directory) query.set('path', directory);
      current = await api('/directories?' + query, { headers: { 'X-Harbor-Server': 'local' } });
    } catch (failure) {
      error.textContent = failure.message; error.hidden = false;
    } finally {
      loading = false; list.removeAttribute('aria-busy'); render();
    }
  }
  toolbar.append(home, parent);
  actions.append(button(ui('Hủy'), () => dialog.close(), 'secondary'), confirm);
  picker.append(toolbar, path, list, error, actions);
  dialog.append(heading, picker);
  dialog.addEventListener('close', () => dialog.remove(), { once: true });
  document.body.append(dialog);
  dialog.showModal();
  void browse();
}
