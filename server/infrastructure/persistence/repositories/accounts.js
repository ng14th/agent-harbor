export function accountsRepository(db) {
  return {
    list() { return db.prepare('SELECT * FROM accounts ORDER BY createdAt').all(); },
    any() { return Boolean(db.prepare('SELECT id FROM accounts LIMIT 1').get()); },
    activeCount() { return db.prepare('SELECT COUNT(*) AS count FROM accounts WHERE archivedAt IS NULL').get().count; },
    create({ id, name, provider, createdAt, profilePath }) {
      db.prepare('INSERT INTO accounts (id,name,provider,createdAt,profilePath) VALUES (?,?,?,?,?)')
        .run(id, name, provider, createdAt, profilePath);
    },
    archive(id, archivedAt) {
      db.prepare('UPDATE accounts SET archivedAt=?, profilePath=NULL WHERE id=?').run(archivedAt, id);
    },
    rename(id, name) { db.prepare('UPDATE accounts SET name=? WHERE id=?').run(name, id); },
    delete(id) { db.prepare('DELETE FROM accounts WHERE id=?').run(id); },
  };
}
