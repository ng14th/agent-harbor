import { renderUiIcon, uiGlyph } from '../../../../common/ui-icons.js';
import { getLanguage, ui } from '../app/i18n.js';
import { pulseMobile } from './mobile-haptics.js';

let opened;

// Menu-only labels must not affect the translations of headings or dialogs.
const compactEnglish = {
  'Thông tin': 'Details',
  'Tạm dừng': 'Pause',
  'Tiếp tục': 'Resume',
  'Lưu trữ': 'Archive',
  'Bỏ lưu trữ': 'Restore',
  'Xóa': 'Delete',
  'Ghim': 'Pin',
  'Bỏ ghim': 'Unpin',
};

export function rowActionLabel(label) {
  return getLanguage() === 'en' && Object.hasOwn(compactEnglish, label) ? compactEnglish[label] : ui(label);
}

export function rowActionIcon(id, size) {
  return renderUiIcon(uiGlyph(id) ? id : 'info', size);
}

export function closeRowActions(restoreFocus = false) {
  if (!opened) return;
  const { anchor, panel, key, events } = opened;
  opened = undefined;
  events.abort();
  panel.remove();
  const target = anchor.isConnected ? anchor : [...document.querySelectorAll('[data-row-menu-key]')].find(button => button.dataset.rowMenuKey === key && button.offsetWidth);
  target?.setAttribute('aria-expanded', 'false');
  if (restoreFocus) target?.focus({ preventScroll: true });
}

export function rowActionsAttributes(key, label, attrs, esc, actionLabel = 'Thao tác phiên') {
  return `data-row-menu-key="${esc(key)}" ${attrs} aria-haspopup="true" aria-expanded="${opened?.key === key}" aria-label="${esc(ui(actionLabel) + ': ' + label)}" title="${esc(ui(actionLabel))}"`;
}

export function rowActionsTrigger(key, label, attrs, esc, actionLabel = 'Thao tác phiên') {
  return `<button type="button" class="session-row-actions-trigger" ${rowActionsAttributes(key, label, attrs, esc, actionLabel)}>${renderUiIcon('more',18)}</button>`;
}

export function mobileSessionTitle(key, name, esc) {
  const attrs = rowActionsAttributes(key, name, 'data-mobile-title-actions', esc);
  return `<button type="button" class="session-title-actions" ${attrs}><span>${esc(name)}</span><svg class="session-title-chevron" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg></button>`;
}

