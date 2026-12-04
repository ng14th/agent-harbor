import { chmodSync, existsSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

// node-pty's prebuilt spawn-helper can arrive without its executable bit on macOS.
const require = createRequire(import.meta.url);
const root = dirname(require.resolve('node-pty/package.json'));
const helper = join(root, 'prebuilds', `${process.platform}-${process.arch}`, 'spawn-helper');
if (existsSync(helper)) chmodSync(helper, statSync(helper).mode | 0o111);
