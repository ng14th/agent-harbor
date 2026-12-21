import { clientId } from '../../app/client-id.js';
import { ui } from '../../app/i18n.js';
import { pasteComposerText } from '../../components/composer-paste.js';
import { attachmentPrompt } from '../../../shared/attachment-prompt.js';
import { createFileViewerFrame, viewerAction, viewerElement } from './file-viewer-ui.js';
import { bindMediaHistory } from './media-history.js';
const previews = new Map();
const scopeGenerations = new Map();
let previewGeneration = 0;
let viewer;
function showImage(dataUrl, name, scope) {
  if (viewer) { viewer.close(); viewer.remove(); }
  const modal = viewer = viewerElement('dialog', 'session-media-preview session-media-legacy');
  modal.dataset.imageScope = scope || '';
  modal.setAttribute('aria-label', ui('Xem trước'));
  modal.tabIndex = -1;
  const data = /^data:(image\/(?:png|jpeg|webp|gif));base64,([a-z0-9+/=]+)$/i.exec(dataUrl);
  const size = data ? Math.floor(data[2].length * .75) - (data[2].match(/=+$/)?.[0].length || 0) : undefined;
  const file = { name, mime: data?.[1], size, tab: 'images' };
  const { box, actions, body } = createFileViewerFrame(file);
  const image = viewerElement('img', 'session-media-image');
  image.src = dataUrl; image.alt = name || ui('Ảnh trong phiên'); image.referrerPolicy = 'no-referrer';
  body.append(image); modal.append(box); document.body.append(modal);
  let url;
  if (data) {
    try {
      const blob = new Blob([Uint8Array.from(atob(data[2]), char => char.charCodeAt(0))], { type: data[1] });
      url = URL.createObjectURL(blob);
      const save = viewerAction('download', 'Tải xuống');
      save.onclick = () => {
        const link = viewerElement('a'); link.href = url; link.download = name || 'image.' + data[1].split('/')[1];
        modal.append(link); link.click(); link.remove();
      };
      actions.append(save);
    } catch {}
  }
  if (url || /^https:\/\//i.test(dataUrl)) actions.append(viewerAction('external', 'Mở từ thiết bị', url || dataUrl));
  const close = viewerAction('close', 'Đóng'); actions.append(close);
  const navigation = bindMediaHistory(() => modal.close());
  close.onclick = () => modal.close();
  modal.onclick = event => { if (event.target === modal) modal.close(); };
  modal.addEventListener('close', () => {
    navigation?.dispose();
    if (url) URL.revokeObjectURL(url);
    modal.remove(); if (viewer === modal) viewer = undefined;
  }, { once: true });
  modal.showModal(); modal.focus({ preventScroll: true });
}
function thumbnail(dataUrl, name, scope, label) {
  const button = document.createElement('button'); button.type = 'button'; button.className = 'image-thumbnail'; button.title = name || ui('Xem ảnh');
  const image = document.createElement('img'); image.src = dataUrl; image.alt = name || ui('Ảnh'); button.append(image); button.dataset.imageScope = scope || ''; button.onclick = () => showImage(dataUrl, name, scope);
  if (label) { const caption = document.createElement('span'); caption.className = 'image-caption'; caption.textContent = label; button.append(caption); button.setAttribute('aria-label', label + ': ' + (name || ui('Ảnh'))); }
  return button;
}
function imageMime(file) {
  const type = (file.type || '').toLowerCase();
  if (['image/jpg', 'image/pjpeg'].includes(type)) return 'image/jpeg';
  if (type && type !== 'application/octet-stream') return type;
  const extension = (file.name || '').split('.').pop().toLowerCase();
  return ({ png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', jfif: 'image/jpeg', webp: 'image/webp', gif: 'image/gif' })[extension] || '';
}
async function imageData(file) {
  const type = imageMime(file);
  if (!['image/png', 'image/jpeg', 'image/webp', 'image/gif'].includes(type) || file.size > 12 * 1024 * 1024) throw new Error(ui('Chọn ảnh PNG, JPEG, WebP hoặc GIF tối đa 12 MB.'));
  const raw = await new Promise((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(reader.result); reader.onerror = () => reject(new Error(ui('Không đọc được ảnh.'))); reader.readAsDataURL(file); });
  const dataUrl = raw.replace(/^data:[^;]*;base64,/, `data:${type};base64,`);
  if (file.size <= 1024 * 1024) return dataUrl;
  const image = new Image(); await new Promise((resolve, reject) => { image.onload = resolve; image.onerror = () => reject(new Error(ui('Ảnh không hợp lệ.'))); image.src = dataUrl; });
  if (image.width * image.height > 40000000) throw new Error(ui('Ảnh quá lớn, hãy giảm kích thước trước khi gửi.'));
  const canvas = document.createElement('canvas'); let size = 1600;
  while (size >= 400) {
    const scale = Math.min(1, size / Math.max(image.width, image.height)); canvas.width = Math.max(1, Math.round(image.width * scale)); canvas.height = Math.max(1, Math.round(image.height * scale));
    const context = canvas.getContext('2d'); context.fillStyle = '#fff'; context.fillRect(0, 0, canvas.width, canvas.height); context.drawImage(image, 0, 0, canvas.width, canvas.height);
    const value = canvas.toDataURL('image/jpeg', .88); if (value.startsWith('data:image/jpeg;base64,') && value.length < 1398000) return value; size *= .8;
  }
  throw new Error(ui('Không tối ưu được ảnh xuống 1 MB.'));
}
export function createImageInput(api, getScope, onChange = () => {}) {
  const drafts = new Map(), uploading = new Set(), processing = new Map(), versions = new Map(), transfers = new Map(); let mounted, disposed = false, unbindMenu;
  const version = scope => versions.get(scope) || 0;
  const ended = event => { const scope = event.detail; versions.set(scope, version(scope) + 1); transfers.get(scope)?.abort(); transfers.delete(scope); drafts.delete(scope); render(); };
  globalThis.addEventListener?.('harbor-image-scope-ended', ended);
  const items = () => drafts.get(getScope()) || [];
  function render() {
    if (!mounted?.root.isConnected) return;
    const { root, list, add, status, menu, fileButton } = mounted, scope = getScope();
    add.disabled = !scope || uploading.has(scope);
    if (fileButton) fileButton.disabled = add.disabled;
    if (menu && !scope) menu.open = false;
    status.textContent = uploading.has(scope) ? ui('Đang xử lý đính kèm…') : menu || fileButton ? '' : ui('Dán ảnh bằng Ctrl+V / Cmd+V · tối đa 4 ảnh'); list.replaceChildren();
    for (const item of items()) {
      const card = document.createElement('span'); card.className = 'image-draft';
      if (item.file) { const label = document.createElement('span'); label.className = 'attachment-file'; label.textContent = item.name; card.append(label); }
      else card.append(thumbnail(item.dataUrl, item.name, scope, ui('Ảnh bạn chọn · Chưa gửi')));
      const remove = document.createElement('button'); remove.type = 'button'; remove.className = 'image-remove'; remove.textContent = ui('×'); remove.setAttribute('aria-label', ui('Bỏ đính kèm ') + item.name);
      remove.onclick = () => { drafts.set(scope, items().filter(image => image.source !== item.source)); render(); }; card.append(remove); list.append(card);
    }
    root.hidden = !scope;
    onChange();
  }
  function upload(files, asFiles = false, scope = getScope()) {
    if (!scope || disposed || !files.length) return;
    const generation = version(scope);
    uploading.add(scope); render();
    async function processFiles() {
      if (disposed || generation !== version(scope)) return;
      try {
        for (const file of files) {
          if ((drafts.get(scope) || []).length >= 4) throw new Error(ui('Mỗi lượt hỗ trợ tối đa 4 đính kèm.'));
          const attachment = asFiles;
          if (attachment && file.size > 1024 * 1024) throw new Error(ui('Tệp tải lên tối đa 1 MB.'));
          const dataUrl = attachment ? await new Promise((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(reader.result); reader.onerror = () => reject(new Error(ui('Không đọc được tệp.'))); reader.readAsDataURL(file); }) : await imageData(file);
          if (disposed || generation !== version(scope)) return;
          drafts.set(scope, [...(drafts.get(scope) || []), { source: 'draft:' + clientId(), name: file.name || ui('Đính kèm'), dataUrl, ...(attachment ? { file: true } : {}) }]);
        }
      } catch (error) { if (scope === getScope() && mounted) mounted.error = error.message; }
    }
    const task = processing.has(scope) ? processing.get(scope).then(processFiles) : processFiles();
    processing.set(scope, task);
    return task.finally(() => {
      if (processing.get(scope) !== task) return;
      processing.delete(scope); uploading.delete(scope); render();
      if (mounted?.error) { mounted.status.textContent = mounted.error; mounted.error = ''; }
    });
  }
  function paste(event) {
    if (!getScope() || disposed || event.defaultPrevented) return false;
    const text = event.clipboardData?.getData?.('text/plain') || '';
    if (text && !/^(?:https?:\/\/|file:\/\/|[a-z]:[\\/]|\\\\|\/)/i.test(text.trim())) return false;
    const isImage = file => file && imageMime(file).startsWith('image/');
    const files = [...(event.clipboardData?.items || [])].filter(item => item.kind === 'file').map(item => item.getAsFile()).filter(isImage);
    if (!files.length) files.push(...[...(event.clipboardData?.files || [])].filter(isImage));
    if (!files.length) return false;
    event.preventDefault(); upload(files); return true;
  }
  return {
    captureState() { return [...drafts]; },
    restoreState(state) { for (const [scope, values] of state || []) drafts.set(scope, values); render(); },
    paste,
    dispose() { disposed = true; unbindMenu?.(); for (const transfer of transfers.values()) transfer.abort(); transfers.clear(); drafts.clear(); uploading.clear(); processing.clear(); versions.clear(); mounted = null; globalThis.removeEventListener?.('harbor-image-scope-ended', ended); },
    async prepare(scope, images) {
      const generation = version(scope), prepared = [], controller = new AbortController();
      transfers.set(scope, controller);
      try { for (const image of images) {
        if (disposed || generation !== version(scope)) throw new Error(ui('Phiên đã kết thúc.'));
        image.uploaded ||= await api(image.file ? '/files' : '/images', { method: 'POST', signal: controller.signal, body: JSON.stringify({ scopeId: scope, dataUrl: image.dataUrl, name: image.name }) });
        if (disposed || generation !== version(scope)) throw new Error(ui('Phiên đã kết thúc.'));
        prepared.push(image.uploaded);
      }
      return prepared;
      } finally { if (transfers.get(scope) === controller) transfers.delete(scope); }
    },
    get hasImages() { return items().length > 0; },
    get busy() { return uploading.size > 0 || transfers.size > 0; },
    get pending() { return uploading.has(getScope()); },
    snapshot() { return [...items()]; },
    async restoreAttachments(scope, attachments = []) {
      if (uploading.has(scope)) throw new Error(ui('Đợi đính kèm xử lý xong trước khi gửi.'));
      const generation = version(scope), restored = [];
      for (const item of attachments) {
        const file = item.source.startsWith('harbor-file:');
        const image = file ? null : await api('/images/read?scopeId=' + encodeURIComponent(scope) + '&source=' + encodeURIComponent(item.source));
        if (disposed || generation !== version(scope)) throw new Error(ui('Phiên đã kết thúc.'));
        restored.push({ source: item.source, name: item.name, uploaded: item, ...(file ? { file: true } : { dataUrl: image.dataUrl }) });
      }
      drafts.set(scope, restored); render();
    },
    prompt(text, images = items()) {
      return attachmentPrompt(text, images, ui);
    },
    clear(scope, sent) { drafts.set(scope, (drafts.get(scope) || []).filter(image => !sent.some(item => item.source === image.source))); render(); },
    render,
    bind(input, root, { attachmentMenu = false, filePicker = false } = {}) {
      unbindMenu?.();
      root.replaceChildren();
      const toolbar = document.createElement('div'); toolbar.className = 'image-toolbar';
      const add = document.createElement('button'); add.type = 'button'; add.className = 'secondary'; add.textContent = ui('＋ Ảnh');
      const choose = document.createElement('input'); choose.type = 'file'; choose.accept = 'image/png,image/jpeg,image/webp,image/gif,.png,.jpg,.jpeg,.jfif,.webp,.gif'; choose.multiple = true; choose.hidden = true;
      const status = document.createElement('span'), list = document.createElement('div'); list.className = 'image-drafts';
      let menu, fileButton, file, imageScope, fileScope, imageVersion, fileVersion;
      if (attachmentMenu || filePicker) {
        fileButton = document.createElement('button'); fileButton.type = 'button'; fileButton.className = 'secondary'; fileButton.textContent = ui('⊕  Thêm tệp');
        file = document.createElement('input'); file.type = 'file'; file.multiple = true; file.hidden = true;
        fileButton.onclick = () => { fileScope = getScope(); fileVersion = version(fileScope); if (menu) menu.open = false; file.click(); };
        file.onchange = () => { if (fileVersion === version(fileScope)) upload([...(file.files || [])], true, fileScope); file.value = ''; };
        status.className = 'image-input-status'; status.setAttribute('role', 'status');
        add.textContent = ui('▧  Thêm ảnh');
      }
      if (attachmentMenu) {
        menu = document.createElement('details'); menu.className = 'attachment-menu';
        const toggle = document.createElement('summary'); toggle.setAttribute('aria-label', ui('Thêm ảnh hoặc tệp')); toggle.title = ui('Thêm ảnh hoặc tệp');
        toggle.innerHTML = '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>';
        const options = document.createElement('div'); options.className = 'attachment-menu-items';
        add.className = ''; add.textContent = ui('▧  Thêm ảnh');
        fileButton.className = '';
        options.append(add, fileButton); menu.append(toggle, options, file); root.append(menu);
        const outside = event => { if (!menu.contains(event.target)) menu.open = false; };
        document.addEventListener('click', outside);
        menu.onkeydown = event => { if (event.key === 'Escape') { event.preventDefault(); menu.open = false; toggle.focus(); } };
        unbindMenu = () => document.removeEventListener('click', outside);
      }
      add.onclick = () => { imageScope = getScope(); imageVersion = version(imageScope); if (menu) menu.open = false; choose.click(); }; choose.onchange = () => { if (imageVersion === version(imageScope)) upload([...(choose.files || [])], false, imageScope); choose.value = ''; };
      input.onpaste = event => { if (input.isConnected !== false && !paste(event)) pasteComposerText(input, event); };
      if (menu) root.append(choose, status, list);
      else { toolbar.append(add, choose); if (fileButton) toolbar.append(fileButton, file); toolbar.append(status); root.append(toolbar, list); }
      mounted = { root, list, add, status, menu, fileButton }; render();
    },
  };
}
async function readPreview(api, scope, source, version = '') {
  if (/^https:\/\//i.test(source)) return { dataUrl: source, name: ui('Ảnh kết quả') };
  const key = scope + ':' + source + ':' + version;
  if (!previews.has(key)) {
    if (previews.size > 24) previews.delete(previews.keys().next().value);
    previews.set(key, api('/images/read?scopeId=' + encodeURIComponent(scope) + '&source=' + encodeURIComponent(source)).catch(error => { previews.delete(key); throw error; }));
  }
  return previews.get(key);
}
export function hydrateImages(root, api, scope, available = true, openMedia) {
  root.querySelectorAll('img[data-image-source]').forEach(image => {
    if (!available) { const note = document.createElement('span'); note.className = 'image-error'; note.textContent = ui('Ảnh đã được dọn khi kết thúc phiên'); image.replaceWith(note); return; }
    if (image.dataset.loading) return; image.dataset.loading = 'true';
    image.dataset.imageScope = scope;
    const source = image.dataset.imageSource; image.referrerPolicy = 'no-referrer';
    readPreview(api, scope, source).then(result => { if (image.isConnected && image.dataset.imageScope === scope) { image.src = result.dataUrl; image.className = 'response-image'; image.onclick = () => { if (!openMedia?.(source, image)) showImage(result.dataUrl, image.alt, scope); }; } }).catch(() => { if (image.isConnected) { const note = document.createElement('span'); note.className = 'image-error'; note.textContent = ui('Không xem được ảnh: ') + (image.alt || source); image.replaceWith(note); } });
  });
}
export async function openSessionImage(api, scope, source) {
  const generation = previewGeneration, scopeGeneration = scopeGenerations.get(scope);
  const result = await readPreview(api, scope, source);
  if (generation !== previewGeneration || scopeGeneration !== scopeGenerations.get(scope)) return;
  showImage(result.dataUrl, result.name, scope);
}
let galleries = new WeakMap();
export function clearImageScope(scope) {
  scopeGenerations.set(scope, (scopeGenerations.get(scope) || 0) + 1);
  for (const key of previews.keys()) if (key.startsWith(scope + ':')) previews.delete(key);
  if (typeof document !== 'undefined') {
    for (const element of document.querySelectorAll('[data-image-scope]')) {
      if (element.dataset.imageScope !== scope) continue;
      if (element === viewer) { viewer.close(); viewer.remove(); viewer = undefined; }
      else if (element.tagName === 'IMG') { element.removeAttribute('src'); element.onclick = null; delete element.dataset.imageScope; element.alt = ui('Ảnh đã được dọn khi kết thúc phiên'); }
      else if (element.tagName === 'DETAILS') { element.replaceChildren(); element.hidden = true; galleries.delete(element); }
      else if (element.classList.contains('image-thumbnail')) element.remove();
    }
  }
  if (typeof CustomEvent !== 'undefined') globalThis.dispatchEvent?.(new CustomEvent('harbor-image-scope-ended', { detail: scope }));
}
export function resetImageCaches() { previewGeneration++; scopeGenerations.clear(); previews.clear(); galleries = new WeakMap(); if (viewer) { viewer.close(); viewer.remove(); viewer = undefined; } }
export async function refreshImageGallery(root, api, scope) {
  if (!root || !scope) return;
  root.dataset.imageScope = scope;
  let state = galleries.get(root);
  if (!state || state.scope !== scope) { state = { scope, at: 0 }; galleries.set(root, state); root.replaceChildren(); root.hidden = true; }
  if (state.busy || Date.now() - state.at < 3000) return; state.busy = true; state.at = Date.now();
  try {
    const { images } = await api('/images?scopeId=' + encodeURIComponent(scope));
    if (galleries.get(root) !== state || !root.isConnected) return;
    const version = JSON.stringify(images); if (state.version === version) return; state.version = version;
    const previous = state.sources || new Set();
    if (!root.dataset.manualToggle && images.some(image => !previous.has(image.source))) root.open = true;
    state.sources = new Set(images.map(image => image.source));
    const summary = document.createElement('summary'); summary.textContent = ui('Ảnh trong phiên (') + images.length + ')';
    if (root.id === 'terminal-image-gallery') { summary.title = ui('Mở hoặc thu gọn ảnh trong phiên'); summary.setAttribute('aria-label', summary.textContent + ui(' · Mở hoặc thu gọn')); }
    const list = document.createElement('div'); list.className = 'image-gallery-list'; root.replaceChildren(summary, list); root.hidden = !images.length && !root.dataset.keepEmpty;
    if (!images.length && root.dataset.keepEmpty) { const note = document.createElement('p'); note.className = 'image-gallery-empty'; note.textContent = ui('Chưa có ảnh trong phiên.'); list.append(note); }
    await Promise.all(images.map(image => readPreview(api, scope, image.source, image.version).then(result => { if (list.isConnected) list.append(thumbnail(result.dataUrl, image.name, scope, ({ input: ui('Ảnh bạn gửi'), generated: ui('Ảnh AI tạo') })[image.kind] || ui('Ảnh trong thư mục'))); }).catch(() => { if (list.isConnected) { const note = document.createElement('span'); note.className = 'image-error'; note.textContent = ui('Không tải được ảnh: ') + image.name; list.append(note); } })));
  } catch (error) {
    if (galleries.get(root) === state && root.isConnected) {
      const summary = document.createElement('summary'); summary.textContent = ui('Ảnh trong phiên');
      const note = document.createElement('p'); note.className = 'image-error'; note.textContent = error.message || ui('Không tải được ảnh.');
      root.replaceChildren(summary, note); root.hidden = false;
    }
  } finally { state.busy = false; }
}
