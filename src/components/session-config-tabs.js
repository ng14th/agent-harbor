import { ui } from '../app/i18n.js';

export function bindSessionConfigTabs(form) {
  const sections = [...form.querySelectorAll(':scope>.session-config-section')];
  if (sections.length < 2) return;
  const tabs = document.createElement('nav'), panels = document.createElement('div');
  tabs.className = 'session-config-tabs'; tabs.setAttribute('role', 'tablist'); tabs.setAttribute('aria-label', ui('Các phần cấu hình phiên'));
  panels.className = 'session-config-panels';
  sections[0].before(tabs, panels); form.classList.add('session-config-form');
  const buttons = sections.map((section, index) => {
    const button = document.createElement('button');
    button.type = 'button'; button.id = 'session-config-tab-' + index;
    button.textContent = section.querySelector('h3').textContent;
    button.setAttribute('role', 'tab'); button.setAttribute('aria-controls', 'session-config-panel-' + index);
    section.id = 'session-config-panel-' + index; section.setAttribute('role', 'tabpanel'); section.setAttribute('aria-labelledby', button.id);
    tabs.append(button); panels.append(section);
    return button;
  });
  let active = 0;
  function select(index, focus = false) {
    active = index;
    sections.forEach((section, i) => { section.hidden = i !== index; buttons[i].setAttribute('aria-selected', String(i === index)); buttons[i].tabIndex = i === index ? 0 : -1; });
    panels.scrollTop = 0;
    if (focus) buttons[index].focus();
  }
  buttons.forEach((button, index) => {
    button.onclick = () => select(index);
    button.onkeydown = event => {
      const available = buttons.map((button, i) => button.hidden ? -1 : i).filter(i => i >= 0), position = available.indexOf(index);
      const next = { ArrowRight: available[(position + 1) % available.length], ArrowLeft: available[(position + available.length - 1) % available.length], Home: available[0], End: available.at(-1) }[event.key];
      if (next !== undefined) { event.preventDefault(); select(next, true); }
    };
  });
  form.addEventListener('session-config-availability', () => {
    sections.forEach((section, index) => { buttons[index].hidden = section.dataset.unavailable === 'true'; });
    select(buttons[active].hidden ? buttons.findIndex(button => !button.hidden) : active);
  });
  // Reveal the first invalid field before the browser tries to focus it.
  form.addEventListener('invalid', event => {
    if (event.target !== form.querySelector('input:invalid,select:invalid,textarea:invalid')) return;
    const index = sections.findIndex(section => section.contains(event.target));
    if (index >= 0) select(index);
  }, true);
  select(0);
}
