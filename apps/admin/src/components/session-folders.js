import { ui } from '../app/i18n.js';

export function sessionFolderName(path) {
  const separator = /^(?:[a-z]:[\\/]|\\\\)/i.test(path) ? /[\\/]/ : '/';
  return path.split(separator).filter(Boolean).at(-1) || path || ui('Chưa xác định');
}

export function renderSessionFolderSummary(path, { esc, icon, marker = '', actions = '' }) {
  const name = sessionFolderName(path);
  return `<summary${path ? ` title="${esc(path)}"` : ''}>${icon('folder', 16)}<span class="session-folder-label"><strong>${esc(name)}</strong>${path ? `<em>${esc(path)}</em>` : ''}</span>${marker}${actions}</summary>`;
}
