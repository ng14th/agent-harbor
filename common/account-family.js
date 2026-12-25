export function accountFamilyIds(profiles, accountId) {
  const ids = new Set([accountId]);
  let previousSize;
  do {
    previousSize = ids.size;
    for (const profile of profiles) if (ids.has(profile.sourceAccountId)) ids.add(profile.id);
  } while (ids.size !== previousSize);
  return ids;
}

export function accountFamilyBusy(account, profiles, sessions, processing = new Set()) {
  const ids = accountFamilyIds(profiles, account.id);
  return profiles.some(profile => ids.has(profile.id) && (profile.busy || processing.has(profile.id)))
    || processing.has(account.id)
    || sessions.some(session => ids.has(session.accountId) && (session.status === 'running' || session.statusKnown === false));
}
