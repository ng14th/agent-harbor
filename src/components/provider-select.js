// Preserve native form values and change handlers while showing logo-bearing options.
const providerTypes = new Set(['codex', 'claude', 'gemini', 'shell']);
const selector = 'select[name="provider"],select#shared-provider,select#team-agent-type,select#new-team-source-provider,select#team-source-provider,select#account-provider';
const bound = new WeakMap();
let sequence = 0;
let activeClose;

export function providerSelectOptions(select) {
  const options = [...select.options];
  return options.some(option => providerTypes.has(option.value))
    && options.every(option => providerTypes.has(option.value) || option.value === 'all') ? options : [];
}
export function enhanceProviderSelects(root, badge) {
  for (const select of root.querySelectorAll(selector)) {
    if (select.closest('.account-provider-picker')) continue; // Existing account creation listbox.
    if (bound.has(select)) { bound.get(select)(); continue; }
    if (select.multiple || !providerSelectOptions(select).length) continue;

    const doc = select.ownerDocument;
    const labels = [...(select.labels || [])];
    const label = select.getAttribute('aria-label') || labels.map(node => {
      const copy = node.cloneNode(true); copy.querySelectorAll('select').forEach(child => child.remove()); return copy.textContent.trim();
    }).join(' ') || 'Agent';
    const wrapper = doc.createElement('span');
    wrapper.className = 'provider-select';
    select.before(wrapper); wrapper.append(select);
    select.classList.add('provider-select-native');
    select.tabIndex = -1; select.setAttribute('aria-hidden', 'true');
    // A visually clipped select is still activated by its associated label.
    // Hide the native control completely while preserving its FormData value.
    select.hidden = true;
    select.addEventListener('click', event => event.preventDefault());

    const trigger = doc.createElement('button'), current = doc.createElement('span'), list = doc.createElement('span');
    trigger.type = 'button'; trigger.className = 'provider-select-trigger'; trigger.setAttribute('aria-haspopup', 'listbox');
    const instance = ++sequence;
    trigger.id = 'provider-trigger-' + instance;
    trigger.setAttribute('aria-expanded', 'false'); trigger.setAttribute('aria-controls', 'provider-options-' + instance);
    // Clicking the title/label must open this custom list, not the original select.
    labels.forEach(label => { label.htmlFor = trigger.id; });
    current.className = 'provider-select-value'; trigger.append(current);
    trigger.insertAdjacentHTML('beforeend', '<svg class="provider-select-arrow" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>');
    list.id = trigger.getAttribute('aria-controls'); list.className = 'provider-select-options'; list.hidden = true;
    list.setAttribute('role', 'listbox'); list.setAttribute('aria-label', label);
    wrapper.append(trigger, list);

    function content(target, option) {
      target.replaceChildren();
      if (providerTypes.has(option?.value)) target.insertAdjacentHTML('beforeend', badge(option.value));
      else target.insertAdjacentHTML('beforeend', '<span class="provider-select-all" aria-hidden="true"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/></svg></span>');
      const text = doc.createElement('span'); text.textContent = option?.text || '—'; target.append(text);
    }
    let optionSignature;
    function sync() {
      const options = providerSelectOptions(select), selected = options[select.selectedIndex];
      const signature = JSON.stringify(options.map(option => [option.value, option.text, option.disabled]));
      if (signature !== optionSignature) {
        optionSignature = signature;
        list.replaceChildren(...options.map((option, index) => {
          const item = doc.createElement('button');
          item.type = 'button'; item.tabIndex = -1; item.dataset.providerChoice = option.value;
          item.setAttribute('role', 'option'); item.disabled = option.disabled;
          item.setAttribute('aria-disabled', String(option.disabled)); content(item, option);
          item.onclick = event => {
            event.preventDefault();
            if (item.disabled || select.disabled) return;
            const changed = select.selectedIndex !== index;
            select.selectedIndex = index; sync(); close(true);
            if (changed) { select.dispatchEvent(new Event('input', { bubbles: true })); select.dispatchEvent(new Event('change', { bubbles: true })); }
          };
          item.onkeydown = event => {
            if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(true); return; }
            const enabled = [...list.children].filter(child => !child.disabled), currentIndex = enabled.indexOf(item);
            const next = { ArrowDown: (currentIndex + 1) % enabled.length, ArrowUp: (currentIndex + enabled.length - 1) % enabled.length, Home: 0, End: enabled.length - 1 }[event.key];
            if (next !== undefined) { event.preventDefault(); enabled[next]?.focus(); }
          };
          return item;
        }));
      }
      content(current, selected);
      trigger.setAttribute('aria-label', label + ': ' + (selected?.text || '—'));
      trigger.disabled = select.matches(':disabled') || !options.some(option => !option.disabled);
      [...list.children].forEach((item, index) => item.setAttribute('aria-selected', String(index === select.selectedIndex)));
      if (trigger.disabled && !list.hidden) close();
    }
    const outside = event => { if (!wrapper.contains(event.target)) close(); };
    function close(focus = false) {
      list.hidden = true; trigger.setAttribute('aria-expanded', 'false');
      doc.removeEventListener('pointerdown', outside);
      if (activeClose === close) activeClose = undefined;
      if (focus) trigger.focus();
    }
    function open() {
      sync(); if (trigger.disabled) return;
      activeClose?.(); activeClose = close;
      list.hidden = false;
      const rect = trigger.getBoundingClientRect(), spaceBelow = doc.documentElement.clientHeight - rect.bottom;
      wrapper.classList.toggle('provider-select-above', spaceBelow < Math.min(list.scrollHeight, 200) && rect.top > spaceBelow);
      trigger.setAttribute('aria-expanded', 'true');
      doc.addEventListener('pointerdown', outside);
      (list.querySelector('[aria-selected="true"]:not(:disabled)') || list.querySelector('button:not(:disabled)'))?.focus();
    }
    trigger.onclick = event => { event.preventDefault(); if (list.hidden) open(); else close(true); };
    trigger.onkeydown = event => { if (['ArrowDown', 'ArrowUp'].includes(event.key)) { event.preventDefault(); open(); } };
    wrapper.addEventListener('focusout', event => { if (!wrapper.contains(event.relatedTarget)) close(); });
    select.addEventListener('input', sync); select.addEventListener('change', sync);
    // Selection may be changed silently by restoring saved UI state.
    for (const key of ['value', 'selectedIndex']) {
      const descriptor = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(select), key);
      if (descriptor?.get && descriptor?.set) Object.defineProperty(select, key, {
        configurable: true, get() { return descriptor.get.call(this); },
        set(value) { descriptor.set.call(this, value); sync(); },
      });
    }
    new MutationObserver(sync).observe(select, { attributes: true, subtree: true, childList: true, characterData: true });
    select.form?.addEventListener('reset', () => queueMicrotask(sync));
    bound.set(select, sync); sync();
  }
}
