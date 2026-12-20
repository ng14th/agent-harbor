import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { readActivity, writeActivity, completedTurns } from './terminal-activity.js';
import { lastAssistantReply } from './terminal-response.js';
import { antigravityQuotaBucket, antigravityQuotaGroup } from '../../../shared/antigravity-quota.js';

export function statuslineUsage(provider, event, now = Date.now()) {
  const model = provider === 'gemini' ? event.model?.id || event.model?.display_name : null;
  const group = antigravityQuotaGroup(model);
  const windows = provider === 'claude' ? [['five_hour', '5 giờ'], ['seven_day', '7 ngày']].flatMap(([key, label]) => {
    const limit = event.rate_limits?.[key], reset = new Date(limit?.resets_at * 1000);
    if (!Number.isFinite(limit?.used_percentage)) return [];
    return [{ label, remainingPercent: Math.max(0, Math.min(100, 100 - limit.used_percentage)), resetAt: Number.isFinite(limit.resets_at) && Number.isFinite(reset.getTime()) ? reset.toISOString() : null }];
  }) : Object.entries(event.quota || {}).flatMap(([id, limit]) => {
    if (!Number.isFinite(limit?.remaining_fraction) || limit.disabled) return [];
    const bucket = antigravityQuotaBucket(id);
    if (group && bucket.group && bucket.group !== group) return [];
    const reset = Date.parse(limit.reset_time);
    return [{ ...bucket, remainingPercent: Math.max(0, Math.min(100, limit.remaining_fraction * 100)), resetAt: Number.isFinite(reset) ? new Date(reset).toISOString() : null }];
  });
  return { windows: windows.map(window => ({ ...window, expired: window.resetAt ? Date.parse(window.resetAt) <= now : false })), ...(model ? { model } : {}), source: provider === 'claude' ? 'Claude CLI status line' : 'Antigravity CLI status line', observedAt: new Date(now).toISOString() };
}

if (process.argv[1]?.endsWith('/terminal-statusline.js')) {
  const [provider, file] = process.argv.slice(2);
  let raw = '';
  for await (const chunk of process.stdin) { raw += chunk; if (raw.length > 1024 * 1024) process.exit(0); }
  try {
    const event = JSON.parse(raw), previous = readActivity(file) || {}, usage = statuslineUsage(provider, event);
    const sessionId = event.session_id || event.conversation_id || previous.sessionId;
    const busy = provider === 'gemini' && ['idle', 'working', 'tool_use', 'reviewing', 'error'].includes(event.agent_state) ? ['working', 'tool_use', 'reviewing'].includes(event.agent_state) : previous.busy;
    const ready = provider === 'claude' || ['idle', 'working', 'tool_use', 'reviewing', 'error'].includes(event.agent_state) ? true : previous.ready;
    const completed = provider === 'gemini' && previous.busy === true && event.agent_state === 'idle';
    writeActivity(file, { ...previous, sessionId, busy, ready, completedTurns: completedTurns(previous, completed, completed ? lastAssistantReply(event) : ''), hasConversation: previous.hasConversation || Boolean(sessionId), ...(usage.windows.length || provider === 'gemini' && event.quota ? { usage } : {}) });
    let original;
    try { original = JSON.parse(readFileSync(file + '.statusline.json', 'utf8')); } catch {}
    if (original?.command && original.enabled !== false) {
      const output = execFileSync('/bin/sh', ['-c', original.command], { input: raw, encoding: 'utf8', timeout: 4000, maxBuffer: 256 * 1024, stdio: ['pipe', 'pipe', 'ignore'] });
      process.stdout.write(output);
    }
  } catch {}
}
