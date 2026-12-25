import { assertPersistencePort } from '../../../application/persistence-port.js';
import { openSqliteProvider } from './sqlite.js';

// Providers own dialect, connection lifecycle, migrations and the repository
// implementations. They implement the same domain-oriented methods, not SQL.
const providers = new Map([['sqlite', openSqliteProvider]]);

/**
 * Open a persistence provider. Current Port contract:
 * repositories: settings, logins, accounts, terminals, employee;
 * transaction(operation, { mode }): synchronous unit of work (all repositories
 * share its connection); close(): release provider resources.
 * Future network-based adapters need an asynchronous application/unit-of-work
 * boundary and dialect-specific migrations before being registered here.
 */
export function openPersistence({ directory, provider = process.env.HARBOR_DB_PROVIDER ?? 'sqlite' }) {
  const open = providers.get(provider);
  if (!open) throw new Error('Unsupported database provider. Available provider: sqlite. PostgreSQL and MySQL adapters are not implemented.');
  const adapter = open({ directory });
  try { return assertPersistencePort(adapter); }
  catch (error) { adapter.close?.(); throw error; }
}
