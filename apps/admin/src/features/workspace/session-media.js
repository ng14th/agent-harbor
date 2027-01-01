import { renderUiIcon } from '../../../../../common/ui-icons.js';
import { locale, ui } from '../../app/i18n.js';
import DOMPurify from 'dompurify';
import { findSessionMedia, sessionMediaSource } from '../../../../../common/session-media-links.js';
import { isDocumentLink } from '../../../../../common/document-links.js';
import { isSourceCodeMedia } from '../../../../../common/source-code-media.js';
import { audioMediaMime } from '../../../../../common/audio-media-types.js';
import { attachmentLink } from '../../../../../common/attachment-prompt.js';
import { renderMarkdown } from '../../components/chat-content.js';
import { createFileViewerFrame, formatViewerSize, viewerAction } from './file-viewer-ui.js';

const tabs = [['images', 'Hình ảnh', 'image'], ['videos', 'Video', 'video'], ['audio', 'Audio', 'audio'], ['other', 'Khác', 'grid']];
const creators = [['', 'Tất cả'], ['agent', 'Do AI tạo'], ['user', 'Bạn gửi']];
const sortOrders = [['newest', 'Mới nhất'], ['oldest', 'Cũ nhất'], ['name', 'Tên A–Z'], ['name-desc', 'Tên Z–A']];
const itemOrigin = file => file.origin || (file.format === 'legacy-image' ? '' : 'agent');
const itemTime = file => Number(file.createdAt ?? file.updatedAt) || 0;
const maximum = 64 * 1024 * 1024;

export function mediaReferenceLine(file) {
    if (/^harbor-(?:image|file|folder):[a-f0-9-]{36}$/.test(file.source || '')) return attachmentLink(file);
    const key = file.source || file.name;
    const output = key.startsWith('output:');
    const segments = (output ? key.slice('output:'.length) : key).split(/[\\/]/);
    if (segments.some(part => !part || part === '.' || part === '..' || /[\x00-\x1f\x7f]/.test(part))) throw new Error(ui('Đường dẫn tệp không hợp lệ.'));
    const source = (output ? 'output:' : './') + segments.map(part => encodeURIComponent(part).replaceAll('(', '%28').replaceAll(')', '%29')).join('/');
    return attachmentLink({ ...file, source });
}

