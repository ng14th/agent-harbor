import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, chmodSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';

const script = resolve('scripts/service-linux.js');

test('Linux user service stays on host loopback and uninstall removes app data only', () => {
  const home = mkdtempSync(join(tmpdir(), 'harbor-service-'));
  const bin = join(home, 'bin'); mkdirSync(bin);
  const calls = join(home, 'systemctl-calls');
  const fake = join(bin, 'systemctl');
  writeFileSync(fake, '#!/bin/sh\nprintf "%s\\n" "$*" >> "$HARBOR_TEST_CALLS"\n'); chmodSync(fake, 0o755);
  const data = join(home, '.local/share/terminal-monitor'); mkdirSync(data, { recursive: true });
  writeFileSync(join(data, 'keep.txt'), 'preserved');
  const profile = join(home, '.codex'); mkdirSync(profile);
  writeFileSync(join(profile, 'config.toml'), 'external profile');
  const env = { ...process.env, HOME: home, PATH: `${bin}:${process.env.PATH}`, HARBOR_TEST_CALLS: calls };
  const run = action => spawnSync(process.execPath, [script, action], { env, encoding: 'utf8' });
  try {
    assert.equal(run('install').status, 0);
    const unit = join(home, '.config/systemd/user/agent-harbor.service');
    const source = readFileSync(unit, 'utf8');
    assert.match(source, /Environment="HOST=127\.0\.0\.1"/);
    assert.match(source, /Environment="PORT=4310"/);
    assert.match(source, /WantedBy=default\.target/);
    assert.match(readFileSync(calls, 'utf8'), /--user enable --now agent-harbor\.service/);
    assert.equal(run('uninstall').status, 0);
    assert.equal(existsSync(unit), false);
    assert.equal(existsSync(data), false);
    assert.equal(readFileSync(join(profile, 'config.toml'), 'utf8'), 'external profile');
    assert.match(readFileSync(calls, 'utf8'), /--user disable --now agent-harbor\.service/);
    assert.equal(run('uninstall').status, 0);
  } finally { rmSync(home, { recursive: true, force: true }); }
});
