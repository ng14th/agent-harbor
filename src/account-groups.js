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
