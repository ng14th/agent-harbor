import { randomBytes, scryptSync, timingSafeEqual, createHash } from 'node:crypto';
import { openPersistence } from './persistence/providers/index.js';

// Application persistence facade. Existing settings consumers keep their
// get/set API; richer domains use dedicated repositories.
export function openStore(directory, options = {}) {
  const { provider, settings, logins, accounts, terminals, employee, transaction, close, testConnection } =
    openPersistence({ directory, provider: options.provider });
  return {
    provider, settings, accounts, terminals, employee, transaction, close,
    // Legacy test fixture compatibility only. Production code must not use SQL.
    get testConnection() { return testConnection; },
    get db() { return testConnection; },
    get: key => settings.get(key),
    set: (key, value) => settings.set(key, value),
    login() {
      const token = randomBytes(32).toString('hex');
      const expires = Date.now() + 12 * 60 * 60 * 1000;
      transaction(() => {
        logins.deleteExpired(Date.now());
        logins.create(hashToken(token), expires);
      });
      return { token, expires };
    },
    authorized(token) { return Boolean(token && logins.valid(hashToken(token), Date.now())); },
    logout(token) { if (token) logins.delete(hashToken(token)); },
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
