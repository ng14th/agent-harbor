import { ui } from '../app/i18n.js';

const paths = {
  activity: '<path d="M3 12h3l3-7 4 14 3-7h5"/>',
  terminal: '<path d="m5 7 5 5-5 5m8 0h6"/>',
  team: '<circle cx="9" cy="8" r="3"/><path d="M3 20v-3a6 6 0 0 1 12 0v3M16 5a3 3 0 0 1 0 6m2 2a5 5 0 0 1 3 5v2"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5m0-8h.01"/>',
  layers: '<path d="m12 3 9 5-9 5-9-5 9-5Zm-9 9 9 5 9-5M3 16l9 5 9-5"/>',
  task: '<rect x="5" y="4" width="14" height="17" rx="2"/><path d="M9 4V2h6v2M9 10h6m-6 4h6m-6 4h4"/>',
  grid: '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
  tag: '<path d="M3 5h8l10 10-6 6L3 9Z"/><circle cx="7.5" cy="7.5" r="1"/>',
  bot: '<rect x="4" y="7" width="16" height="12" rx="3"/><path d="M12 3v4M2 12v3m20-3v3m-13-2h.01m6 0h.01M9 16h6"/>',
  model: '<path d="m12 3 9 5v8l-9 5-9-5V8l9-5Z"/><path d="m3 8 9 5 9-5m-9 5v8"/>',
  effort: '<path d="M10 3a4 4 0 0 0-4 4v1a4 4 0 0 0-2 7 4 4 0 0 0 6 4m4-16a4 4 0 0 1 4 4v1a4 4 0 0 1 2 7 4 4 0 0 1-6 4M12 3v18m-5-9h5m0 4h5"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="m9 3-1 3-3 1-2 4 2 2v3l3 2 1 3h6l1-3 3-2v-3l2-2-2-4-3-1-1-3Z"/>',
  shield: '<path d="M12 3 4 6v6c0 4 3 7 8 9 5-2 8-5 8-9V6l-8-3Z"/><path d="m8 12 3 3 5-6"/>',
  eye: '<path d="M2 12s4-6 10-6 10 6 10 6-4 6-10 6S2 12 2 12Z"/><circle cx="12" cy="12" r="2.5"/>',
  eyeOff: '<path d="m3 3 18 18M10 6h2c6 0 10 6 10 6a16 16 0 0 1-3 3m-4 3h-3c-6 0-10-6-10-6a17 17 0 0 1 3-3"/>',
  lock: '<rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/>',
  folder: '<path d="M3 6a2 2 0 0 1 2-2h5l2 3h7a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"/>',
  user: '<circle cx="12" cy="7" r="4"/><path d="M4 21v-2a8 8 0 0 1 16 0v2"/>',
};
export const sessionConfigIcon = (name, size = 18) => `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths[name] || paths.info}</svg>`;

