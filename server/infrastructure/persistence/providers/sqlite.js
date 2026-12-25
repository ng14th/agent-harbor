import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, chmodSync } from 'node:fs';
import { join } from 'node:path';
import { migrate } from '../migrations/index.js';
import { settingsRepository } from '../repositories/settings.js';
import { loginsRepository } from '../repositories/logins.js';
import { accountsRepository } from '../repositories/accounts.js';
import { terminalsRepository } from '../repositories/terminals.js';
import { employeeRepository } from '../repositories/employee.js';

export function openSqliteProvider({ directory }) {
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  chmodSync(directory, 0o700);
  const path = join(directory, 'monitor.sqlite');
  const db = new DatabaseSync(path);
  function transaction(operation, { mode = 'immediate' } = {}) {
    if (!['immediate', 'deferred'].includes(mode)) throw new Error('Unsupported transaction mode.');
    if (operation?.constructor?.name === 'AsyncFunction') throw new Error('SQLite transactions require a synchronous operation.');
    db.exec(mode === 'immediate' ? 'BEGIN IMMEDIATE' : 'BEGIN');
    try {
      const result = operation();
      if (result && typeof result.then === 'function') throw new Error('SQLite transactions require a synchronous operation.');
      db.exec('COMMIT');
      return result;
    } catch (error) {
      try { db.exec('ROLLBACK'); } catch (rollbackError) {
        throw new AggregateError([error, rollbackError], 'SQLite transaction and rollback failed.');
      }
      throw error;
    }
  }
  try {
    chmodSync(path, 0o600);
    db.exec('PRAGMA busy_timeout=3000; PRAGMA journal_mode=WAL;');
    migrate(db, transaction);
    return {
      provider: 'sqlite',
      settings: settingsRepository(db),
      logins: loginsRepository(db),
      accounts: accountsRepository(db),
      terminals: terminalsRepository(db),
      employee: employeeRepository(db),
      transaction,
      close: () => db.close(),
      // Raw access is retained only for legacy SQL-based test fixtures.
      testConnection: db,
    };
  } catch (error) {
    db.close();
    throw error;
  }
}
