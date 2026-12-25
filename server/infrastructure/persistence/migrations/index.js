import { coreMigration } from './001-core.js';
import { employeeMigration } from './002-employee.js';

const migrations = Object.freeze([coreMigration, employeeMigration]);

// Serialize startup of the monitor and standalone runners. DDL and history are
// committed together; an error leaves the pre-migration schema/data intact.
export function migrate(db, transaction) {
  transaction(() => {
    db.exec(`CREATE TABLE IF NOT EXISTS harbor_schema_migrations (
      version INTEGER PRIMARY KEY, name TEXT NOT NULL
    )`);
    const applied = db.prepare('SELECT version, name FROM harbor_schema_migrations ORDER BY version').all();
    for (const [index, row] of applied.entries()) {
      const expected = migrations[index];
      if (!expected || row.version !== expected.version || row.name !== expected.name)
        throw new Error('Unsupported SQLite migration history; restore a compatible Agent Harbor version.');
    }
    const record = db.prepare('INSERT INTO harbor_schema_migrations(version, name) VALUES (?, ?)');
    for (const migration of migrations.slice(applied.length)) {
      migration.up(db);
      record.run(migration.version, migration.name);
    }
  });
}
