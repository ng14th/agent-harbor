import { test } from 'node:test';
import assert from 'node:assert/strict';
import { groupAccounts, managedAccountStats } from '../apps/admin/src/features/accounts/account-groups.js';

test('root cards group every clone under its original while preserving individual profile data', () => {
  const groups = groupAccounts([
    { id: 'clone-b', rootAccountId: 'original', cloneTeam: { name: 'Beta' } },
    { id: 'other', rootAccountId: 'other' },
    { id: 'original', rootAccountId: 'original' },
    { id: 'clone-a', rootAccountId: 'original', cloneTeam: { name: 'Alpha' } },
  ]);
  assert.deepEqual(groups.map(group => group.root.id), ['original', 'other']);
  assert.deepEqual(groups[0].clones.map(account => account.cloneTeam.name), ['Beta', 'Alpha']);
  assert.ok(groups.every(group => group.active));
});

test('an archived original remains the group root while any clone is active', () => {
  const groups = groupAccounts([
    { id: 'original', rootAccountId: 'original', archivedAt: '2026-12-04' },
    { id: 'clone', rootAccountId: 'original' },
    { id: 'gone', rootAccountId: 'gone', archivedAt: '2026-12-04' },
  ]);
  assert.equal(groups[0].root.id, 'original'); assert.equal(groups[0].active, true);
  assert.equal(groups[1].active, false);
});

test('missing source metadata never drops a profile and repeated snapshots never duplicate a clone', () => {
  const groups = groupAccounts([{ id: 'root' }, { id: 'clone', rootAccountId: 'root' }, { id: 'clone', rootAccountId: 'root' }, { id: 'orphan', rootAccountId: 'missing' }]);
  assert.equal(groups.length, 2); assert.equal(groups[0].clones.length, 1);
  assert.equal(groups[1].root.id, 'orphan');
});

test('dashboard counts active original accounts, not providers or clones, and uses known authentication readiness', () => {
  const ready = { installed: true, status: 'logged-in' };
  assert.deepEqual(managedAccountStats([
    { ...ready, id: 'default-codex', rootAccountId: 'default-codex', provider: 'codex' },
    { ...ready, id: 'second-codex', provider: 'codex' },
    { ...ready, id: 'api', connectionMode: 'api', authMode: 'api-key', apiKeyConfigured: true, keyVerified: false },
    { ...ready, id: 'cli-toml', provider: 'codex', keyVerified: false },
    { ...ready, id: 'clone', rootAccountId: 'second-codex' },
    { ...ready, id: 'orphan-clone', sourceAccountId: 'old-root', rootAccountId: 'orphan-clone' },
    { ...ready, id: 'archived', archivedAt: '2026-12-04' },
    { ...ready, id: 'not-installed', installed: false },
    { ...ready, id: 'missing-token', needsApiSetup: true },
    { ...ready, id: 'missing-key', authMode: 'api-key', apiKeyConfigured: false },
    { ...ready, id: 'key-check-failed', authMode: 'api-key', apiKeyConfigured: true, status: 'unknown' },
    { ...ready, id: 'logged-out', status: 'logged-out' },
    { ...ready, id: 'unchecked', status: 'unchecked' },
    { ...ready, id: 'second-codex', provider: 'codex' },
  ]), { total: 10, available: 4 });
  assert.deepEqual(managedAccountStats([]), { total: 0, available: 0 });
});