function decorateSessionForm(form, sections) {
  const terminal = sections.some(section => section.matches('.terminal-create-details,.terminal-edit-details'));
  const heading = form.querySelector('.dialog-heading'), title = heading?.querySelector('h2');
  if (!title) return;
  form.classList.add('session-config-modern', terminal ? 'session-config-terminal' : 'session-config-team');
  const mark = document.createElement('span'); mark.className = 'session-config-heading-icon'; mark.innerHTML = sessionConfigIcon(terminal ? 'terminal' : 'team', 24);
  const copy = document.createElement('div'); copy.className = 'session-config-heading-copy';
  title.before(mark, copy); copy.append(title);
  const description = form.querySelector(':scope>.dialog-description') || document.createElement('p');
  if (!description.textContent) description.textContent = ui(terminal ? 'Thiết lập cấu hình terminal và subagents' : 'Thiết lập phiên team và các thành viên');
  description.className = 'session-config-subtitle'; copy.append(description);
  const submit = form.querySelector('#submit-dialog');
  submit?.insertAdjacentHTML('afterbegin', sessionConfigIcon(terminal ? 'terminal' : 'team', 18));
  // Keep the native font at 16px to avoid iOS zoom, while matching the
  // visual size of the surrounding labels on narrow screens.
  for (const textarea of form.querySelectorAll('.team-task-composer textarea, textarea[name="coordinationPrompt"]')) {
    const shell = document.createElement('span');
    shell.className = 'session-config-prompt-shell';
    if (textarea.name === 'coordinationPrompt') shell.classList.add('coordination-prompt-shell');
    textarea.before(shell); shell.append(textarea);
  }
  const password = form.querySelector('[name="sudoPassword"]');
  if (password) {
    const wrapper = document.createElement('span'); wrapper.className = 'session-config-password';
    const reveal = document.createElement('button'); reveal.type = 'button'; reveal.className = 'session-config-password-toggle';
    const passwordLabel = password.closest('label');
    if (passwordLabel) { password.id ||= 'session-sudo-password'; passwordLabel.htmlFor = password.id; passwordLabel.after(wrapper); }
    else password.before(wrapper);
    wrapper.append(password, reveal);
    const updateReveal = () => {
      if (password.disabled) password.type = 'password';
      const visible = password.type === 'text';
      reveal.disabled = password.disabled;
      if (reveal.getAttribute('aria-pressed') !== String(visible)) {
        reveal.innerHTML = sessionConfigIcon(visible ? 'eye' : 'eyeOff', 18);
        reveal.setAttribute('aria-label', ui(visible ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'));
        reveal.setAttribute('aria-pressed', String(visible));
      }
    };
    reveal.onclick = () => { if (!password.disabled) { password.type = password.type === 'password' ? 'text' : 'password'; updateReveal(); } };
    form.addEventListener('change', event => { if (['fullServerAccess', 'provider', 'accountId'].includes(event.target.name)) updateReveal(); });
    form.addEventListener('submit', () => { password.type = 'password'; updateReveal(); }, { capture: true });
    updateReveal(); queueMicrotask(updateReveal);
  }
  for (const label of sections[0].querySelectorAll(':scope>label')) {
    const field = label.querySelector('input,select');
    const kind = field?.name === 'name' ? 'tag' : field?.name === 'provider' ? 'bot' : label.htmlFor ? 'folder' : null;
    if (!kind || !label.firstChild || label.firstChild.nodeType !== 3) continue;
    const caption = document.createElement('span'); caption.className = 'session-config-field-label'; caption.innerHTML = sessionConfigIcon(kind);
    caption.append(label.firstChild); label.prepend(caption);
  }
}


export function bindSessionConfigTabs(form, { canSelect = () => true, lockedTitle = '', decorate = true } = {}) {
  const sections = [...form.querySelectorAll(':scope>.session-config-section')];
  if (sections.length < 2) return;
  const tabs = document.createElement('nav'), panels = document.createElement('div');
  tabs.className = 'session-config-tabs'; tabs.setAttribute('role', 'tablist'); tabs.setAttribute('aria-label', ui('Các phần cấu hình phiên'));
  panels.className = 'session-config-panels';
  if (decorate) decorateSessionForm(form, sections);
  sections[0].before(tabs, panels); form.classList.add('session-config-form');
  const buttons = sections.map((section, index) => {
    const button = document.createElement('button');
    button.type = 'button'; button.id = 'session-config-tab-' + index;
    const label = section.querySelector('h3').textContent;
    const glyph = (label === ui('Subagents') || label === ui('Rules/skills chung và thư mục')) ? 'layers' : (label === ui('Nhiệm vụ') || label === 'Agent.md') ? 'task' : label === ui('Thành viên') ? 'team' : 'info';
    button.innerHTML = sessionConfigIcon(glyph); button.append(document.createTextNode(label));
    button.setAttribute('role', 'tab'); button.setAttribute('aria-controls', 'session-config-panel-' + index);
    section.id = 'session-config-panel-' + index; section.setAttribute('role', 'tabpanel'); section.setAttribute('aria-labelledby', button.id);
    tabs.append(button); panels.append(section);
    return button;
  });
  let active = 0;
  function select(index, focus = false) {
    if (!buttons[index] || buttons[index].hidden || buttons[index].disabled) return;
    active = index;
    sections.forEach((section, i) => { section.hidden = i !== index; buttons[i].setAttribute('aria-selected', String(i === index)); buttons[i].tabIndex = i === index ? 0 : -1; });
    panels.scrollTop = 0;
    if (focus) buttons[index].focus();
  }
  buttons.forEach((button, index) => {
    button.onclick = () => select(index);
    button.onkeydown = event => {
      const available = buttons.map((button, i) => button.hidden || button.disabled ? -1 : i).filter(i => i >= 0), position = available.indexOf(index);
      const next = { ArrowRight: available[(position + 1) % available.length], ArrowLeft: available[(position + available.length - 1) % available.length], Home: available[0], End: available.at(-1) }[event.key];
      if (next !== undefined) { event.preventDefault(); select(next, true); }
    };
  });
  function refreshAvailability() {
    sections.forEach((section, index) => {
      const button = buttons[index];
      button.hidden = section.dataset.unavailable === 'true';
      button.disabled = !canSelect(index);
      button.setAttribute('aria-disabled', String(button.disabled));
      if (button.disabled && lockedTitle) button.title = lockedTitle;
      else button.removeAttribute('title');
    });
    if (buttons[active].hidden || buttons[active].disabled) select(buttons.findIndex(button => !button.hidden && !button.disabled));
  }
  form.addEventListener('session-config-availability', refreshAvailability);
  form.addEventListener('input', refreshAvailability);
  form.addEventListener('change', refreshAvailability);
  // Reveal the first invalid field before the browser tries to focus it.
  form.addEventListener('invalid', event => {
    if (event.target !== form.querySelector('input:invalid,select:invalid,textarea:invalid')) return;
    const index = sections.findIndex(section => section.contains(event.target));
    if (index >= 0) select(index);
  }, true);
  refreshAvailability(); select(0);
}
