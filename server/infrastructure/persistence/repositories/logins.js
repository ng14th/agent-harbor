export function loginsRepository(db) {
  return {
    deleteExpired(now) { db.prepare('DELETE FROM logins WHERE expires < ?').run(now); },
    create(tokenHash, expires) { db.prepare('INSERT INTO logins VALUES (?,?)').run(tokenHash, expires); },
    valid(tokenHash, now) {
      return Boolean(db.prepare('SELECT token FROM logins WHERE token=? AND expires>?').get(tokenHash, now));
    },
    delete(tokenHash) { db.prepare('DELETE FROM logins WHERE token=?').run(tokenHash); },
  };
}
