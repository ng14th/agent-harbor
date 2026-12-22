import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, readFileSync, existsSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { openStore } from '../server/infrastructure/store.js';
import { createAccounts } from '../server/modules/accounts/accounts.js';

test('archiving clears the database path and lets an empty custom folder be reused after restart', () => {
  const root = realpathSync(mkdtempSync('/tmp/account-path-release-')), home = join(root, 'home'), folder = join(home, 'custom');
  mkdirSync(folder, { recursive: true });
  let store = openStore(join(root, 'data'));
  try {
    let accounts = createAccounts(store, join(root, 'data'), home);
    const old = accounts.create({ name: 'Old', provider: 'claude', path: folder });
    const archived = accounts.archive(old);
    assert.equal(archived.profilePath, null);
    assert.equal(store.db.prepare('SELECT profilePath FROM accounts WHERE id=?').get(old.id).profilePath, null);
    assert.equal(existsSync(folder), true);
    store.db.close(); store = openStore(join(root, 'data'));
    accounts = createAccounts(store, join(root, 'data'), home);
    const replacement = accounts.create({ name: 'New', provider: 'claude', path: folder });
    assert.notEqual(replacement.id, old.id);
    writeFileSync(join(folder, 'marker'), 'New profile data');
    const restored = accounts.restore(accounts.get(old.id));
    assert.equal(restored.id, old.id);
    assert.notEqual(accounts.configPath(restored), folder);
    assert.equal(existsSync(accounts.configPath(restored)), true);
    assert.equal(readFileSync(join(folder, 'marker'), 'utf8'), 'New profile data');
    assert.equal(accounts.configPath(accounts.get(replacement.id)), folder);
  } finally { store.db.close(); rmSync(root, { recursive: true, force: true }); }
});

test('archiving releases a path without deleting the existing profile files', () => {
  const root = realpathSync(mkdtempSync('/tmp/account-path-files-')), home = join(root, 'home'), folder = join(home, 'custom');
  mkdirSync(folder, { recursive: true });
  const store = openStore(join(root, 'data'));
  try {
    const accounts = createAccounts(store, join(root, 'data'), home);
    const account = accounts.create({ name: 'Old', provider: 'claude', path: folder });
    writeFileSync(join(folder, 'history'), 'Saved history');
    accounts.archive(account);
    assert.equal(readFileSync(join(folder, 'history'), 'utf8'), 'Saved history');
    assert.equal(accounts.get(account.id).profilePath, null);
  } finally { store.db.close(); rmSync(root, { recursive: true, force: true }); }
});

test('restoring an archived managed profile cannot attach it to a newly registered account folder', () => {
  const root = realpathSync(mkdtempSync('/tmp/account-path-restore-')), home = join(root, 'home');
  mkdirSync(home);
  const store = openStore(join(root, 'data'));
  try {
    const accounts = createAccounts(store, join(root, 'data'), home);
    const old = accounts.create({ name: 'Old', provider: 'claude' });
    const folder = accounts.configPath(old);
    accounts.archive(old);
    const replacement = accounts.create({ name: 'New', provider: 'claude', path: folder });
    writeFileSync(join(folder, 'marker'), 'New profile data');
    assert.throws(() => accounts.restore(accounts.get(old.id)), /tài khoản khác/);
    assert.ok(accounts.get(old.id).archivedAt);
    assert.equal(accounts.get(replacement.id).archivedAt, null);
    assert.equal(readFileSync(join(folder, 'marker'), 'utf8'), 'New profile data');
  } finally { store.db.close(); rmSync(root, { recursive: true, force: true }); }
});

test('legacy archived paths do not reserve an empty folder or allow restoring over its new owner', () => {
  const root = realpathSync(mkdtempSync('/tmp/account-path-legacy-')), home = join(root, 'home'), folder = join(home, 'custom');
  mkdirSync(folder, { recursive: true });
  const store = openStore(join(root, 'data'));
  try {
    const accounts = createAccounts(store, join(root, 'data'), home);
    const old = accounts.create({ name: 'Old', provider: 'claude', path: folder });
    store.db.prepare('UPDATE accounts SET archivedAt=? WHERE id=?').run(new Date().toISOString(), old.id);
    const replacement = accounts.create({ name: 'New', provider: 'claude', path: folder });
    assert.notEqual(replacement.id, old.id);
    assert.throws(() => accounts.restore(accounts.get(old.id)), /tài khoản khác/);
    assert.ok(accounts.get(old.id).archivedAt);
  } finally { store.db.close(); rmSync(root, { recursive: true, force: true }); }
});

for (const provider of ['codex', 'claude']) test(`cleanup deletes a private ${provider} profile under home and retains profiles with a new owner`, () => {
  const root = realpathSync(mkdtempSync('/tmp/account-folder-cleanup-')), home = join(root, 'home');
  mkdirSync(home);
  const store = openStore(join(root, 'data'));
  try {
    const accounts = createAccounts(store, join(root, 'data'), home);
    const path = join(home, 'private-profile');
    const account = accounts.create({ name: 'Private profile', provider, path });
    accounts.archive(account);
    accounts.removeOwnedProfiles([account]);
    assert.equal(existsSync(path), false);
    assert.ok(existsSync(home));
    const old = accounts.create({ name: 'Old profile', provider, path });
    accounts.archive(old);
    const replacement = accounts.create({ name: 'Replacement', provider, path });
    writeFileSync(join(path, 'marker'), 'Replacement profile');
    accounts.removeOwnedProfiles([old]);
    assert.equal(readFileSync(join(path, 'marker'), 'utf8'), 'Replacement profile');
    assert.equal(accounts.get(replacement.id).archivedAt, null);
  } finally { store.db.close(); rmSync(root, { recursive: true, force: true }); }
});
