import { createHash, randomUUID } from 'node:crypto';
import { lstatSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const digest = text => createHash('sha256').update(text).digest('hex');

// Keep private text byte-for-byte and refuse to replace a locally edited block.
export function syncGuide(home, name, role, files, previous) {
  const file = join(home, name);
  const info = lstatSync(file, { throwIfNoEntry: false });
  if (info && (!info.isFile() || info.size > 2 * 1024 * 1024)) throw new Error(`Không thể cập nhật ${name} riêng.`);
  const original = info ? readFileSync(file, 'utf8') : '';
  const block = /\n\n<!-- harbor:start ([a-f0-9]{64}) -->\n([\s\S]*)\n<!-- harbor:end -->\n$/.exec(original);
  if (block && digest(block[2]) !== block[1]) throw new Error(`Phần đồng bộ ${name} đã bị chỉnh sửa.`);
  const local = block ? original.slice(0, block.index) : digest(original) === previous ? '' : original;
  const text = [role, ...files.map(path => readFileSync(path, 'utf8'))].filter(Boolean).join('\n\n');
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
