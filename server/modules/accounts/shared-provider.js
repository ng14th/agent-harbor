import { existsSync, statSync, readFileSync, writeFileSync, readdirSync, mkdirSync, lstatSync, readlinkSync, symlinkSync, unlinkSync, realpathSync } from 'node:fs';
import { join, dirname, relative, isAbsolute, sep } from 'node:path';
import { createHash } from 'node:crypto';
import { inspectSharedCodex, prepareSharedCodex } from './shared-codex.js';
import { hasLocalParents, linkAccountSkills } from './account-resources.js';
import { discoverResourceLibraries, managedRuleFilename, resourceLibraryGuidance } from './resource-library.js';
export { sharedProviderFields } from './account-resources.js';
const resources = { claude: ['skills', 'commands', 'agents', 'rules'], gemini: ['skills', 'commands', 'antigravity-cli/skills', 'config/plugins', 'config/rules'] };
function smallText(file) {
  if (!statSync(file).isFile() || statSync(file).size > 1024 * 1024) throw new Error('File hướng dẫn dùng chung phải nhỏ hơn 1 MiB.');
  return readFileSync(file, 'utf8');
}
export function inspectSharedProvider(provider, source) {
  if (provider === 'codex') return inspectSharedCodex(source);
  if (!source) return { args: [], instructions: '' };
  return { args: [], instructions: `SHARED RESOURCE DIRECTORY: ${JSON.stringify(realpathSync(source))}` };
}

export function prepareSharedProvider(provider, source, profile, { skillsPaths = [], instructions = false } = {}) {
  if (provider === 'codex') return prepareSharedCodex(source, profile, { skillsPaths, instructions });
  const settings = inspectSharedProvider(provider, source);
  // Antigravity reads user skills from the private home’s .gemini directory.
  const home = provider === 'gemini' ? join(profile, '.gemini') : profile;
  mkdirSync(home, { recursive: true, mode: 0o700 });
  const ledger = join(home, '.agent-harbor-shared-resources.json');
  let previous = [];
  if (existsSync(ledger)) previous = JSON.parse(smallText(ledger)).links || [];
  const links = [];
  const guides = provider === 'claude' ? ['CLAUDE.md'] : ['AGENTS.md', 'GEMINI.md'];
  const allowed = path => {
    if (typeof path !== 'string' || isAbsolute(path)) return false;
    const normalized = path.split(sep).join('/');
    return !normalized.split('/').includes('..') && [...resources[provider], ...guides].some(name => normalized === name || normalized.startsWith(name + '/'));
  };
  const remove = link => {
    const file = join(home, link.path);
    if (allowed(link.path) && hasLocalParents(home, file) && lstatSync(file, { throwIfNoEntry: false })?.isSymbolicLink() && readlinkSync(file) === link.source) unlinkSync(file);
  };
  function link(from, to) {
    if (!hasLocalParents(home, to) || lstatSync(to, { throwIfNoEntry: false })) return;
    mkdirSync(dirname(to), { recursive: true, mode: 0o700 });
    symlinkSync(from, to); links.push({ path: relative(home, to).split(sep).join('/'), source: from });
  }
  function share(from, to, depth = 0) {
    if (!existsSync(from) || !statSync(from).isDirectory()) return;
    const target = lstatSync(to, { throwIfNoEntry: false });
    if (!target) link(from, to);
    else if (!target.isSymbolicLink() && target.isDirectory() && realpathSync(from) !== realpathSync(to) && depth < 4) {
      for (const name of readdirSync(from)) {
        const child = join(from, name), dest = join(to, name);
        if (!lstatSync(dest, { throwIfNoEntry: false })) link(child, dest);
        else if (statSync(child).isDirectory()) share(child, dest, depth + 1);
      }
    }
  }
  try {
    for (const old of previous) remove(old);
    linkAccountSkills(skillsPaths, join(home, 'skills'), link);
    // Only recognized natural-language Markdown is linked in the providers'
    // native guidance folders. Existing private rules and source files stay untouched.
    // Team sessions also have an explicit lazy reference list; standalone
    // sessions rely on the native rule folder (plus Claude's appended prompt).
    if (instructions) {
      const library = discoverResourceLibraries(skillsPaths);
      const rulesFolder = provider === 'claude' ? 'rules' : 'config/rules';
      for (const rule of library.rules) {
        const destination = join(home, rulesFolder, managedRuleFilename(rule));
        link(rule, destination);
        if (provider === 'gemini' && (!lstatSync(destination, { throwIfNoEntry: false })?.isSymbolicLink() || readlinkSync(destination) !== rule)) throw new Error('Không nối được rule Antigravity vào thư mục riêng.');
      }
      const guidance = resourceLibraryGuidance(library);
      if (provider === 'claude' && guidance) settings.args.push('--append-system-prompt', guidance);
      if (provider === 'gemini' && guidance) {
        // Antigravity's native always_on rule is a lazy reference manifest.
        // Plain Markdown and provider-native rule files both remain intact;
        // only this small manifest is generated inside the private profile.
        const content = '---\ntrigger: always_on\n---\n' + guidance + '\n';
        const hash = createHash('sha256').update(content).digest('hex').slice(0,24);
        const manifest = join(home, '.agent-harbor-rules-' + hash + '.md');
        const existing = lstatSync(manifest, { throwIfNoEntry: false });
        if (existing) {
          if (!existing.isFile() || existing.isSymbolicLink() || (existing.mode & 0o077) || readFileSync(manifest, 'utf8') !== content) throw new Error('Manifest rules Antigravity không an toàn.');
        } else writeFileSync(manifest, content, { flag: 'wx', mode: 0o600 });
        const destination = join(home, rulesFolder, 'agent-harbor-references-' + hash + '.md');
        link(manifest, destination);
        if (!lstatSync(destination, { throwIfNoEntry: false })?.isSymbolicLink() || readlinkSync(destination) !== manifest) throw new Error('Không nối được rule tham chiếu Antigravity.');
      }
    }
    if (source && realpathSync(source) !== realpathSync(home)) {
      source = realpathSync(source);
      for (const name of resources[provider]) share(join(source, name), join(home, name));
      if (instructions) for (const name of guides) if (statSync(join(source, name), { throwIfNoEntry: false })?.isFile()) link(join(source, name), join(home, name));
    }
    if (links.length || previous.length) writeFileSync(ledger, JSON.stringify({ links }, null, 2) + '\n', { mode: 0o600 });
  } catch {
    for (const created of links.reverse()) remove(created);
    for (const old of previous) if (allowed(old.path) && hasLocalParents(home, join(home, old.path)) && !lstatSync(join(home, old.path), { throwIfNoEntry: false })) symlinkSync(old.source, join(home, old.path));
    throw new Error('Không nối được tài nguyên dùng chung. Kiểm tra quyền ghi hồ sơ agent.');
  }
  return settings;
}
