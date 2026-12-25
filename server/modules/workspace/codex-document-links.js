import { open, readdir, realpath, stat } from 'node:fs/promises';
import { join, resolve, relative, isAbsolute, sep } from 'node:path';
import { marked } from 'marked';
import { isDocumentLink } from '../../../common/document-links.js';
import { documentPath } from './documents.js';

const normalize = value => value.normalize('NFC').replace(/\s+/g, ' ').trim();
const within = (root, path) => { const rel = relative(root, path); return rel !== '..' && !rel.startsWith('..' + sep) && !isAbsolute(rel); };
const plain = tokens => tokens.map(token => token.tokens ? plain(token.tokens) : token.text || '').join('');

async function logs(root, depth = 0, found = [], budget = { directories: 64 }) {
  if (depth > 4 || found.length >= 64 || !budget.directories--) return found;
  const entries = (await readdir(root, { withFileTypes: true })).sort((a, b) => b.name.localeCompare(a.name)).slice(0, 2000);
  for (const entry of entries) {
    if (found.length >= 64) break;
    if (entry.isSymbolicLink()) continue;
    const path = join(root, entry.name);
    if (entry.isDirectory()) await logs(path, depth + 1, found, budget);
    else if (entry.isFile() && /^rollout-.*\.jsonl$/.test(entry.name)) found.push(path);
  }
  return found;
}

async function boundLog(profile, session, cwd) {
  const root = await realpath(join(profile, 'sessions')), created = Date.parse(session.createdAt);
  if (!Number.isFinite(created)) return null;
  const candidates = [];
  for (const file of await logs(root)) {
    let handle;
    try {
      const path = await realpath(file);
      if (!within(root, path)) continue;
      const info = await stat(path);
      if (info.mtimeMs < created - 2000) continue;
      handle = await open(path, 'r');
      // session_meta includes CLI instructions and often exceeds 8 KiB.
      const bytes = Buffer.alloc(Math.min(info.size, 256 * 1024)), { bytesRead } = await handle.read(bytes, 0, bytes.length, 0);
      const header = JSON.parse(bytes.subarray(0, bytesRead).toString('utf8').split('\n')[0]);
      const meta = header.payload;
      if (header.type !== 'session_meta' || typeof meta?.source !== 'string' || typeof meta.cwd !== 'string' || await realpath(meta.cwd) !== cwd) continue;
      candidates.push({ path, started: Date.parse(meta.timestamp), size: info.size });
    } catch {} finally { await handle?.close(); }
  }
  // Never borrow a sibling/subagent's hidden link target. Refuse ambiguous sessions.
  const close = candidates.filter(row => row.started >= created - 2000 && row.started <= created + 60_000);
  return close.length === 1 ? close[0] : null;
}

async function targets(profile, session) {
  const cwd = await realpath(session.cwd), bound = await boundLog(profile, session, cwd);
  if (!bound) return new Map();
  const handle = await open(bound.path, 'r');
  try {
    const size = Math.min(bound.size, 4 * 1024 * 1024), start = bound.size - size, bytes = Buffer.alloc(size);
    const { bytesRead } = await handle.read(bytes, 0, bytes.length, start);
    const lines = bytes.subarray(0, bytesRead).toString('utf8').split('\n');
    if (start) lines.shift();
    const links = new Map();
    for (const line of lines.slice(-2000)) {
      let frame; try { frame = JSON.parse(line); } catch { continue; }
      const message = frame.payload;
      if (frame.type !== 'response_item' || message?.type !== 'message' || message.role !== 'assistant' || message.phase && message.phase !== 'final_answer' || message.channel && message.channel !== 'final') continue;
      for (const part of message.content || []) {
        if (part.type !== 'output_text' || typeof part.text !== 'string' || part.text.length > 256 * 1024) continue;
        marked.walkTokens(marked.lexer(part.text), token => {
          if (token.type !== 'link' || !isDocumentLink(token.href)) return;
          let target; try { target = resolve(cwd, documentPath(token.href)); } catch { return; }
          if (!within(cwd, target)) return;
          const label = normalize(plain(token.tokens));
          if (!label || label.length > 256) return;
          if (!links.has(label)) links.set(label, new Set());
          links.get(label).add(target);
        });
      }
    }
    return links;
  } finally { await handle.close(); }
}

export function createCodexDocumentLinks() {
  const cache = new Map();
  return async (profile, session, label) => {
    if (typeof label !== 'string' || label.length > 256 || /[\x00-\x1f\x7f]/.test(label)) return null;
    const key = JSON.stringify([profile, session.id, session.cwd, session.createdAt]);
    let entry = cache.get(key);
    if (!entry || Date.now() - entry.at > 1000) {
      entry = { at: Date.now(), pending: targets(profile, session).catch(() => new Map()) }; cache.set(key, entry);
      if (cache.size > 64) cache.delete(cache.keys().next().value);
    }
    const matches = (await entry.pending).get(normalize(label));
    return matches?.size === 1 ? [...matches][0] : null;
  };
}
