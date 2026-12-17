import { openSync, fstatSync, readSync, closeSync } from 'node:fs';

// Prefer the completed reply supplied by the CLI. Status-only clients expose
// their own transcript path instead; read only assistant text from its tail.
export function lastAssistantReply(event) {
  const reply = event['last-assistant-message'] ?? event.last_assistant_message;
  if (typeof reply === 'string') return reply;
  if (typeof event.transcript_path !== 'string') return '';
  let file;
  try {
    file = openSync(event.transcript_path, 'r');
    const info = fstatSync(file);
    if (!info.isFile()) return '';
    const size = Math.min(info.size, 256 * 1024), start = info.size - size;
    const bytes = Buffer.alloc(size);
    const count = readSync(file, bytes, 0, size, start);
    const lines = bytes.subarray(0, count).toString('utf8').split('\n');
    if (start) lines.shift();
    for (const line of lines.reverse()) {
      let entry; try { entry = JSON.parse(line); } catch { continue; }
      const message = entry.message || entry;
      if (message.role === 'user' || entry.type === 'user') return '';
      if (!['assistant', 'model'].includes(message.role) && !['assistant', 'gemini'].includes(entry.type)) continue;
      const content = message.content ?? message.text;
      if (typeof content === 'string') return content;
      if (!Array.isArray(content)) continue;
      const answer = content.filter(part => part.thought !== true && [undefined, 'text', 'output_text'].includes(part.type) && typeof part.text === 'string').map(part => part.text).join('\n');
      if (answer) return answer;
    }
  } catch {} finally { if (file !== undefined) closeSync(file); }
  return '';
}
