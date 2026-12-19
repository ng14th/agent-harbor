import { createReadStream, existsSync, readFileSync, writeFileSync, renameSync } from 'node:fs';
import { readdir } from 'node:fs/promises';
import { createInterface } from 'node:readline';
import { join } from 'node:path';
import { homedir } from 'node:os';

const validId = value => typeof value === 'string' && /^[a-zA-Z0-9_-]{1,200}$/.test(value);
const count = value => Number.isSafeInteger(value) && value >= 0;
const pair = value => count(value?.inputTokens) && count(value?.outputTokens) ? value : null;
const key = ref => JSON.stringify([ref.agentId, ref.provider, ref.connectionMode || 'cli', ref.sessionId]);
const historyFile = job => join(job.path, 'agent-token-sessions.json');
function history(job) { return existsSync(historyFile(job)) ? JSON.parse(readFileSync(historyFile(job), 'utf8')) : []; }
function references(job, records) {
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
async function findTranscript(root, sessionId, depth) {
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
  const steps = new Map(); let latest = null;
  const lines = createInterface({ input: createReadStream(file), crlfDelay: Infinity });
  for await (const line of lines) {
    let event; try { event = JSON.parse(line); } catch { continue; }
    if (ref.provider === 'codex') {
      if (event.type === 'session_meta' && event.payload?.id && event.payload.id !== ref.sessionId) return null;
      if (event.type === 'event_msg' && event.payload?.type === 'token_count') {
        const usage = event.payload.info?.total_token_usage;
        latest = pair({ inputTokens: usage?.input_tokens, outputTokens: usage?.output_tokens }) || latest;
      }
    } else if (ref.provider === 'claude') {
      if (event.type !== 'assistant' || event.sessionId && event.sessionId !== ref.sessionId) continue;
      const usage = event.message?.usage, id = event.message?.id || event.uuid;
      if (!id || !count(usage?.input_tokens) || !count(usage.output_tokens)) continue;
      const inputTokens = usage.input_tokens + (count(usage.cache_read_input_tokens) ? usage.cache_read_input_tokens : 0) + (count(usage.cache_creation_input_tokens) ? usage.cache_creation_input_tokens : 0);
      const previous = steps.get(id);
      steps.set(id, { inputTokens: Math.max(previous?.inputTokens || 0, inputTokens), outputTokens: Math.max(previous?.outputTokens || 0, usage.output_tokens) });
    } else if (ref.provider === 'gemini') {
      if (event.source !== 'MODEL' || !Number.isInteger(event.step_index) || !count(event.input_tokens) || !count(event.output_tokens)) continue;
      const previous = steps.get(event.step_index);
      steps.set(event.step_index, { inputTokens: Math.max(previous?.inputTokens || 0, event.input_tokens), outputTokens: Math.max(previous?.outputTokens || 0, event.output_tokens) });
    }
  }
  if (ref.provider === 'codex') return latest;
  return steps.size ? [...steps.values()].reduce((sum, usage) => ({ inputTokens: sum.inputTokens + usage.inputTokens, outputTokens: sum.outputTokens + usage.outputTokens }), { inputTokens: 0, outputTokens: 0 }) : null;
}
export async function readAgentSessionTokens(job, agentId) {
  const recordsFile = join(job.path, 'agent-sessions.json');
  const records = existsSync(recordsFile) ? JSON.parse(readFileSync(recordsFile, 'utf8')) : {};
  const refs = [...new Map([...references(job, records), ...history(job)].filter(ref => ref.agentId === agentId && validId(ref.sessionId)).map(ref => [key(ref), ref])).values()];
  const results = await Promise.all(refs.map(async ref => { try { return await readReference(ref); } catch { return null; } }));
  const available = results.filter(Boolean);
  const totals = available.length ? available.reduce((sum, usage) => ({ inputTokens: sum.inputTokens + usage.inputTokens, outputTokens: sum.outputTokens + usage.outputTokens }), { inputTokens: 0, outputTokens: 0 }) : { inputTokens: null, outputTokens: null };
  return { ...totals, partial: available.some(usage => usage.partial) || available.length > 0 && available.length < refs.length, source: 'Agent session transcripts', observedAt: new Date().toISOString() };
}