export function appendMediaReferences(input, files) {
  if (!input || input.disabled || input.readOnly) throw new Error(ui('Mở phiên để phản hồi cho agent.'));
  const lines = [...new Set(files.map(mediaReferenceLine))].filter(line => !input.value.split('\n').includes(line));
  if (lines.length) {
    const at = input.value.trimEnd().length;
    const draft = input.value.trimEnd() + '\n\n' + lines.join('\n');
    if (input.maxLength > 0 && draft.length > input.maxLength) throw new Error(ui('Nội dung kèm đính kèm quá dài.'));
    input.value = draft;
    input.setSelectionRange(at, at);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  }
  return () => input.focus({ preventScroll: false });
}
function element(tag, css, content) {
  const node = document.createElement(tag);
  if (css) node.className = css;
  if (content !== undefined) node.textContent = content;
  return node;
}
function button(label) {
  const node = element('button', 'secondary', ui(label));
  node.type = 'button';
  return node;
}
function icon(name, size = 18) {
  const node = element('span', 'session-media-glyph');
  node.setAttribute('aria-hidden', 'true');
  node.innerHTML = renderUiIcon(name === 'play' ? 'media-play' : name, size);
  return node;
}
function mediaChoice(label, symbol, choices, onChange) {
  const control = element('details', 'session-media-formats session-media-choice');
  const trigger = element('summary', 'session-media-format-trigger');
  const current = element('span', 'session-media-format-value');
  const options = element('div', 'session-media-format-options');
  const rows = new Map();
  trigger.append(icon(symbol, 16), element('span', '', ui(label)), current);
  options.setAttribute('role', 'group');
  options.setAttribute('aria-label', ui(label));
  options.append(element('div', 'session-media-format-heading', ui(label)));
  for (const [value, text] of choices) {
    const choice = element('button', 'session-media-format-option session-media-format-choice');
    choice.type = 'button';
    const tick = element('span', 'session-media-format-all-mark');
    tick.setAttribute('aria-hidden', 'true');
    choice.append(tick, element('span', '', ui(text)));
    choice.onclick = () => { onChange(value); control.open = false; trigger.focus(); };
    rows.set(value, choice);
    options.append(choice);
  }
  control.append(trigger, options);
  return { control, setValue(value) {
    current.textContent = ui(choices.find(([key]) => key === value)?.[1] || choices[0][1]);
    for (const [key, choice] of rows) choice.setAttribute('aria-pressed', String(key === value));
  } };
}
function fileExtension(item) {
  const dot = item.format === 'folder' ? -1 : item.name.lastIndexOf('.');
  return dot > 0 ? item.name.slice(dot).toLowerCase() : '';
}
function fileThumbnail(item, extension) {
  const ext = extension.replace(/^\./, '').toUpperCase();
  const kind = item.format === 'folder' ? 'folder' : item.tab === 'images' ? 'image' : item.tab === 'videos' ? 'video' : item.tab === 'audio' ? 'audio'
    : ext === 'PDF' ? 'pdf' : ['XLSX', 'CSV'].includes(ext) ? 'sheet'
    : ['DOC', 'DOCX', 'ODT', 'RTF'].includes(ext) ? 'document'
    : ['MD', 'MARKDOWN'].includes(ext) ? 'markdown' : ext === 'PPTX' ? 'slides'
    : item.format === 'code' ? 'code' : ['TXT', 'JSON', 'LOG'].includes(ext) ? 'text' : 'file';
  const thumb = element('span', 'session-media-file-mark');
  thumb.dataset.kind = kind;
  thumb.setAttribute('aria-hidden', 'true');
  thumb.append(icon(kind, 28), element('span', 'session-media-type-badge', kind === 'folder' ? ui('Thư mục') : ext === 'MARKDOWN' ? 'MD' : ext.slice(0, 8) || 'FILE'));
  return thumb;
}
// Drafts do not need a network read just to display their type.
export function draftFileThumbnail(item) {
  const suffix = item.folder ? '' : fileExtension({ name: item.name });
  const tab = item.folder ? 'other' : /\.(?:svg|png|jpe?g|gif|webp|avif|heic|heif|bmp|tiff?)$/i.test(suffix) ? 'images'
    : /\.(?:mp4|m4v|mov|webm|mkv|avi|mpeg|mpg)$/i.test(suffix) ? 'videos'
      : audioMediaMime(item.name) ? 'audio' : 'other';
  return fileThumbnail({ tab, format: item.folder ? 'folder' : isSourceCodeMedia(item.name) ? 'code' : '' }, suffix);
}
function originBadge(origin) {
  if (origin !== 'user' && origin !== 'agent') return null;
  const badge = element('span', 'session-media-origin');
  badge.dataset.origin = origin;
  const label = ui(origin === 'user' ? 'Tệp bạn gửi' : 'Tệp từ agent');
  badge.title = label;
  badge.setAttribute('role', 'img');
  badge.setAttribute('aria-label', label);
  badge.append(icon(origin === 'agent' ? 'ai' : origin, origin === 'agent' ? 19 : 16));
  return badge;
}
function iconButton(name, label, file) {
  const control = element('button', 'session-media-icon');
  control.type = 'button'; control.title = ui(label);
  control.setAttribute('aria-label', ui(label) + (file ? ': ' + file : ''));
  control.append(icon(name, 16));
  return control;
}
function imageBlob(item, result) {
  if (item.format !== 'svg' || typeof result.text !== 'string') return result.blob;
  // SVG stays in an image element, not in the live DOM.
  const safe = DOMPurify.sanitize(result.text, {
    USE_PROFILES: { svg: true, svgFilters: true },
    FORBID_TAGS: ['script', 'style', 'foreignObject', 'animate', 'set', 'animateTransform'],
    FORBID_ATTR: ['style', 'href', 'xlink:href'],
  });
  const parsed = new DOMParser().parseFromString(safe, 'image/svg+xml');
  if (parsed.documentElement.localName !== 'svg' || parsed.querySelector('parsererror')) throw new Error(ui('Không đọc được ảnh SVG.'));
  parsed.documentElement.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  return new Blob([new XMLSerializer().serializeToString(parsed.documentElement)], { type: 'image/svg+xml' });
}
function videoThumbnail(source, signal, onMetadata) {
  return new Promise(resolve => {
    if (!source || signal.aborted) { resolve(null); return; }
    const video = element('video');
    const ownsURL = typeof source !== 'string';
    // The range endpoint supplies an authenticated same-origin URL. Let the
    // actual decoder determine support (some browsers report MOV as unknown).
    const url = ownsURL ? URL.createObjectURL(source) : source;
    let finished = false;
    const complete = result => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      signal.removeEventListener('abort', cancel);
      video.onloadedmetadata = video.onloadeddata = video.onseeked = video.onerror = null;
      video.removeAttribute('src'); video.load();
      if (ownsURL) URL.revokeObjectURL(url);
      resolve(result);
    };
    const cancel = () => complete(null);
    const timer = setTimeout(cancel, 7000);
    const capture = () => {
      if (finished || video.seeking || video.readyState < 2 || !video.videoWidth || !video.videoHeight) return;
      video.onloadeddata = video.onseeked = null;
      try {
        const canvas = element('canvas');
        const scale = Math.min(1, 256 / Math.max(video.videoWidth, video.videoHeight));
        canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
        canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
        canvas.getContext('2d').drawImage(video, 0, 0, canvas.width, canvas.height);
        canvas.toBlob(result => complete(result?.size <= 65536 ? result : null), 'image/jpeg', .72);
      } catch { cancel(); }
    };
    video.muted = true; video.playsInline = true; video.preload = 'auto';
    video.onerror = cancel;
    video.onloadedmetadata = () => {
      onMetadata?.({duration:video.duration,width:video.videoWidth,height:video.videoHeight});
      if (Number.isFinite(video.duration) && video.duration > .2) {
        try { video.currentTime = Math.min(.5, video.duration * .25); } catch { capture(); }
      }
    };
    video.onloadeddata = video.onseeked = capture;
    signal.addEventListener('abort', cancel, { once: true });
    video.src = url;
  });
}
// Read metadata from the same protected native media URL. Preload only
// metadata; do not fetch a full original just to populate a thumbnail badge.
function readNativeMetadata(source,format,signal){
  return new Promise(resolve=>{
    if(!source||signal.aborted)return resolve(null);
    const media=element(format==='image'?'img':format==='audio'?'audio':'video');let settled=false;
    const done=value=>{if(settled)return;settled=true;clearTimeout(timer);signal.removeEventListener('abort',cancel);media.onload=media.onloadedmetadata=media.onerror=null;media.removeAttribute('src');if(format!=='image')media.load();resolve(value);};
    const cancel=()=>done(null),timer=setTimeout(cancel,4500);
    signal.addEventListener('abort',cancel,{once:true});media.onerror=cancel;
    if(format==='image')media.onload=()=>done({width:media.naturalWidth,height:media.naturalHeight});
    else{media.preload='metadata';media.muted=true;media.onloadedmetadata=()=>done({width:media.videoWidth,height:media.videoHeight,duration:Number.isFinite(media.duration)?media.duration:null});}
    media.src=source;
  });
}
function mediaSpec(item,metadata){
  if(!metadata)return '';
  if(item.tab==='images'&&metadata.width>0&&metadata.height>0)return metadata.width+' × '+metadata.height;
  if(['videos','audio'].includes(item.tab)&&Number.isFinite(metadata.duration)&&metadata.duration>=0){const secs=Math.floor(metadata.duration),h=Math.floor(secs/3600),m=Math.floor(secs%3600/60);return (h?String(h).padStart(2,'0')+':':'')+String(m).padStart(2,'0')+':'+String(secs%60).padStart(2,'0');}
  return '';
}
function decode(part) {
  const raw = atob(part);
  const bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  return bytes;
}
export async function mediaData(api, endpoint, item, purpose, signal, progress) {
  const query = new URLSearchParams({ key: item.key, version: item.version, purpose });
  if (item.size > maximum) throw new Error(ui('Tệp phương tiện tối đa 64 MiB.'));
  let offset = 0, parts = [];
  for (let page = 0; page <= 128; page++) {
    query.set('offset', String(offset));
    const result = await api(endpoint + '/read?' + query, { signal });
    if (typeof result.text === 'string') return { text: result.text };
    if (typeof result.dataUrl === 'string' && /^data:image\/(?:png|jpeg|gif|webp);base64,[a-z0-9+/=]+$/i.test(result.dataUrl)) {
      const [kind, encoded] = result.dataUrl.split(',');
      const type = purpose === 'download' ? 'application/octet-stream' : kind.slice(5).split(';')[0];
      return { blob: new Blob([decode(encoded)], { type }) };
    }
    if (typeof result.data !== 'string' || result.data.length > 700000) break;
    const bytes = decode(result.data);
    if (offset + bytes.length > maximum) break;
    parts.push(bytes);
    if (result.next === null && offset + bytes.length === item.size) {
      return { blob: new Blob(parts, { type: purpose === 'download' ? 'application/octet-stream' : item.mime }) };
    }
    if (!bytes.length || result.next !== offset + bytes.length) break;
    offset = result.next;
    progress(offset, result.size);
  }
  throw new Error(ui('Không đọc được tệp phương tiện.'));
}

