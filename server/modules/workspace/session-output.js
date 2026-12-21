import { lstatSync, mkdirSync, realpathSync } from 'node:fs';
import { join } from 'node:path';

export function sessionMediaDirectory(dataDir, id) {
  if (typeof id !== 'string' || !/^[a-z0-9][a-z0-9-]{0,100}$/i.test(id)) throw new Error('Mã phiên không hợp lệ.');
  return join(dataDir, 'session-media', id);
}

export function ensureSessionMediaDirectory(dataDir, id, ...parts) {
  const root = realpathSync(dataDir);
  const folder = sessionMediaDirectory(root, id);
  let path = root;
  for (const part of ['session-media', id, ...parts]) {
    if (!part || part.startsWith('.') || /[/\\\0]/.test(part)) throw new Error('Thư mục lưu tệp không hợp lệ.');
    path = join(path, part);
    try { mkdirSync(path, { mode: 0o700 }); } catch (error) { if (error.code !== 'EEXIST') throw error; }
    if (!lstatSync(path).isDirectory() || realpathSync(path) !== path) throw new Error('Thư mục lưu tệp không hợp lệ.');
  }
  return parts.length ? path : folder;
}

export function ensureSessionOutput(dataDir, id) {
  return ensureSessionMediaDirectory(dataDir, id, 'output');
}
