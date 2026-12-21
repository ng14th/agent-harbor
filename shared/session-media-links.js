import { isSourceCodeMedia } from './source-code-media.js';
import { audioMediaMime } from './audio-media-types.js';

function localWebOrigin(url, origin) {
  if (url.origin === origin) return true;
  // Local development URLs can be emitted on the execution host but clicked
  // through another origin (for example the mobile app). Never fetch this URL.
  return ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
}

export function sessionMediaSource(source, { origin, cwd } = {}) {
  if (typeof source !== 'string' || source.length > 4096 || /[\x00-\x1f\x7f]/.test(source)) return null;
  if (/^harbor-(?:image|file|folder):[a-f0-9-]{36}$/.test(source)) return source;
  let path, web = false;
  try {
    if (/^https?:\/\//i.test(source)) {
      const url = new URL(source);
      if (!localWebOrigin(url, origin) || url.username || url.password) return null;
      path = decodeURIComponent(url.pathname); web = true;
    } else path = decodeURIComponent(source.split(/[?#]/, 1)[0]);
  } catch { return null; }
  if (/^file:\/\/\//i.test(path)) path = path.slice(7);
  if (!web && path.startsWith('output:') &&
      path.slice('output:'.length).split('/').every(part => part && part !== '.' && part !== '..' && !/[\\\x00-\x1f\x7f]/.test(part))) return path;
  if (/[\x00-\x1f\x7f]/.test(path) || path.startsWith('//') || /^[a-z][a-z0-9+.-]*:/i.test(path)) return null;
  if (web && (!cwd || !path.startsWith(cwd.replace(/[\\/]+$/, "") + "/"))) return null;
  return /\.(?:svg|png|jpe?g|gif|webp|mp4|m4v|mov|webm|pdf|docx?|odt|rtf|xlsx|pptx|md|markdown|txt|csv|json|log)$/i.test(path) || audioMediaMime(path) || isSourceCodeMedia(path) ? path : null;
}

export function sessionMediaLinks(text) {
  const result = [];
  const add = (source, start, end = start + source.length) => {
    if (sessionMediaSource(source) && !result.some(link => link.start < end && start < link.end)) result.push({ source, start, end });
  };
  for (const match of text.matchAll(/(?<!!)\[((?:\\.|[^\\\]\n])+)\]\((harbor-(?:image|file|folder):[a-f0-9-]{36})(?: "[^"\n]*")?\)/g)) {
    add(match[2], match.index + 1, match.index + 1 + match[1].length);
  }
  for (const match of text.matchAll(/\[[^\]\n]+\]\((<[^>\n]+>|[^)\n]+)\)/g)) {
    const source = match[1].replace(/^<|>$/g, '');
    add(source, match.index + match[0].indexOf(match[1]) + Number(match[1].startsWith('<')));
  }
  // CLI layout can insert hard newlines/indentation inside an attachment ID.
  for (const match of text.matchAll(/(?<![a-zA-Z0-9/:._-])harbor-(?:image|file|folder):[ \t\r\n]{0,64}(?:[a-f0-9-][ \t\r\n]{0,64}){35}[a-f0-9-](?![a-f0-9-])/g)) {
    if (/\s/.test(match[0])) add(match[0].replace(/\s/g, ''), match.index, match.index + match[0].length);
  }
  for (const match of text.matchAll(/[^\s<>"'\x60()[\]]+/g)) {
    let source = match[0].replace(/[.,;!]+$/, '');
    if (/^file:\/\/\//i.test(source) || !source.includes('://')) {
      if (!sessionMediaSource(source) && source.endsWith(':')) source = source.slice(0, -1);
      add(source, match.index);
    }
  }
  return result;
}

export function findSessionMedia(items, source) {
  const path = sessionMediaSource(source);
  if (!path) return null;
  const relative = path.replace(/^\.\//, '');
  return items.find(item => item.key === relative || item.path === path) || items.find(item => item.outputKey === relative) || null;
}
