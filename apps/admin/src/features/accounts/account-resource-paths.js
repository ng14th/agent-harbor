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

// Use a tail preview only if the real path does not fit the available width.
// The stored value is never shortened; both operating-system path styles work.
export function compactResourcePath(path, fits) {
  if (!path || fits(path)) return path;
  const tailMatch = path.match(/[\\/][^\\/]+[\\/]*$/u);
  const tail = tailMatch?.[0] || path;
  if (fits('…' + tail)) return '…' + tail;
  const points = Array.from(tail);
  let low = 0, high = points.length;
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    if (fits('…' + points.slice(points.length-mid).join(''))) low = mid;
    else high = mid - 1;
  }
  return '…' + points.slice(points.length-low).join('');
}

function fitText(element, path) {
  const width = element.clientWidth;
  if (!width) return path;
  const view = element.ownerDocument.defaultView, style = view.getComputedStyle(element);
  const ctx = element.ownerDocument.createElement('canvas').getContext('2d');
  if (!ctx) return path;
  ctx.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
  return compactResourcePath(path, text => ctx.measureText(text).width <= width - 2);
}

export function bindAccountResourcePathPreview(input, preview) {
  const update = () => {
    input.title = input.value;
    preview.textContent = fitText(preview, input.value);
  };
  const observer = new ResizeObserver(update);
  observer.observe(preview);
  input.addEventListener('input', update);
  input.addEventListener('blur', update);
  input.closest('dialog')?.addEventListener('close', () => observer.disconnect(), { once:true });
  update();
}

export function renderAccountResourceRows(paths, esc) {
  return paths.length ? paths.map((path, index) => ui`<div class="account-resource-row"><code title="${esc(path)}" tabindex="0" aria-label="${esc(path)}">${esc(path)}</code><button type="button" class="secondary" data-remove-account-resource="${index}" aria-label="Bỏ thư mục ${esc(path)}">Bỏ</button></div>`).join('')
    : ui('<div class="account-resource-row account-resource-empty" aria-label="Chưa chọn thư mục rules/skills."></div>');
}

export function bindAccountResourceRows({ value, list, add, esc }) {
  let paths = accountResourcePaths(value.value);
  const observer = new ResizeObserver(entries => entries.forEach(({target}) => { if (target.ownerDocument.activeElement !== target) target.textContent = fitText(target, target.title); }));
  list.closest('dialog')?.addEventListener('close',()=>observer.disconnect(),{once:true});
  function render() {
    value.value = JSON.stringify(paths);
    observer.disconnect();
    list.innerHTML = renderAccountResourceRows(paths, esc);
    list.querySelectorAll('code').forEach(code => {
      code.textContent = fitText(code, code.title);
      code.addEventListener('focus',()=>{code.textContent=code.title;});
      code.addEventListener('blur',()=>{code.textContent=fitText(code,code.title);});
      observer.observe(code);
    });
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
