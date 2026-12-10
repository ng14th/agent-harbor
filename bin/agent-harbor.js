#!/usr/bin/env node
import { existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const command = process.argv[2];
const allowed = ['install', 'uninstall', 'start', 'stop', 'restart', 'status'];
if (!allowed.includes(command)) {
  console.error('Usage: agent-harbor install|uninstall|start|stop|restart|status');
  process.exit(1);
}
if (!['darwin', 'linux'].includes(process.platform)) {
  console.error('Agent Harbor services support macOS and Linux.');
  process.exit(1);
}
function run(program, args) {
  const result = spawnSync(program, args, { cwd: root, stdio: 'inherit', env: process.env });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status || 1);
}
if (command === 'install') {
  if (!existsSync(resolve(root, 'node_modules/express'))) run('npm', ['ci']);
  run('npm', ['run', 'build']);
}
run(process.execPath, [resolve(root, process.platform === 'darwin' ? 'scripts/service.js' : 'scripts/service-linux.js'), command]);
