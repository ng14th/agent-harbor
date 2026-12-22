import { createReadStream, existsSync, readFileSync, writeFileSync, renameSync } from 'node:fs';
import { readdir } from 'node:fs/promises';
import { createInterface } from 'node:readline';
import { join } from 'node:path';
import { homedir } from 'node:os';

const validId = value => typeof value === 'string' && /^[a-zA-Z0-9_-]{1,200}$/.test(value);
const count = value => Number.isSafeInteger(value) && value >= 0;
const pair = value => count(value?.inputTokens) && count(value?.outputTokens) ? value : null;
const callUsage = (inputTokens, outputTokens, cachedInputTokens, at) => pair({ inputTokens, outputTokens,
  cachedInputTokens: count(cachedInputTokens) && cachedInputTokens <= inputTokens ? cachedInputTokens : null,
  uncachedInputTokens: count(cachedInputTokens) && cachedInputTokens <= inputTokens ? inputTokens - cachedInputTokens : null,
  observedAt: Number.isFinite(Date.parse(at)) ? new Date(at).toISOString() : null,
});
const key = ref => JSON.stringify([ref.agentId, ref.provider, ref.connectionMode || 'cli', ref.sessionId]);
const historyFile = job => join(job.path, 'agent-token-sessions.json');
export function history(job) { return existsSync(historyFile(job)) ? JSON.parse(readFileSync(historyFile(job), 'utf8')) : []; }
export function references(job, records) {
  return job.members.flatMap(member => {
    const record = records[member.id], provider = member.provider || 'codex';
    if (!validId(record?.sessionId) || record.provider !== provider || (record.connectionMode || 'cli') !== (member.connectionMode || 'cli')) return [];
    const scope = member.scope?.values || {};
    const profile = member.connectionMode === 'api' ? job.path : provider === 'codex' ? scope.CODEX_HOME || process.env.CODEX_HOME || join(homedir(), '.codex') : provider === 'claude' ? scope.CLAUDE_CONFIG_DIR || process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude') : scope.HOME || homedir();
    return [{ agentId: member.id, provider, profile, sessionId: record.sessionId, connectionMode: member.connectionMode || 'cli' }];
  });
}
export function rememberAgentTokenSessions(job, records) {
  const saved = history(job), known = new Set(saved.map(key));
  const added = references(job, records).filter(ref => !known.has(key(ref)));
  if (!added.length) return;
  writeFileSync(historyFile(job) + '.tmp', JSON.stringify([...saved, ...added]), { mode: 0o600 });
  renameSync(historyFile(job) + '.tmp', historyFile(job));
}
export async function findTranscript(root, sessionId, depth) {
  let entries;
  try { entries = await readdir(root, { withFileTypes: true }); } catch { return null; }
  for (const entry of entries) if (entry.isFile() && (entry.name === sessionId + '.jsonl' || entry.name.endsWith('-' + sessionId + '.jsonl'))) return join(root, entry.name);
  if (depth) for (const entry of entries) if (entry.isDirectory()) {
    const found = await findTranscript(join(root, entry.name), sessionId, depth - 1);
    if (found) return found;
  }
  return null;
}
async function readReference(ref) {
  if (ref.connectionMode === 'api') return pair(JSON.parse(readFileSync(join(ref.profile, 'api-' + ref.sessionId + '.json'), 'utf8')).tokenUsage);
  const file = ref.provider === 'gemini' ? join(ref.profile, '.gemini', 'antigravity-cli', 'brain', ref.sessionId, '.system_generated', 'logs', 'transcript.jsonl') : await findTranscript(join(ref.profile, ref.provider === 'codex' ? 'sessions' : 'projects'), ref.sessionId, ref.provider === 'codex' ? 3 : 2);
  if (!file || !existsSync(file)) return null;
  const steps = new Map(); let latest = null, lastCall = null;
  const lines = createInterface({ input: createReadStream(file), crlfDelay: Infinity });
  for await (const line of lines) {
    let event; try { event = JSON.parse(line); } catch { continue; }
    if (ref.provider === 'codex') {
      if (event.type === 'session_meta' && event.payload?.id && event.payload.id !== ref.sessionId) return null;
      if (event.type === 'event_msg' && event.payload?.type === 'token_count') {
        const usage = event.payload.info?.total_token_usage;
        const total = pair({ inputTokens: usage?.input_tokens, outputTokens: usage?.output_tokens, cachedInputTokens: count(usage?.cached_input_tokens) ? usage.cached_input_tokens : null });
        if (total && (total.inputTokens !== latest?.inputTokens || total.outputTokens !== latest?.outputTokens)) lastCall = null;
        latest = total || latest;
        const call = event.payload.info?.last_token_usage;
        lastCall = callUsage(call?.input_tokens, call?.output_tokens, call?.cached_input_tokens, event.timestamp) || lastCall;
      }
    } else if (ref.provider === 'claude') {
      if (event.type !== 'assistant' || event.sessionId && event.sessionId !== ref.sessionId) continue;
      const usage = event.message?.usage, id = event.message?.id || event.uuid;
      if (!id || !count(usage?.input_tokens) || !count(usage.output_tokens)) continue;
      const inputTokens = usage.input_tokens + (count(usage.cache_read_input_tokens) ? usage.cache_read_input_tokens : 0) + (count(usage.cache_creation_input_tokens) ? usage.cache_creation_input_tokens : 0);
      const previous = steps.get(id);
      const cached = count(usage.cache_read_input_tokens) ? usage.cache_read_input_tokens : 0;
      steps.set(id, { inputTokens: Math.max(previous?.inputTokens || 0, inputTokens), outputTokens: Math.max(previous?.outputTokens || 0, usage.output_tokens), cachedInputTokens: Math.max(previous?.cachedInputTokens || 0, cached), observedAt: event.timestamp });
    } else if (ref.provider === 'gemini') {
      if (event.source !== 'MODEL' || !Number.isInteger(event.step_index) || !count(event.input_tokens) || !count(event.output_tokens)) continue;
      const previous = steps.get(event.step_index);
      // Antigravity reports fresh input separately from cache reads. Codex's
      // input_tokens already includes its cached_input_tokens.
      const cached = count(event.cache_read_tokens) ? event.cache_read_tokens : 0;
      steps.set(event.step_index, { inputTokens: Math.max(previous?.inputTokens || 0, event.input_tokens + cached), outputTokens: Math.max(previous?.outputTokens || 0, event.output_tokens), cachedInputTokens: Math.max(previous?.cachedInputTokens || 0, cached), observedAt: event.created_at });
    }
  }
  if (ref.provider === 'codex') return latest && { ...latest, lastCall };
  if (!steps.size) return null;
  const values = [...steps.values()], last = values.at(-1);
  return { ...values.reduce((sum, usage) => ({ inputTokens: sum.inputTokens + usage.inputTokens, outputTokens: sum.outputTokens + usage.outputTokens, cachedInputTokens: sum.cachedInputTokens + usage.cachedInputTokens }), { inputTokens: 0, outputTokens: 0, cachedInputTokens: 0 }), lastCall: callUsage(last.inputTokens, last.outputTokens, last.cachedInputTokens, last.observedAt) };
}
export async function readAgentSessionTokens(job, agentId) {
  const recordsFile = join(job.path, 'agent-sessions.json');
  const records = existsSync(recordsFile) ? JSON.parse(readFileSync(recordsFile, 'utf8')) : {};
  const refs = [...new Map([...references(job, records), ...history(job)].filter(ref => ref.agentId === agentId && validId(ref.sessionId)).map(ref => [key(ref), ref])).values()];
  const results = await Promise.all(refs.map(async ref => { try { return await readReference(ref); } catch { return null; } }));
  const available = results.filter(Boolean);
  const totals = available.length ? available.reduce((sum, usage) => ({ inputTokens: sum.inputTokens + usage.inputTokens, outputTokens: sum.outputTokens + usage.outputTokens }), { inputTokens: 0, outputTokens: 0 }) : { inputTokens: null, outputTokens: null };
  const cachedInputTokens = available.length && available.every(usage => count(usage.cachedInputTokens) && usage.cachedInputTokens <= usage.inputTokens) ? available.reduce((sum, usage) => sum + usage.cachedInputTokens, 0) : null;
  const calls = available.map(usage => usage.lastCall).filter(Boolean);
  const lastCall = refs.length === 1 ? calls[0] || null : calls.length > 0 && calls.length === refs.length && calls.every(call => call.observedAt) ? calls.sort((a, b) => Date.parse(b.observedAt) - Date.parse(a.observedAt))[0] : null;
  return { ...totals, cachedInputTokens, uncachedInputTokens: cachedInputTokens === null ? null : totals.inputTokens - cachedInputTokens, lastCall, partial: available.some(usage => usage.partial) || available.length > 0 && available.length < refs.length, source: 'Agent session transcripts', observedAt: new Date().toISOString() };
}
