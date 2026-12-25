// Application-owned structural port: adapters implement domain-oriented
// operations with equivalent values, ordering, auth/ownership and transaction
// behavior. No SQL, connection objects or vendor-specific drivers in the port.
export const persistencePort = Object.freeze({
  settings: ['get', 'set', 'delete', 'deletePrefix', 'terminalPromptIds'],
  logins: ['deleteExpired', 'create', 'valid', 'delete'],
  accounts: ['list', 'any', 'activeCount', 'create', 'archive', 'rename', 'delete'],
  terminals: ['list', 'listAgents', 'agentIds', 'reviewSessions', 'find', 'findAgent',
    'kind', 'provider', 'exists', 'agentExists', 'any', 'create', 'updateCwd', 'updateTeam', 'delete'],
  'employee.users': ['findEnabled', 'findEnabledByUsername', 'usernameExists', 'list', 'create', 'disable'],
  'employee.logins': ['findValid', 'deleteExpired', 'create', 'delete', 'deleteForUser'],
  'employee.tasks': ['findOwned', 'listOwned', 'ownedIds', 'create', 'updateMessages', 'delete'],
});

// Synchronous unit of work: transaction(operation, {mode}) invokes an operation
// using the same transactional scope for all repositories, and returns its
// result on commit or propagates failure after rollback. close() releases
// resources. Async remote adapters require an intentional application migration.
export function assertPersistencePort(adapter) {
  for (const method of ['transaction', 'close']) {
    if (typeof adapter?.[method] !== 'function') throw new Error(`Database provider missing ${method}()`);
  }
  for (const [path, methods] of Object.entries(persistencePort)) {
    const repository = path.split('.').reduce((value, part) => value?.[part], adapter);
    for (const method of methods) {
      if (typeof repository?.[method] !== 'function')
        throw new Error(`Database provider missing ${path}.${method}()`);
    }
  }
  return adapter;
}
