import { existsSync, readFileSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { saveProfileFiles } from './profile-json.js';
import { homedir } from 'node:os';
import { parse as parseToml, stringify as stringifyToml } from 'smol-toml';

export function codexProfile(path) {
  const file = join(path, 'config.toml');
  const content = existsSync(file) ? readFileSync(file, 'utf8') : '';
  const config = content ? parseToml(content) : {};
  const catalog = config.model_catalog_json;
  return { file, content, config, catalog: typeof catalog === 'string' && catalog ? (catalog.startsWith('~/') ? resolve(homedir(), catalog.slice(2)) : resolve(path, catalog)) : null };
}

// Keep catalogs independent when running or cloning an external profile configuration.
export function localizeCodexCatalog(path, sourcePath = path) {
  const profile = codexProfile(sourcePath);
  if (!profile.catalog || dirname(profile.catalog) === resolve(path)) return codexProfile(path);
  const content = readFileSync(profile.catalog);
  if (content.length > 2 * 1024 * 1024) throw new Error('Danh sách model Codex phải nhỏ hơn 2 MiB.');
  profile.config.model_catalog_json = join(path, 'codex-models.json');
  saveProfileFiles(path, [
    { name: 'codex-models.json', content },
    { name: 'config.toml', content: stringifyToml(profile.config) },
  ]);
  return codexProfile(path);
}

export function codexSelection(profile, fallback = {}) {
  const configured = typeof profile.config.model === 'string' && profile.config.model.trim();
  return {
    model: configured || fallback.model || 'default',
    effort: profile.config.model_reasoning_effort ?? (configured ? null : fallback.effort) ?? null,
  };
}
