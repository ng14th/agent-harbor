import { existsSync, readdirSync, realpathSync, statSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';

// Recognize CLI profiles without opening or returning any credential contents.
export function profileFolders(root, accounts) {
  const known = accounts.list(true);
  function identify(folder) {
    if (!statSync(folder, { throwIfNoEntry: false })?.isDirectory()) return null;
    const path = realpathSync(folder);
    const account = known.find(row => {
      try { return realpathSync(accounts.configPath(row)) === path; } catch { return false; }
    });
    if (account) return { folder: path, path, provider: account.provider, account };
    const has = file => existsSync(join(path, file));
    if (has('auth.json') || has('config.toml')) return { folder: path, path, provider: 'codex' };
    if (has('.credentials.json') || has('.claude.json') || basename(path) === '.claude') return { folder: path, path, provider: 'claude' };
    if (has('.gemini') || has('oauth_creds.json') || has('google_accounts.json') || basename(path) === '.gemini') {
      return { folder: path, path: basename(path) === '.gemini' ? dirname(path) : path, provider: 'gemini' };
    }
    return null;
  }
  const direct = identify(root);
  if (direct) return [direct];
  return readdirSync(root).sort((a, b) => a.localeCompare(b)).flatMap(name => {
    try { const found = identify(join(root, name)); return found ? [found] : []; } catch { return []; }
  });
}
