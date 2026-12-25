import { renderThemeIcon } from '../app/theme-palettes.js';
// Preserve native form values and change handlers while showing logo-bearing options.
const providerTypes = new Set(['codex', 'claude', 'gemini', 'shell']);
const providerSelector = 'select[name="provider"],select#shared-provider,select#team-agent-type,select#new-team-source-provider,select#team-source-provider,select#account-provider';
const selector = 'select:not([multiple]):not([data-native-select])';
const bound = new WeakMap(), observers = new WeakMap();
export const isSingleSelect = select => !select.multiple && (!select.size || select.size === 1) && !select.hasAttribute('data-native-select');
export function observeSelects(root, badge) {
  if (observers.has(root)) return;
  enhanceProviderSelects(root, badge);
  const observer = new MutationObserver(records => {
    for (const record of records) {
      for (const node of record.removedNodes) {
        if (node.nodeType !== 1) continue;
        for (const select of node.matches('select') ? [node] : node.querySelectorAll('select')) {
          if (!root.contains(select)) bound.get(select)?.dispose();
        }
      }
      for (const node of record.addedNodes) {
        if (node.nodeType === 1 && (node.matches('select') || node.querySelector('select'))) enhanceProviderSelects(node, badge);
      }
    }
  });
  observer.observe(root, { subtree: true, childList: true });
  observers.set(root, observer);
}

let sequence = 0;
let activeClose;

