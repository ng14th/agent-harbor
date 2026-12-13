import { documentLinks } from '../shared/document-links.js';

export function bindTerminalDocuments(terminal, open) {
  return terminal.registerLinkProvider({
    provideLinks(row, callback) {
      const buffer = terminal.buffer.active, index = row - 1;
      if (!buffer.getLine(index)) { callback(undefined); return; }
      // A phone often wraps an absolute path across several physical terminal rows.
      const maxRows = Math.ceil(8192 / terminal.cols);
      let first = index, last = index;
      while (first > 0 && index - first < maxRows && buffer.getLine(first)?.isWrapped) first--;
      while (last + 1 < buffer.length && last - first < maxRows && buffer.getLine(last + 1)?.isWrapped) last++;
      let text = ''; const positions = [];
      for (let line = first; line <= last; line++) {
        const cells = buffer.getLine(line);
        for (let column = 0; column < terminal.cols; column++) {
          const cell = cells.getCell(column);
          if (!cell || cell.getWidth() === 0) continue;
          const chars = cell.getChars() || ' ';
          text += chars;
          for (let unit = 0; unit < chars.length; unit++) positions.push({ start: { x: column + 1, y: line + 1 }, end: { x: column + Math.max(1, cell.getWidth()), y: line + 1 } });
        }
      }
      const links = documentLinks(text.trimEnd()).map(link => ({
        text: link.source,
        range: { start: positions[link.start].start, end: positions[link.end - 1].end },
        activate(event) { event.preventDefault(); open(link.source); },
      })).filter(link => link.range.start.y <= row && link.range.end.y >= row);
      callback(links);
    },
  });
}
