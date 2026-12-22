import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, readFileSync, existsSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { openStore } from '../server/infrastructure/store.js';
import { createAccounts } from '../server/modules/accounts/accounts.js';

test('permanent removal releases a custom folder and reconnecting creates a new account after restart', () => {
  const root = realpathSync(mkdtempSync('/tmp/account-path-release-')), home = join(root, 'home'), folder = join(home, 'custom');
  mkdirSync(folder, { recursive: true });
  let store = openStore(join(root, 'data'));
  try {
    let accounts = createAccounts(store, join(root, 'data'), home);
    const old = accounts.create({ name: 'Old', provider: 'claude', path: folder });
    const archived = accounts.archive(old);
    assert.equal(archived.profilePath, null);
    assert.equal(store.db.prepare('SELECT profilePath FROM accounts WHERE id=?').get(old.id).profilePath, null);
    accounts.removeProfiles([archived]);
    assert.equal(existsSync(folder), false);
    store.db.close(); store = openStore(join(root, 'data'));
    accounts = createAccounts(store, join(root, 'data'), home);
    const replacement = accounts.create({ name: 'New', provider: 'claude', path: folder });
    assert.notEqual(replacement.id, old.id);
    writeFileSync(join(folder, 'marker'), 'New profile data');
    assert.equal(accounts.get(old.id), undefined);
    assert.equal(readFileSync(join(folder, 'marker'), 'utf8'), 'New profile data');
    assert.equal(accounts.configPath(accounts.get(replacement.id)), folder);
  } finally { store.db.close(); rmSync(root, { recursive: true, force: true }); }
});

test('staging account removal releases its path without deleting files before commit', () => {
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

test('permanent removal preserves a managed folder that has a new account owner', () => {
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
    accounts.removeProfiles([accounts.get(old.id)]);
    assert.equal(accounts.get(old.id), undefined);
    assert.equal(accounts.get(replacement.id).archivedAt, null);
    assert.equal(readFileSync(join(folder, 'marker'), 'utf8'), 'New profile data');
  } finally { store.db.close(); rmSync(root, { recursive: true, force: true }); }
});

test('purging a legacy removed profile preserves the replacement using its old folder', () => {
  const root = realpathSync(mkdtempSync('/tmp/account-path-legacy-')), home = join(root, 'home'), folder = join(home, 'custom');
  mkdirSync(folder, { recursive: true });
  const store = openStore(join(root, 'data'));
  try {
    const accounts = createAccounts(store, join(root, 'data'), home);
    const old = accounts.create({ name: 'Old', provider: 'claude', path: folder });
    store.db.prepare('UPDATE accounts SET archivedAt=? WHERE id=?').run(new Date().toISOString(), old.id);
    const replacement = accounts.create({ name: 'New', provider: 'claude', path: folder });
    assert.notEqual(replacement.id, old.id);
    accounts.removeProfiles([accounts.get(old.id)]);
    assert.equal(accounts.get(old.id), undefined);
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
    accounts.removeProfiles([account]);
    assert.equal(existsSync(path), false);
    assert.ok(existsSync(home));
    const old = accounts.create({ name: 'Old profile', provider, path });
    accounts.archive(old);
    const replacement = accounts.create({ name: 'Replacement', provider, path });
    writeFileSync(join(path, 'marker'), 'Replacement profile');
    accounts.removeProfiles([old]);
    assert.equal(readFileSync(join(path, 'marker'), 'utf8'), 'Replacement profile');
    assert.equal(accounts.get(replacement.id).archivedAt, null);
  } finally { store.db.close(); rmSync(root, { recursive: true, force: true }); }
});
