import { existsSync, lstatSync, readFileSync, readdirSync, realpathSync, mkdirSync, mkdtempSync, cpSync, renameSync, writeFileSync, rmSync } from 'node:fs';
import { join, resolve, relative, isAbsolute, sep } from 'node:path';
import { homedir } from 'node:os';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { isDeepStrictEqual } from 'node:util';
import { parse, stringify } from 'smol-toml';

const execute = promisify(execFile);
const plugins = ['computer-use', 'unified-computer-use'];
const market = 'openai-bundled';
const relativeMarket = '.tmp/bundled-marketplaces/openai-bundled';
const manifestPath = '.agents/plugins/marketplace.json';
const app = '/Applications/ChatGPT.app';

function plain(path, directory = false) {
  try { const info = lstatSync(path); return !info.isSymbolicLink() && (directory ? info.isDirectory() : info.isFile()); } catch { return false; }
}
function canonicalDirectory(path) {
  try { return plain(path, true) && realpathSync(path) === resolve(path); } catch { return false; }
}
function small(path, max = 1024 * 1024) {
  if (!plain(path) || lstatSync(path).size > max) throw new Error('Tệp cấu hình không hợp lệ.');
  return readFileSync(path, 'utf8');
}
function within(root, candidate) {
  const rel = relative(root, candidate);
  return rel !== '' && !isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + sep);
}
function installed(profile, name) {
  const dir = join(profile, 'plugins/cache', market, name);
  if (!canonicalDirectory(dir)) return false;
  return readdirSync(dir, { withFileTypes: true }).some(entry => entry.isDirectory() && /^[\w.-]+$/.test(entry.name) &&
    plain(join(dir, entry.name, '.codex-plugin/plugin.json')) &&
    (name !== 'computer-use' || plain(join(dir, entry.name, 'skills/computer-use/SKILL.md'))));
}
function readProfile(profile) {
  if (!canonicalDirectory(profile)) throw new Error('Profile agent không hợp lệ.');
  return parse(small(join(profile, 'config.toml')));
}
function runtimeAvailable(config, appRoot) {
  const server = config?.mcp_servers?.node_repl;
  const expected = join(appRoot, 'Contents/Resources/cua_node/bin/node_repl');
  return Boolean(server && server.enabled !== false && server.command === expected && plain(expected) &&
    typeof server.env?.SKY_CUA_SERVICE_PATH === 'string' && existsSync(server.env.SKY_CUA_SERVICE_PATH));
}
function roots(home, appRoot) {
  return { vendor: join(appRoot, 'Contents/Resources/plugins', market), approved: join(home, '.codex', relativeMarket) };
}
export function computerUseStatus({ profile, provider, connectionMode, system = false, platform = process.platform, home = homedir(), appRoot = app }) {
  const supported = platform === 'darwin' && provider === 'codex' && connectionMode !== 'api';
  const base = { platform, supported, desktopInstalled: false, desktopSetup: false, profileRuntime: false, pluginInstalled: false, configured: false, canPrepare: false, permissionsVerified: false };
  if (!supported) return { ...base, state: 'unsupported' };
  const { vendor, approved } = roots(home, appRoot);
  const desktopInstalled = plain(join(appRoot, 'Contents/Info.plist')) && plain(join(vendor, manifestPath));
  if (!desktopInstalled) return { ...base, state: 'desktop_missing' };
  const desktopSetup = plain(join(approved, manifestPath)) &&
    plain(join(home, '.codex/computer-use/Codex Computer Use.app/Contents/Info.plist'));
  let config;
  try { config = readProfile(profile); } catch { return { ...base, desktopInstalled, desktopSetup, state: 'profile_invalid' }; }
  const profileRuntime = runtimeAvailable(config, appRoot);
  const pluginInstalled = plugins.every(name => installed(profile, name) && config.plugins?.[name + '@' + market]?.enabled === true);
  const sourceCorrect = config.marketplaces?.[market]?.source === join(profile, relativeMarket);
  const profileBinding = config.mcp_servers?.node_repl?.env?.CODEX_HOME === profile;
  const configured = profileRuntime && pluginInstalled && sourceCorrect && profileBinding;
  return { ...base, desktopInstalled, desktopSetup, profileRuntime, pluginInstalled, configured, canPrepare: desktopSetup && profileRuntime && !configured && !system,
    state: configured ? 'configured' : !desktopSetup ? 'desktop_setup' : !profileRuntime ? 'profile_runtime_missing' : 'profile_plugin_missing' };
}

