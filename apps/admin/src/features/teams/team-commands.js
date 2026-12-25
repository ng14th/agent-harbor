import { ui } from '../../app/i18n.js';

const bindings = new WeakMap();

export function bindTeamCommands(textarea) {
  if (bindings.has(textarea)) {
    const binding = bindings.get(textarea); binding.update(); return binding;
  }
  const menu = textarea.ownerDocument.createElement('section');
  menu.className = 'team-command-menu'; menu.id = textarea.id + '-commands'; menu.hidden = true;
  menu.setAttribute('role', 'listbox'); menu.setAttribute('aria-label', ui('Lệnh của team'));
  menu.innerHTML = ui`<button type="button" role="option" aria-selected="true" tabindex="-1" id="${menu.id}-status"><code>/status</code><span>Xem tiến độ hiện tại, không thêm vào hàng đợi</span><kbd>Tab ↵</kbd></button>`;
  textarea.form.prepend(menu);
  textarea.setAttribute('aria-controls', menu.id); textarea.setAttribute('aria-autocomplete', 'list');
  let dismissedValue = null;
  function hide() {
    menu.hidden = true; textarea.setAttribute('aria-expanded', 'false'); textarea.removeAttribute('aria-activedescendant');
  }
  function update() {
    const value = textarea.value.toLowerCase();
    if (dismissedValue !== textarea.value) dismissedValue = null;
    if (textarea.ownerDocument.activeElement !== textarea || !/^\/[a-z]*$/.test(value) || !'/status'.startsWith(value) || value === '/status' || dismissedValue !== null) { hide(); return; }
    menu.hidden = false; textarea.setAttribute('aria-expanded', 'true'); textarea.setAttribute('aria-activedescendant', menu.id + '-status');
  }
  function select() {
    textarea.value = '/status'; hide(); textarea.focus({ preventScroll: true });
    textarea.setSelectionRange(textarea.value.length, textarea.value.length);
    textarea.dispatchEvent(new Event('input', { bubbles: true }));
  }
  const binding = { update, keydown(event) {
    if (event.isComposing || menu.hidden) return false;
    if (event.key === 'Escape') { dismissedValue = textarea.value; hide(); }
    else if (['ArrowUp', 'ArrowDown'].includes(event.key)) { /* The only matching command is already selected. */ }
    else if (event.key === 'Tab' || event.key === 'Enter' && !event.shiftKey) select();
    else return false;
    event.preventDefault(); event.stopPropagation(); return true;
  } };
  function execute(event) {
    if (menu.hidden) return; // A synthetic click can follow a touch pointer activation.
    event.preventDefault();
    select();
    textarea.form.requestSubmit();
  }
  const option = menu.querySelector('button');
  // Keep focus in the composer: blur would hide the option before activation.
  menu.onpointerdown = event => event.preventDefault();
  // Touch browsers may not dispatch click after preventing pointerdown.
  option.onpointerup = event => {
    if (event.isPrimary !== false && event.pointerType === 'touch') execute(event);
  };
  option.onclick = execute;
  textarea.onfocus = update; textarea.onblur = hide;
  bindings.set(textarea, binding); update(); return binding;
}
