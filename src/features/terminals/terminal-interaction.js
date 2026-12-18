// Inspect the current screen, rather than treating Y/N or digits as special in normal prompts.
export function terminalHasInteraction(terminal) {
  const buffer = terminal?.buffer?.active;
  if (!buffer) return false;
  const cursor = buffer.baseY + buffer.cursorY;
  const lines = [];
  for (let row = Math.max(buffer.baseY, cursor - 8); row <= Math.min(buffer.length - 1, cursor + 8); row++) {
    lines.push(buffer.getLine(row)?.translateToString(true) || '');
  }
  const screen = lines.join('\n');
  if (/\[(?:y\/n|n\/y|yes\/no)\]|\((?:y\/n|n\/y|yes\/no)\)/i.test(screen)) return true;
  if (/^\s*[›❯▶>]\s*\d+[.)]\s+\S/mu.test(screen)) return true;
  const navigation = /(?:esc(?:ape)?[^\n]*(?:cancel|back|dismiss)|enter[^\n]*(?:select|confirm)|tab[^\n]*(?:select|complete)|↑[^\n]*↓)/i.test(screen);
  return navigation && (/^\s*[›❯▶>]\s+\S/mu.test(screen) || /^\s*\d+[.)]\s+\S/mu.test(screen) || /^\s*\/[a-z][\w-]*\s+\S/imu.test(screen));
}
