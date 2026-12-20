import { ui } from '../../app/i18n.js';

export function renderReviewFileTree(root, files, selectedPath, select) {
  const collapsed = new Set([...root.querySelectorAll('details')].filter(node => !node.open).map(node => node.dataset.folder));
  const focused = root.contains?.(root.ownerDocument?.activeElement), scrollTop = root.scrollTop || 0;
  const tree = new Map(); let selectedButton;
  for (const file of files) {
    let folder = tree;
    const parts = file.path.split('/');
    for (const name of parts.slice(0, -1)) {
      const key = 'folder:' + name;
      if (!folder.has(key)) folder.set(key, { name, children: new Map() });
      folder = folder.get(key).children;
    }
    folder.set('file:' + parts.at(-1), { name: parts.at(-1), file });
  }
  function render(entries, prefix = '') {
    const list = document.createElement('ul');
    for (const node of [...entries.values()].sort((a, b) => Number(Boolean(b.children)) - Number(Boolean(a.children)) || a.name.localeCompare(b.name))) {
      const { name } = node;
      const item = document.createElement('li'), path = prefix + name;
      if (node.children) {
        const folder = document.createElement('details'), title = document.createElement('summary');
        folder.dataset.folder = path; folder.open = !collapsed.has(path); title.textContent = name;
        folder.append(title, render(node.children, path + '/')); item.append(folder);
      } else {
        const { file } = node, button = document.createElement('button'), label = document.createElement('span'), status = document.createElement('span'), counts = document.createElement('small');
        button.type = 'button'; button.className = 'review-file' + (file.path === selectedPath ? ' selected' : ''); button.dataset.filePath = file.path;
        button.setAttribute('aria-pressed', String(file.path === selectedPath)); button.title = file.oldPath ? file.oldPath + ' → ' + file.path : file.path;
        label.textContent = name; status.textContent = file.status; status.className = 'review-file-status status-' + file.status;
        counts.textContent = file.binary ? ui('Nhị phân') : `+${file.additions || 0} −${file.deletions || 0}`;
        button.append(label, status, counts); button.onclick = () => select(file.path); item.append(button);
        if (file.path === selectedPath) selectedButton = button;
      }
      list.append(item);
    }
    return list;
  }
  root.replaceChildren(render(tree)); root.scrollTop = scrollTop;
  if (focused) selectedButton?.focus({ preventScroll: true });
}
