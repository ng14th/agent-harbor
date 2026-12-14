import { readdirSync, rmSync, existsSync } from 'node:fs';
import { join } from 'node:path';

// Apply only to a release copy; never prune the live development installation.
export function prunePty(root, platform = process.platform, arch = process.arch) {
  const prebuilds = join(root, 'node_modules/node-pty/prebuilds');
  if (!existsSync(prebuilds)) return;
  for (const entry of readdirSync(prebuilds)) if (entry !== `${platform}-${arch}`) rmSync(join(prebuilds, entry), { recursive: true, force: true });
}
