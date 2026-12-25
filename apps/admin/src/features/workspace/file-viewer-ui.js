import { locale, ui } from '../../app/i18n.js';

export function viewerElement(tag, className, value) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (value !== undefined) node.textContent = value;
  return node;
}

const icons = {
  download: '<path d="M12 3v11m-4-4 4 4 4-4M5 15v5h14v-5"/>',
  reply: '<path d="m10 7-5 5 5 5m-5-5h8a5 5 0 0 1 5 5v2"/>',
  external: '<path d="M13 5h6v6m0-6-8 8m-2-7H5v13h13v-4"/>',
  close: '<path d="m6 6 12 12M18 6 6 18"/>',
};

export function viewerAction(action, label, href) {
  const node = viewerElement(href ? 'a' : 'button', 'session-media-icon session-file-action');
  node.dataset.viewerAction = action;
  if (href) {
    node.href = href; node.target = '_blank'; node.rel = 'noopener noreferrer';
  } else node.type = 'button';
  const text = ui(label);
  node.setAttribute('aria-label', text);
  const icon = viewerElement('span', 'session-media-glyph');
  icon.setAttribute('aria-hidden', 'true');
  icon.innerHTML = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round">' + icons[action] + '</svg>';
  const tooltip = viewerElement('span', 'session-file-tooltip', text);
  tooltip.setAttribute('aria-hidden', 'true');
  node.append(icon, tooltip);
  return node;
}

export function formatViewerSize(size) {
  if (!Number.isFinite(size) || size < 0) return '';
  const [value, unit] = size < 1024 ? [size, 'B']
    : size < 1024 ** 2 ? [size / 1024, 'KB'] : [size / 1024 ** 2, 'MB'];
  return new Intl.NumberFormat(locale(), { maximumFractionDigits: unit === 'B' ? 0 : 1 }).format(value) + ' ' + unit;
}
function formatLabel({ name, mime }) {
  const suffix = (name || '').match(/\.([a-z0-9]{1,8})$/i)?.[1];
  const type = suffix || mime?.split('/')[1]?.split(/[+;]/)[0];
  return type ? type.toUpperCase() : ui('Tệp');
}

export function createFileViewerFrame(file, provenance) {
  const name = file.name || ui('Ảnh trong phiên');
  const format = formatLabel(file);
  const box = viewerElement('div', 'session-media-enlarged');
  const header = viewerElement('header', 'session-media-preview-heading');
  const titleGroup = viewerElement('div', 'session-media-title');
  const symbol = viewerElement('span', 'session-file-format-mark');
  symbol.setAttribute('aria-hidden', 'true');
  symbol.innerHTML = '<svg width="38" height="42" viewBox="0 0 32 36" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M8 3h10l8 8v18a4 4 0 0 1-4 4H8a4 4 0 0 1-4-4V7a4 4 0 0 1 4-4Z"/><path d="M18 3v8h8"/></svg>';
  symbol.append(viewerElement('span', '', format.length <= 5 ? format : ''));
  const text = viewerElement('div', 'session-file-heading-text');
  const title = viewerElement('strong', 'session-file-name', name);
  title.title = name;
  const size = formatViewerSize(file.size);
  const meta = viewerElement('div', 'session-file-meta');
  meta.append(viewerElement('span', '', size ? format + ' · ' + size : format));
  if (provenance) meta.append(provenance);
  text.append(title, meta); titleGroup.append(symbol, text);
  const actions = viewerElement('div', 'session-media-preview-actions');
  const body = viewerElement('div', 'session-file-body'); body.dataset.mediaTab = file.tab || 'other';
  header.append(titleGroup, actions); box.append(header, body);
  return { box, header, actions, body };
}
