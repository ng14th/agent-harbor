import { createHash, randomUUID } from 'node:crypto';
import { lstatSync, mkdirSync, readFileSync, readdirSync, readlinkSync, realpathSync, renameSync, rmSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { hasLocalParents } from './account-resources.js';
import { discoverResourceLibraries, relativeResourcePath, safeResourceEntryName, safeSkillName } from './resource-library.js';
import { syncGuide, syncGuideRole } from './native-guide.js';
import { formats, resourceHome } from './agent-formats/index.js';

const info = file => lstatSync(file, { throwIfNoEntry: false });
const hash = buffer => createHash('sha256').update(buffer).digest('hex');

function replace(file, data, mode = 0o600) {
  const temp = file + '.' + randomUUID();
  try {
    writeFileSync(temp, data, { flag: 'wx', mode });
    renameSync(temp, file);
  } finally { rmSync(temp, { force: true }); }
}


// No directory walk is needed for an isolated role edit: verify the old guide
// with the ledger (or its own managed block digest) before changing its role.
// Retain every file digest, directory ownership, skill collision and CLI arg.
export function updateResourceGuideRole(provider, profile, previousRole, role) {
  const home = resourceHome(provider, profile);
  if (!info(home)?.isDirectory()) return null;
  const ledger = join(home, provider === 'codex' ? '.agent-harbor-shared.json' : '.agent-harbor-shared-resources.json');
  const stat = info(ledger);
  if (!stat) return null;
  if (!stat.isFile()) throw new Error('Ledger không hợp lệ.');
  const previous = JSON.parse(readFileSync(ledger, 'utf8'));
  if (!previous || typeof previous !== 'object' || Array.isArray(previous) || !previous.files || typeof previous.files !== 'object' || Array.isArray(previous.files) || !Array.isArray(previous.dirs) || previous.args !== undefined && !Array.isArray(previous.args)) return null;
  // A legacy managed link should still be migrated by a normal refresh.
  if (previous.links?.length) return null;
  const updated = syncGuideRole(home, formats[provider].guide, role, previousRole, previous.guide);
  if (!updated) return null;
  if (updated.guide !== previous.guide) replace(ledger, JSON.stringify({ ...previous, guide: updated.guide }));
  return { args: previous.args || [], instructions: '' };
}

export function copyResources(provider, profile, source, { skillsPaths = [], role = '', memberRoot = false, args = [] } = {}) {
  const gemini = provider === 'gemini', codex = provider === 'codex';
  const layout = formats[provider];
  const { guide: guideName, skills, rules, agents, extras } = layout;
  const home = resourceHome(provider, profile);
  mkdirSync(home, { recursive: true, mode: 0o700 });
  if (!info(home).isDirectory()) throw new Error('Hồ sơ không hợp lệ.');
  const canonical = realpathSync(home);
  const ledger = join(home, codex ? '.agent-harbor-shared.json' : '.agent-harbor-shared-resources.json');
  if (info(ledger) && !info(ledger).isFile()) throw new Error('Ledger không hợp lệ.');
  const previousText = info(ledger) ? readFileSync(ledger, 'utf8') : null;
  const previous = previousText !== null ? JSON.parse(previousText) : {};
  const files = new Map(), dirs = new Set(), documents = new Set(), oldDirs = new Set(previous.dirs);
  const skillFolders = new Map(), skillOwners = new Map(Object.entries(previous.skills || {}).map(([path, name]) => [name, path]));
  const roots = [skills, rules, agents, ...extras];
  if (gemini) roots.push('skills', 'antigravity-cli/skills'); // Old managed links.
  const allowed = key => typeof key === 'string' && roots.some(root => key === root || key.startsWith(root + '/')) && !key.includes('\\') && !key.split('/').some(part => !part || part === '.' || part === '..');
  if (source) source = realpathSync(source);
  if (source === canonical) source = '';
  const library = discoverResourceLibraries(skillsPaths);
  const shared = discoverResourceLibraries(source ? [source] : []);
  for (const root of [...library.roots, ...shared.roots]) {
    if (relativeResourcePath(root, canonical) !== null || relativeResourcePath(canonical, root) !== null) throw new Error('Thư viện và hồ sơ riêng không được lồng nhau.');
  }
  // Migrate only links recorded by the old installer, never private links.
  for (const link of previous.links || []) {
    if (!allowed(link.path) && link.path !== guideName && !(gemini && link.path === 'AGENTS.md')) continue;
    const file = join(home, link.path);
    if (hasLocalParents(home, file) && info(file)?.isSymbolicLink() && readlinkSync(file) === link.source) unlinkSync(file);
  }
  function directory(key) {
    const dest = join(home, key);
    if (!allowed(key) || !hasLocalParents(home, dest)) return false;
    const stat = info(dest);
    if (stat && !stat.isDirectory()) return false;
    if (!stat || oldDirs.has(key)) dirs.add(key);
    if (!stat) mkdirSync(dest, { recursive: true, mode: 0o700 });
    return true;
  }
  function copy(from, key) {
    const stat = info(from);
    if (!stat || !allowed(key)) return;
    if (stat.isDirectory()) {
      if (dirname(key) === skills) {
        const path = realpathSync(from), saved = previous.skills?.[path];
        if (!skillFolders.has(path)) {
          const original = basename(key);
          let name = typeof saved === 'string' && basename(saved) === saved && allowed(skills + '/' + saved) ? saved : original;
          const occupied = name => {
            const owner = skillOwners.get(name), dest = skills + '/' + name, local = info(join(home, dest));
            if (owner && owner !== path) return true;
            if (!local) return false;
            if (!local.isDirectory()) return true;
            return saved !== name && !(!previous.skills && oldDirs.has(dest));
          };
          for (let suffix = 1; occupied(name); suffix++) name = `agent-harbor-${suffix === 1 ? '' : suffix + '-'}${original}`;
          skillFolders.set(path, name); skillOwners.set(name, path);
        }
        key = skills + '/' + skillFolders.get(path);
      }
      if (directory(key)) for (const name of readdirSync(from)) {
        const child = join(from, name);
        if (safeResourceEntryName(name) || name === '.claude-plugin' || name === '.codex-plugin' ||
            (key === skills && safeSkillName(name) && info(child)?.isDirectory() && info(join(child, 'SKILL.md'))?.isFile())) copy(child, key + '/' + name);
      }
      return;
    }
    const dest = join(home, key);
    if (!stat.isFile() || files.has(key) || !hasLocalParents(home, dest)) return;
    if (key.startsWith(agents + '/') && /\.(md|toml)$/i.test(key) && !key.toLowerCase().endsWith(layout.agentExtension)) return;
    if (key.startsWith(rules + '/') && /\.rules$/i.test(key) && (!source || relativeResourcePath(source, from) === null)) return;
    if (codex && key.startsWith(rules + '/') && /\.md$/i.test(key) && stat.size <= 128 * 1024) documents.add(from);
    const local = info(dest), old = previous.files?.[key];
    if (local && (!local.isFile() || !old)) return;
    const localData = local ? readFileSync(dest) : null;
    if (localData && hash(localData) !== old) return;
    const data = readFileSync(from), revision = localData?.equals(data) ? old : hash(data);
    if (!local || revision !== old) replace(dest, data, stat.mode & 0o111 ? 0o700 : 0o600);
    files.set(key, revision);
  }
  for (const key of [skills, rules, agents]) directory(key);
  for (const skill of library.skillLinks) {
    if (library.roots.includes(skill.path) || basename(skill.path) !== skill.name || !library.roots.some(root => dirname(skill.path) === root || dirname(skill.path) === join(root, 'skills'))) copy(skill.path, skills + '/' + skill.name);
  }
  for (const root of library.roots) {
    if (info(join(root, 'SKILL.md'))?.isFile()) continue;
    const isRules = /(?:^|[-_. ])rules?(?:$|[-_. ])/i.test(basename(root));
    if (isRules) { copy(root, rules); continue; }
    if (basename(root) === 'skills') { copy(root, skills); continue; }
    const mixed = ['skills', 'rules', 'config/skills', 'config/rules', 'agents'].some(name => hasLocalParents(root, join(root, name)) && info(join(root, name))?.isDirectory());
    if (!mixed && !library.rules.some(file => dirname(file) === root)) copy(root, skills);
    for (const name of ['skills', 'rules', 'agents']) {
      copy(join(root, name), layout[name]);
      if (info(join(root, 'config'))?.isDirectory()) copy(join(root, 'config', name), layout[name]);
    }
    for (const file of library.rules.filter(file => dirname(file) === root)) {
      if (/^(AGENTS?(?:\.override)?|CLAUDE|GEMINI)\.md$/i.test(basename(file))) documents.add(file);
      else copy(file, rules + '/' + basename(file));
    }
  }
  if (source) {
    const folders = [skills, agents];
    if (!codex) folders.push(rules);
    if (!memberRoot) folders.push(...extras);
    for (const key of folders) {
      const from = join(source, key);
      if (hasLocalParents(source, from)) copy(from, key);
    }
    if (gemini) {
      copy(join(source, 'skills'), skills);
      if (info(join(source, 'antigravity-cli'))?.isDirectory()) copy(join(source, 'antigravity-cli/skills'), skills);
    }
    if (codex && info(join(source, rules))?.isDirectory()) {
      for (const name of readdirSync(join(source, rules))) {
        if (!safeResourceEntryName(name)) continue;
        const key = rules + '/' + name;
        const collision = info(join(home, key)) && !previous.files?.[key];
        copy(join(source, key), collision && name.endsWith('.rules') ? rules + '/agent-harbor-' + name : key);
      }
    }
  }
  for (const file of shared.rules) if (dirname(file) === source) documents.add(file);
  const guide = syncGuide(home, guideName, role, [...documents], previous.guide);
  for (const [key, revision] of Object.entries(previous.files || {})) {
    if (!allowed(key) || files.has(key)) continue;
    const file = join(home, key);
    if (hasLocalParents(home, file) && info(file)?.isFile() && hash(readFileSync(file)) === revision) unlinkSync(file);
  }
  for (const key of (previous.dirs || []).reverse()) {
    if (!allowed(key) || dirs.has(key)) continue;
    const dir = join(home, key);
    if (hasLocalParents(home, dir) && info(dir)?.isDirectory() && !readdirSync(dir).length) rmdirSync(dir);
  }
  const next = JSON.stringify({ guide, files: Object.fromEntries(files), dirs: [...dirs], skills: Object.fromEntries(skillFolders), args });
  if (next !== previousText) replace(ledger, next);
}