export function mountSessionMedia({ api, session, dialog, content, current, close, onReply, onLegacy, onDocument, initialSource, restoreState, checkpoint, origin, trigger: returnFocus, navigation, backHref, streamLocal = false, mediaEndpoint }) {
  const direct = Boolean(initialSource);
  let pendingSource = initialSource;
  const endpoint = mediaEndpoint || '/session-tools/' + encodeURIComponent(session.id) + '/media';
  let streaming = false;
  const streamURL = item => streaming && ['audio', 'video'].includes(item.format)
    ? '/api' + endpoint + '/stream?' + new URLSearchParams({ key: item.key, version: item.version }) : '';
  const lifetime = new AbortController(), urls = new Set(), selected = new Map();
  const path = sessionMediaSource(initialSource) || '';
  const directTab = audioMediaMime(path) ? 'audio' : /\.(?:mp4|m4v|mov|webm)$/i.test(path) ? 'videos' : 'images';
  const restoredTab = restoreState?.tab;
  let items = [], tab = restoredTab === 'all' || tabs.some(([id]) => id === restoredTab) ? restoredTab : direct ? directTab : 'all';
  let previewTimer = null, previewURL = null, loading = false, previewTrigger;
  let thumbs, thumbLinks = new Set(), restoring = restoreState, mediaLoaded = false;
  const posters = new Map(), metadataCache = new Map(), filters = new Map(), pages = new Map();
  const mediaKey=item=>JSON.stringify([item.key,item.version]);
  function rememberMetadata(item,metadata){
    if(!mediaSpec(item,metadata))return;
    if(metadataCache.size>=128&&!metadataCache.has(mediaKey(item)))metadataCache.delete(metadataCache.keys().next().value);
    metadataCache.set(mediaKey(item),metadata);
    for(const row of list.querySelectorAll('[data-media-key]'))if(row.dataset.mediaKey===item.key&&row.dataset.mediaVersion===String(item.version)){const badge=row.querySelector('.session-media-spec-badge');if(badge){badge.textContent=mediaSpec(item,metadata);badge.hidden=!badge.textContent;}}
  }
  const wideGrid = globalThis.matchMedia?.('(min-width: 1100px)');
  const desktopGrid = globalThis.matchMedia?.('(min-width: 721px)');
  if (Number.isSafeInteger(restoreState?.pageIndex) && restoreState.pageIndex >= 0) pages.set(tab, restoreState.pageIndex);
  const defaults = { query: '', formats: [], creator: '', sort: 'newest' };
  if (restoreState) filters.set(tab, {
    ...defaults,
    creator: creators.some(([value]) => value === restoreState.creator) ? restoreState.creator : '',
    sort: sortOrders.some(([value]) => value === restoreState.sort) ? restoreState.sort : 'newest',
    query: typeof restoreState.query === 'string' ? restoreState.query.slice(0, 200) : '',
    formats: Array.isArray(restoreState.formats) ? restoreState.formats.filter(value => typeof value === 'string').slice(0, 40) : restoreState.extension ? [restoreState.extension] : [],
  });
  const filter = () => filters.get(tab) || defaults;
  const inTab = item => tab === 'all' || item.tab === tab;
  const collator = new Intl.Collator(locale(), { numeric: true, sensitivity: 'base' });
  const rememberReturn = () => checkpoint?.({
    tab, ...filter(), pageIndex: pages.get(tab) || 0, ...(direct ? { source: initialSource } : {}), scroll: content.scrollTop || 0,
    selected: [...selected.values()].slice(0, 12).map(({ key, version }) => ({ key, version })),
  });
  const batch = button('Phản hồi cho agent');
  const bar = element('div', 'session-media-tabs');
  bar.setAttribute('role', 'group'); bar.setAttribute('aria-label', ui('Loại tệp'));
  const status = element('p', 'session-tool-help'); status.setAttribute('role', 'status');
  const list = element('div', 'session-media-list');
  const preview = direct ? dialog : element('dialog', 'session-media-preview');
  preview.classList.add('session-media-stable-preview');
  preview.setAttribute('aria-label', ui('Xem trước'));
  preview.tabIndex = -1;
  const wrap = element('div', 'session-media-actions');
  wrap.append(bar, batch);
  const mobileReply = element('footer', 'session-media-mobile-reply');
  mobileReply.hidden = true;
  function positionReply() {
    if (direct || !onReply) return;
    const mobile = desktopGrid?.matches === false;
    const target = mobile ? mobileReply : wrap;
    if (batch.parentElement !== target) target.append(batch);
    mobileReply.hidden = !mobile;
  }
  const filtersBar = element('div', 'session-media-filters');
  const filterLabel = element('div', 'session-media-filter-label');
  filterLabel.append(icon('filter', 19), element('span', '', ui('Bộ lọc')));
  const filterToggle = element('button', 'session-media-filter-toggle');
  filterToggle.type = 'button';
  filterToggle.setAttribute('aria-expanded', 'false');
  filterToggle.append(icon('filter', 19), element('span', '', ui('Bộ lọc')));
  const searchBox = element('div', 'session-media-search');
  const search = element('input');
  search.type = 'search'; search.autocomplete = 'off'; search.maxLength = 200;
  search.placeholder = ui('Tìm theo tên tệp…'); search.setAttribute('aria-label', ui('Tìm theo tên tệp'));
  searchBox.append(icon('search', 18), search);
  const creatorMenu = mediaChoice('Tạo bởi', 'creator', creators, creator => {
    updateFilter({ creator }); creatorMenu.setValue(creator);
  });
  const sortMenu = mediaChoice('Sắp xếp', 'sort', sortOrders, sort => {
    updateFilter({ sort }); sortMenu.setValue(sort);
  });
  sortMenu.control.classList.add('session-media-sort');
  const extensions = element('details', 'session-media-formats');
  const formatTrigger = element('summary', 'session-media-format-trigger');
  const formatCount = element('span', 'session-media-format-count');
  const formatValue = element('span', 'session-media-format-value', ui('Tất cả'));
  formatTrigger.append(icon('format', 16), element('span', '', ui('Định dạng')), formatValue, formatCount);
  const formatOptions = element('div', 'session-media-format-options');
  formatOptions.setAttribute('role', 'group'); formatOptions.setAttribute('aria-label', ui('Chọn định dạng'));
  extensions.append(formatTrigger, formatOptions);
  const pager = element('nav', 'session-media-pagination');
  pager.hidden = true; pager.setAttribute('aria-label', ui('Trang tệp phương tiện'));
  const previous = button('Trang trước'), next = button('Trang sau');
  const pageStatus = element('span'); pageStatus.setAttribute('aria-live', 'polite');
  pager.append(previous, pageStatus, next);
  const filterMenus = [extensions, creatorMenu.control, sortMenu.control];
  filtersBar.append(filterLabel, filterToggle, searchBox, ...filterMenus);
  filterToggle.onclick = () => {
    const open = filterToggle.getAttribute('aria-expanded') !== 'true';
    filterToggle.setAttribute('aria-expanded', String(open));
    filtersBar.dataset.expanded = String(open);
    if (!open) for (const menu of filterMenus) menu.open = false;
  };
  function changePage(delta) {
    pages.set(tab, Math.max(0, (pages.get(tab) || 0) + delta));
    content.scrollTop = 0; renderList();
  }
  previous.onclick = () => changePage(-1); next.onclick = () => changePage(1);
  function changeGrid() { if (!direct && current()) { positionReply(); render(); } }
  if (!direct) {
    desktopGrid?.addEventListener('change', changeGrid);
    wideGrid?.addEventListener('change', changeGrid);
  }
  if (direct) {
    const initialName = path && !/^harbor-(?:image|file|folder):/.test(path)
      ? path.replace(/^output:/, '').split(/[\\/]/).pop() : ui('Tệp phương tiện');
    const { box, actions, body } = createFileViewerFrame({ name: initialName, tab: 'other' });
    const cancel = viewerAction('close', 'Đóng'); cancel.onclick = dismissPreview;
    status.classList.add('session-media-preview-pending');
    status.dataset.loading = 'true';
    body.append(status); actions.append(cancel); dialog.append(box);
  } else { content.append(wrap, filtersBar, status, list, pager); dialog.append(mobileReply, preview); positionReply(); }
  function updateFilter(change) {
    filters.set(tab, { ...filter(), ...change }); pages.delete(tab); renderList();
  }
  search.oninput = () => updateFilter({ query: search.value });
  function closeFormats(event) {
    for (const menu of filterMenus) if (menu.open && !menu.contains(event.target)) menu.open = false;
  }
  document.addEventListener('pointerdown', closeFormats);
  for (const menu of filterMenus) {
    const trigger = menu.querySelector('summary');
    trigger.addEventListener('click', () => {
      for (const other of filterMenus) if (other !== menu) other.open = false;
    });
    menu.addEventListener('keydown', event => {
      if (event.key !== 'Escape' || !menu.open) return;
      event.preventDefault(); event.stopPropagation(); menu.open = false; trigger.focus();
    });
  }
  if (!onReply) batch.hidden = true;
  function forgetPreview(restoreFocus = false) {
    previewTimer?.abort(); previewTimer = null;
    if (!direct && preview.open) preview.close();
    preview.replaceChildren();
    if (previewURL) { URL.revokeObjectURL(previewURL); urls.delete(previewURL); previewURL = null; }
    const target = previewTrigger; previewTrigger = null;
    if (restoreFocus && target?.isConnected) target.focus({ preventScroll: true });
  }
  function dismissPreview() {
    if (direct) {
      close();
      if (returnFocus?.isConnected) returnFocus.focus({ preventScroll: true });
    } else { forgetPreview(true); navigation?.exitPreview(); }
  }
  function stopThumbs() {
    thumbs?.controller.abort(); thumbs?.observer?.disconnect(); thumbs = null;
    for (const url of thumbLinks) URL.revokeObjectURL(url);
    thumbLinks.clear();
  }
  function queueThumb(item, tile) {
    if (!thumbs?.observer) return;
    if (!streaming || !['image', 'video'].includes(item.format) || !item.size || item.size > maximum) return;
    thumbs.items.set(tile, item);
    thumbs.observer.observe(tile);
  }
  function setupThumbs() {
    stopThumbs();
    if (!globalThis.IntersectionObserver) return;
    const state = { controller: new AbortController(), items: new Map(), pending: [], working: 0 };
    thumbs = state;
    async function next() {
      if (thumbs !== state || state.working >= 3 || !state.pending.length) return;
      const [tile, item] = state.pending.shift();
      state.working++;
      try {
        const cacheKey = JSON.stringify([item.key, item.version]);
        let blob = posters.get(cacheKey);
        if (!blob) {
          const query = new URLSearchParams({ key: item.key, version: item.version });
          const response = await fetch('/api' + endpoint + '/thumbnail?' + query, { signal: state.controller.signal });
          if (response.status === 200 && response.headers.get('content-type') === 'image/jpeg') blob = await response.blob();
          else if (response.status === 204 && item.format === 'video') {
            // A local poster may be unavailable without FFmpeg or when an
            // MP4/MOV needs metadata beyond the bounded decoder prefix.
            // Reuse the checked HTTP range URL; never download through /read.
            blob = await videoThumbnail(streamURL(item), state.controller.signal,metadata=>{if(thumbs===state)rememberMetadata(item,metadata);});
          } else return;
          if (thumbs !== state || !tile.isConnected || !blob?.size || blob.size > 65536) return;
          if (posters.size >= 24) posters.delete(posters.keys().next().value);
          posters.set(cacheKey, blob);
        }
        const src = URL.createObjectURL(blob); thumbLinks.add(src);
        const image = element('img', 'session-media-thumbnail'); image.alt = '';
        if (item.tab === 'videos') image.classList.add('session-media-video-thumbnail');
        image.onload = () => { if (thumbs === state && tile.isConnected) tile.replaceChildren(image); };
        image.onerror = () => { URL.revokeObjectURL(src); thumbLinks.delete(src); };
        image.src = src;
        if(item.format==='video'&&!metadataCache.has(cacheKey)){
          const metadata=await readNativeMetadata(streamURL(item),'video',state.controller.signal);
          if(thumbs===state&&tile.isConnected&&metadata)rememberMetadata(item,metadata);
        }
      } catch {} finally { state.working--; void next(); }
    }
    state.observer = new IntersectionObserver(entries => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        state.observer.unobserve(entry.target);
        const item = state.items.get(entry.target); state.items.delete(entry.target);
        if (item) state.pending.push([entry.target, item]);
      }
      for (let i = 0; i < 3; i++) void next();
    }, { root: content, rootMargin: '140px' });
  }
  preview.addEventListener('cancel', event => { event.preventDefault(); event.stopPropagation(); dismissPreview(); });
  preview.onclick = event => { if (event.target === preview) dismissPreview(); };
  dialog.addEventListener('close', () => {
    lifetime.abort();if(infoDialog?.open)infoDialog.close(); document.removeEventListener('pointerdown', closeFormats);
    if (!direct) {
      desktopGrid?.removeEventListener('change', changeGrid);
      wideGrid?.removeEventListener('change', changeGrid);
    }
    stopThumbs(); posters.clear(); metadataCache.clear(); forgetPreview();
    for (const url of urls) URL.revokeObjectURL(url);
    urls.clear();
  }, { once: true });
  const message = value => { if (current()) status.textContent = value; };
  const percentage = (done, size) => message(ui('Đang đọc tệp…') + ' ' + (size ? Math.round(done / size * 100) + '%' : ''));
  const updateBatch = () => {
    batch.replaceChildren(icon('reply', 16), document.createTextNode(ui('Phản hồi cho agent') + (selected.size ? ' (' + selected.size + ')' : '')));
    batch.disabled = !selected.size || loading;
  };
  async function reply(files, onError = message) {
    if (!onReply || loading || !files.length) return;
    if (files.length > 12) { message(ui('Mỗi lượt phản hồi hỗ trợ tối đa 12 tệp.')); return; }
    loading = true; updateBatch();
    try {
      const refs = await Promise.all(files.map(async file => {
        const ref = await api(endpoint + '/read?' + new URLSearchParams({ key: file.key, version: file.version, purpose: 'reply' }), { signal: lifetime.signal });
        return { ...ref, source: ref.source || file.key };
      }));
      if (!current()) return;
      const focus = onReply(session, refs);
      close(); focus?.();
    } catch (error) { onError(error.message); }
    finally { loading = false; updateBatch(); }
  }
  async function download(item, onError = message) {
    try {
      message(ui('Đang đọc tệp…'));
      const { blob } = await mediaData(api, endpoint, item, 'download', lifetime.signal, percentage);
      if (!current()) return;
      const url = URL.createObjectURL(blob);
      urls.add(url);
      const link = document.createElement('a'); link.href = url; link.download = item.name;
      rememberReturn();
      (preview.open ? preview : dialog).append(link); link.click(); link.remove();
      setTimeout(() => { URL.revokeObjectURL(url); urls.delete(url); }, 30_000);
      message('');
    } catch (error) { onError(error.message); }
  }
  async function openInNewTab(item) {
    // Open synchronously from the click. Do not navigate to a path supplied by an agent
    // or serve unknown file contents as active HTML.
    rememberReturn();
    const tabWindow = window.open('about:blank', '_blank');
    if (!tabWindow) {
      message(ui('Trình duyệt đã chặn tab mới. Hãy dùng nút tải xuống.'));
      return;
    }
    tabWindow.opener = null;
    const doc = tabWindow.document;
    doc.documentElement.lang = document.documentElement.lang;
    doc.title = item.name;
    const main = doc.createElement('main');
    main.style.cssText = 'font:16px/1.5 system-ui; max-width:40rem; margin:10vh auto; padding:1.25rem; overflow-wrap:anywhere; color-scheme:light dark';
    const title = doc.createElement('h1'); title.textContent = item.name;
    const detail = doc.createElement('p'); detail.setAttribute('role', 'status');
    detail.textContent = ui('Đang đọc tệp…');
    main.append(title, detail);
    if (backHref) {
      const back = doc.createElement('a');
      back.href = backHref; back.textContent = ui('Quay lại phiên');
      back.style.cssText = 'display:inline-block;margin:0 1rem .75rem 0';
      back.onclick = event => {
        if (!current()) return;
        event.preventDefault(); globalThis.focus?.(); tabWindow.close();
      };
      main.append(back);
    }
    doc.body.append(main);
    try {
      // Only safe native preview types are rendered in the new tab; unknown
      // formats continue through the existing download-only flow.
      if(['image','svg','video','audio'].includes(item.format)&&item.size<=maximum){
        const stream=streamURL(item);let source=stream?new URL(stream,location.origin).href:null;
        if(!source){const data=await mediaData(api,endpoint,item,'preview',undefined,()=>{});const blob=imageBlob(item,data);if(!blob)throw new Error('Missing preview');source=tabWindow.URL.createObjectURL(blob);tabWindow.addEventListener('pagehide',()=>tabWindow.URL.revokeObjectURL(source),{once:true});}
        if(tabWindow.closed||tabWindow.document!==doc)return;
        const media=doc.createElement(item.tab==='images'?'img':item.format==='audio'?'audio':'video');media.src=source;media.style.cssText='display:block;max-width:100%;max-height:75vh;margin:1rem auto;';
        if(media.tagName==='IMG')media.alt=item.name;else{media.controls=true;media.preload='metadata';media.playsInline=true;}
        detail.textContent='';main.append(media);return;
      }
      // Keep this new tab independent from the gallery lifecycle.
      const { blob } = await mediaData(api, endpoint, item, 'download', undefined, (done, size) => {
        if (size) detail.textContent = ui('Đang đọc tệp…') + ' ' + Math.round(done / size * 100) + '%';
      });
      if (tabWindow.closed || tabWindow.document !== doc) return;
      const save = doc.createElement('a');
      save.href = tabWindow.URL.createObjectURL(blob);
      save.download = item.name; save.textContent = ui('Tải xuống');
      detail.textContent = ui('Tệp này không xem trước được. Nếu chưa tải xuống, bấm nút bên dưới.');
      main.append(save); save.click();
    } catch {
      detail.textContent = ui('Không đọc được tệp phương tiện.');
    }
  }
  let infoDialog=null;
  function showFileInfo(item,trigger){
    if(infoDialog?.open)infoDialog.close();
    const info=element('dialog','session-media-info-dialog');infoDialog=info;
    info.setAttribute('aria-label',ui('Thông tin tệp'));
    const header=element('header','session-media-info-header');header.append(element('strong','',ui('Thông tin tệp')));
    const dismiss=iconButton('close','Đóng');dismiss.onclick=()=>info.close();header.append(dismiss);
    const body=element('div','session-media-info-body'),name=element('strong','session-media-info-name',item.name),dl=element('dl');
    body.append(name,dl);
    const add=(label,value)=>dl.append(element('dt','',ui(label)),element('dd','',value));
    add('Định dạng',fileExtension(item).slice(1).toUpperCase()||ui('Khác'));add('Kích thước tệp',formatViewerSize(item.size));add('Tạo bởi',itemOrigin(item)==='agent'?'AI':itemOrigin(item)==='user'?ui('Bạn'):ui('Không rõ'));
    const specLabel=item.tab==='images'?'Kích thước ảnh':'Thời lượng',spec=element('dd');
    if(['images','videos','audio'].includes(item.tab)){dl.append(element('dt','',ui(specLabel)),spec);spec.textContent=mediaSpec(item,metadataCache.get(mediaKey(item)))||ui('Chưa có thông tin');}
    const footer=element('footer','session-media-info-footer'),copy=button('Sao chép tên'),view=button('Xem kết quả');
    copy.onclick=async()=>{try{await navigator.clipboard.writeText(item.name);copy.textContent=ui('Đã sao chép');}catch{const range=document.createRange();range.selectNodeContents(name);getSelection()?.removeAllRanges();getSelection()?.addRange(range);}};
    view.disabled=item.size>maximum;view.onclick=()=>{info.close();item.format==='download'?openInNewTab(item):show(item,trigger);};footer.append(copy,view);info.append(header,body,footer);dialog.append(info);
    const controller=new AbortController(),abort=()=>controller.abort();lifetime.signal.addEventListener('abort',abort,{once:true});info.addEventListener('close',()=>{abort();lifetime.signal.removeEventListener('abort',abort);info.remove();if(infoDialog===info)infoDialog=null;if(trigger?.isConnected)trigger.focus({preventScroll:true});},{once:true});info.showModal();
    if(!metadataCache.has(mediaKey(item))&&['image','video','audio'].includes(item.format)&&item.size<=maximum){
      (async()=>{let url=null;try{
        let source=streamURL(item);
        // Fetch the original image only on explicit info request, bounded by the
        // existing image preview size. Remote video never downloads for metadata.
        if(!source&&item.format==='image'&&item.size<=16*1024*1024){const data=await mediaData(api,endpoint,item,'preview',controller.signal,()=>{});if(data.blob)source=url=URL.createObjectURL(data.blob);}
        const metadata=await readNativeMetadata(source,item.format,controller.signal);if(metadata&&!controller.signal.aborted){rememberMetadata(item,metadata);spec.textContent=mediaSpec(item,metadata)||ui('Chưa có thông tin');}
      }catch{}finally{if(url)URL.revokeObjectURL(url);}})();
    }
  }
  async function show(item, trigger, { playOnOpen = false } = {}) {
    forgetPreview();
    previewTrigger = trigger;
    const controller = new AbortController(); previewTimer = controller;
    if (!preview.open) preview.showModal();
    if (!direct) navigation?.enterPreview();
    const badge = originBadge(origin || item.origin);
    const { box, actions, body: panel } = createFileViewerFrame(item, badge);
    preview.append(box);
    const hide = viewerAction('close', 'Đóng');
    const save = viewerAction('download', 'Tải xuống');
    hide.onclick = dismissPreview;
    if (item.format === 'folder') {
      panel.append(element('p', 'session-tool-help', ui(item.device === 'host' ? 'Thư mục từ máy chủ' : 'Thư mục từ thiết bị')));
      actions.append(hide);
      return;
    }
    save.disabled = item.size > maximum;
    save.onclick = async () => {
      save.disabled = true;
      try { await download(item, error => { if (previewTimer === controller) showError(error); }); }
      finally { save.disabled = false; }
    };
    actions.append(save);
    if (onReply) {
      const respond = viewerAction('reply', 'Phản hồi cho agent');
      respond.onclick = async () => {
        respond.disabled = true;
        try { await reply([item], showError); } finally { respond.disabled = false; }
      };
      actions.append(respond);
    }
    const open = viewerAction('external', 'Mở từ thiết bị');
    open.disabled = item.size > maximum;
    open.onclick = () => openInNewTab(item);
    actions.append(open, hide);
    const pending = element('p', 'session-tool-help session-media-preview-pending', ui('Đang đọc tệp…'));
    pending.setAttribute('role', 'status'); pending.dataset.loading = 'true';
    panel.append(pending);
    preview.focus({ preventScroll: true });
    function showError(error) {
      if (previewTimer !== controller) return;
      pending.dataset.loading = 'false';
      pending.classList.remove('session-media-preview-buffering');
      pending.textContent = error;
      if (!pending.isConnected) panel.append(pending);
    }
    function waitForMedia(media, event) {
      const ready = media.tagName === 'IMG' ? media.complete && media.naturalWidth > 0 : media.readyState >= 1;
      if (ready) return;
      pending.dataset.loading = 'true';
      // Keep native playback controls usable even if the browser defers
      // preload until a user gesture (particularly mobile Safari).
      pending.classList.toggle('session-media-preview-buffering', media.tagName !== 'IMG');
      panel.append(pending);
      media.addEventListener(event, () => {
        if (previewTimer === controller && pending.dataset.loading === 'true') pending.remove();
      }, { once: true, signal: controller.signal });
      if (media.tagName === 'IMG') {
        media.addEventListener('error', () => showError(ui('Tệp này chỉ hỗ trợ tải xuống.')), { once: true, signal: controller.signal });
      }
    }
    function useNativePreview() {
      const standalone = viewerAction('external', 'Mở từ thiết bị', previewURL);
      standalone.onclick = rememberReturn;
      open.replaceWith(standalone);
    }
    if (item.format === 'download' || item.size > maximum) {
      showError(ui(item.size > maximum ? 'Tệp phương tiện tối đa 64 MiB.' : 'Tệp này chỉ hỗ trợ tải xuống.'));
      return;
    }
    try {
      const stream = streamURL(item);
      const result = stream ? {} : await mediaData(api, endpoint, item, 'preview', controller.signal, (done, size) => {
        if (size) pending.textContent = ui('Đang đọc tệp…') + ' ' + Math.round(done / size * 100) + '%';
      });
      if (!current() || previewTimer !== controller) return;
      pending.remove();
      if (item.format === 'svg' && typeof result.text === 'string') {
        previewURL = URL.createObjectURL(imageBlob(item, result)); urls.add(previewURL);
        const image = element('img', 'session-media-image session-media-svg'); image.alt = item.name; image.src = previewURL;
        panel.append(image); waitForMedia(image, 'load'); return;
      }
      if (typeof result.text === 'string') {
        if (item.format === 'markdown') {
          const article = element('article', 'session-document-body chat-markdown');
          article.innerHTML = renderMarkdown(result.text);
          for (const anchor of article.querySelectorAll('a')) anchor.removeAttribute('href');
          panel.append(article);
        } else panel.append(element('pre', 'session-media-text' + (item.format === 'code' ? ' session-media-code' : ''), result.text || ui('Tệp không có văn bản để xem trước.')));
        return;
      }
      previewURL = stream || URL.createObjectURL(result.blob);
      if (!stream) urls.add(previewURL);
      if (item.tab === 'images') {
        const image = element('img', 'session-media-image'); image.alt = item.name; image.addEventListener('load',()=>rememberMetadata(item,{width:image.naturalWidth,height:image.naturalHeight}),{once:true,signal:controller.signal}); image.src = previewURL; panel.append(image); waitForMedia(image, 'load'); useNativePreview();
      } else if (item.tab === 'audio') {
        const stage = element('div', 'session-file-audio-stage');
        const mark = element('div', 'session-file-audio-mark'); mark.append(icon('audio', 38));
        const player = element('audio', 'session-media-audio');
        player.controls = true; player.preload = 'metadata'; player.addEventListener('loadedmetadata',()=>rememberMetadata(item,{duration:player.duration}),{once:true,signal:controller.signal}); player.src = previewURL;
        if (stream) controller.signal.addEventListener('abort', () => { player.removeAttribute('src'); player.load(); }, { once: true });
        player.setAttribute('aria-label', ui('Nghe âm thanh') + ': ' + item.name);
        player.onerror = () => showError(ui('Trình duyệt không phát được âm thanh này. Hãy tải xuống để mở.'));
        stage.append(mark, player); panel.append(stage); waitForMedia(player, 'loadedmetadata'); useNativePreview();
      } else if (item.tab === 'videos') {
        const stage = element('div', 'session-file-video-stage');
        const video = element('video', 'session-media-video');
        video.playsInline = true; video.preload = 'metadata'; video.addEventListener('loadedmetadata',()=>rememberMetadata(item,{duration:video.duration,width:video.videoWidth,height:video.videoHeight}),{once:true,signal:controller.signal}); video.src = previewURL;
        if (stream) controller.signal.addEventListener('abort', () => { video.removeAttribute('src'); video.load(); }, { once: true });
        const play = element('button', 'session-file-play');
        play.type = 'button'; play.setAttribute('aria-label', ui('Phát video')); play.title = ui('Phát video');
        play.innerHTML = '<svg width="25" height="25" viewBox="0 0 24 24" aria-hidden="true" fill="currentColor"><path d="M8 4.9a1 1 0 0 1 1.52-.85l10.2 7.1a1 1 0 0 1 0 1.7l-10.2 7.1A1 1 0 0 1 8 19.1Z"/></svg>';
        play.onclick = () => {
          video.controls = true;
          void video.play().catch(() => { if (!controller.signal.aborted) video.controls = false; });
        };
        video.onplay = () => { play.hidden = true; video.controls = true; };
        video.onerror = () => {
          if (previewTimer !== controller) return;
          play.hidden = true;
          showError(ui('Trình duyệt không phát được video này. Hãy tải xuống để mở.'));
        };
        stage.append(video, play); panel.append(stage); waitForMedia(video, 'loadedmetadata'); useNativePreview();
        if (playOnOpen) play.onclick();
        const cacheKey = JSON.stringify([item.key, item.version]);
        const frame = posters.get(cacheKey) || (!stream && await videoThumbnail(result.blob, controller.signal));
        if (frame && current() && previewTimer === controller && video.paused) {
          const poster = URL.createObjectURL(frame);
          video.poster = poster;
          controller.signal.addEventListener('abort', () => URL.revokeObjectURL(poster), { once: true });
        }
      } else if (item.format === 'pdf') {
        const pdf = element('section', 'session-media-pdf-pages-root', ui('Đang đọc tệp…'));
        panel.append(pdf);
        useNativePreview();
        const { showMediaPdf } = await import('./media-pdf.js');
        if (current() && previewTimer === controller) await showMediaPdf(pdf, result.blob, controller.signal);
      }
    } catch (error) {
      if (current() && previewTimer === controller) {
        showError(error.message || ui('Không xem trước được PDF.'));

      }
    }
  }
  function render() {
    const mobile = desktopGrid?.matches === false;
    const categories = mobile ? [['all', 'Tất cả', null], ...tabs] : tabs;
    bar.replaceChildren(...categories.map(([id, label, symbol]) => {
      const control = button(label);
      const count = id === 'all' ? items.length : items.filter(item => item.tab === id).length;
      if (mobile) {
        control.classList.add('session-media-mobile-category');
        control.replaceChildren(...(symbol ? [icon(symbol, 13)] : []), element('span','session-media-category-label',ui(label)), element('span','session-media-category-count',String(count)));
        control.setAttribute('aria-label', ui(label) + ' (' + count + ')');
      } else control.replaceChildren(icon(symbol, 18), document.createTextNode(ui(label) + ' (' + count + ')'));
      control.setAttribute('aria-pressed', String(id === tab));
      control.onclick = () => {
        const nextTab = tab === id ? 'all' : id;
        if (nextTab === 'all') { filters.delete('all'); pages.delete('all'); }
        forgetPreview();
        for (const menu of filterMenus) menu.open = false;
        tab = nextTab; content.scrollTop = 0; render();
      };
      return control;
    }));
    const choices = [...new Set(items.filter(inTab).map(item => fileExtension(item)).filter(Boolean))].sort();
    const active = filter();
    search.value = active.query;
    creatorMenu.setValue(active.creator);
    sortMenu.setValue(active.sort);
    // Restore the saved selection only after we know the tab's available formats.
    if (mediaLoaded) filters.set(tab, { ...active, formats: active.formats.filter(value => choices.includes(value)) });
    const all = element('button', 'session-media-format-option session-media-format-choice session-media-format-all');
    all.type = 'button';
    const allMark = element('span', 'session-media-format-all-mark');
    allMark.setAttribute('aria-hidden', 'true');
    all.append(allMark, element('span', '', ui('Tất cả')));
    const checks = new Map();
    const syncFormats = () => {
      const values = filter().formats;
      formatCount.textContent = String(values.length);
      formatCount.hidden = !values.length;
      formatValue.hidden = Boolean(values.length);
      all.setAttribute('aria-pressed', String(!values.length));
      for (const [value, field] of checks) field.checked = values.includes(value);
    };
    const setFormats = formats => {
      updateFilter({ formats }); syncFormats();
    };
    all.onclick = () => setFormats([]);
    formatOptions.replaceChildren(element('div', 'session-media-format-heading', ui('Chọn định dạng')), all, ...choices.map(value => {
      const label = element('label', 'session-media-format-option');
      const check = element('input'); check.type = 'checkbox';
      checks.set(value, check);
      check.onchange = () => {
        const formats = new Set(filter().formats);
        if (check.checked) formats.add(value); else formats.delete(value);
        setFormats([...formats]);
      };
      label.append(check, element('span', '', value)); return label;
    }));
    if (!choices.length) extensions.open = false;
    extensions.hidden = false;
    syncFormats();
    renderList();
  }
  function renderList() {
    setupThumbs();
    const active = filter();
    const terms = active.query.toLocaleLowerCase().trim().split(/\s+/).filter(Boolean);
    const rows = items.filter(item => inTab(item)
      && (!active.formats.length || active.formats.includes(fileExtension(item)))
      && (!active.creator || active.creator === itemOrigin(item))
      && terms.every(term => item.name.toLocaleLowerCase().includes(term)));
    rows.sort((a, b) => {
      if (active.sort === 'name' || active.sort === 'name-desc') {
        return collator.compare(a.name, b.name) * (active.sort === 'name' ? 1 : -1);
      }
      const at = itemTime(a), bt = itemTime(b);
      if (!at || !bt) return Number(!at) - Number(!bt);
      return active.sort === 'oldest' ? at - bt : bt - at;
    });
    const perPage = wideGrid?.matches ? 32 : desktopGrid?.matches ? 24 : 0;
    const pageCount = perPage ? Math.max(1, Math.ceil(rows.length / perPage)) : 1;
    const page = Math.min(pages.get(tab) || 0, pageCount - 1);
    if (perPage) pages.set(tab, page);
    pager.hidden = pageCount <= 1;
    previous.disabled = page === 0; next.disabled = page + 1 >= pageCount;
    pageStatus.textContent = (page + 1) + ' / ' + pageCount;
    const visibleRows = perPage ? rows.slice(page * perPage, (page + 1) * perPage) : rows;
    list.replaceChildren(...visibleRows.map(item => {
      const row = element('article', 'session-media-item'); row.dataset.mediaKey = item.key;row.dataset.mediaVersion=item.version;
      const tile = element('div', 'session-media-tile');
      const folder = item.format === 'folder';
      const dot = folder ? -1 : item.name.lastIndexOf('.');
      const title = dot > 0 ? item.name.slice(0, dot) : item.name;
      const extension = fileExtension(item);
      const standalone = item.format === 'download';
      const playOnOpen = !standalone && item.tab === 'videos';
      const label = standalone ? 'Mở từ thiết bị' : playOnOpen ? 'Phát video'
        : item.tab === 'audio' ? 'Nghe âm thanh' : 'Xem trước';
      const view = element('button', 'session-media-thumb');
      view.type = 'button'; view.disabled = item.size > maximum;
      view.setAttribute('aria-label', ui(label) + ': ' + item.name);
      view.title = ui(view.disabled ? 'Tệp phương tiện tối đa 64 MiB.' : label);
      view.onclick = () => standalone ? openInNewTab(item) : show(item, view, { playOnOpen });
      view.append(fileThumbnail(item, extension));
      queueThumb(item, view);
      tile.append(view);
      if (playOnOpen && !view.disabled) {
        const play = element('span', 'session-media-thumbnail-play');
        play.setAttribute('aria-hidden', 'true');
        play.append(icon('play', 19));
        tile.append(play);
      }
      if (!folder) {
        const controls = element('div', 'session-media-tile-controls');
        if (onReply) {
          const label = element('label', 'session-media-pick'), pick = element('input');
          pick.type = 'checkbox'; pick.checked = selected.has(item.key); pick.setAttribute('aria-label', ui('Chọn tệp ') + item.name);
          pick.onchange = () => {
            if (pick.checked) selected.set(item.key, item); else selected.delete(item.key);
            row.dataset.selected = String(pick.checked); updateBatch();
          };
          row.dataset.selected = String(pick.checked);
          label.append(pick); controls.append(label);
        }
        const actions = element('div', 'session-media-row-actions');
        const save = iconButton('download', 'Tải xuống', item.name);
        save.disabled = item.size > maximum;
        save.onclick = () => download(item);
        actions.append(save);
        if (onReply) {
          const use = iconButton('reply', 'Phản hồi', item.name);
          use.onclick = () => reply([...new Map([...selected, [item.key, item]]).values()]);
          actions.append(use);
        }else{
          const use=iconButton('reply','Mở phiên để phản hồi cho agent.',item.name);use.disabled=true;actions.append(use);
        }
        const external=iconButton('external','Mở trong tab mới',item.name);external.disabled=item.size>maximum;external.onclick=()=>openInNewTab(item);actions.append(external);
        const more=iconButton('more','Thông tin tệp',item.name);more.onclick=()=>showFileInfo(item,more);actions.append(more);
        controls.append(actions); tile.append(controls);
        const badges=element('div','session-media-thumb-badges');
        const formatBadge=element('span','session-media-format-badge');formatBadge.append(icon(item.tab==='images'?'image':item.tab==='videos'?'film':item.tab==='audio'?'audio':'file',12),element('span','',extension.replace(/^\./,'').toUpperCase().slice(0,8)||'FILE'));
        const specBadge=element('span','session-media-spec-badge',mediaSpec(item,metadataCache.get(mediaKey(item))));specBadge.hidden=!specBadge.textContent;badges.append(formatBadge,specBadge);tile.append(badges);
      }
      const caption = element('div', 'session-media-caption');
      const name = element('span', 'session-media-name', title); name.title = item.name;
      const type = element('div', 'session-media-caption-type');
      const size = formatViewerSize(item.size);
      type.append(element('small', 'session-media-extension', [folder ? ui('Thư mục') : extension, size].filter(Boolean).join(' · ')));
      const badge = originBadge(itemOrigin(item));
      if (badge && itemOrigin(item) === 'agent') {
        badge.title = ui('Do AI tạo'); badge.setAttribute('aria-label', ui('Do AI tạo'));
        badge.append(element('span', 'session-media-ai-text', 'AI'));
      }
      if (badge) type.append(badge);
      caption.append(name, type);
      row.append(tile, caption);
      return row;
    }));
    if (!rows.length) list.append(element('p', 'session-tool-help', ui(active.query.trim() || active.formats.length || active.creator ? 'Không tìm thấy tệp phù hợp.'
      : tab === 'all' ? 'Phiên này chưa có tệp.' : 'Chưa có tệp trong mục này.')));
    updateBatch();
  }
  async function refresh() {
    message(ui('Đang tải tệp phương tiện…'));
    try {
      const result = await api(endpoint, { signal: lifetime.signal });
      if (!current()) return;
      streaming = streamLocal && result.rangeStreaming === true;
      items = Array.isArray(result.items) ? result.items : [];
      mediaLoaded = true;
      for (const [key, old] of selected) if (!items.some(item => item.key === key && item.version === old.version)) selected.delete(key);
      if (Array.isArray(restoring?.selected)) {
        for (const saved of restoring.selected.slice(0, 12)) {
          const item = items.find(row => row.key === saved?.key && row.version === saved?.version);
          if (item) selected.set(item.key, item);
        }
      }
      const target = pendingSource && findSessionMedia(items, pendingSource);
      if (target) {
        pendingSource = null; tab = target.tab; if (!direct) render(); message(''); void show(target);
      } else if (pendingSource && onDocument && isDocumentLink(pendingSource)) {
        const source = pendingSource; pendingSource = null;
        onDocument(source);
      } else {
        if (!direct) render();
        if (Number.isFinite(restoring?.scroll)) content.scrollTop = Math.max(0, restoring.scroll);
        restoring = null;
        if (direct) status.dataset.loading = 'false';
        message(pendingSource ? ui('Không tìm thấy tệp này trong danh sách phương tiện của phiên.') : '');
      }
    } catch (error) {
      if (current() && error.code === 'API_NOT_FOUND' && onLegacy) onLegacy(session);
      else {
        if (direct) status.dataset.loading = 'false';
        message(error.message);
      }
    }
  }
  batch.onclick = () => reply([...selected.values()]);
  if (!direct) render();
  void refresh();
  return {
    closeNestedPreview() {
      if (direct || !preview.open) return false;
      forgetPreview(true);
      return true;
    },
  };
}
