import { ui } from '../../app/i18n.js';

export const maxAccountResourcePaths = 32;

// The named form field encodes the list as JSON to preserve spaces/newlines in
// actual selected directory names. Read legacy newline-separated drafts too.
export function accountResourcePaths(value) {
  if (typeof value === 'string') {
    try { const parsed = JSON.parse(value); if (Array.isArray(parsed)) value = parsed; }
    catch {}
    if (typeof value === 'string') value = value.split('\n').map(path => path.trim());
  }
  return [...new Set((Array.isArray(value) ? value : []).filter(path => typeof path === 'string' && path.trim().length))];
}

export function addAccountResourcePath(paths, path) {
  const current = accountResourcePaths(paths);
  if (typeof path !== 'string' || !path.trim() || current.includes(path)) return current;
  if (current.length >= maxAccountResourcePaths) throw new Error(ui('Chọn tối đa 32 thư mục rules/skills.'));
  return [...current, path];
}

export function renderAccountResourceRows(paths, esc) {
  return paths.length ? paths.map((path, index) => ui`<div class="account-resource-row"><code title="${esc(path)}">${esc(path)}</code><button type="button" class="secondary" data-remove-account-resource="${index}" aria-label="Bỏ thư mục ${esc(path)}">Bỏ</button></div>`).join('')
    : ui('<p class="directory-help">Chưa chọn thư mục rules/skills.</p>');
}

export function bindAccountResourceRows({ value, list, add, esc }) {
  let paths = accountResourcePaths(value.value);
  function render() {
    value.value = JSON.stringify(paths);
    list.innerHTML = renderAccountResourceRows(paths, esc);
    list.querySelectorAll('[data-remove-account-resource]').forEach(button => {
      button.onclick = () => {
        const index = Number(button.dataset.removeAccountResource);
        paths = paths.filter((_, i) => i !== index);
        render();
        const buttons = list.querySelectorAll('[data-remove-account-resource]');
        (buttons[index] || buttons[index - 1] || add)?.focus({ preventScroll: true });
        value.dispatchEvent(new Event('input', { bubbles: true }));
      };
    });
  }
  render();
  return {
    select(path) {
      paths = addAccountResourcePath(paths, path);
      render();
      value.dispatchEvent(new Event('input', { bubbles: true }));
    },
  };
}
