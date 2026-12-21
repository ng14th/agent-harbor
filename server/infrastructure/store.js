import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, chmodSync } from 'node:fs';
import { join } from 'node:path';
import { randomBytes, scryptSync, timingSafeEqual, createHash } from 'node:crypto';

export function openStore(directory) {
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  chmodSync(directory, 0o700);
  const path = join(directory, 'monitor.sqlite');
  const db = new DatabaseSync(path);
  chmodSync(path, 0o600);
  db.exec(`
    PRAGMA busy_timeout=3000;
    PRAGMA journal_mode=WAL;
    CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS logins (token TEXT PRIMARY KEY, expires INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS terminals (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, provider TEXT NOT NULL,
      cwd TEXT NOT NULL, createdAt TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS accounts (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, provider TEXT NOT NULL, createdAt TEXT NOT NULL
    );
  `);
  const columns = db.prepare('PRAGMA table_info(terminals)').all().map(column => column.name);
  if (!columns.includes('accountId')) db.exec('ALTER TABLE terminals ADD COLUMN accountId TEXT');
  if (!columns.includes('kind')) db.exec("ALTER TABLE terminals ADD COLUMN kind TEXT NOT NULL DEFAULT 'agent'");
  if (!db.prepare('PRAGMA table_info(accounts)').all().some(column => column.name === 'profilePath')) db.exec('ALTER TABLE accounts ADD COLUMN profilePath TEXT');
  if (!db.prepare('PRAGMA table_info(accounts)').all().some(column => column.name === 'archivedAt')) db.exec('ALTER TABLE accounts ADD COLUMN archivedAt TEXT');
  return {
    db,
    get(key) { const row = db.prepare('SELECT value FROM settings WHERE key=?').get(key); return row ? JSON.parse(row.value) : null; },
    set(key, value) { db.prepare('INSERT OR REPLACE INTO settings VALUES (?,?)').run(key, JSON.stringify(value)); },
    login() {
      const token = randomBytes(32).toString('hex');
      const expires = Date.now() + 12 * 60 * 60 * 1000;
      db.prepare('DELETE FROM logins WHERE expires < ?').run(Date.now());
      db.prepare('INSERT INTO logins VALUES (?,?)').run(hashToken(token), expires);
      return { token, expires };
    },
    authorized(token) { return Boolean(token && db.prepare('SELECT token FROM logins WHERE token=? AND expires>?').get(hashToken(token), Date.now())); },
    logout(token) { if (token) db.prepare('DELETE FROM logins WHERE token=?').run(hashToken(token)); },
  };
}

export function passwordRecord(password) {
  const salt = randomBytes(16).toString('hex');
  return { salt, hash: scryptSync(password, salt, 64).toString('hex') };
}

export function checkPassword(password, record) {
  const expected = Buffer.from(record.hash, 'hex');
  return timingSafeEqual(expected, scryptSync(password, record.salt, expected.length));
}

export function hashToken(token) { return createHash('sha256').update(token).digest('hex'); }

export function cookieToken(req, name = 'tm_session') {
  const prefix = name + '=';
  return (req.headers.cookie || '').split(';').map(v => v.trim()).find(v => v.startsWith(prefix))?.slice(prefix.length);
}
