import { createHash, randomUUID } from 'node:crypto';
import { lstatSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const digest = text => createHash('sha256').update(text).digest('hex');

// Keep private text byte-for-byte and refuse to replace a locally edited block.
function inspectGuide(home, name, previous) {
  const file = join(home, name);
  const info = lstatSync(file, { throwIfNoEntry: false });
  if (info && (!info.isFile() || info.size > 2 * 1024 * 1024)) throw new Error(`Không thể cập nhật ${name} riêng.`);
  const original = info ? readFileSync(file, 'utf8') : '';
  const block = /\n\n<!-- harbor:start ([a-f0-9]{64}) -->\n([\s\S]*)\n<!-- harbor:end -->\n$/.exec(original);
  if (block && digest(block[2]) !== block[1]) throw new Error(`Phần đồng bộ ${name} đã bị chỉnh sửa.`);
  const managed = block ? block[2] : digest(original) === previous ? original : null;
  const local = block ? original.slice(0, block.index) : managed !== null ? '' : original;
  return { file, original, local, managed };
}

function writeGuide({file, original, local}, text) {
  const content = !local ? text : local + (text ? `\n\n<!-- harbor:start ${digest(text)} -->\n${text}\n<!-- harbor:end -->\n` : '');
  const revision = !local && text ? digest(text) : undefined;
  if (content === original) return revision;
  if (!content) return rmSync(file);
  const temp = file + '.' + randomUUID();
  try {
    writeFileSync(temp, content, { flag: 'wx', mode: 0o600 });
    renameSync(temp, file);
  } finally { rmSync(temp, { force: true }); }
  return revision;
}

export function syncGuide(home, name, role, files, previous) {
  const guide = inspectGuide(home, name, previous);
  return writeGuide(guide, [role, ...files.map(path => readFileSync(path, 'utf8'))].filter(Boolean).join('\n\n'));
}

// A role edit may replace just the verified managed prefix. Shared
// document content remains exactly as last synced until an explicit resource
// save or session preparation. Unknown/locally edited unmarked guides require
// the regular sync, which preserves private text.
export function syncGuideRole(home, name, role, previousRole, previous) {
  if (typeof previousRole !== 'string' || !previousRole || typeof role !== 'string' || !role) return null;
  const guide = inspectGuide(home, name, previous);
  if (guide.managed !== previousRole && !guide.managed?.startsWith(previousRole + '\n\n')) return null;
  return { guide: writeGuide(guide, role + guide.managed.slice(previousRole.length)) };
}
