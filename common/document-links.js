// Local Markdown links are read through the selected session, never navigated as web routes.
export function isDocumentLink(source) {
  if (typeof source !== 'string' || source.length > 4096 || /[\x00-\x1f\x7f]/.test(source)) return false;
  if (/^[a-z][a-z0-9+.-]*:/i.test(source) && !/^file:\/\//i.test(source) && !/^[a-z]:[\\/]/i.test(source)) return false;
  if (source.startsWith('//')) return false;
  let value;
  try { value = decodeURIComponent(source); } catch { return false; }
  if (/[\x00-\x1f\x7f]/.test(value) || value.startsWith('//')) return false;
  if (/^[a-z][a-z0-9+.-]*:/i.test(value) && !/^file:\/\//i.test(source) && !/^[a-z]:[\\/]/i.test(source)) return false;
  return /\.(?:md|markdown)(?::\d+(?::\d+)?)?(?:#[^\s]*)?$/i.test(value);
}

export function documentLinks(text) {
  const links = [], occupied = [];
  const add = (source, start, end) => {
    if (!isDocumentLink(source) || occupied.some(([from, to]) => start < to && end > from)) return;
    links.push({ source, start, end }); occupied.push([start, end]);
  };
  // Markdown destinations may contain spaces when enclosed in angle brackets.
  for (const match of text.matchAll(/\[[^\]\n]+\]\((<[^>\n]+>|[^)\n]+)\)/g)) {
    const source = match[1].replace(/^<|>$/g, '');
    const start = match.index + match[0].indexOf(match[1]) + Number(match[1].startsWith('<'));
    add(source, start, start + source.length);
  }
  // A bare destination begins at a token boundary. Do not retry the
  // same extension-free terminal word at every character.
  for (const match of text.matchAll(/(?<![^\s<>"'`()[\]])(?:file:\/\/\/|[a-z]:[\\/]|\.?\.?\/)?[^\s<>"'`()[\]]+\.(?:md|markdown)(?::\d+(?::\d+)?)?(?:#[^\s<>"'`()[\]]*)?/gi)) {
    add(match[0], match.index, match.index + match[0].length);
  }
  return links.sort((a, b) => a.start - b.start);
}
