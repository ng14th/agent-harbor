import { mkdirSync, readFileSync, writeFileSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { codexProfile } from '../accounts/codex-profile.js';
import { notificationPreview } from '../notifications/content.js';

export function readActivity(file) {
  try { return JSON.parse(readFileSync(file, 'utf8')); } catch { return null; }
}

// Quota/status refreshes are observations, not new work. Keep lifecycle races
// tied to state transitions and completed turns rather than polling timestamps.
export function activityRevision(state) {
  return state ? JSON.stringify([state.sessionId, state.busy, state.ready, state.hasConversation, state.completedTurns?.length, state.completedTurns?.at(-1)?.at]) : null;
}

export function writeActivity(file, state) {
  if (!file) return;
  const temporary = file + '.' + randomUUID();
  writeFileSync(temporary, JSON.stringify({ ...state, updatedAt: Date.now() }), { mode: 0o600 });
  renameSync(temporary, file);
}

export function completedTurns(state, completed, response) {
  const prior = Array.isArray(state?.completedTurns) ? state.completedTurns.slice(-15) : [];
  return completed ? [...prior, { at: Date.now(), response: notificationPreview(response) }] : prior;
}

export function createSubmissionDetector() {
  let buffer = '', pasting = false;
  return chunk => {
    buffer += chunk;
    let submitted = false;
    while (buffer) {
      const marker = pasting ? '\x1b[201~' : '\x1b[200~', index = buffer.indexOf(marker);
      if (index >= 0) {
        if (!pasting && /[\r\n]/.test(buffer.slice(0, index))) submitted = true;
        buffer = buffer.slice(index + marker.length); pasting = !pasting;
        continue;
      }
      // Keep only a possible split paste marker, never the draft's contents.
      let retained = 0;
      for (let size = 1; size < marker.length && size <= buffer.length; size++) if (marker.startsWith(buffer.slice(-size))) retained = size;
      if (!pasting && /[\r\n]/.test(buffer.slice(0, buffer.length - retained))) submitted = true;
      buffer = retained ? buffer.slice(-retained) : '';
      break;
    }
    return submitted;
  };
}

const quote = value => "'" + value.replace(/'/g, "'\\''") + "'";
export function activityLaunch(directory, provider, profile, api, previous = null) {
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const file = join(directory, randomUUID() + '.json');
  const sessionId = previous?.sessionId || (api ? randomUUID() : null);
  writeActivity(file, { busy: api || previous?.busy === false ? false : null, sessionId, hasConversation: Boolean(previous?.hasConversation), controlSupported: true, ready: api || provider === 'codex' });
  const env = { HARBOR_TERMINAL_ACTIVITY: file, ...(api ? { HARBOR_API_SESSION_ID: sessionId } : {}) };
  if (api) return { file, env, args: [] };
  const observer = fileURLToPath(new URL('./terminal-activity-hook.js', import.meta.url));
  const command = [process.execPath, observer, provider, file].map(quote).join(' ');
  const hooks = (events) => Object.fromEntries(events.map(event => [event, [{ hooks: [{ type: 'command', command }] }]]));
  if (provider === 'claude' || provider === 'gemini') {
    const settings = file + '.settings.json';
    const statusObserver = fileURLToPath(new URL('./terminal-statusline.js', import.meta.url));
    let original;
    try { original = JSON.parse(readFileSync(join(profile, provider === 'claude' ? 'settings.json' : '.gemini/antigravity-cli/settings.json'), 'utf8')).statusLine; } catch {}
    if (original?.command) writeFileSync(file + '.statusline.json', JSON.stringify(original), { mode: 0o600 });
    const statusLine = { type: 'command', command: [process.execPath, statusObserver, provider, file].map(quote).join(' '), ...(provider === 'gemini' ? { stack_with_default: original?.command ? original.stack_with_default === true : true } : {}) };
    writeFileSync(settings, JSON.stringify({ statusLine, ...(provider === 'claude' ? { hooks: hooks(['SessionStart', 'UserPromptSubmit', 'Stop', 'StopFailure']) } : { queuedMessages: 'queue' }) }), { mode: 0o600 });
    return { file, env, args: ['--settings', settings] };
  }
  let notify;
  try { notify = codexProfile(profile).config.notify; } catch { return { file, env, args: [] }; }
  if (notify !== undefined && (!Array.isArray(notify) || !notify.every(value => typeof value === 'string'))) return { file, env, args: [] };
  if (notify?.length) writeFileSync(file + '.notify.json', JSON.stringify(notify), { mode: 0o600 });
  return { file, env, args: ['-c', 'notify=' + JSON.stringify([process.execPath, observer, provider, file])] };
}
