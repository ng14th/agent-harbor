import { clientId } from '../../app/client-id.js';
import { ui } from '../../app/i18n.js';
import { pasteComposerText } from '../../components/composer-paste.js';
import { attachmentPrompt } from '../../../../../common/attachment-prompt.js';
import { createFileViewerFrame, viewerAction, viewerElement } from './file-viewer-ui.js';
import { mountSessionMedia, draftFileThumbnail } from './session-media.js';
import { bindMediaHistory } from './media-history.js';
import { enableDialogLightDismiss } from '../../../../../common/dialog-light-dismiss.js';
import { pickClientAttachments, pickHostAttachments, stageAttachment } from './attachment-picker.js';
import { attachmentBytes, attachmentCount } from '../../../../../common/attachment-limits.js';
const previews = new Map();
const scopeGenerations = new Map();
let previewGeneration = 0;
let viewer;
const imageTypes = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'];
const imageLimit = 12 * 1024 * 1024;
const mediaExtensions = /\.(?:avif|bmp|heic|heif|ico|jpe?g|jfif|gif|png|svg|tiff?|webp|3g2|3gp|avi|m4v|mkv|mov|mp4|mpeg|mpg|ogv|webm|wmv)$/i;
const attachmentIcons = {
  media: '<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8" cy="8" r="1.5"/><path d="m3 17 5-5 4 4 3-3 6 6"/>',
  device: '<path d="M3 7a2 2 0 0 1 2-2h5l2 2h7a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
  host: '<rect x="3" y="4" width="18" height="7" rx="2"/><rect x="3" y="13" width="18" height="7" rx="2"/><path d="M7 7.5h.01M7 16.5h.01"/>',
};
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
  enableDialogLightDismiss(modal);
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
async function imageData(file, signal) {
  const type = imageMime(file);
  if (!imageTypes.includes(type) || file.size > imageLimit) throw new Error(ui('Chọn ảnh PNG, JPEG, WebP hoặc GIF tối đa 12 MB.'));
  const reader = new FileReader();
  let abortRead;
  const raw = await new Promise((resolve, reject) => {
    abortRead = () => { reader.abort?.(); reject(signal.reason); };
    signal.addEventListener('abort', abortRead, { once: true });
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error(ui('Không đọc được ảnh.')));
    reader.readAsDataURL(file);
  }).finally(() => signal.removeEventListener('abort', abortRead));
  signal.throwIfAborted();
  const dataUrl = raw.replace(/^data:[^;]*;base64,/, `data:${type};base64,`);
  if (file.size <= 1024 * 1024) return dataUrl;
  const image = new Image(); await new Promise((resolve, reject) => { image.onload = resolve; image.onerror = () => reject(new Error(ui('Ảnh không hợp lệ.'))); image.src = dataUrl; });
  signal.throwIfAborted();
  if (image.width * image.height > 40000000) throw new Error(ui('Ảnh quá lớn, hãy giảm kích thước trước khi gửi.'));
  const canvas = document.createElement('canvas'); let size = 1600;
  while (size >= 400) {
    const scale = Math.min(1, size / Math.max(image.width, image.height)); canvas.width = Math.max(1, Math.round(image.width * scale)); canvas.height = Math.max(1, Math.round(image.height * scale));
    const context = canvas.getContext('2d'); context.fillStyle = '#fff'; context.fillRect(0, 0, canvas.width, canvas.height); context.drawImage(image, 0, 0, canvas.width, canvas.height);
    const value = canvas.toDataURL('image/jpeg', .88); if (value.startsWith('data:image/jpeg;base64,') && value.length < 1398000) return value; size *= .8;
  }
  throw new Error(ui('Không tối ưu được ảnh xuống 1 MB.'));
}
export function createImageInput(api, getScope, onChange = () => {}, { getSavedItems = () => [], onRemoveSaved, onOpenSaved } = {}) {
  const drafts = new Map(), processing = new Map(), versions = new Map(), sending = new Set(), notices = new Map();
  let mounted, disposed = false, unbindMenu, draftViewer;
  const version = scope => versions.get(scope) || 0;
  const ended = event => {
    const scope = event.detail;
    if (draftViewer?.scope === scope) closeDraftViewer();
    versions.set(scope, version(scope) + 1);
    for (const item of drafts.get(scope) || []) discard(scope, item, true);
    drafts.delete(scope); notices.delete(scope); render();
  };
  globalThis.addEventListener?.('harbor-image-scope-ended', ended);
  const items = () => drafts.get(getScope()) || [];
  const remaining = () => Math.max(0, attachmentCount - getSavedItems().length - items().length);
  const uploadLabel = item => item.progress == null ? ui('Đang tải lên…') : ui`Đang tải lên… ${item.progress}%`;
  function closeDraftViewer() {
    const current = draftViewer;
    if (!current) return;
    draftViewer = null;
    current.dialog.close(); current.dialog.remove();
  }
  function showDraftFile(scope, item, trigger) {
    if (disposed || item.loading || item.error || (!item.staged && !item.uploaded)) return;
    closeDraftViewer();
    const dialog = viewerElement('dialog', 'session-media-preview session-media-direct');
    const entry = { dialog, scope, item }; draftViewer = entry;
    const source = item.uploaded?.source || (item.folder ? 'harbor-folder:' : 'harbor-file:') + item.staged;
    const mediaEndpoint = item.uploaded ? undefined : '/attachments/stage/' + encodeURIComponent(item.staged) + '/media';
    document.body.append(dialog); dialog.showModal();
    mountSessionMedia({
      api, session: { id: scope, name: item.name }, dialog, content: dialog,
      current: () => draftViewer === entry && dialog.isConnected,
      close: closeDraftViewer, initialSource: source, trigger,
      mediaEndpoint, streamLocal: api.binaryMedia?.() === true,
    });
    dialog.addEventListener('close', () => { if (draftViewer === entry) draftViewer = null; dialog.remove(); }, { once: true });
  }
  function discard(scope, item, quiet = false) {
    if (draftViewer?.item === item) closeDraftViewer();
    item.controller?.abort();
    if (!item.uploadId || !item.started || item.uploaded) return;
    const path = '/attachments/stage/' + item.uploadId;
    void api(path, { method: 'DELETE' }).catch(error => {
      if (disposed || quiet) return;
      notices.set(scope, ui('Không xóa được đính kèm tạm.') + ' ' + error.message);
      render();
    });
  }
  function render() {
    if (!mounted?.root.isConnected) return;
    const { root, list, buttons, status, menu, progress } = mounted, scope = getScope();
    for (const button of buttons) button.disabled = !scope || sending.has(scope);
    if (menu && !scope) menu.open = false;
    status.textContent = items().find(item => item.error)?.error || notices.get(scope) || '';
    progress.clear();
    list.replaceChildren();
    const saved = getSavedItems();
    for (const item of [...saved, ...items()]) {
      const persisted = saved.includes(item);
      const card = document.createElement('span'); card.className = 'image-draft';
      if (persisted) card.dataset.savedAttachment = '';
      card.dataset.uploadState = item.loading ? 'loading' : item.error ? 'failed' : 'ready';
      if (item.dataUrl) {
        const image = thumbnail(item.dataUrl, item.name, scope, ui('Ảnh bạn chọn · Chưa gửi'));
        image.disabled = Boolean(item.loading || item.error);
        card.append(image);
      } else {
        const label = document.createElement('button'); label.type = 'button'; label.className = 'attachment-file attachment-file-card';
        label.title = item.name; label.setAttribute('aria-label', ui('Xem trước') + ': ' + item.name);
        label.disabled = item.loading || Boolean(item.error);
        const name = document.createElement('span'); name.className = 'attachment-file-name'; name.textContent = item.name;
        label.append(draftFileThumbnail(item), name);
        label.onclick = () => persisted ? onOpenSaved?.(item, label) : showDraftFile(scope, item, label);
        card.append(label);
      }
      if (item.loading) {
        const indicator = document.createElement('span'); indicator.className = 'attachment-upload';
        indicator.setAttribute('role', 'progressbar');
        indicator.setAttribute('aria-label', ui('Đang tải lên…') + ' ' + item.name);
        if (item.progress != null) indicator.setAttribute('aria-valuenow', item.progress);
        const label = document.createElement('span'); label.textContent = uploadLabel(item);
        indicator.append(label); card.append(indicator); progress.set(item, { indicator, label });
      } else if (item.error) {
        const retry = document.createElement('button'); retry.type = 'button'; retry.className = 'attachment-retry';
        retry.disabled = sending.has(scope); retry.title = item.error;
        retry.setAttribute('aria-label', ui('Thử lại tải lên') + ': ' + item.name);
        retry.innerHTML = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7"/></svg>';
        const label = document.createElement('span'); label.textContent = ui('Thử lại');
        retry.append(label);
        retry.onclick = () => retryUpload(scope, item);
        card.append(retry);
      } else {
        const ready = document.createElement('span'); ready.className = 'attachment-ready';
        ready.title = ui(persisted ? 'Đã lưu' : 'Đã tải lên'); ready.setAttribute('aria-label', ready.title + ': ' + item.name); ready.setAttribute('role', 'img');
        ready.innerHTML = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m5 12 4 4 10-10"/></svg>';
        card.append(ready);
      }
      const remove = document.createElement('button'); remove.type = 'button'; remove.className = 'image-remove'; remove.textContent = ui('×'); remove.setAttribute('aria-label', ui('Bỏ đính kèm ') + item.name);
      remove.disabled = sending.has(scope);
      remove.onclick = () => {
        if (sending.has(scope)) return;
        if (persisted) onRemoveSaved?.(item);
        else {
          drafts.set(scope, (drafts.get(scope) || []).filter(image => image !== item));
          discard(scope, item);
        }
        if (remaining() && notices.get(scope) === ui('Mỗi lượt hỗ trợ tối đa 10 đính kèm.')) notices.delete(scope);
        render();
      };
      card.append(remove); list.append(card);
    }
    root.hidden = !scope;
    onChange();
  }
  function queueUpload(scope, item) {
    const controller = item.controller;
    const task = (processing.get(scope) || Promise.resolve()).then(async () => {
      const { signal } = controller;
      try {
        signal.throwIfAborted();
        // An already prepared picture can be uploaded again without decoding it.
        if (item.prepareItem && !item.dataUrl) {
          const media = await item.prepareItem(item);
          signal.throwIfAborted();
          Object.assign(item, media);
        }
        item.started = true;
        render();
        await stageAttachment(api, item, item.uploadId, signal, value => {
          item.progress = value;
          const view = mounted?.progress.get(item);
          if (view) {
            view.label.textContent = uploadLabel(item);
            view.indicator.setAttribute('aria-valuenow', value);
          }
        });
        signal.throwIfAborted();
        item.staged = item.uploadId;
      } catch (error) {
        if (!signal.aborted) {
          item.error = item.name + ' · ' + error.message; discard(scope, item, true);
        }
      } finally {
        item.loading = false;
        delete item.controller;
        // Keep the original Blob (or already-prepared data URL) only after failure
        // so explicit retry can restart a fresh upload. Never retry a cancelled draft.
        if (!item.error) {
          delete item.blob; delete item.prepareItem;
        }
        if (processing.get(scope) === task) processing.delete(scope);
        render();
      }
    });
    processing.set(scope, task);
  }
  function retryUpload(scope, item) {
    if (disposed || !item.error || item.loading || sending.has(scope) || !(drafts.get(scope) || []).includes(item)) return;
    // The server marks discarded uploads as cancelled. A new UUID prevents a
    // failed draft or cleanup request from interfering with the retried transfer.
    const uploadId = clientId();
    Object.assign(item, { uploadId, source: 'draft:' + uploadId, loading: true, controller: new AbortController() });
    delete item.error; delete item.staged; delete item.started; delete item.progress;
    notices.delete(scope);
    render(); queueUpload(scope, item);
  }
  function addDrafts(scope, additions, prepareItem, notice) {
    if (!scope || disposed || sending.has(scope)) return;
    const previous = drafts.get(scope) || [];
    const accepted = additions.slice(0, Math.max(0, attachmentCount - getSavedItems().length - previous.length)).map(item => {
      const uploadId = clientId();
      return { ...item, prepareItem, source: 'draft:' + uploadId, uploadId, loading: true, controller: new AbortController() };
    });
    if (accepted.length < additions.length) notices.set(scope, ui('Mỗi lượt hỗ trợ tối đa 10 đính kèm.'));
    else if (notice) notices.set(scope, notice);
    else notices.delete(scope);
    drafts.set(scope, previous.concat(accepted)); render();
    for (const item of accepted) queueUpload(scope, item);
  }
  function upload(files, mode = 'image', scope = getScope()) {
    if (!files.length) return;
    const additions = [];
    let notice;
    for (const blob of files) {
      const name = blob.name || ui('Đính kèm');
      const mime = imageMime(blob);
      if (mode === 'media' && !(mime ? /^(?:image|video)\//.test(mime) : mediaExtensions.test(name))) {
        notice = ui('Chỉ chọn tệp ảnh hoặc video.');
        continue;
      }
      const file = mode === 'file' || mode === 'media' && (!imageTypes.includes(mime) || blob.size > imageLimit);
      if (file && blob.size > attachmentBytes) {
        notice = ui('Tệp phương tiện tối đa 64 MiB.');
        continue;
      }
      additions.push({ name, blob, file });
    }
    addDrafts(scope, additions, async ({ name, blob, file, controller }) => {
      if (file) return {};
      const dataUrl = await imageData(blob, controller.signal);
      const type = dataUrl.slice(5, dataUrl.indexOf(';'));
      return { dataUrl, blob: undefined, ...(imageMime({ name }) !== type && { storageName: name.replace(/\.[^.]+$/, '') + '.' + type.split('/')[1] }) };
    }, notice);
  }
  function paste(event) {
    if (!getScope() || disposed || sending.has(getScope()) || event.defaultPrevented) return false;
    const text = event.clipboardData?.getData?.('text/plain') || '';
    if (text && !/^(?:https?:\/\/|file:\/\/|[a-z]:[\\/]|\\\\|\/)/i.test(text.trim())) return false;
    const isImage = file => file && imageMime(file).startsWith('image/');
    const files = [...(event.clipboardData?.items || [])].filter(item => item.kind === 'file').map(item => item.getAsFile()).filter(isImage);
    if (!files.length) files.push(...[...(event.clipboardData?.files || [])].filter(isImage));
    if (!files.length) return false;
    event.preventDefault(); upload(files); return true;
  }
  function stagedIds(items) {
    const failed = items.find(item => item.error);
    if (failed) throw new Error(failed.error);
    const ids = items.filter(item => !item.uploaded).map(item => item.staged);
    if (ids.some(id => !id)) throw new Error(ui('Đợi đính kèm xử lý xong trước khi gửi.'));
    return ids;
  }
  async function prepare(scope, items) {
    const generation = version(scope), ids = stagedIds(items);
    const pending = items.filter(item => !item.uploaded);
    if (pending.length) {
      const result = await api('/attachments/commit', { method: 'POST', body: JSON.stringify({ scopeId: scope, ids }) });
      if (disposed || generation !== version(scope)) throw new Error(ui('Phiên đã kết thúc.'));
      pending.forEach((item, index) => { item.uploaded = result.items[index]; });
    }
    return items.map(item => item.uploaded);
  }
  return {
    captureState() { return [...drafts]; },
    restoreState(state) { for (const [scope, values] of state || []) drafts.set(scope, values); render(); },
    paste,
    dispose({ preserveDrafts = false } = {}) {
      disposed = true; closeDraftViewer(); unbindMenu?.();
      if (!preserveDrafts) for (const [scope, values] of drafts) for (const item of values) discard(scope, item, true);
      drafts.clear(); processing.clear(); versions.clear(); sending.clear(); notices.clear(); mounted = null;
      globalThis.removeEventListener?.('harbor-image-scope-ended', ended);
    },
    prepare,
    stage: stagedIds,
    setSending(scope, value) { if (value) sending.add(scope); else sending.delete(scope); render(); },
    get hasImages() { return items().length > 0; },
    get busy() { return sending.size > 0 || [...drafts.values()].some(values => values.some(item => item.loading)); },
    get blocked() { return items().some(item => item.loading || item.error); },
    snapshot() { return [...items()]; },
    async restoreAttachments(scope, attachments = []) {
      if (drafts.get(scope)?.some(item => item.loading)) throw new Error(ui('Đợi đính kèm xử lý xong trước khi gửi.'));
      const generation = version(scope), restored = [];
      for (const item of attachments) {
        const folder = item.source.startsWith('harbor-folder:');
        const file = folder || item.source.startsWith('harbor-file:');
        const image = file ? null : await api('/images/read?scopeId=' + encodeURIComponent(scope) + '&source=' + encodeURIComponent(item.source));
        if (disposed || generation !== version(scope)) throw new Error(ui('Phiên đã kết thúc.'));
        restored.push({ source: item.source, name: item.name, uploaded: item, ...(file ? { file: true, folder } : { dataUrl: image.dataUrl }) });
      }
      drafts.set(scope, restored); render();
    },
    prompt(text, images = items()) {
      return attachmentPrompt(text, images, ui);
    },
    clear(scope, sent) { drafts.set(scope, (drafts.get(scope) || []).filter(image => !sent.some(item => item.source === image.source))); notices.delete(scope); render(); },
    render,
    bind(input, root, { attachmentMenu = false, draftsFirst = false } = {}) {
      unbindMenu?.();
      root.replaceChildren();
      const toolbar = document.createElement('div'); toolbar.className = 'image-toolbar';
      const status = document.createElement('span'), list = document.createElement('div'); list.className = 'image-drafts';
      status.className = 'image-input-status'; status.setAttribute('role', 'status');
      list.setAttribute('data-no-session-swipe', '');
      const image = document.createElement('input'); image.type = 'file'; image.multiple = true; image.hidden = true;
      image.accept = 'image/*,video/*';
      const file = document.createElement('input'); file.type = 'file'; file.multiple = true; file.hidden = true;
      const directory = document.createElement('input'); directory.type = 'file'; directory.setAttribute('webkitdirectory', ''); directory.multiple = true; directory.hidden = true;
      let menu, imageScope, fileScope, folderScope, imageVersion, fileVersion, folderVersion;
      const action = (label, symbol, handler) => {
        const button = document.createElement('button'); button.type = 'button'; button.className = attachmentMenu ? '' : 'secondary';
        button.textContent = ui(label);
        const glyph = document.createElement('span');
        glyph.setAttribute('aria-hidden', 'true');
        glyph.innerHTML = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round">' + attachmentIcons[symbol] + '</svg>';
        button.prepend(glyph);
        button.onclick = () => { if (menu) menu.open = false; return handler(); };
        return button;
      };
      const chooseHost = () => {
        const scope = getScope(), generation = version(scope), limit = remaining();
        if (!limit) { status.textContent = ui('Mỗi lượt hỗ trợ tối đa 10 đính kèm.'); return; }
        pickHostAttachments(api, { limit, onPick: selected => {
          if (!disposed && version(scope) === generation) addDrafts(scope, selected);
        } });
      };
      const imageButton = action('Ảnh và video từ thiết bị này', 'media', () => { imageScope = getScope(); imageVersion = version(imageScope); image.click(); });
      image.onchange = () => { if (imageVersion === version(imageScope)) upload([...(image.files || [])], 'media', imageScope); image.value = ''; };
      file.onchange = () => { if (fileVersion === version(fileScope)) upload([...(file.files || [])], 'file', fileScope); file.value = ''; };
      const chooseFolder = async (scope, generation) => {
        folderScope = scope; folderVersion = generation;
        if (typeof window.showDirectoryPicker === 'function') {
          try {
            const handle = await window.showDirectoryPicker();
            if (!disposed && generation === version(scope)) addDrafts(scope, [{ file: true, folder: true, name: handle.name }]);
            return;
          } catch (error) {
            if (error.name === 'AbortError') return;
            status.textContent = error.message; return;
          }
        }
        // Open the device's native folder chooser within the original click gesture.
        directory.click();
      };
      directory.onchange = () => {
        const names = new Set(Array.from(directory.webkitEntries || [], entry => entry.isDirectory ? entry.name : '').filter(Boolean));
        for (const entry of directory.files || []) {
          const [name] = entry.webkitRelativePath.split('/', 1);
          if (name) names.add(name);
        }
        if (!disposed && folderVersion === version(folderScope) && names.size) {
          addDrafts(folderScope, [...names].map(name => ({ file: true, folder: true, name })));
        }
        directory.value = '';
      };
      const buttons = [
        imageButton,
        action('Tệp / thư mục từ thiết bị này', 'device', () => {
          const scope = getScope(), generation = version(scope);
          pickClientAttachments(
            () => { fileScope = scope; fileVersion = generation; file.click(); },
            () => chooseFolder(scope, generation),
          );
        }),
        action('Tệp / thư mục từ máy chủ gốc', 'host', chooseHost),
      ];
      if (attachmentMenu) {
        menu = document.createElement('details'); menu.className = 'attachment-menu';
        const toggle = document.createElement('summary');
        toggle.setAttribute('aria-label', ui('Thêm đính kèm')); toggle.title = ui('Thêm đính kèm');
        toggle.innerHTML = '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>';
        toolbar.className = 'attachment-menu-items';
        menu.append(toggle, toolbar);
        const outside = event => { if (!menu.contains(event.target)) menu.open = false; };
        document.addEventListener('click', outside);
        menu.onkeydown = event => { if (event.key === 'Escape') { event.preventDefault(); menu.open = false; toggle.focus(); } };
        unbindMenu = () => document.removeEventListener('click', outside);
      }
      if (input) input.onpaste = event => { if (input.isConnected !== false && !paste(event)) pasteComposerText(input, event); };
      toolbar.append(...buttons);
      if (!menu) toolbar.append(status);
      if (draftsFirst) root.append(list);
      root.append(menu || toolbar, image, file, directory);
      if (menu) root.append(status);
      if (!draftsFirst) root.append(list);
      mounted = { root, list, buttons, status, menu, progress: new Map() }; render();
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
