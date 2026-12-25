# Persistence layer

Agent Harbor uses one configurable persistence provider per process. The default
is local SQLite, at the existing `DATA_DIR/monitor.sqlite` location. The monitor
and standalone team runners must use the same `DATA_DIR` and provider.
Set `HARBOR_DB_PROVIDER=sqlite` explicitly if desired. Unsupported values (including
`postgresql` and `mysql`) fail at startup before creating a database; they do not
silently fall back to SQLite. No new packages or remote servers are required.

## Boundaries

- `server/infrastructure/store.js` is the application composition facade:
  settings `get/set`, auth token lifecycle, focused repositories, unit of work
  and lifecycle. Domain modules use these operations, not SQL or connections.
- `persistence/providers/index.js` is the provider factory. The application-owned
  `server/application/persistence-port.js` declares and checks the required
  repository contract. The SQLite adapter owns the database connection,
  WAL, busy timeout, migration invocation, transaction lifecycle and closure.
- `persistence/models/` contains SQLite table definitions. `migrations/`
  contains ordered, separately versioned schema changes.
- `persistence/repositories/` contains the SQLite implementation of settings,
  admin sessions, accounts, terminals, and employee users/sessions/tasks.
  SQL is not an application interface. Settings retain their existing JSON
  document semantics for team records, prompt queues, etc.; normalization is
  intentionally not part of this release.
- Antigravity conversation databases are external SQLite files, not Harbor
  storage. `providers/sqlite-snapshot.js` captures their committed snapshots
  independently of the provider used for Harbor data.

The provider's synchronous repository and transaction contract matches
`node:sqlite`. Immediate transactions serialize read/modify/write operations
across monitor and team runner; deferred mode remains for existing archive and
configuration operations. Transactions are not nested or asynchronous. File
operations are not database transactions, and application-level filesystem
compensation remains necessary. SQL-based test fixtures may use
`store.testConnection`; `store.db` is a legacy test-only alias, never a domain API.

## Migrations

The initial migrations adopt both pre-column and current, unversioned schemas
without copying, renaming, dropping, or replacing existing data tables. Missing
legacy columns are added with their historical defaults/nullability; existing
columns and row values are untouched. Employee tables are migrated during
provider startup (not HTTP route initialization). A migration ledger
`harbor_schema_migrations` records the applied version and stable name. Startup
takes an immediate transaction to serialize migrations. Schema changes and ledger
writes commit together; failure rolls them back. An unsupported history fails
closed. Restrictive directory/database permissions and existing WAL/busy timeout
are retained.

Before upgrading a live installation, stop the monitor and runners and make a
consistent backup of the data directory. Do not copy the SQLite database alone
during an active WAL transaction.

## Future PostgreSQL/MySQL providers

Only SQLite is implemented and tested. A future adapter must implement the same
repository operations (including result shapes, JSON, uniqueness, ownership,
ordering and expiration semantics), provider-specific schema migrations,
transaction isolation and recovery, connection lifecycle, and monitor/runner
configuration. Register it in the factory only after its migration, concurrency,
auth and repository contract tests pass against a real database. Remote drivers
normally require asynchronous I/O; migrate application call sites and units of
work intentionally to await them rather than returning promises into the current
synchronous facade. A new provider is not a migration or transfer of existing
SQLite data; that would require an independently tested data transfer tool.
