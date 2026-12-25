import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, realpathSync, writeFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { installerCommand } from '../common/installer-command.js';

const quote = value => "'" + value + "'";
test('installer scopes a pipeline to the profile and preserves quoting without changing parent environment', () => {
  const directory = mkdtempSync('/tmp/tm-install-command-');
  const path = join(directory, "agent's $cash"); mkdirSync(path);
  const previous = process.env.CLAUDE_CONFIG_DIR;
  const inspect = 'console.log(JSON.stringify({cwd:process.cwd(),claude:process.env.CLAUDE_CONFIG_DIR,storage:process.env.CLAUDE_SECURESTORAGE_CONFIG_DIR,key:process.env.S2A_KEY}))';
  const command = 'printf install | S2A_TOOL=claude-code S2A_KEY=' + quote("fixture-quoted-key") + ' ' + quote(process.execPath) + ' -e ' + quote(inspect);
  try {
    const result = JSON.parse(execFileSync('/bin/bash', ['-c', installerCommand('claude', path, command)], { encoding: 'utf8' }));
    assert.deepEqual(result, { cwd: realpathSync(path), claude: path, storage: path, key: 'fixture-quoted-key' });
    assert.equal(process.env.CLAUDE_CONFIG_DIR, previous);
  } finally { rmSync(directory, { recursive: true, force: true }); }
});
test('Codex install sets CODEX_HOME and validates inputs', () => {
  const directory = mkdtempSync('/tmp/tm-install-codex-');
  try {
    const command = quote(process.execPath) + ' -e ' + quote('console.log(process.env.CODEX_HOME)');
    assert.equal(execFileSync('/bin/bash', ['-c', installerCommand('codex', directory, command)], { encoding: 'utf8' }).trim(), directory);
    assert.throws(() => installerCommand('codex', directory, '  '), /Nhập lệnh/);
    assert.throws(() => installerCommand('codex', 'relative', 'echo ok'), /tuyệt đối/);
    assert.throws(() => installerCommand('unknown', directory, 'echo ok'), /không hỗ trợ/);
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

test('installer profiles accept existing files and reuse a registered account without overwriting files before execution', async () => {
  const { openStore } = await import('../server/infrastructure/store.js');
  const { createAccounts } = await import('../server/modules/accounts/accounts.js');
  const directory = mkdtempSync('/tmp/tm-installer-profile-');
  const home = join(directory, 'home'); mkdirSync(home);
  const store = openStore(join(directory, 'data'));
  try {
    const accounts = createAccounts(store, join(directory, 'data'), home);
    const profile = join(directory, 'existing-codex'); mkdirSync(profile);
    const config = 'model = "existing-model"\n'; writeFileSync(join(profile, 'config.toml'), config);
    const input = { provider: 'codex', name: 'Install Codex', path: profile };
    const registered = accounts.create(input);
    assert.equal(readFileSync(join(profile, 'config.toml'), 'utf8'), config);
    const created = accounts.create({ ...input, installProfile: true });
    assert.equal(created.id, registered.id);
    assert.equal(readFileSync(join(profile, 'config.toml'), 'utf8'), config);
    const repeated = accounts.create({ ...input, installProfile: true });
    assert.equal(repeated.id, created.id);
    execFileSync('/bin/bash', ['-c', installerCommand('codex', profile, 'printf new-config > "$CODEX_HOME/config.toml"')]);
    assert.equal(readFileSync(join(profile, 'config.toml'), 'utf8'), 'new-config');
    assert.equal(accounts.list().filter(row => row.id === created.id).length, 1);
    accounts.archive(created);
    assert.ok(accounts.get(created.id).archivedAt);
    const restored = accounts.create({ ...input, installProfile: true });
    assert.notEqual(restored.id, created.id); assert.ok(!restored.archivedAt);
    assert.equal(accounts.get(created.id).profilePath, null);
    assert.equal(readFileSync(join(profile, 'config.toml'), 'utf8'), 'new-config');
    const apiProfile = accounts.create({ name: 'Old Claude API', provider: 'claude', authMode: 'api-key', connectionMode: 'api', apiKey: 'fixture-only', model: 'fixture-model' });
    const convert = { name: 'Claude CLI', provider: 'claude', path: accounts.configPath(apiProfile), installProfile: true };
    assert.throws(() => accounts.create(convert, () => true), /Dừng phiên/);
    assert.equal(accounts.get(apiProfile.id).connectionMode, 'api');
    const converted = accounts.create(convert);
    assert.equal(converted.id, apiProfile.id); assert.equal(converted.connectionMode, 'cli'); assert.equal(converted.authMode, 'cli');

    assert.throws(() => accounts.create({ ...input, provider: 'claude', installProfile: true }), /Chọn đúng loại/);
  } finally { store.db.close(); rmSync(directory, { recursive: true, force: true }); }
});
