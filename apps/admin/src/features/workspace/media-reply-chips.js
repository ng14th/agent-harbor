import { ui } from '../../app/i18n.js';
import { mediaReferenceLine } from './session-media.js';

const prefix = 'Phản hồi về tệp: ';
export function mergeMediaReplyText(text, entries) {
  const lines = entries.map(entry => prefix + entry.line);
  return lines.length ? [text.trimEnd(), ...lines].filter(Boolean).join('\n\n') : text;
}
export function splitMediaReplyText(text) {
  const parts = String(text || '').split('\n\n');
  const entries = [];
  while (parts.at(-1)?.startsWith(prefix)) {
    const line = parts.at(-1).slice(prefix.length);
    if (!/^\[.+\]\((?:harbor-(?:image|file|folder):|output:|\.\/)/.test(line)) break;
    const end = line.lastIndexOf('](');
    const name = line.slice(1,end).replace(/\\(.)/g,'$1');
    entries.unshift({name,line}); parts.pop();
  }
  return { text: parts.join('\n\n'), entries };
}
export function createMediaReplyDrafts(initial = []) {
  const byScope = new Map(initial);
  return {
    get: id => byScope.get(id) || [],
    set(id, entries) { if(entries?.length) byScope.set(id, entries); else byScope.delete(id); },
    add(id, files) {
      const next = new Map((byScope.get(id)||[]).map(entry=>[entry.line, entry]));
      for(const file of files){ const line=mediaReferenceLine(file); next.set(line,{name:file.name,line}); }
      if(next.size>12) throw new Error(ui('Mỗi lượt phản hồi hỗ trợ tối đa 12 tệp.'));
      byScope.set(id,[...next.values()]);
    },
    remove(id,line) { this.set(id,this.get(id).filter(entry=>entry.line!==line)); },
    clear(id) { byScope.delete(id); },
    capture: () => [...byScope],
  };
}
export function renderMediaReplyChips(form, entries, onRemove, disabled = false) {
  if (!form?.querySelector) return;
  let region = form.querySelector('.media-reply-chips');
  if (!region && !entries.length) return;
  if (!region) {
    region = document.createElement('div'); region.className = 'media-reply-chips';
    const row = form.querySelector('.team-composer-row,.terminal-composer-shell');
    if (!row) return; row.before(region);
  }
  region.hidden = !entries.length;
  region.replaceChildren();
  for(const entry of entries){
    const chip=document.createElement('div');chip.className='media-reply-chip';
    const copy=document.createElement('span');copy.textContent=ui('Phản hồi về tệp')+': '+entry.name;copy.title=copy.textContent;
    const remove=document.createElement('button');remove.type='button';remove.textContent='×';remove.setAttribute('aria-label',ui('Bỏ phản hồi tệp')+': '+entry.name);remove.disabled=disabled;
    remove.onclick=()=>onRemove(entry.line);
    chip.append(copy,remove);region.append(chip);
  }
}
