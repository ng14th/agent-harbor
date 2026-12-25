import { marked } from 'marked';
import {requestOwnedMedia} from '../../../../../common/team-request-media.js';
import { sessionMediaLinks, sessionMediaSource } from '../../../../../common/session-media-links.js';

// A generic web citation is not a deliverable. Accept explicit result/access
// labels, media/document downloads, and Harbor's genuine local artifact URIs.
const actionLabel = /^(?:download|view|watch|open|preview|live preview|result|output|artifact|deliverable|video|audio|file|tải(?: xuống)?|xem|mở|kết quả|sản phẩm|link (?:kết quả|demo|video)|bản (?:demo|xuất))(?:[\s:–—-]|$)/iu;
const citationLabel = /^(?:source|citation|reference|references|ref|docs|documentation|nguồn|tham khảo|tài liệu tham khảo)(?:[\s:–—-]|$)/iu;
const fileLabel = /\.(?:mp4|m4v|mov|webm|pdf|docx?|xlsx|pptx|png|jpe?g|svg|webp|mp3|wav|m4a|zip|7z|tar(?:\.gz)?|stl|glb)$/i;
const extraFile = /\.(?:zip|7z|rar|tar(?:\.gz)?|tgz|stl|glb|gltf|exe|dmg|apk|ipa)$/i;

