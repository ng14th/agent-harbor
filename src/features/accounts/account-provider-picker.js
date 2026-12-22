import { ui } from '../../app/i18n.js';

const providers = ['codex', 'claude', 'gemini'];

// Native select remains the form value; visual listbox supplies provider logos.
export function renderAccountProviderPicker({ badge, names, esc, icon = () => '' }) {
  return `<div class="account-provider-picker"><label id="account-provider-label"><span class="account-field-title">${icon('robot',16)}<span>${ui('Agent')}</span></span></label><select name="provider" hidden aria-hidden="true" tabindex="-1">${providers.map(id=>`<option value="${id}">${esc(names[id])}</option>`).join('')}</select><button type="button" class="account-provider-trigger" aria-haspopup="listbox" aria-expanded="false" aria-controls="account-provider-options" aria-labelledby="account-provider-label account-provider-value"><span id="account-provider-value">${badge('codex')}<span>${esc(names.codex)}</span></span><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg></button><div id="account-provider-options" role="listbox" aria-labelledby="account-provider-label" hidden>${providers.map(id=>`<button type="button" role="option" data-account-provider-choice="${id}" aria-selected="${id==='codex'}" tabindex="-1">${badge(id)}<span>${esc(names[id])}</span></button>`).join('')}</div></div>`;
}

export function bindAccountProviderPicker(form) {
  const picker=form.querySelector('.account-provider-picker'), select=form.elements.provider;
  const trigger=picker.querySelector('.account-provider-trigger'), list=picker.querySelector('[role=listbox]'), value=picker.querySelector('#account-provider-value');
  const options=[...list.querySelectorAll('[role=option]')];
  const sync=()=>{
    const current=options.find(option=>option.dataset.accountProviderChoice===select.value)||options[0];
    value.replaceChildren(...[...current.children].map(child=>child.cloneNode(true)));
    options.forEach(option=>option.setAttribute('aria-selected',String(option===current)));
  };
  const close=(focus=false)=>{list.hidden=true;trigger.setAttribute('aria-expanded','false');if(focus)trigger.focus();};
  const open=()=>{list.hidden=false;trigger.setAttribute('aria-expanded','true');(options.find(option=>option.dataset.accountProviderChoice===select.value)||options[0]).focus();};
  const choose=option=>{select.value=option.dataset.accountProviderChoice;sync();close(true);select.dispatchEvent(new Event('change',{bubbles:true}));};
  trigger.onclick=()=>list.hidden?open():close(true);
  trigger.onkeydown=event=>{if(['ArrowDown','ArrowUp'].includes(event.key)){event.preventDefault();open();}};
  options.forEach((option,index)=>{
    option.onclick=()=>choose(option);
    option.onkeydown=event=>{
      if(event.key==='Escape'){event.preventDefault();event.stopPropagation();close(true);return;}
      const next={ArrowDown:(index+1)%options.length,ArrowUp:(index+options.length-1)%options.length,Home:0,End:options.length-1}[event.key];
      if(next!==undefined){event.preventDefault();options[next].focus();}
    };
  });
  picker.addEventListener('focusout',event=>{if(!picker.contains(event.relatedTarget)) close();});
  form.addEventListener('pointerdown',event=>{if(!picker.contains(event.target))close();});
  select.addEventListener('change',sync);
  sync();
}