export function providerSelectOptions(select) {
  const options = [...select.options];
  return options.some(option => providerTypes.has(option.value))
    && options.every(option => providerTypes.has(option.value) || option.value === 'all') ? options : [];
}
export function enhanceProviderSelects(root, badge) {
  for (const select of root.matches?.(selector) ? [root] : root.querySelectorAll(selector)) {
    if (bound.has(select)) { bound.get(select).sync(); continue; }
    if (!isSingleSelect(select)) continue;

    const doc = select.ownerDocument;
    const labels = [...(select.labels || [])];
    const originalLabels = labels.map(label => label.getAttribute('for'));
    const label = select.getAttribute('aria-label') || labels.map(node => {
      const copy = node.cloneNode(true); copy.querySelectorAll('select').forEach(child => child.remove()); return copy.textContent.trim();
    }).join(' ') || select.title || select.name || 'Options';
    const wrapper = doc.createElement('span');
    wrapper.className = 'provider-select';
    select.after(wrapper);
    wrapper.dataset.forSelect = select.id || select.name || '';
    const originalTab = select.getAttribute('tabindex'), originalAria = select.getAttribute('aria-hidden');
    select.classList.add('provider-select-native');
    select.tabIndex = -1; select.setAttribute('aria-hidden', 'true');
    // A visually clipped select is still activated by its associated label.
    // Hide the native control completely while preserving its FormData value.
    // CSS hides the native control without changing its real hidden state.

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
    const popover = typeof list.showPopover === 'function';
    if (popover) list.setAttribute('popover', 'manual');
    list.setAttribute('role', 'listbox'); list.setAttribute('aria-label', label);
    wrapper.append(trigger, list);

    function content(target, option) {
      target.replaceChildren();
      const providers = select.matches(providerSelector) && providerSelectOptions(select).length;
      if (providers && providerTypes.has(option?.value)) target.insertAdjacentHTML('beforeend', badge(option.value));
      else if (providers && option?.value === 'all') target.insertAdjacentHTML('beforeend', '<span class="provider-select-all" aria-hidden="true"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/></svg></span>');
      else if (select.dataset.optionIcon === 'theme') target.insertAdjacentHTML('beforeend', renderThemeIcon(option?.value));
      else if (select.dataset.optionIcon === 'session') {
        target.insertAdjacentHTML('beforeend', '<svg class="flow-session-option-icon" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M21 11a8 8 0 0 1-8 8H7l-5 3 2-6a8 8 0 0 1-1-5V5a3 3 0 0 1 3-3h12a3 3 0 0 1 3 3Z"/><path d="M7 7h10M7 11h7"/></svg>');
      }
      else if (select.dataset.optionIcon === 'request') {
        // Only the raw prompt request picker opts into these decorative icons.
        const path = option?.value
          ? '<path d="M4 4h16v12H8l-4 4V4Z"/><path d="M8 8h8M8 12h5"/>'
          : '<path d="M5 3h14v12H8l-3 3V3Z"/><path d="M9 7h6M9 11h4M9 21h12V9"/>';
        target.insertAdjacentHTML('beforeend', '<svg class="prompt-request-option-icon" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">' + path + '</svg>');
      }
      const text = doc.createElement('span'); text.className = 'select-option-text';
      if (target === current && select.id === 'team-selector') {
        const prefix = doc.createElement('strong'); prefix.className = 'team-select-prefix'; prefix.textContent = 'Team:'; target.append(prefix);
      }
      if (target === current && select.id === 'team-selector') {
        const [name,...path] = (option?.text || '—').split(' — ');
        text.classList.add('select-team-name'); text.textContent=name; target.append(text);
        if(path.length){const detail=doc.createElement('small');detail.className='select-team-path';detail.textContent=path.join(' — ');target.append(detail);}
      } else { text.textContent = option?.text || '—'; target.append(text); }
    }
    let optionSignature, selectedSignature, frame, openMenu = false, typeAt = 0, typeText = '';
    const dialog = select.closest('dialog'), visibilityObserver = new MutationObserver(schedulePosition);
    function sync() {
      if (!isSingleSelect(select)) return dispose();
      const options = [...select.options], selected = options[select.selectedIndex];
      const signature = JSON.stringify(options.map(option => [option.value, option.text, option.matches(':disabled'), option.hidden, option.parentElement?.hidden]));
      if (signature !== optionSignature) {
        const focused = openMenu && [...list.children].indexOf(doc.activeElement);
        optionSignature = signature;
        list.replaceChildren(...options.map((option, index) => {
          const item = doc.createElement('button');
          item.type = 'button'; item.tabIndex = -1; item.dataset.providerChoice = option.value;
          item.setAttribute('role', 'option'); item.disabled = option.matches(':disabled'); item.hidden = option.hidden || option.parentElement?.hidden;
          item.setAttribute('aria-disabled', String(item.disabled)); content(item, option);
          item.onclick = event => {
            event.preventDefault();
            if (item.disabled || select.matches(':disabled')) return;
            const changed = select.selectedIndex !== index;
            select.selectedIndex = index; sync(); close(true);
            if (changed) { select.dispatchEvent(new Event('input', { bubbles: true })); select.dispatchEvent(new Event('change', { bubbles: true })); }
          };
          item.onkeydown = event => {
            if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(true); return; }
            const enabled = [...list.children].filter(child => !child.disabled && !child.hidden), currentIndex = enabled.indexOf(item);
            const next = { ArrowDown: (currentIndex + 1) % enabled.length, ArrowUp: (currentIndex + enabled.length - 1) % enabled.length, Home: 0, End: enabled.length - 1 }[event.key];
            if (next !== undefined) { event.preventDefault(); enabled[next]?.focus(); }
            if (event.key === 'Tab') { close(true); return; }
            if (event.key.length === 1 && event.key !== ' ' && !event.metaKey && !event.ctrlKey && !event.altKey) {
              const now = Date.now(); typeText = (now-typeAt < 700 ? typeText : '') + event.key.toLocaleLowerCase(); typeAt = now;
              const ordered = [...enabled.slice(currentIndex+1), ...enabled.slice(0,currentIndex+1)];
              const found = ordered.find(option => option.querySelector('.select-option-text').textContent.toLocaleLowerCase().startsWith(typeText));
              if (found) { event.preventDefault(); found.focus(); }
            }
          };
          return item;
        }));
        if(openMenu && Number.isInteger(focused) && focused>=0) (list.children[focused] && !list.children[focused].disabled && !list.children[focused].hidden ? list.children[focused] : list.querySelector('button:not(:disabled):not([hidden])'))?.focus({preventScroll:true});
      }
      const nextSelected = JSON.stringify([selected?.value,selected?.text]);
      if (selectedSignature !== nextSelected) { selectedSignature = nextSelected; content(current, selected); }
      trigger.title = select.title || selected?.text || '';
      wrapper.hidden = select.hidden;
      trigger.setAttribute('aria-label', label + ': ' + (selected?.text || '—'));
      trigger.disabled = select.matches(':disabled') || !options.some(option => !option.matches(':disabled') && !option.hidden && !option.parentElement?.hidden);
      [...list.children].forEach((item, index) => {
        item.disabled = options[index].matches(':disabled');
        item.setAttribute('aria-selected',String(index===select.selectedIndex));
        item.setAttribute('aria-disabled',String(item.disabled));
      });
      if ((trigger.disabled || wrapper.hidden) && openMenu) close();
      if (openMenu) schedulePosition();
    }
    const win = doc.defaultView;
    function position() {
      frame = undefined;
      if (!openMenu) return;
      const rect = trigger.getBoundingClientRect(), vv = win.visualViewport;
      const left=vv?.offsetLeft||0, top=vv?.offsetTop||0, width=vv?.width||doc.documentElement.clientWidth, height=vv?.height||doc.documentElement.clientHeight;
      if (!rect.width || !rect.height || rect.bottom<top || rect.top>top+height) return close();
      const margin=8, gap=4, below=top+height-rect.bottom-gap-margin, above=rect.top-top-gap-margin;
      const w=Math.min(Math.max(rect.width,select.dataset.optionIcon==='theme'?204:160),width-2*margin);
      list.style.width=w+'px';
      const preferAbove=below<Math.min(list.scrollHeight,240)&&above>below;
      list.style.maxHeight=Math.max(0,Math.min(280,preferAbove?above:below))+'px';
      const h=list.getBoundingClientRect().height;
      list.style.left=Math.max(left+margin,Math.min(rect.left,left+width-w-margin))+'px';
      list.style.top=(preferAbove?Math.max(top+margin,rect.top-gap-h):rect.bottom+gap)+'px';
    }
    function schedulePosition() { if (!frame) frame=win.requestAnimationFrame(position); }
    const outside = event => { if (!wrapper.contains(event.target)) close(); };
    const scroll = event => { if (!list.contains(event.target)) schedulePosition(); };
    function close(focus = false) {
      if (!openMenu) return;
      openMenu=false;
      visibilityObserver.disconnect(); dialog?.removeEventListener('close',dialogClosed);
      if (popover && list.matches(':popover-open')) list.hidePopover();
      list.hidden = true; trigger.setAttribute('aria-expanded', 'false');
      doc.removeEventListener('pointerdown', outside, true); doc.removeEventListener('scroll', scroll, true);
      win.removeEventListener('resize',schedulePosition); win.visualViewport?.removeEventListener('resize',schedulePosition); win.visualViewport?.removeEventListener('scroll',schedulePosition);
      if (frame) win.cancelAnimationFrame(frame); frame=undefined;
      if (activeClose === close) activeClose = undefined;
      if (focus && trigger.isConnected && !trigger.disabled) trigger.focus({preventScroll:true});
    }
    const dialogClosed=()=>close();
    function open() {
      sync(); if (trigger.disabled || wrapper.hidden) return;
      activeClose?.(); activeClose = close; openMenu=true;
      list.hidden = false;
      if (popover) list.showPopover();
      trigger.setAttribute('aria-expanded', 'true'); position();
      dialog?.addEventListener('close',dialogClosed);
      for(let node=wrapper.parentElement;node;node=node.parentElement)visibilityObserver.observe(node,{attributes:true,attributeFilter:['hidden','class','style','open','inert']});
      doc.addEventListener('pointerdown', outside, true); doc.addEventListener('scroll',scroll,true);
      win.addEventListener('resize',schedulePosition); win.visualViewport?.addEventListener('resize',schedulePosition); win.visualViewport?.addEventListener('scroll',schedulePosition);
      const item=list.querySelector('[aria-selected="true"]:not(:disabled):not([hidden])') || list.querySelector('button:not(:disabled):not([hidden])');
      item?.focus({preventScroll:true}); item?.scrollIntoView({block:'nearest',inline:'nearest'});
    }
    trigger.onclick = event => { event.preventDefault(); if (list.hidden) open(); else close(true); };
    trigger.onkeydown = event => { if (['ArrowDown', 'ArrowUp'].includes(event.key)) { event.preventDefault(); open(); } };
    wrapper.addEventListener('focusout', event => { if (!wrapper.contains(event.relatedTarget)) close(); });
    const invalid = event => {
      event.preventDefault();
      trigger.setAttribute('aria-invalid','true'); trigger.title=select.validationMessage;
      if(!select.form || select.form.querySelector('input:invalid,textarea:invalid,select:invalid')===select) trigger.focus({preventScroll:true});
    };
    const changed = () => { trigger.removeAttribute('aria-invalid'); sync(); };
    select.addEventListener('invalid', invalid); select.addEventListener('input', changed); select.addEventListener('change', changed);
    const descriptors = {};
    // Selection may be changed silently by restoring saved UI state.
    for (const key of ['value', 'selectedIndex']) {
      const descriptor = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(select), key);
      if (descriptor?.get && descriptor?.set) { descriptors[key] = Object.getOwnPropertyDescriptor(select,key); Object.defineProperty(select, key, {
        configurable: true, get() { return descriptor.get.call(this); },
        set(value) { descriptor.set.call(this, value); sync(); },
      }); }
    }
    const mutation = new MutationObserver(sync);
    mutation.observe(select, { attributes: true, subtree: true, childList: true, characterData: true });
    for (let node=select.parentElement; node; node=node.parentElement) if (node.tagName==='FIELDSET') mutation.observe(node,{attributes:true,attributeFilter:['disabled']});
    const form=select.form, reset=()=>queueMicrotask(sync); form?.addEventListener('reset',reset);
    function dispose() {
      close(); mutation.disconnect(); form?.removeEventListener('reset',reset);
      select.removeEventListener('invalid',invalid); select.removeEventListener('input',changed); select.removeEventListener('change',changed);
      for (const [key,descriptor] of Object.entries(descriptors)) { if(descriptor)Object.defineProperty(select,key,descriptor);else delete select[key]; }
      labels.forEach((label,i)=>{if(label.htmlFor===trigger.id){if(originalLabels[i]===null)label.removeAttribute('for');else label.setAttribute('for',originalLabels[i]);}});
      select.classList.remove('provider-select-native');
      if(originalTab===null)select.removeAttribute('tabindex');else select.setAttribute('tabindex',originalTab);
      if(originalAria===null)select.removeAttribute('aria-hidden');else select.setAttribute('aria-hidden',originalAria);
      wrapper.remove(); bound.delete(select);
    }
    bound.set(select, {sync,dispose}); sync();
  }
}
