import { execFileSync } from 'node:child_process';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createServer } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';
import { chooseNativeFolder } from '../server/runtime/native-folder.js';
import { chooseNativeFile } from '../server/runtime/native-file.js';
import { createMonitor } from '../server/index.js';

test('native folder selection passes the starting path as data and handles cancel and unsupported servers', async () => {
  const folder = mkdtempSync("/tmp/tm-native-folder-");
  try {
    const result = await chooseNativeFolder(folder, { platform: 'darwin', run: async (binary, args) => {
      assert.equal(binary, '/usr/bin/osascript'); assert.equal(args[2], folder);
      assert.match(args[1], /tell application "Finder"\n\s+activate\n\s+set picked to choose folder/);
      assert.ok(!args[1].includes('to activate')); return { stdout: folder + '\n' };
    } });
    assert.equal(result.path, realpathSync(folder));
    assert.deepEqual(await chooseNativeFolder(folder, { platform: 'darwin', run: async () => { throw { stderr: 'User canceled. (-128)' }; } }), { cancelled: true });
    await assert.rejects(chooseNativeFolder(folder, { platform: 'linux' }), /macOS/);
  } finally { rmSync(folder, { recursive: true, force: true }); }
});

test('native SSH key selection returns only a regular file path, supports cancellation and keeps paths out of AppleScript', async () => {
  const directory = mkdtempSync('/tmp/tm-key-picker-'), key = join(directory, "key's file");
  writeFileSync(key, 'PRIVATE_FIXTURE_ONLY', { mode: 0o600 });
  try {
    const result = await chooseNativeFile(key, { platform: 'darwin', run: async (binary, args) => {
      assert.equal(binary, '/usr/bin/osascript'); assert.equal(args[2], directory);
      assert.equal(args[3], 'Chọn private key SSH cho Agent Harbor');
      assert.match(args[1], /set picked to choose file/); assert.ok(!args[1].includes(key));
      return { stdout: key + '\n' };
    } });
    assert.deepEqual(result, { path: realpathSync(key) });
    assert.deepEqual(await chooseNativeFile(key, { platform: 'darwin', prompt: 'Chọn codex-models.json cho Agent Harbor', run: async (_, args) => {
      assert.equal(args[3], 'Chọn codex-models.json cho Agent Harbor');
      assert.match(args[1], /prompt \(item 2 of argv\)/);
      return { stdout: key + '\n' };
    } }), result);
    assert.deepEqual(await chooseNativeFile(key, { platform: 'darwin', run: async () => { throw { stderr: 'User canceled. (-128)' }; } }), { cancelled: true });
    await assert.rejects(chooseNativeFile(key, { platform: 'linux' }), /macOS/);
    await assert.rejects(chooseNativeFile(key, { platform: 'darwin', run: async () => ({ stdout: directory + '\n' }) }), /Không mở/);
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

test('authenticated install runs in a managed terminal, scopes the folder and removes the temporary command file', async () => {
  const directory = mkdtempSync('/tmp/tm-install-api-');
  const profile = join(directory, 'profile'); mkdirSync(profile);
  const reserve = createServer(); await new Promise(resolve => reserve.listen(0, '127.0.0.1', resolve));
  const port = reserve.address().port; await new Promise(resolve => reserve.close(resolve));
  let chooseCalls = 0, fileCalls = 0;
  const monitor = await createMonitor({ port, dataDir: join(directory, 'data'), usageHome: directory, noVite: true, chooseFolder: async () => { chooseCalls++; return { path: profile }; }, chooseFile: async path => { fileCalls++; return { path }; } });
  await new Promise(resolve => monitor.server.listen(port, '127.0.0.1', resolve));
  const origin = 'http://127.0.0.1:' + port, cookie = 'tm_session=' + monitor.store.login().token;
  async function request(path, body, auth = true, headers = {}) {
    const response = await fetch(origin + '/api' + path, { method: 'POST', headers: { Origin: origin, Cookie: auth ? cookie : '', 'Content-Type': 'application/json', Connection: 'close', ...headers }, body: JSON.stringify(body) });
    return { status: response.status, body: await response.json() };
  }
  try {
    assert.equal((await request('/directories/select', {}, false)).status, 401); assert.equal(chooseCalls, 0);
    assert.equal((await request('/directories/select', {})).body.path, profile);
    const pickerPath = '/servers/identity-file/select', keyPath = join(directory, 'id_ed25519');
    assert.equal((await request(pickerPath, { path: keyPath }, false)).status, 401);
    assert.equal((await request(pickerPath, { path: keyPath }, true, { Origin: 'https://untrusted.example' })).status, 403);
    assert.equal(fileCalls, 0);
    const picked = await request(pickerPath, { path: keyPath }, true, { 'X-Harbor-Server': 'remote-must-not-handle-key-picker' });
    assert.equal(picked.status, 200); assert.deepEqual(picked.body, { path: keyPath }); assert.equal(fileCalls, 1);
    const catalogPicker = '/accounts/model-catalog/select', catalogPath = join(directory, 'codex-models.json');
    assert.equal((await request(catalogPicker, { path: catalogPath }, false)).status, 401);
    assert.equal((await request(catalogPicker, { path: catalogPath }, true, { Origin: 'https://untrusted.example' })).status, 403);
    assert.equal(fileCalls, 1);
    const catalog = await request(catalogPicker, { path: catalogPath });
    assert.equal(catalog.status, 200); assert.deepEqual(catalog.body, { path: catalogPath }); assert.equal(fileCalls, 2);
    const created = await request('/accounts', { provider: 'claude', name: 'Installer fixture', path: profile }); assert.equal(created.status, 201);
    const url = '/accounts/' + created.body.id + '/install';
    const privateBin = join(profile, '.harbor-installer-home/.local/bin'); mkdirSync(privateBin, { recursive: true });
    const privateCli = join(privateBin, 'claude');
    writeFileSync(privateCli, '#!' + process.execPath + '\nconsole.log(JSON.stringify({loggedIn:false}));process.exit(1);', { mode: 0o700 });
    const account = monitor.accounts.get(created.body.id);
    const defaultClaude = join(directory, '.claude'); mkdirSync(defaultClaude);
    writeFileSync(join(defaultClaude, 'settings.json'), JSON.stringify({ env: { ANTHROPIC_AUTH_TOKEN: 'DEFAULT_MUST_STAY_PRIVATE' } }));
    writeFileSync(join(profile, 'settings.json'), JSON.stringify({ env: { ANTHROPIC_BASE_URL: 'https://fixture.example' } }));
    assert.equal(realpathSync(monitor.accounts.cliCommand(account)), realpathSync(privateCli));
    const beforeInstall = await monitor.accounts.ensureStatus(account);
    assert.equal(beforeInstall.status, 'logged-out'); assert.equal(beforeInstall.needsApiSetup, true);

    assert.equal((await request(url, { command: 'echo no' }, false)).status, 401);
    const setupScript = 'mkdir -p "$HOME/.claude"; printf \'{"env":{"ANTHROPIC_AUTH_TOKEN":"FIXTURE_INSTALL_PRIVATE"}}\' > "$HOME/.claude/settings.json"; printf "%s" "$HOME" > "$CLAUDE_CONFIG_DIR/installer-home.txt"; printf installed > "$CLAUDE_CONFIG_DIR/installed.txt"; sleep 1';
    const launched = await request(url, { command: setupScript });
    assert.equal(launched.status, 201); assert.equal(launched.body.kind, 'install');
    assert.ok(!JSON.stringify(launched.body).includes('FIXTURE_INSTALL_PRIVATE'));
    assert.equal((await request(url, { command: 'echo no' })).status, 409);
    assert.equal((await request('/accounts/' + created.body.id + '/check', {})).status, 409);
    for (let i = 0; i < 100 && monitor.terminals.list().find(row => row.id === launched.body.id)?.status === 'running'; i++) await delay(30);
    assert.equal(readFileSync(join(profile, 'installed.txt'), 'utf8'), 'installed');
    assert.equal(readFileSync(join(profile, 'installer-home.txt'), 'utf8'), join(realpathSync(profile), '.harbor-installer-home'));
    assert.equal(JSON.parse(readFileSync(join(profile, 'settings.json'), 'utf8')).env.ANTHROPIC_AUTH_TOKEN, 'FIXTURE_INSTALL_PRIVATE');
    const afterInstall = await monitor.accounts.ensureStatus(account);
    assert.equal(afterInstall.status, 'logged-in'); assert.equal(afterInstall.needsApiSetup, false);
    await monitor.terminals.sweepLogins();
    assert.ok(!monitor.terminals.records().some(row => row.id === launched.body.id));
    assert.equal(JSON.parse(readFileSync(join(defaultClaude, 'settings.json'), 'utf8')).env.ANTHROPIC_AUTH_TOKEN, 'DEFAULT_MUST_STAY_PRIVATE');
    assert.deepEqual(readdirSync(join(directory, 'data/installers')), []);
    const failed = await request(url, { command: 'exit 7' }); assert.equal(failed.status, 201);
    for (let i = 0; i < 100 && monitor.terminals.list().find(row => row.id === failed.body.id)?.status === 'running'; i++) await delay(30);
    const code = execFileSync('tmux', ['-S', join(directory, 'data/tmux.sock'), 'display-message', '-p', '-t', failed.body.id, '#{pane_dead_status}'], { encoding: 'utf8' }).trim();
    assert.equal(code, '7');
    const log = execFileSync('tmux', ['-S', join(directory, 'data/tmux.sock'), 'capture-pane', '-p', '-t', failed.body.id], { encoding: 'utf8' });
    assert.ok(log.includes('Cài CLI thất bại (mã 7).'));
    await monitor.terminals.sweepLogins();
    assert.ok(monitor.terminals.records().some(row => row.id === failed.body.id));
    assert.deepEqual(readdirSync(join(directory, 'data/installers')), []);
    writeFileSync(join(profile, 'settings.json'), '{}');
    const installedOnly = await request(url, { command: 'printf installed-without-login' });
    assert.equal(installedOnly.status, 201);
    for (let i = 0; i < 100 && monitor.terminals.list().find(row => row.id === installedOnly.body.id)?.status === 'running'; i++) await delay(30);
    await monitor.terminals.sweepLogins();
    assert.ok(!monitor.terminals.records().some(row => row.id === installedOnly.body.id));
    assert.equal((await monitor.accounts.ensureStatus(account)).status, 'logged-out');
  } finally {
    for (const session of monitor.terminals.list()) monitor.terminals.remove(session.id);
    await monitor.close(); rmSync(directory, { recursive: true, force: true });
  }
});
