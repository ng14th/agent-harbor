import { execFileSync } from 'node:child_process';
import { createReadStream } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { findTranscript } from '../agents/session-tokens.js';
import { readActivity, writeActivity, completedTurns } from './terminal-activity.js';
import { lastAssistantReply } from './terminal-response.js';

async function isCodexForegroundThread(id) {
  const home = process.env.CODEX_HOME || join(homedir(), '.codex');
  const path = await findTranscript(join(home, 'sessions'), id, 3);
  if (!path) return false;
  const input = createReadStream(path);
  const lines = createInterface({ input, crlfDelay: Infinity });
  try {
    for await (const line of lines) {
      const { type, payload } = JSON.parse(line);
      if (type !== 'session_meta' || payload?.id !== id) return false;
      const { source, thread_source: threadSource } = payload;
      if (source === 'subagent' || source && typeof source === 'object' && 'subagent' in source) return false;
      return threadSource === 'user' || (threadSource == null && typeof source === 'string');
    }
    return false;
  } finally { lines.close(); input.destroy(); }
}

const [provider, file, argument] = process.argv.slice(2);
let raw = argument || '';
if (provider !== 'codex') {
  for await (const chunk of process.stdin) { raw += chunk; if (raw.length > 1024 * 1024) process.exit(0); }
}
try {
  const event = JSON.parse(raw);
  if (!event.agent_id) {
    const sessionId = provider === 'codex' ? event['thread-id'] : event.session_id;
    const name = event.hook_event_name || event.type;
    if (typeof sessionId === 'string' && /^[a-f\d-]{36}$/i.test(sessionId)) {
      const starting = name === 'SessionStart';
      const busy = ['UserPromptSubmit', 'BeforeAgent'].includes(name);
      const completed = (name === 'Stop' || name === 'agent-turn-complete') && event.stop_hook_active !== true;
      if (starting || busy || ['Stop', 'StopFailure', 'AfterAgent', 'agent-turn-complete'].includes(name)) {
        let previous = readActivity(file) || {};
        let foreground = true;
        if (provider === 'codex' && previous.codexForegroundId !== sessionId) {
          // Child threads can notify without an agent_id or a saved transcript.
          foreground = await isCodexForegroundThread(sessionId).catch(() => false);
          previous = readActivity(file) || {};
        }
        if (foreground) {
          writeActivity(file, { ...previous, ...(provider === 'codex' ? { codexForegroundId: sessionId } : {}), sessionId, busy, ready: true, completedTurns: completedTurns(previous, completed, completed ? lastAssistantReply(event) : ''), hasConversation: !starting || previous.sessionId === sessionId && previous.hasConversation === true });
        }
      }
    }
  }
} catch {}
if (provider === 'codex') {
  const notify = readActivity(file + '.notify.json');
  if (Array.isArray(notify) && notify.length) { try { execFileSync(notify[0], [...notify.slice(1), raw], { stdio: 'ignore', timeout: 10_000 }); } catch {} }
} else process.stdout.write('{}');
