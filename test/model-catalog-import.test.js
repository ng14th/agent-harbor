import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { openStore } from '../server/infrastructure/store.js';
import { createAccounts } from '../server/modules/accounts/accounts.js';
import { codexProfile } from '../server/modules/accounts/codex-profile.js';

function fixture() {
  const root = mkdtempSync('/tmp/catalog-import-'), home = join(root, 'home'); mkdirSync(home);
  const store = openStore(join(root, 'data')), accounts = createAccounts(store, join(root, 'data'), home);
  const source = join(root, 'source.json'); writeFileSync(source, JSON.stringify({ models: [{ slug: 'private-model' }] }));
  return { root, source, store, accounts, close() { store.db.close(); rmSync(root, { recursive: true, force: true }); } };
}

test('creating a Codex CLI profile copies the selected catalog and makes team clones independent', () => {
  const f = fixture();
  try {
    const account = f.accounts.create({ name: 'Codex', provider: 'codex', configToml: 'model="private-model"\nmodel_reasoning_effort="high"\n', profileJson: '{"OPENAI_API_KEY":"fixture-only"}', modelCatalogPath: f.source });
    const path = f.accounts.configPath(account), profile = codexProfile(path);
    assert.equal(profile.config.model_catalog_json, 'codex-models.json');
    assert.equal(profile.config.model, 'private-model'); assert.equal(profile.config.model_reasoning_effort, 'high');
    assert.equal(readFileSync(profile.catalog, 'utf8'), readFileSync(f.source, 'utf8'));
    const clone = f.accounts.copyProfile(account, 'Clone', join(f.root, 'clone'));
    writeFileSync(f.source, '{"models":[]}');
    assert.equal(JSON.parse(readFileSync(profile.catalog, 'utf8')).models[0].slug, 'private-model');
    writeFileSync(profile.catalog, '{"models":[]}');
    assert.equal(JSON.parse(readFileSync(codexProfile(f.accounts.configPath(clone)).catalog, 'utf8')).models[0].slug, 'private-model');
  } finally { f.close(); }
});

test('catalog-only updates preserve provider, model, effort and auth', () => {
  const f = fixture();
  try {
    const account = f.accounts.create({ name: 'Codex', provider: 'codex', configToml: 'model="private-model"\nmodel_reasoning_effort="high"\nmodel_provider="gateway"\n', profileJson: '{"OPENAI_API_KEY":"fixture-only"}' });
    const path = f.accounts.configPath(account), auth = readFileSync(join(path, 'auth.json'), 'utf8');
    f.accounts.configureProfileJson(account, { modelCatalogPath: f.source });
    const config = codexProfile(path).config;
    assert.equal(config.model, 'private-model'); assert.equal(config.model_reasoning_effort, 'high'); assert.equal(config.model_provider, 'gateway');
    assert.equal(readFileSync(join(path, 'auth.json'), 'utf8'), auth);
    assert.equal(JSON.parse(readFileSync(join(path, 'codex-models.json'), 'utf8')).models[0].slug, 'private-model');
  } finally { f.close(); }
});

test('invalid catalog paths and data fail before modifying the profile', () => {
  const f = fixture();
  try {
    const account = f.accounts.create({ name: 'Codex', provider: 'codex' }), path = f.accounts.configPath(account);
    const original = readFileSync(join(path, 'config.toml'), 'utf8');
    for (const source of ['relative.json', join(f.root, 'missing'), f.root, 123, '  ']) {
      assert.throws(() => f.accounts.configureProfileJson(account, { modelCatalogPath: source }));
      assert.equal(readFileSync(join(path, 'config.toml'), 'utf8'), original);
    }
    for (const content of ['not json', '{"OPENAI_API_KEY":"not-a-catalog"}', '[]', 'x'.repeat(2 * 1024 * 1024 + 1)]) {
      writeFileSync(f.source, content);
      assert.throws(() => f.accounts.configureProfileJson(account, { modelCatalogPath: f.source }));
      assert.equal(readFileSync(join(path, 'config.toml'), 'utf8'), original);
    }
    assert.throws(() => f.accounts.create({ name: 'Claude', provider: 'claude', modelCatalogPath: f.source }), /Codex CLI/);
  } finally { f.close(); }
});

test('catalog import stages config and auth together and rejects symlink destinations', () => {
  const f = fixture();
  try {
    const account = f.accounts.create({ name: 'Codex', provider: 'codex', profileJson: '{"OPENAI_API_KEY":"old-value"}' }), path = f.accounts.configPath(account);
    const config = readFileSync(join(path, 'config.toml'), 'utf8'), auth = readFileSync(join(path, 'auth.json'), 'utf8');
    const outside = join(f.root, 'outside.json'); writeFileSync(outside, 'untouched');
    symlinkSync(outside, join(path, 'codex-models.json'));
    assert.throws(() => f.accounts.configureProfileJson(account, { configToml: 'model="changed"', profileJson: '{"OPENAI_API_KEY":"new-value"}', modelCatalogPath: f.source }), /file thường/);
    assert.equal(readFileSync(join(path, 'config.toml'), 'utf8'), config);
    assert.equal(readFileSync(join(path, 'auth.json'), 'utf8'), auth);
    assert.equal(readFileSync(outside, 'utf8'), 'untouched');
  } finally { f.close(); }
});

test('API-key CLI connection imports a catalog without replacing its key', () => {
  const f = fixture();
  try {
    const account = f.accounts.create({ name: 'Codex', provider: 'codex', authMode: 'api-key', connectionMode: 'cli', apiKey: 'fixture-only' });
    const path = f.accounts.configPath(account), auth = readFileSync(join(path, 'auth.json'), 'utf8');
    f.accounts.configureConnection(account, { modelCatalogPath: f.source });
    assert.equal(readFileSync(join(path, 'auth.json'), 'utf8'), auth);
    assert.equal(codexProfile(path).config.model_catalog_json, 'codex-models.json');
  } finally { f.close(); }
});
