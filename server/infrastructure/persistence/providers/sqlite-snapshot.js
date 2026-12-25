import { DatabaseSync } from 'node:sqlite';
import { lstatSync, statSync, readFileSync, rmSync } from 'node:fs';

// Antigravity conversation databases are independent from Harbor's configured
// persistence provider. VACUUM INTO captures committed state including WAL.
export function readSqliteSnapshot(path, temporary, limit, conflict) {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    db.exec('PRAGMA busy_timeout=500');
    const wal = lstatSync(path + '-wal', { throwIfNoEntry: false });
    if (wal && (!wal.isFile() || wal.size > limit)) throw conflict('Nhật ký context không hợp lệ hoặc quá lớn.');
    db.prepare('VACUUM INTO ?').run(temporary);
    if (statSync(temporary).size > limit) throw conflict('Context của phiên quá lớn để lưu trữ an toàn.');
    return readFileSync(temporary);
  } finally { db.close(); rmSync(temporary, { force: true }); }
}
