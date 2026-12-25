export function terminalsRepository(db) {
  return {
    list() { return db.prepare('SELECT * FROM terminals ORDER BY createdAt DESC').all(); },
    listAgents() { return db.prepare("SELECT * FROM terminals WHERE kind='agent'").all(); },
    agentIds() { return db.prepare("SELECT id FROM terminals WHERE kind='agent'").all(); },
    reviewSessions() { return db.prepare("SELECT id,cwd FROM terminals WHERE kind IN ('agent','team')").all(); },
    find(id) { return db.prepare('SELECT * FROM terminals WHERE id=?').get(id); },
    findAgent(id) { return db.prepare("SELECT * FROM terminals WHERE id=? AND kind='agent'").get(id); },
    kind(id) { return db.prepare('SELECT kind FROM terminals WHERE id=?').get(id); },
    provider(id) { return db.prepare('SELECT provider FROM terminals WHERE id=?').get(id); },
    exists(id) { return Boolean(db.prepare('SELECT id FROM terminals WHERE id=?').get(id)); },
    agentExists(id) { return Boolean(db.prepare("SELECT id FROM terminals WHERE id=? AND kind='agent'").get(id)); },
    any() { return Boolean(db.prepare('SELECT id FROM terminals LIMIT 1').get()); },
    create({ id, name, provider, cwd, createdAt, accountId, kind }) {
      db.prepare('INSERT INTO terminals (id,name,provider,cwd,createdAt,accountId,kind) VALUES (?,?,?,?,?,?,?)')
        .run(id, name, provider, cwd, createdAt, accountId, kind);
    },
    updateCwd(id, cwd) { db.prepare('UPDATE terminals SET cwd=? WHERE id=?').run(cwd, id); },
    updateTeam(id, { name, cwd, provider, accountId }) {
      db.prepare("UPDATE terminals SET name=?, cwd=?, provider=?, accountId=? WHERE id=? AND kind='team'")
        .run(name, cwd, provider, accountId, id);
    },
    delete(id) { db.prepare('DELETE FROM terminals WHERE id=?').run(id); },
  };
}
