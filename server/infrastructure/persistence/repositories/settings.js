export function settingsRepository(db) {
  return {
    get(key) {
      const row = db.prepare('SELECT value FROM settings WHERE key=?').get(key);
      return row ? JSON.parse(row.value) : null;
    },
    set(key, value) {
      db.prepare('INSERT OR REPLACE INTO settings VALUES (?,?)').run(key, JSON.stringify(value));
    },
    delete(key) { db.prepare('DELETE FROM settings WHERE key=?').run(key); },
    deletePrefix(prefix) {
      db.prepare('DELETE FROM settings WHERE substr(key,1,?)=?').run(prefix.length, prefix);
    },
    terminalPromptIds() {
      return db.prepare("SELECT key FROM settings WHERE key LIKE 'prompt-queue:tm-%'").all()
        .map(row => row.key.slice('prompt-queue:'.length));
    },
  };
}
