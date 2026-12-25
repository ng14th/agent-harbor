// Inspect the current screen, rather than treating Y/N or digits as special in normal prompts.
export function terminalHasInteraction(terminal) {
  const buffer = terminal?.buffer?.active;
  if (!buffer) return false;
  const cursor = buffer.baseY + buffer.cursorY;
  const lines = [];
  for (let row = Math.max(buffer.baseY, cursor - 8); row <= Math.min(buffer.length - 1, cursor + 8); row++) {
    lines.push(buffer.getLine(row)?.translateToString(true) || '');
  }
  const cursorIndex = cursor - Math.max(buffer.baseY, cursor - 8);
  // A fresh input prompt ends any confirmation or menu still visible above it.
  let start = 0;
  for (let row = 0; row <= cursorIndex; row++) {
    const prompt = lines[row]?.match(/^\s*(?:[›❯▶>]|[$#])\s*(.*)$/u);
    if (prompt && !/^(?:\d+[.)]\s+|\/[a-z][\w-]*\s+\S)/iu.test(prompt[1])) start = row;
  }
  const screen = lines.slice(start).join('\n');
  const current = lines.slice(start, cursorIndex + 1).filter(line => line.trim()).at(-1) || '';
  if (/(?:\[(?:y\/n|n\/y|yes\/no)\]|\((?:y\/n|n\/y|yes\/no)\))\s*[:?]?\s*$/i.test(current)) return true;
  const navigation = /(?:esc(?:ape)?[^\n]*(?:cancel|back|dismiss)|enter[^\n]*(?:select|confirm)|tab[^\n]*(?:select|complete)|↑[^\n]*↓)/i.test(screen);
  const numbered = /^\s*[›❯▶>]\s*\d+[.)]\s+\S/mu.test(screen);
  if (numbered && (navigation || /^\s*\d+[.)]\s+\S/mu.test(screen))) return true;
  return navigation && (/^\s*[›❯▶>]\s+\S/mu.test(screen) || /^\s*\d+[.)]\s+\S/mu.test(screen) || /^\s*\/[a-z][\w-]*\s+\S/imu.test(screen));
}
