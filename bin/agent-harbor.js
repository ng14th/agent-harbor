#!/usr/bin/env node
import { existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { serviceArgs } from '../scripts/service-args.js';
import { appVersion } from '../shared/app-version.js';
import { installNative } from '../scripts/install-native.js';
import { nativeBinary } from '../server/runtime/native-runtime.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
if (process.argv.length === 3 && ['--version', '-v'].includes(process.argv[2])) {
  console.log(`Agent Harbor ${appVersion}`);
  process.exit(0);
}
let command, port;
try {
  if (process.argv[2] === 'update' && process.argv.length === 3) command = 'update';
  else ({ command, port } = serviceArgs());
}
catch (error) {
  console.error(error.message);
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
if (command === 'update') {
  run(process.execPath, [resolve(root, 'scripts/update.js')]);
  process.exit(0);
}
if (command === 'install') {
  await installNative({ root });
  if (!existsSync(resolve(root, 'node_modules/express'))) run('npm', ['ci']);
  run('npm', ['run', 'build']);
}
if (['start', 'restart'].includes(command)) {
  nativeBinary('harbor-host');
  nativeBinary('harbor-transport');
}
run(process.execPath, [resolve(root, process.platform === 'darwin' ? 'scripts/service.js' : 'scripts/service-linux.js'), command, ...(port === undefined ? [] : [String(port)])]);
