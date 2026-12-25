// SQLite model definitions. Migrations reconcile older installations with these
// definitions without replacing tables or rewriting their stored values.
export const coreModels = `
  CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS logins (token TEXT PRIMARY KEY, expires INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS terminals (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, provider TEXT NOT NULL,
    cwd TEXT NOT NULL, createdAt TEXT NOT NULL, accountId TEXT,
    kind TEXT NOT NULL DEFAULT 'agent'
  );
  CREATE TABLE IF NOT EXISTS accounts (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, provider TEXT NOT NULL,
    createdAt TEXT NOT NULL, profilePath TEXT, archivedAt TEXT
  );
`;