// Source the exact Mac vendor packages already installed on this machine. The
// desktop-generated manifest limits the catalogue to available plugins. Do not
// copy the generated runtime MCP configuration, materialization key, approvals,
// auth, or any session data. The normal Codex CLI must accept the installation.
function materialize(profile, home, appRoot) {
  const { vendor, approved } = roots(home, appRoot);
  const approvedText = small(join(approved, manifestPath));
  const manifest = JSON.parse(approvedText), original = JSON.parse(small(join(vendor, manifestPath)));
  const entries = new Map(original.plugins.map(row => [row.name, row]));
  const { plugins: ignoredApproved, ...approvedMetadata } = manifest, { plugins: ignoredVendor, ...vendorMetadata } = original;
  if (manifest.name !== market || !isDeepStrictEqual(approvedMetadata, vendorMetadata) || !Array.isArray(manifest.plugins) ||
      manifest.plugins.length > 30 || !plugins.every(name => manifest.plugins.some(row => row.name === name)) ||
      !manifest.plugins.every(row => isDeepStrictEqual(row, entries.get(row.name)))) throw new Error('Marketplace Desktop chưa hợp lệ.');
  const parent = join(profile, '.tmp/bundled-marketplaces'), destination = join(profile, relativeMarket);
  for (const dir of [join(profile, '.tmp'), parent]) {
    if (!existsSync(dir)) mkdirSync(dir, { mode: 0o700 });
    if (!canonicalDirectory(dir)) throw new Error('Đường dẫn marketplace không hợp lệ.');
  }
  if (existsSync(destination)) {
    if (!canonicalDirectory(destination) || small(join(destination, manifestPath)) !== approvedText) throw new Error('Marketplace riêng đã có cấu hình khác. Không ghi đè.');
    function sameTree(source, target) {
      const info = lstatSync(source);
      if (info.isSymbolicLink()) return false;
      if (info.isDirectory()) {
        if (!canonicalDirectory(target)) return false;
        const names = readdirSync(source).sort();
        if (!isDeepStrictEqual(names, readdirSync(target).sort())) return false;
        return names.every(name => sameTree(join(source, name), join(target, name)));
      }
      return info.isFile() && plain(target) && info.size === lstatSync(target).size && readFileSync(source).equals(readFileSync(target));
    }
    for (const row of manifest.plugins) {
      const source = resolve(vendor, row.source?.path || ''), target = resolve(destination, row.source?.path || '');
      if (!within(vendor, source) || !within(destination, target) || !sameTree(source, target)) throw new Error('Marketplace riêng khác gói chính thức. Không ghi đè.');
    }
    return;
  }
  const stage = mkdtempSync(join(parent, 'harbor-stage-'));
  try {
    let files = 0, bytes = 0;
    function check(path) {
      const info = lstatSync(path);
      if (info.isSymbolicLink()) throw new Error('Marketplace có đường dẫn liên kết không hỗ trợ.');
      if (info.isDirectory()) for (const entry of readdirSync(path)) check(join(path, entry));
      else if (!info.isFile() || ++files > 2000 || (bytes += info.size) > 96 * 1024 * 1024) throw new Error('Marketplace vượt giới hạn.');
    }
    mkdirSync(join(stage, '.agents/plugins'), { recursive: true, mode: 0o700 });
    writeFileSync(join(stage, manifestPath), approvedText, { mode: 0o600 });
    for (const row of manifest.plugins) {
      const source = resolve(vendor, row.source?.path || '');
      const target = resolve(stage, row.source?.path || '');
      if (!within(vendor, source) || !within(stage, target) || !canonicalDirectory(source)) throw new Error('Đường dẫn gói chính thức không hợp lệ.');
      check(source); mkdirSync(join(target, '..'), { recursive: true, mode: 0o700 });
      cpSync(source, target, { recursive: true, errorOnExist: true, force: false });
    }
    renameSync(stage, destination);
  } finally { if (existsSync(stage)) rmSync(stage, { recursive: true, force: true }); }
}

export async function prepareComputerUse(input, { run = execute } = {}) {
  const { profile, home = homedir(), appRoot = app, command } = input;
  const status = computerUseStatus(input);
  if (status.configured) return status;
  if (!status.canPrepare || !command || !isAbsolute(command)) throw new Error('Chưa đủ điều kiện. Bật Computer Use trong ChatGPT Desktop trên máy chủ trước.');
  // Require the installed, signed OpenAI Mac desktop app. No downloads, shell,
  // sudo, TCC edits, inherited credentials, or app approval changes.
  await run('/usr/bin/codesign', ['--verify', '--strict', '-R=anchor apple generic and certificate leaf[subject.OU] = "2DC432GLL2"', appRoot], { timeout: 15000, maxBuffer: 64 * 1024 });
  materialize(profile, home, appRoot);
  const file = join(profile, 'config.toml'), original = small(file), config = parse(original);
  if (!runtimeAvailable(config, appRoot)) throw new Error('Cấu hình runtime đã thay đổi. Kiểm tra lại.');
  config.marketplaces ||= {};
  config.marketplaces[market] = { source_type: 'local', source: join(profile, relativeMarket) };
  config.mcp_servers.node_repl.env.CODEX_HOME = profile;
  // Atomic write with a private backup of this same profile only.
  const backup = join(profile, 'config.toml.before-harbor-computer-use-' + Date.now());
  writeFileSync(backup, original, { mode: 0o600, flag: 'wx' });
  const stage = mkdtempSync(join(profile, '.harbor-computer-use-'));
  try {
    const tmp = join(stage, 'config.toml');
    writeFileSync(tmp, stringify(config), { mode: 0o600, flag: 'wx' });
    if (small(file) !== original) throw new Error('Cấu hình đã thay đổi. Kiểm tra lại.');
    renameSync(tmp, file);
  } finally { rmSync(stage, { recursive: true, force: true }); }
  const env = { HOME: home, PATH: process.env.PATH || '/usr/bin:/bin', LANG: 'en_US.UTF-8', CODEX_HOME: profile, CODEX_SQLITE_HOME: profile };
  // Do not run at HOME: the home project config could shadow CODEX_HOME.
  for (const name of plugins) await run(command, ['plugin', 'add', name + '@' + market], { cwd: profile, env, timeout: 20000, maxBuffer: 64 * 1024 });
  const result = computerUseStatus(input);
  if (!result.configured) throw new Error('Codex chưa nhận diện đủ plugin. Kiểm tra lại.');
  return result;
}
