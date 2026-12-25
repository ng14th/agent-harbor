import { sessionMediaLinks } from '../../../../../common/session-media-links.js';
import { documentLinks } from '../../../../../common/document-links.js';

export function bindTerminalDocuments(terminal, open, resolveLabel) {
  let disposed = false;
  function content(index) {
    const buffer = terminal.buffer.active;
    const maxRows = Math.ceil(8192 / terminal.cols);
    let first = index, last = index;
    while (first > 0 && index - first < maxRows && buffer.getLine(first)?.isWrapped) first--;
    while (last + 1 < buffer.length && last - first < maxRows && buffer.getLine(last + 1)?.isWrapped) last++;
    // CLI-formatted hyperlinks can continue on hard lines, not just soft wraps.
    const contextRows = Math.min(4, Math.max(0, Math.floor((maxRows - (last - first + 1)) / 2)));
    first = Math.max(0, first - contextRows);
    last = Math.min(buffer.length - 1, last + contextRows);
    let text = ''; const positions = [];
    for (let line = first; line <= last; line++) {
      const cells = buffer.getLine(line);
      if (line > first && !cells.isWrapped) { text += '\n'; positions.push({ gap: true }); }
      for (let column = 0; column < terminal.cols; column++) {
        const cell = cells.getCell(column);
        if (!cell || cell.getWidth() === 0) continue;
        const chars = cell.getChars() || ' ';
        text += chars;
        for (let unit = 0; unit < chars.length; unit++) positions.push({ start: { x: column + 1, y: line + 1 }, end: { x: column + Math.max(1, cell.getWidth()), y: line + 1 }, underline: !!cell.isUnderline?.() });
      }
    }
    return { text, positions };
  }
  const provider = terminal.registerLinkProvider({
    provideLinks(row, callback) {
      const buffer = terminal.buffer.active, index = row - 1;
      if (!buffer.getLine(index)) { callback(undefined); return; }
      // A phone often wraps an absolute path across several physical terminal rows.
      const { text, positions } = content(index);
      const media = sessionMediaLinks(text.trimEnd());
      const links = [...documentLinks(text.trimEnd()).filter(link => !media.some(item => item.start < link.end && link.start < item.end)), ...media].map(link => ({
        text: link.source,
        range: { start: positions[link.start].start, end: positions[link.end - 1].end },
        activate(event) { event.preventDefault(); open(link.source); },
      })).filter(link => link.range.start.y <= row && link.range.end.y >= row);
      callback(links);
    },
  });
  return {
    openAt(event) {
      if (disposed) return false;
      const rect = terminal.element.querySelector('.xterm-screen').getBoundingClientRect();
      if (event.clientX < rect.left || event.clientX >= rect.right || event.clientY < rect.top || event.clientY >= rect.bottom) return false;
      const x = Math.floor((event.clientX - rect.left) * terminal.cols / rect.width) + 1;
      const y = terminal.buffer.active.viewportY + Math.floor((event.clientY - rect.top) * terminal.rows / rect.height) + 1;
      if (!terminal.buffer.active.getLine(y - 1)) return false;
      const { text, positions } = content(y - 1);
      const index = positions.findIndex(pos => !pos.gap && pos.start.y === y && pos.start.x <= x && pos.end.x >= x);
      if (index < 0) return false;
      const media = sessionMediaLinks(text).find(link => link.start <= index && link.end > index);
      if (media) { event.preventDefault?.(); open(media.source); return true; }
      if (!resolveLabel || !positions[index].underline) return false;
      let first = index, last = index;
      while (first > 0 && positions[first - 1].underline) first--;
      while (last + 1 < positions.length && positions[last + 1].underline) last++;
      const label = text.slice(first, last + 1).trim();
      if (!label || label.length > 256) return false;
      Promise.resolve(resolveLabel(label)).then(source => { if (source && !disposed) open(source); }).catch(() => {});
      return true;
    },
    dispose() { disposed = true; provider.dispose(); },
  };
}
