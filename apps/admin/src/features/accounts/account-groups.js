export function groupAccounts(accounts) {
  const profiles = new Map(accounts.map(account => [account.id, account]));
  const groups = new Map();
  for (const account of profiles.values()) {
    const root = profiles.get(account.rootAccountId) || account;
    if (!groups.has(root.id)) groups.set(root.id, { root, clones: [] });
    if (account.id !== root.id) groups.get(root.id).clones.push(account);
  }
  return [...groups.values()].map(group => ({ ...group, active: [group.root, ...group.clones].some(account => !account.archivedAt) }));
}

// The dashboard counts original, active profiles rather than provider kinds or Team clones.
export function managedAccountStats(accounts) {
  const originals = [...new Map(accounts.map(account => [account.id, account])).values()].filter(account =>
    !account.archivedAt && !account.sourceAccountId && (!account.rootAccountId || account.rootAccountId === account.id));
  const available = originals.filter(account => account.installed === true && account.status === 'logged-in'
    && !account.needsApiSetup && (account.authMode !== 'api-key' || account.apiKeyConfigured === true));
  return { total: originals.length, available: available.length };
}
