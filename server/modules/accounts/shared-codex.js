import { existsSync, statSync, readFileSync, writeFileSync, readdirSync, mkdirSync, lstatSync, readlinkSync, symlinkSync, unlinkSync, realpathSync } from 'node:fs';
import { join, dirname, relative, isAbsolute, sep } from 'node:path';
import { hasLocalParents, linkAccountSkills } from './account-resources.js';
import { parse, stringify } from 'smol-toml';
import { createHash } from 'node:crypto';
import { discoverResourceLibraries, resourceLibraryGuidance } from './resource-library.js';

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
  const instructions = `SHARED RESOURCE DIRECTORY: ${JSON.stringify(path)}`;
  return { args, instructions };
}

// Codex native AGENTS.md remains untouched. For extra generic guidance use
// a protected additive configuration overlay if a private developer prompt
// already exists; only path references (not file contents) enter argv.
function additionalCodexGuidance(home, library) {
  const guidance = resourceLibraryGuidance(library);
  if (!guidance) return [];
  const configFile = join(home, 'config.toml');
  let privateGuide = '';
  if (existsSync(configFile)) {
    try { privateGuide = parse(smallText(configFile)).developer_instructions || ''; }
    catch { throw new Error('Không đọc được cấu hình Codex riêng để áp dụng Rules / Skills.'); }
  }
  if (!privateGuide) return ['-c', 'developer_instructions=' + JSON.stringify(guidance)];
  if (typeof privateGuide !== 'string') throw new Error('developer_instructions của Codex không hợp lệ.');
  const content = stringify({ developer_instructions: privateGuide + '\n\n' + guidance });
  const name = 'agent-harbor-resources-' + createHash('sha256').update(content).digest('hex').slice(0,24);
  const path = join(home, name + '.config.toml'), existing = lstatSync(path, { throwIfNoEntry: false });
  if (existing) {
    if (!existing.isFile() || existing.isSymbolicLink() || (existing.mode & 0o077) || readFileSync(path, 'utf8') !== content) throw new Error('Profile hướng dẫn Codex không an toàn hoặc bị thay đổi.');
  } else writeFileSync(path, content, { mode: 0o600, flag: 'wx' });
  return ['--profile', name];
}

// Share only code/rules assets. Auth, MCP credentials, sessions and config.toml stay private.
export function prepareSharedCodex(source, home, { skillsPaths = [], instructions = false } = {}) {
  const settings = inspectSharedCodex(source);
  // Generic natural-language resources never become native approval .rules.
  if (instructions) settings.args.push(...additionalCodexGuidance(home, discoverResourceLibraries(skillsPaths)));
  const ledgerFile = join(home, '.agent-harbor-shared.json');
  let previous = [];
  try { previous = JSON.parse(smallText(ledgerFile)).links || []; } catch {}
  const links = [];
  const allowed = path => typeof path === 'string' && !isAbsolute(path) && /^(AGENTS\.md$|plugins\/cache(?:\/|$)|\.tmp\/marketplaces(?:\/|$)|skills(?:\/|$)|rules\/agent-harbor-)/.test(path.split(sep).join('/')) && !path.split(sep).join('/').split('/').includes('..');
  const removeLink = link => {
    const file = join(home, link.path);
    if (allowed(link.path) && hasLocalParents(home, file) && lstatSync(file, { throwIfNoEntry: false })?.isSymbolicLink() && readlinkSync(file) === link.source) unlinkSync(file);
  };
  function link(from, to) {
    if (!hasLocalParents(home, to) || lstatSync(to, { throwIfNoEntry: false })) return;
    mkdirSync(dirname(to), { recursive: true, mode: 0o700 });
    const path = relative(home, to).split(sep).join('/');
    symlinkSync(from, to);
    links.push({ path, source: from });
  }
  function shareDirectory(from, to, depth = 0) {
    if (!existsSync(from) || !statSync(from).isDirectory()) return;
    if (existsSync(to) && realpathSync(from) === realpathSync(to)) return;
    const target = lstatSync(to, { throwIfNoEntry: false });
    if (!target) link(from, to);
    else if (target.isDirectory() && depth < 4) {
      for (const name of readdirSync(from)) {
        const child = join(from, name), dest = join(to, name);
        if (!lstatSync(dest, { throwIfNoEntry: false })) link(child, dest);
        else if (statSync(child).isDirectory()) shareDirectory(child, dest, depth + 1);
      }
    }
  }
  try {
    for (const old of previous) removeLink(old);
    linkAccountSkills(skillsPaths, join(home, 'skills'), link);
    if (source && realpathSync(source) !== realpathSync(home)) {
      source = realpathSync(source);
      shareDirectory(join(source, 'plugins', 'cache'), join(home, 'plugins', 'cache'));
      shareDirectory(join(source, '.tmp', 'marketplaces'), join(home, '.tmp', 'marketplaces'));
      shareDirectory(join(source, 'skills'), join(home, 'skills'));
      const guide = join(source, 'AGENTS.md');
      if (instructions && statSync(guide, { throwIfNoEntry: false })?.isFile()) link(guide, join(home, 'AGENTS.md'));
      const rules = join(source, 'rules');
      if (existsSync(rules)) {
        for (const name of readdirSync(rules).filter(name => name.endsWith('.rules'))) {
          const dest = join(home, 'rules', `agent-harbor-${name}`);
          if (!lstatSync(dest, { throwIfNoEntry: false })) link(join(rules, name), dest);
        }
      }
    }
    if (links.length || previous.length) writeFileSync(ledgerFile, JSON.stringify({ links }, null, 2) + '\n', { mode: 0o600 });
  } catch {
    for (const created of links.reverse()) removeLink(created);
    for (const old of previous) if (allowed(old.path) && hasLocalParents(home, join(home, old.path)) && !lstatSync(join(home, old.path), { throwIfNoEntry: false })) symlinkSync(old.source, join(home, old.path));
    throw new Error('Không nối được tài nguyên Codex dùng chung. Kiểm tra quyền ghi hồ sơ agent.');
  }
  return settings;
}