export function openRowActions(anchor, actions, toast) {
  const key = anchor.dataset.rowMenuKey, toggle = opened?.key === key;
  closeRowActions();
  if (toggle) return;
  const panel = document.createElement('div');
  panel.className = 'session-row-actions-menu';
  if (anchor.dataset.mobileTitleActions !== undefined) panel.classList.add('mobile-title-actions-menu');
  panel.setAttribute('role', 'group');
  panel.setAttribute('aria-label', anchor.title || ui('Thao tác phiên'));
  const events = new AbortController(), { signal } = events;
  opened = { panel, anchor, key, events };
  for (const action of actions.filter(Boolean)) {
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.action = action.id;
    if (action.tone) button.classList.add(action.tone);
    button.disabled = !!action.disabled;
    const label = document.createElement('span');
    label.textContent = rowActionLabel(action.label);
    button.innerHTML = rowActionIcon(action.id, 16);
    button.append(label);
    if (['archive', 'delete'].includes(action.id) &&
        panel.lastElementChild && !['archive', 'restore'].includes(panel.lastElementChild.dataset.action)) {
      const divider = document.createElement('div');
      divider.className = 'session-row-actions-divider';
      divider.setAttribute('aria-hidden', 'true');
      panel.append(divider);
    }
    button.onclick = async () => {
      const scope = anchor.closest('.session-list,#team-run-list,#mobile-nav-sessions') || document;
      closeRowActions();
      try {
        await action.run();
        if (action.restoreFocus) [...scope.querySelectorAll('[data-row-menu-key]')]
          .find(trigger => trigger.dataset.rowMenuKey === key && trigger.offsetWidth)?.focus({ preventScroll: true });
      }
      catch (error) { toast(error.message); }
    };
    panel.append(button);
  }
  document.body.append(panel);
  anchor.setAttribute('aria-expanded', 'true');
  const box = anchor.getBoundingClientRect(), width = panel.offsetWidth, height = panel.offsetHeight;
  panel.style.left = Math.max(6, Math.min(window.innerWidth - width - 6, box.right - width)) + 'px';
  const top = box.bottom + height + 12 <= window.innerHeight || box.top < height + 10 ? box.bottom + 5 : box.top - height - 5;
  panel.style.top = Math.max(6, Math.min(window.innerHeight - height - 6, top)) + 'px';
  panel.querySelector('button:not(:disabled)')?.focus({ preventScroll: true });
  document.addEventListener('pointerdown', event => {
    if (!panel.contains(event.target) && !event.target.closest?.('[data-row-menu-key]')) closeRowActions();
  }, { capture: true, signal });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape') { event.preventDefault(); closeRowActions(true); return; }
    if (!panel.contains(document.activeElement) || !['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return;
    const buttons = [...panel.querySelectorAll('button:not(:disabled)')];
    if (!buttons.length) return;
    const index = buttons.indexOf(document.activeElement);
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1
      : (index + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length;
    event.preventDefault();
    buttons[next].focus();

  }, { capture: true, signal });
  window.addEventListener('resize', () => closeRowActions(), { signal });
  document.addEventListener('scroll', event => { if (!panel.contains(event.target)) closeRowActions(); }, { capture: true, signal });
}

const rowPrimary = '[data-session],[data-team-run],[data-mobile-terminal],[data-mobile-run],[data-archive-id]';
const rowContainer = '.terminal-run-row,.team-run-row,.mobile-nav-run';

export function bindSessionRowHold(root, { delay = 500 } = {}) {
  const controller = new AbortController(), { signal } = controller;
  let pending, suppress;
  const rowTrigger = target => {
    if (target.closest?.('[data-row-menu-key]')) return;
    return target.closest?.(rowPrimary)?.closest(rowContainer)?.querySelector('[data-row-menu-key]')
      || target.closest?.('summary')?.querySelector('[data-folder-pin]');
  };
  const cancel = () => { if (pending) clearTimeout(pending.timer); pending = undefined; };
  const down = event => {
    cancel(); suppress = undefined;
    if (event.pointerType !== 'touch' || event.isPrimary === false) return;
    const anchor = rowTrigger(event.target);
    if (!anchor) return;
    const state = { id: event.pointerId, x: event.clientX, y: event.clientY, key: anchor.dataset.rowMenuKey };
    pending = state;
    state.timer = setTimeout(() => {
      if (pending !== state) return;
      pending = undefined;
      // Polling may have replaced the row during the hold. Never open a
      // hidden copy or a menu for a different session.
      const current = anchor.isConnected && anchor.offsetWidth ? anchor :
        [...root.querySelectorAll('[data-row-menu-key]')].find(button => button.offsetWidth && button.dataset.rowMenuKey === state.key);
      if (!current || document.querySelector('dialog[open]')) return;
      suppress = { key: state.key, pointer: state.id, until: Date.now() + 900 };
      current.click();
    }, delay);
  };
  const move = event => {
    if (pending?.id === event.pointerId && Math.hypot(event.clientX - pending.x, event.clientY - pending.y) > 10) cancel();
  };
  const click = event => {
    if (!suppress || event.detail === 0 || Date.now() > suppress.until) return;
    if (rowTrigger(event.target)?.dataset.rowMenuKey !== suppress.key) return;
    suppress = undefined;
    event.preventDefault(); event.stopImmediatePropagation();
  };
  const context = event => {
    const key = rowTrigger(event.target)?.dataset.rowMenuKey;
    if (key && (pending?.key === key || suppress?.key === key && Date.now() <= suppress.until)) event.preventDefault();
  };
  const options = { signal, capture: true };
  root.addEventListener('pointerdown', down, options);
  root.addEventListener('pointermove', move, options);
  window.addEventListener('pointerup', event => {
    cancel();
    // Some browsers activate the page only as the touch is released.
    if (suppress?.pointer !== event.pointerId || Date.now() > suppress.until) return;
    suppress.pointer = null;
    pulseMobile(14);
  }, options);
  window.addEventListener('pointercancel', event => {
    cancel();
    if (suppress?.pointer === event.pointerId) suppress.pointer = null;
  }, options);
  root.addEventListener('scroll', cancel, options);
  root.addEventListener('click', click, options);
  root.addEventListener('contextmenu', context, options);
  return () => { cancel(); controller.abort(); };
}
