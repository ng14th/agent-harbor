import { spawnSync } from 'node:child_process';
import { mkdirSync, copyFileSync, chmodSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const platform = process.env.HARBOR_BUILD_OS || process.platform;
const arch = process.env.HARBOR_BUILD_ARCH || process.arch;
const rustTargets = { 'darwin-arm64': 'aarch64-apple-darwin', 'darwin-x64': 'x86_64-apple-darwin', 'linux-x64': 'x86_64-unknown-linux-gnu', 'linux-arm64': 'aarch64-unknown-linux-gnu', 'win32-x64': 'x86_64-pc-windows-msvc', 'win32-arm64': 'aarch64-pc-windows-msvc' };
const key = `${platform}-${arch}`, target = rustTargets[key];
if (!target) throw new Error(`Unsupported native target: ${key}`);
const output = join(root, 'native-bin', key), extension = platform === 'win32' ? '.exe' : '';
mkdirSync(output, { recursive: true });
function run(command, args, cwd, env = process.env) {
  const result = spawnSync(command, args, { cwd, env, stdio: 'inherit' });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${command} failed (${result.status})`);
}
run('go', ['build', '-trimpath', '-ldflags=-s -w', '-o', join(output, 'harbor-transport' + extension), '.'], join(root, 'native/transport'), { ...process.env, GOOS: { win32: 'windows', darwin: 'darwin', linux: 'linux' }[platform], GOARCH: { x64: 'amd64', arm64: 'arm64' }[arch], CGO_ENABLED: '0' });
run('cargo', ['build', '--release', '--locked', '--target', target], join(root, 'native/host'));
copyFileSync(join(root, 'native/host/target', target, 'release', 'harbor-host' + extension), join(output, 'harbor-host' + extension));
if (platform !== 'win32') chmodSync(join(output, 'harbor-host'), 0o755);
console.log(`Native runtimes built: ${output}`);
