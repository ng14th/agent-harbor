import { stripVTControlCharacters } from 'node:util';

// Placeholder text varies by CLI version and locale. An empty composer has its
// cursor at the input start and renders its suggestion dim; real drafts do not.
export function codexModelInputStatus(screen, cursor) {
  const lines = screen.split('\n'), plain = lines.map(stripVTControlCharacters);
  if (!Number.isInteger(cursor.x) || !Number.isInteger(cursor.y) || cursor.y < 0 || cursor.y >= lines.length) return 'unavailable';
  if (/(?:esc to interrupt|esc to cancel|enter to select)/i.test(plain.join('\n'))) return 'unavailable';
  const prefix = plain[cursor.y].match(/^\s*[›❯] ?/u)?.[0];
  if (!prefix) return 'unavailable';
  // The native prompt starts at column zero; indented chevrons are draft text.
  if (/^\s/u.test(prefix)) return 'draft';
  const border = /^[─━]{3,}\s*$/u;
  let first = cursor.y;
  while (first > 0 && !border.test(plain[first - 1])) first--;
  if (plain.slice(first, cursor.y).some(line => line.trim())) return 'draft';
  if (cursor.x !== prefix.length) return 'draft';
  let dim = false;
  for (let row = cursor.y; row < lines.length; row++) {
    if (row > cursor.y && border.test(plain[row])) break;
    let column = 0;
    for (const part of lines[row].split(/(\x1b\[[0-9;:]*m)/)) {
      if (/^\x1b\[/.test(part)) {
        const codes = part.slice(2, -1).split(';').map(Number);
        for (let index = 0; index < codes.length; index++) {
          const code = codes[index];
          if ([38, 48, 58].includes(code)) { index += codes[index + 1] === 2 ? 4 : codes[index + 1] === 5 ? 2 : 0; continue; }
          if (code === 0 || code === 22) dim = false;
          if (code === 2) dim = true;
        }
      } else for (const char of stripVTControlCharacters(part)) {
        if ((row > cursor.y || column >= prefix.length) && char.trim() && !dim) return 'draft';
        column++;
      }
    }
  }
  return 'ready';
}
