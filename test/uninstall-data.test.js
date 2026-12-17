import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, existsSync, rmSync, symlinkSync, readdirSync, chmodSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { spawnSync, execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { removeServiceData } from '../scripts/uninstall-data.js';

test('data removal keeps a live tmux session reachable through the relocated socket', t => {
  if (spawnSync('tmux', ['-V']).status !== 0) return t.skip('tmux unavailable');
  const root = mkdtempSync('/tmp/harbor-uninstall-');
  const data = join(root, 'data'); mkdirSync(data);
  const socket = join(data, 'tmux.sock');
  let preserved;
  const tmux = (path, ...args) => execFileSync('tmux', ['-S', path, ...args], { encoding: 'utf8', timeout: 5000 });
  try {
    const started = spawnSync('tmux', ['-S', socket, '-f', '/dev/null', 'new-session', '-d', '-s', 'keep', 'sleep 120'], { encoding: 'utf8' });
    if (started.status !== 0 && /Operation not permitted/.test(started.stderr)) return t.skip('sandbox prevents creating a tmux socket');
    assert.equal(started.status, 0, started.stderr);
    const pid = tmux(socket, 'display-message', '-p', '-t', 'keep', '#{pane_pid}').trim();
    writeFileSync(join(data, 'monitor.sqlite'), 'database');
    const messages = [];
    removeServiceData(data, message => messages.push(message));
    preserved = join(root, readdirSync(root).find(name => name.startsWith('terminal-monitor-tmux-')), 'tmux.sock');
    assert.equal(existsSync(data), false);
    assert.match(messages[0], /Preserved tmux socket/);
    assert.equal(tmux(preserved, 'display-message', '-p', '-t', 'keep', '#{pane_pid}').trim(), pid);
    process.kill(Number(pid), 0);
    removeServiceData(data);
    assert.equal(tmux(preserved, 'has-session', '-t', 'keep'), '');
  } finally {
    spawnSync('tmux', ['-S', preserved || socket, 'kill-server']);
    rmSync(root, { recursive: true, force: true });
  }
});

test('data removal refuses a symlink and preserves its target', () => {
  const root = mkdtempSync('/tmp/harbor-uninstall-');
  try {
    const target = join(root, 'profile'); mkdirSync(target);
    writeFileSync(join(target, 'auth.json'), 'keep');
    const data = join(root, 'data'); symlinkSync(target, data);
    assert.throws(() => removeServiceData(data), /not a real directory/);
    assert.equal(existsSync(join(target, 'auth.json')), true);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

for (const stopFails of [false, true]) test(`macOS uninstall ${stopFails ? 'preserves data if the service cannot be stopped' : 'stops launchd and removes only the service and app data'}`, () => {
  const root = mkdtempSync('/tmp/harbor-uninstall-');
  try {
    const bin = join(root, 'bin'); mkdirSync(bin);
    const fake = join(bin, 'launchctl');
    writeFileSync(fake, stopFails ? '#!/bin/sh\n[ "$1" = print ]\n' : '#!/bin/sh\n[ "$1" = bootout ] && [ -f "$HOME/.local/share/terminal-monitor/monitor.sqlite" ]\n');
    chmodSync(fake, 0o755);
    const agents = join(root, 'Library/LaunchAgents'); mkdirSync(agents, { recursive: true });
    const plist = join(agents, 'vn.lab14.terminal-monitor.plist'); writeFileSync(plist, 'service');
    const data = join(root, '.local/share/terminal-monitor'); mkdirSync(data, { recursive: true });
    writeFileSync(join(data, 'monitor.sqlite'), 'database');
    const profile = join(root, '.codex'); mkdirSync(profile); writeFileSync(join(profile, 'auth.json'), 'keep');
    const source = `Object.defineProperty(process, 'platform', { value: 'darwin' }); process.argv[2] = 'uninstall'; await import(${JSON.stringify(pathToFileURL(resolve('scripts/service.js')).href)});`;
    const result = spawnSync(process.execPath, ['--input-type=module', '-e', source], {
      env: { ...process.env, HOME: root, PATH: `${bin}:${process.env.PATH}` }, encoding: 'utf8',
    });
    if (stopFails) assert.notEqual(result.status, 0);
    else assert.equal(result.status, 0, result.stderr);
    assert.equal(existsSync(plist), stopFails);
    assert.equal(existsSync(data), stopFails);
    assert.equal(existsSync(join(profile, 'auth.json')), true);
  } finally { rmSync(root, { recursive: true, force: true }); }
});
