import { coreModels } from '../models/core.js';

export const coreMigration = {
  version: 1,
  name: 'core',
  up(db) {
    db.exec(coreModels);
    const terminals = db.prepare('PRAGMA table_info(terminals)').all().map(row => row.name);
    if (!terminals.includes('accountId')) db.exec('ALTER TABLE terminals ADD COLUMN accountId TEXT');
    if (!terminals.includes('kind')) db.exec("ALTER TABLE terminals ADD COLUMN kind TEXT NOT NULL DEFAULT 'agent'");
    const accounts = db.prepare('PRAGMA table_info(accounts)').all().map(row => row.name);
    if (!accounts.includes('profilePath')) db.exec('ALTER TABLE accounts ADD COLUMN profilePath TEXT');
    if (!accounts.includes('archivedAt')) db.exec('ALTER TABLE accounts ADD COLUMN archivedAt TEXT');
  },
};
