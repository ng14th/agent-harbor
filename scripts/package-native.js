import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { appVersion } from '../shared/app-version.js';
import { nativeAsset, nativeNames, nativeTarget, sha256 } from './install-native.js';

const target = nativeTarget(), source = resolve('native-bin', target), output = resolve('release/native');
mkdirSync(output, { recursive: true });
const manifest = { version: appVersion, target, protocol: 1, binaries: {} };
for (const name of nativeNames) {
  const binary = join(source, name + (process.platform === 'win32' ? '.exe' : ''));
  if (execFileSync(binary, ['--version'], { encoding: 'utf8' }).trim() !== `${name} ${appVersion}`) throw new Error(`Rebuild ${name} for v${appVersion}`);
  const file = nativeAsset(name, target);
  copyFileSync(binary, join(output, file));
  manifest.binaries[name] = { file, sha256: sha256(readFileSync(binary)) };
}
writeFileSync(join(output, `native-manifest-${target}.json`), JSON.stringify(manifest, null, 2) + '\n');
console.log(`Native release assets: ${output}`);
