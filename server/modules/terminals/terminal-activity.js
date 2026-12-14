import { mkdirSync, readFileSync, writeFileSync, renameSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { codexProfile } from '../accounts/codex-profile.js';

export function readActivity(file) {
  try { return JSON.parse(readFileSync(file, 'utf8')); } catch { return null; }
}

export function writeActivity(file, state) {
  if (!file) return;
  const temporary = file + '.' + randomUUID();
  writeFileSync(temporary, JSON.stringify({ ...state, updatedAt: Date.now() }), { mode: 0o600 });
  renameSync(temporary, file);
}

const quote = value => "'" + value.replace(/'/g, "'\\''") + "'";
export function activityLaunch(directory, provider, profile, api, previous = null) {
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const file = join(directory, randomUUID() + '.json');
  const sessionId = previous?.sessionId || (api ? randomUUID() : null);
  writeActivity(file, { busy: api || previous?.busy === false ? false : null, sessionId, hasConversation: Boolean(previous?.hasConversation) });
  const env = { HARBOR_TERMINAL_ACTIVITY: file, ...(api ? { HARBOR_API_SESSION_ID: sessionId } : {}) };
  if (api) return { file, env, args: [] };
  const observer = fileURLToPath(new URL('./terminal-activity-hook.js', import.meta.url));
  const command = [process.execPath, observer, provider, file].map(quote).join(' ');
  const hooks = (events) => Object.fromEntries(events.map(event => [event, [{ hooks: [{ type: 'command', command }] }]]));
  if (provider === 'claude') {
    const settings = file + '.settings.json';
    writeFileSync(settings, JSON.stringify({ hooks: hooks(['SessionStart', 'UserPromptSubmit', 'Stop']) }), { mode: 0o600 });
    return { file, env, args: ['--settings', settings] };
  }
  if (provider === 'gemini') {
    const system = process.env.GEMINI_CLI_SYSTEM_SETTINGS_PATH || (process.platform === 'darwin' ? '/Library/Application Support/GeminiCli/settings.json' : '/etc/gemini-cli/settings.json');
    let settings = {};
    try { settings = JSON.parse(readFileSync(system, 'utf8')); } catch (error) { if (error.code !== 'ENOENT') return { file, env, args: [] }; }
    settings.hooks = { ...settings.hooks };
    for (const [event, added] of Object.entries(hooks(['SessionStart', 'BeforeAgent', 'AfterAgent']))) settings.hooks[event] = [...(settings.hooks[event] || []), ...added];
    const path = file + '.settings.json';
    writeFileSync(path, JSON.stringify(settings), { mode: 0o600 });
    Object.assign(env, { GEMINI_CLI_SYSTEM_SETTINGS_PATH: path, GEMINI_CLI_SYSTEM_DEFAULTS_PATH: process.env.GEMINI_CLI_SYSTEM_DEFAULTS_PATH || join(dirname(system), 'system-defaults.json') });
    return { file, env, args: [] };
  }
  let notify;
  try { notify = codexProfile(profile).config.notify; } catch { return { file, env, args: [] }; }
  if (notify !== undefined && (!Array.isArray(notify) || !notify.every(value => typeof value === 'string'))) return { file, env, args: [] };
  if (notify?.length) writeFileSync(file + '.notify.json', JSON.stringify(notify), { mode: 0o600 });
  return { file, env, args: ['-c', 'notify=' + JSON.stringify([process.execPath, observer, provider, file])] };
}