function deliverable(token) {
  if (token?.type !== 'link' || typeof token.raw !== 'string' || !token.raw.startsWith('[') ||
      !token.raw.endsWith(')') || !token.raw.includes('](') || /[\r\n]/.test(token.raw)) return false;
  const href = token.href, label = String(token.text || '').replace(/[*_`]/g, '').trim();
  if (typeof href !== 'string' || !href || citationLabel.test(label)) return false;
  // A local document line anchor is an ordinary source citation, not an artifact.
  if (/\.(?:md|markdown|[cm]?[jt]sx?|py|go|rs|java):\d+(?::\d+)?(?:#|$)/i.test(href) || /#L\d+(?:-L\d+)?$/i.test(href)) return false;
  if (sessionMediaSource(href)) return true;
  try {
    if (/^https?:\/\//i.test(href)) {
      const url = new URL(href);
      if (url.username || url.password) return false;
      const path = decodeURIComponent(url.pathname);
      return actionLabel.test(label) || fileLabel.test(label) && (Boolean(sessionMediaSource(url.pathname)) || extraFile.test(path));
    }
    // Additional common artifacts may not have a built-in media viewer.
    // Do not introduce a new URI scheme or modify how existing links open.
    if (/^file:\/\/\//i.test(href)) return extraFile.test(decodeURIComponent(href.split(/[?#]/,1)[0].slice(7)));
    if (!/^[a-z][a-z0-9+.-]*:/i.test(href) && !href.startsWith('//'))
      return extraFile.test(decodeURIComponent(href.split(/[?#]/, 1)[0]));
  } catch {}
  return false;
}

// Marked normalizes CRLF to LF in token.raw. Match the exact source extent
// without rewriting existing line endings or parsing link destinations by regex.
function rawAt(value, offset, raw) {
  if (typeof raw !== 'string' || !raw) return null;
  if (value.startsWith(raw, offset)) return raw;
  if (!raw.includes('\n')) return null;
  let cursor = offset;
  for (const [index, part] of raw.split('\n').entries()) {
    if (index) {
      const eol = /^(?:\r\n|\n|\r)/.exec(value.slice(cursor));
      if (!eol) return null;
      cursor += eol[0].length;
    }
    if (!value.startsWith(part, cursor)) return null;
    cursor += part.length;
  }
  return value.slice(offset, cursor);
}

function ignorableGap(token) {
  return ['text', 'br', 'space'].includes(token?.type) && /^[\s\u00a0]*(?:[,;|·—–-][\s\u00a0]*)?$/.test(token.raw || '');
}

/**
 * Display-only layout for Harbor's final result. Never transform a link in
 * prose or a fenced code/list/table/quote block. Keep exact link Markdown and
 * every character of the actual description after the redundant separator.
 */
export function layoutHarborResultLinks(value) {
  if (typeof value !== 'string' || !value.startsWith('[')) return value;
  let blocks;
  try { blocks = marked.lexer(value, { gfm: true, breaks: true }); } catch { return value; }
  if (blocks[0]?.type !== 'paragraph') return value;
  const tokens = [];
  for (const block of blocks) {
    if (block.type === 'paragraph') tokens.push(...(block.tokens || []));
    else if (block.type === 'space') tokens.push(block);
    else break;
  }

  const links = [];
  let offset = 0, index = 0, sameLineMultiple = false;
  while (deliverable(tokens[index])) {
    const link = rawAt(value, offset, tokens[index].raw);
    if (!link) break;
    links.push(link); offset += link.length; index++;
    // Adjacent links and simple explicit separators may all be deliverables.
    if (deliverable(tokens[index])) { sameLineMultiple = true; continue; }
    if (!ignorableGap(tokens[index]) || !deliverable(tokens[index + 1])) break;
    const gap = rawAt(value, offset, tokens[index].raw);
    if (!gap || !rawAt(value, offset + gap.length, tokens[index + 1].raw)) break;
    if (!/[\r\n]/.test(gap)) sameLineMultiple = true;
    offset += gap.length; index++;
  }
  if (!links.length) return value;
  const tail = value.slice(offset), eol = /\r\n|\n|\r/.exec(value)?.[0] || '\n';
  // No inferred separator: plain inline prose keeps its original layout.
  const separator = /^(?:[ \t\u00a0]+[—–\-·|][ \t\u00a0]+|[ \t\u00a0]*:[ \t\u00a0]+)/.exec(tail);
  if (separator) {
    const rest = tail.slice(separator[0].length);
    // A newly exposed Markdown block marker would change interpretation,
    // rather than merely presenting the same description on its own line.
    if (!rest || /^[\r\n\s]*$/.test(rest) || /^[ \t]*(?:[\r\n#>\[<]|[-+*](?:[ \t]|$)|\d+[.)](?:[ \t]|$)|```|~~~|(?:[-_*][ \t]*){3,}(?:\r?\n|$))/.test(rest)) return value;
    try { if (marked.lexer(rest, { gfm: true, breaks: true })[0]?.type !== 'paragraph') return value; } catch { return value; }
    return links.join(eol + eol) + eol + eol + rest;
  }
  // If a line contains only multiple artifact links, each can stand alone.
  // Leave links already on separate lines and normal link-led sentences alone.
  if (links.length > 1 && sameLineMultiple && /^(?:[ \t]*(?:\r\n|\n|\r|$))/.test(tail))
    return links.join(eol + eol) + tail;
  return value;
}

// No model-generated link is invented. Only the existing session-owned media
// index can supply a fallback for a completed, disjoint request time window.
export function hasTeamResultLink(value) {
  const text=String(value||'');
  if(sessionMediaLinks(text).length)return true;
  try {
    let found=false;
    marked.walkTokens(marked.lexer(text),token=>{if(deliverable(token))found=true;});
    return found;
  }catch{return true;}
}
export function requestPreviewFiles(request, requests, items, resultText = request?.result) {
  return hasTeamResultLink(resultText)?[]:requestOwnedMedia(request,requests,items,['image','legacy-image','video','audio','pdf']);
}
export function renderRequestPreviewLinks(files,esc,label) {
  if(!files.length)return '';
  return '<div class="team-result-preview-links chat-markdown">'+files.map(file=>
    '<a href="#session-media" data-team-result-preview data-media-source="'+esc(encodeURIComponent(file.key))+'">'+esc(label+': '+(file.name||'Media'))+'</a>').join('')+'</div>';
}
