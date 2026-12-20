import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';

export const promptLogVersion = 1;
const missing = () => Object.assign(new Error('Không tìm thấy prompt trong phiên.'), { status: 404 });

// Kept outside state.messages: audit text must never be replayed into agent context.
export function startPromptLog(path, metadata, prompt, payload) {
  const directory = join(path, 'prompt-log'), id = randomUUID();
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const entry = { ...metadata, id, at: new Date().toISOString(), status: 'dispatched', characters: prompt.length, bytes: Buffer.byteLength(prompt) };
  writeFileSync(join(directory, id + '.json'), JSON.stringify({ ...entry, prompt, ...(payload ? { payload } : {}) }), { mode: 0o600, flag: 'wx' });
  appendFileSync(join(directory, 'timeline.jsonl'), JSON.stringify(entry) + '\n', { mode: 0o600 });
  return { id, finish(status, usage) {
    try { appendFileSync(join(directory, 'timeline.jsonl'), JSON.stringify({ id, status, endedAt: new Date().toISOString(), ...(usage ? { usage } : {}) }) + '\n', { mode: 0o600 }); }
    catch { console.error('Không cập nhật được trạng thái nhật ký prompt.'); }
  } };
}

export function readPromptLog(path, id) {
  if (id !== undefined && (typeof id !== 'string' || !/^[a-f0-9-]{36}$/.test(id))) throw missing();
  let lines;
  try { lines = readFileSync(join(path, 'prompt-log', 'timeline.jsonl'), 'utf8').split('\n'); }
  catch (error) { if (error.code !== 'ENOENT') throw error; lines = []; }
  const entries = new Map();
  for (const line of lines) {
    if (!line) continue;
    let event; try { event = JSON.parse(line); } catch { continue; } // A writer may still be appending the last line.
    if (event.at) entries.set(event.id, { ...event, sequence: entries.size });
    else if (entries.has(event.id)) Object.assign(entries.get(event.id), event);
  }
  if (id === undefined) return { entries: [...entries.values()] };
  const entry = entries.get(id); if (!entry) throw missing();
  try { return { ...JSON.parse(readFileSync(join(path, 'prompt-log', id + '.json'), 'utf8')), ...entry }; }
  catch (error) { if (error.code === 'ENOENT') throw missing(); throw error; }
}

// Preserve all text/tool context; image bytes already live in the session image store.
export function promptLogPayload(body) {
  return JSON.parse(JSON.stringify(body, function (key, value) {
    if (key === 'data' && typeof value === 'string' && (this.type === 'base64' && this.media_type || this.mimeType)) return `[image data omitted: ${value.length} base64 characters]`;
    if (key === 'url' && typeof value === 'string' && value.startsWith('data:image/')) return `[image data omitted: ${value.length} characters]`;
    return value;
  }));
}
