import { test } from 'node:test';
import assert from 'node:assert/strict';
import { groupAccounts } from '../src/features/accounts/account-groups.js';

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
