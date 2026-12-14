import { existsSync, statSync, readFileSync, writeFileSync, readdirSync, mkdirSync, lstatSync, readlinkSync, symlinkSync, unlinkSync, realpathSync } from 'node:fs';
import { join, dirname, relative, isAbsolute } from 'node:path';
import { inspectSharedCodex, prepareSharedCodex } from './shared-codex.js';

export const sharedProviderFields = { codex: 'sharedCodexPath', claude: 'sharedClaudePath', gemini: 'sharedGeminiPath' };
const resources = { claude: ['skills', 'commands', 'agents', 'rules'], gemini: ['skills', 'commands'] };
function smallText(file) {
  if (!statSync(file).isFile() || statSync(file).size > 1024 * 1024) throw new Error('File hướng dẫn dùng chung phải nhỏ hơn 1 MiB.');
  return readFileSync(file, 'utf8');
}
export function inspectSharedProvider(provider, source) {
  if (provider === 'codex') return inspectSharedCodex(source);
  if (!source) return { args: [], instructions: '' };
  const names = [provider === 'claude' ? 'CLAUDE.md' : 'GEMINI.md', 'RTK.md'];
  return { args: [], instructions: names.filter(name => existsSync(join(source, name))).map(name => `SHARED ${name} (${join(source, name)}):\n${smallText(join(source, name))}`).join('\n\n') };
}

export function prepareSharedProvider(provider, source, profile) {
  if (provider === 'codex') return prepareSharedCodex(source, profile);
  const settings = inspectSharedProvider(provider, source);
  // GEMINI_CLI_HOME is a parent home; Gemini stores its assets inside .gemini.
  const home = provider === 'gemini' ? join(profile, '.gemini') : profile;
  mkdirSync(home, { recursive: true, mode: 0o700 });
  const ledger = join(home, '.agent-harbor-shared-resources.json');
  let previous = [];
  if (existsSync(ledger)) previous = JSON.parse(smallText(ledger)).links || [];
  const links = [];
  const allowed = path => typeof path === 'string' && !isAbsolute(path) && !path.split('/').includes('..') && resources[provider].some(name => path === name || path.startsWith(name + '/'));
  const remove = link => {
    const file = join(home, link.path);
    if (allowed(link.path) && lstatSync(file, { throwIfNoEntry: false })?.isSymbolicLink() && readlinkSync(file) === link.source) unlinkSync(file);
  };
  function link(from, to) {
    mkdirSync(dirname(to), { recursive: true, mode: 0o700 });
    symlinkSync(from, to); links.push({ path: relative(home, to), source: from });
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
    if (source && realpathSync(source) !== realpathSync(home)) {
      source = realpathSync(source);
      for (const name of resources[provider]) share(join(source, name), join(home, name));
    }
    if (links.length || previous.length) writeFileSync(ledger, JSON.stringify({ links }, null, 2) + '\n', { mode: 0o600 });
  } catch {
    for (const created of links.reverse()) remove(created);
    for (const old of previous) if (allowed(old.path) && !lstatSync(join(home, old.path), { throwIfNoEntry: false })) symlinkSync(old.source, join(home, old.path));
    throw new Error('Không nối được tài nguyên dùng chung. Kiểm tra quyền ghi hồ sơ agent.');
  }
  return settings;
}
