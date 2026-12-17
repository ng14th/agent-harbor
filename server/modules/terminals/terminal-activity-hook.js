import { execFileSync } from 'node:child_process';
import { readActivity, writeActivity, completedTurns } from './terminal-activity.js';
import { lastAssistantReply } from './terminal-response.js';

const [provider, file, argument] = process.argv.slice(2);
let raw = argument || '';
if (provider !== 'codex') {
  for await (const chunk of process.stdin) { raw += chunk; if (raw.length > 1024 * 1024) process.exit(0); }
}
try {
  const event = JSON.parse(raw);
  if (!event.agent_id) {
    const previous = readActivity(file) || {};
    const sessionId = provider === 'codex' ? event['thread-id'] : event.session_id;
    const name = event.hook_event_name || event.type;
    if (typeof sessionId === 'string' && /^[a-f\d-]{36}$/i.test(sessionId)) {
      const starting = name === 'SessionStart';
      const busy = ['UserPromptSubmit', 'BeforeAgent'].includes(name);
      const completed = (name === 'Stop' || name === 'agent-turn-complete') && event.stop_hook_active !== true;
      if (starting || busy || ['Stop', 'StopFailure', 'AfterAgent', 'agent-turn-complete'].includes(name)) writeActivity(file, { ...previous, sessionId, busy, ready: true, completedTurns: completedTurns(previous, completed, completed ? lastAssistantReply(event) : ''), hasConversation: !starting || previous.sessionId === sessionId && previous.hasConversation === true });
    }
  }
} catch {}
if (provider === 'codex') {
  const notify = readActivity(file + '.notify.json');
  if (Array.isArray(notify) && notify.length) { try { execFileSync(notify[0], [...notify.slice(1), raw], { stdio: 'ignore', timeout: 10_000 }); } catch {} }
} else process.stdout.write('{}');
