import { existsSync, statSync, readFileSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'smol-toml';
import { copyResources } from './resource-copy.js';

function smallText(path) {
  if (statSync(path).size > 1024 * 1024) throw new Error('File cấu hình Codex dùng chung vượt 1 MiB.');
  return readFileSync(path, 'utf8');
}
export function inspectSharedCodex(path) {
  if (!path) return { args: [], instructions: '' };
  path = realpathSync(path);
  if (!statSync(path).isDirectory()) throw new Error('Chọn thư mục Codex dùng chung trên Mac.');
  let config = {};
  if (existsSync(join(path, 'config.toml'))) {
    try { config = parse(smallText(join(path, 'config.toml'))); }
    catch { throw new Error('Không đọc được config.toml trong thư mục Codex dùng chung.'); }
  }
  const args = [], plugins = {}, marketplaces = {};
  for (const [name, plugin] of Object.entries(config.plugins || {})) if (typeof plugin?.enabled === 'boolean') plugins[name] = { enabled: plugin.enabled };
  for (const [name, marketplace] of Object.entries(config.marketplaces || {})) for (const key of ['source_type', 'source', 'ref']) {
    if (typeof marketplace[key] === 'string') { marketplaces[name] ||= {}; marketplaces[name][key] = marketplace[key]; }
  }
  const inline = value => typeof value === 'object' ? `{ ${Object.entries(value).map(([key, data]) => `${JSON.stringify(key)} = ${inline(data)}`).join(', ')} }` : JSON.stringify(value);
  if (Object.keys(plugins).length) args.push('-c', `plugins=${inline(plugins)}`);
  if (Object.keys(marketplaces).length) args.push('-c', `marketplaces=${inline(marketplaces)}`);
  return { args, instructions: '' };
}

export function prepareSharedCodex(source, home, options) {
  const settings = inspectSharedCodex(source);
  copyResources('codex', home, source, { ...options, args: settings.args });
  return settings;
}

export function preparedCodexArgs(home) {
  const ledger = join(home, '.agent-harbor-shared.json');
  return existsSync(ledger) ? JSON.parse(readFileSync(ledger, 'utf8')).args || [] : [];
}
