import { appendFileSync, mkdirSync, readFileSync, writeFileSync, lstatSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';

export const promptLogVersion = 2;
const responseLimit = 64 * 1024;
const validId = value => typeof value === 'string' && /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(value);
function safeResponse(text, secrets = []) {
  if (typeof text !== 'string' || !text.trim()) return null;
  // Match actual transport credentials, plus the redaction patterns used for
  // provider diagnostics. Never log transport headers or tool payloads.
  let value = text;
  for (const secret of secrets) if (typeof secret === 'string' && secret.length >= 6) value = value.split(secret).join('[REDACTED]');
  value = value.replace(/(Bearer\s+)[^\s"',;]+/gi, '$1[REDACTED]')
    .replace(/\b(?:sk-[a-zA-Z0-9_-]{8,}|gh[pousr]_[a-zA-Z0-9_-]{8,}|github_pat_[a-zA-Z0-9_-]{8,}|AIza[a-zA-Z0-9_-]{8,})/g, '[REDACTED]')
    .replace(/((?:api[_-]?key|access[_-]?token|refresh[_-]?token|password|secret)["']?\s*[:=]\s*["']?)[^\s"',;}]+/gi, '$1[REDACTED]');
  const responseRedacted = value !== text, responseTruncated = value.length > responseLimit;
  // Do not split a UTF-16 surrogate pair at the bound.
  if (responseTruncated) value = value.slice(0,responseLimit).replace(/[\uD800-\uDBFF]$/, '');
  return { response: value, responseAvailable: true, responseCharacters: value.length, responseRedacted, responseTruncated };
}
const missing = () => Object.assign(new Error('Không tìm thấy prompt trong phiên.'), { status: 404 });

// Kept outside state.messages: audit text must never be replayed into agent context.
export function startPromptLog(path, metadata, prompt, payload) {
  const directory = join(path, 'prompt-log'), id = randomUUID();
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const entry = { ...metadata, id, at: new Date().toISOString(), status: 'dispatched', characters: prompt.length, bytes: Buffer.byteLength(prompt) };
  writeFileSync(join(directory, id + '.json'), JSON.stringify({ ...entry, prompt, ...(payload ? { payload } : {}) }), { mode: 0o600, flag: 'wx' });
  appendFileSync(join(directory, 'timeline.jsonl'), JSON.stringify(entry) + '\n', { mode: 0o600 });
  let recorded = false;
  return { id, recordResponse(text, secrets) {
    if (recorded) return false;
    const result = safeResponse(text, secrets);
    if (!result) return false;
    const { response, ...flags } = result;
    try {
      // A response is immutable and bound to the exact original dispatch.
      writeFileSync(join(directory, id + '.response.json'), JSON.stringify({ id, agentId: entry.agentId, requestId: entry.requestId, response, ...flags }), { mode: 0o600, flag: 'wx' });
      appendFileSync(join(directory, 'timeline.jsonl'), JSON.stringify({ id, ...flags }) + '\n', { mode: 0o600 });
      recorded = true;
      return true;
    } catch { console.error('Không ghi được phản hồi vào nhật ký prompt.'); return false; }
  }, finish(status, usage) {
    try { appendFileSync(join(directory, 'timeline.jsonl'), JSON.stringify({ id, status, endedAt: new Date().toISOString(), ...(usage ? { usage } : {}) }) + '\n', { mode: 0o600 }); }
    catch { console.error('Không cập nhật được trạng thái nhật ký prompt.'); }
  } };
}

export function readPromptLog(path, id) {
  if (id !== undefined && !validId(id)) throw missing();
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
  if (id === undefined) return { entries: [...entries.values()].map(entry => ({ ...entry, responseAvailable: entry.responseAvailable === true })) };
  const entry = entries.get(id); if (!entry) throw missing();
  try {
    const detail = { ...JSON.parse(readFileSync(join(path, 'prompt-log', id + '.json'), 'utf8')), ...entry, response: null, responseAvailable: false };
    if (entry.responseAvailable === true) {
      try {
        const file = join(path, 'prompt-log', id + '.response.json');
        const info = lstatSync(file);
        if (!info.isFile() || info.size > 512 * 1024) return detail;
        const saved = JSON.parse(readFileSync(file, 'utf8'));
        if (saved.id === id && saved.agentId === entry.agentId && saved.requestId === entry.requestId &&
          typeof saved.response === 'string' && saved.response.length <= responseLimit && saved.response.length === saved.responseCharacters &&
          saved.responseCharacters === entry.responseCharacters) {
          Object.assign(detail, { response: saved.response, responseAvailable: true, responseCharacters: saved.responseCharacters,
            responseRedacted: saved.responseRedacted === true, responseTruncated: saved.responseTruncated === true });
        }
      } catch { /* no recorded, readable response: never reconstruct it */ }
    }
    return detail;
  }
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
