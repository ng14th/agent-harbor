import { readdirSync, realpathSync, statSync } from 'node:fs';
import { join, relative, isAbsolute } from 'node:path';

// Only expose generated files actually named in this terminal's output.
export function codexImages(profile, output, createdAt) {
  const names = new Set(output.match(/exec-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\.(?:png|jpe?g|webp|gif)/gi) || []);
  if (!names.size) return [];
  const images = [];
  try {
    const root = realpathSync(join(profile, 'generated_images'));
    for (const directory of readdirSync(root, { withFileTypes: true }).slice(-2000)) {
      if (!directory.isDirectory() || directory.isSymbolicLink()) continue;
      for (const name of names) {
        try {
          const path = realpathSync(join(root, directory.name, name)), rel = relative(root, path);
          if (rel.startsWith('..') || isAbsolute(rel)) continue;
          const info = statSync(path);
          if (info.isFile() && info.mtimeMs >= Date.parse(createdAt) && info.size <= 8 * 1024 * 1024) images.push({ source: path, name, kind: 'generated', version: String(info.mtimeMs), createdAt: info.mtimeMs });
        } catch {}
      }
    }
  } catch {}
  return images;
}
