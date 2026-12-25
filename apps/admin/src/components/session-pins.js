import { ui } from '../app/i18n.js';
import { openRowActions, rowActionsTrigger, rowActionIcon } from './session-row-actions.js';

const fallback = new Map();

export function createSessionPins(serverId, kind, storage) {
  const key = 'harbor:pins:' + JSON.stringify([serverId, kind]);
  function read() {
    if (fallback.has(key)) return fallback.get(key);
    try {
      const items = JSON.parse((storage ?? globalThis.localStorage)?.getItem(key) || '[]');
      return new Set(Array.isArray(items) ? items.filter(item => typeof item === 'string') : []);
    } catch { return new Set(); }
  }
  const itemKey = (type, id) => JSON.stringify([type, id]);
  const has = (type, id) => read().has(itemKey(type, id));
  function toggle(type, id) {
    const pins = read(), item = itemKey(type, id);
    if (!pins.delete(item)) pins.add(item);
    try {
      const target = storage ?? globalThis.localStorage;
      if (!target) throw new Error('Storage unavailable');
      if (pins.size) target.setItem(key, JSON.stringify([...pins]));
      else target.removeItem(key);
      fallback.delete(key);
    } catch { fallback.set(key, pins); }
  }
  function order(items, type, idOf) {
    const pins = read(), pinned = [], rest = [];
    for (const item of items) (pins.has(itemKey(type, idOf(item))) ? pinned : rest).push(item);
    return pinned.concat(rest);
  }
  function marker(type, id) {
    if (!has(type, id)) return '';
    const label = ui(type === 'folder' ? 'Thư mục đã ghim' : 'Phiên đã ghim');
    return '<span class="session-pin-mark" role="img" aria-label="' + label + '" title="' + label + '">' + rowActionIcon('pin', 13) + '</span>';
  }
  function action(type, id, redraw) {
    const pinned = has(type, id);
    return {
      id: pinned ? 'unpin' : 'pin',
      label: type === 'folder'
        ? (pinned ? 'Bỏ ghim thư mục' : 'Ghim thư mục')
        : (pinned ? 'Bỏ ghim' : 'Ghim'),
      restoreFocus: true,
      run() { toggle(type, id); redraw(); },
    };
  }
  function folderSummary(path, label, esc, anchorId = path) {
    return {
      marker: marker('folder', path),
      actions: rowActionsTrigger('folder:' + kind + ':' + anchorId, label, 'data-folder-pin="' + esc(path) + '"', esc, 'Thao tác thư mục'),
    };
  }
  function bindFolders(root, redraw, toast) {
    for (const button of root.querySelectorAll('[data-folder-pin]')) {
      button.onclick = event => {
        event.preventDefault();
        event.stopPropagation();
        openRowActions(button, [action('folder', button.dataset.folderPin, redraw)], toast);
      };
    }
  }
  return { has, toggle, order, marker, action, folderSummary, bindFolders };
}
