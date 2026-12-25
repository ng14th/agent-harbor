import { realpathSync, statSync } from 'node:fs';
import { resolve, relative, isAbsolute, basename, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

// A file belongs to a gallery only when this session actually referenced it.
// Start bare paths only at token boundaries to avoid quadratic rescanning of
// extension-free terminal output.
export function imageReferences(output) {
  return [...new Set([...String(output).matchAll(/\]\(<?([^\n<>]*?\.(?:png|jpe?g|webp|gif))>?(?:\s+"[^"]*")?\)|(?<![^\s"'<>()[\]])(?:file:\/\/|\/|\.\.?\/)?[^\s"'<>()[\]]+\.(?:png|jpe?g|webp|gif)\b/gi)].map(match => match[1] || match[0]))].slice(-100);
}

export function sessionWorkspaceImages(cwd, output) {
  const images = [];
  try {
    const root = realpathSync(cwd), seen = new Set();
    for (let source of imageReferences(output)) {
      try {
        source = source.startsWith('file://') ? fileURLToPath(source) : decodeURIComponent(source);
        const path = realpathSync(resolve(root, source)), rel = relative(root, path), info = statSync(path);
        if (rel === '..' || rel.startsWith('..' + sep) || isAbsolute(rel) || !info.isFile() || info.size > 8 * 1024 * 1024 || seen.has(path)) continue;
        seen.add(path); images.push({ source: path, name: basename(path), kind: 'workspace', version: String(info.mtimeMs), createdAt: info.mtimeMs });
      } catch {}
    }
  } catch {}
  return images;
}
