import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { appVersion } from '../common/app-version.js';

export const nativeNames = ['harbor-host', 'harbor-transport'];
export function nativeTarget(platform = process.platform, arch = process.arch) {
  if (!['darwin', 'linux', 'win32'].includes(platform) || !['x64', 'arm64'].includes(arch)) throw new Error(`Unsupported native target: ${platform}-${arch}`);
  return `${platform}-${arch}`;
}
export const nativeAsset = (name, target) => `${name}-${target}${target.startsWith('win32-') ? '.exe' : ''}`;
export const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');

export async function installNative({ root = resolve(dirname(fileURLToPath(import.meta.url)), '..'), platform = process.platform, arch = process.arch, fetchRelease = fetch, runVersion = binary => execFileSync(binary, ['--version'], { encoding: 'utf8', timeout: 10000, stdio: ['ignore', 'pipe', 'pipe'] }).trim() } = {}) {
  const target = nativeTarget(platform, arch), base = `https://github.com/ng14th/agent-harbor/releases/download/v${appVersion}`;
  async function download(file, limit) {
    const response = await fetchRelease(`${base}/${file}`, { signal: AbortSignal.timeout(120000) });
    if (!response.ok) throw new Error(`Cannot download ${file} (HTTP ${response.status}). Install the matching v${appVersion} release or build with npm run build:native.`);
    if (Number(response.headers.get('content-length')) > limit) throw new Error(`Native asset too large: ${file}`);
    const bytes = Buffer.from(await response.arrayBuffer());
    if (bytes.length > limit) throw new Error(`Native asset too large: ${file}`);
    return bytes;
  }
  const manifestFile = `native-manifest-${target}.json`;
  const manifest = JSON.parse((await download(manifestFile, 64 * 1024)).toString('utf8'));
  if (manifest.version !== appVersion || manifest.target !== target || manifest.protocol !== 1) throw new Error(`Native release version/target mismatch: expected v${appVersion} ${target}.`);
  for (const name of nativeNames) {
    const entry = manifest.binaries?.[name];
    if (entry?.file !== nativeAsset(name, target) || !/^[a-f0-9]{64}$/.test(entry.sha256)) throw new Error(`Invalid native checksum manifest: ${name}`);
  }
  const parent = join(root, 'native-bin'), destination = join(parent, target), extension = platform === 'win32' ? '.exe' : '';
  mkdirSync(parent, { recursive: true });
  const work = mkdtempSync(join(parent, '.install-')), stage = join(work, 'new'), backup = join(work, 'previous');
  mkdirSync(stage);
  let replaced = false;
  try {
    for (const name of nativeNames) {
      const entry = manifest.binaries[name], installed = join(destination, name + extension);
      const existing = existsSync(installed) ? readFileSync(installed) : null;
      const bytes = existing && sha256(existing) === entry.sha256 ? existing : await download(entry.file, 64 * 1024 * 1024);
      if (sha256(bytes) !== entry.sha256) throw new Error(`SHA-256 checksum mismatch: ${entry.file}`);
      const binary = join(stage, name + extension);
      writeFileSync(binary, bytes, { mode: 0o755 });
      if (runVersion(binary) !== `${name} ${appVersion}`) throw new Error(`Native binary version mismatch: ${name}`);
    }
    writeFileSync(join(stage, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
    if (existsSync(destination)) { renameSync(destination, backup); replaced = true; }
    try { renameSync(stage, destination); }
    catch (error) { if (replaced) renameSync(backup, destination); throw error; }
    console.log(`Native runtimes v${appVersion} verified: ${destination}`);
    return destination;
  } finally { rmSync(work, { recursive: true, force: true }); }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { await installNative(); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
