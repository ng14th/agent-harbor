import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, realpathSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
function run(program, args) {
  const result = spawnSync(program, args, { cwd: root, stdio: 'inherit' });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status || 1);
}
try {
  if (!existsSync(join(root, '.git'))) throw new Error('Updates require a Git checkout. Replace packaged releases or rebuild Docker from its host checkout.');
  const top = execFileSync('git', ['rev-parse', '--show-toplevel'], { cwd: root, encoding: 'utf8' }).trim();
  if (realpathSync(top) !== realpathSync(root)) throw new Error('Run update from the Agent Harbor checkout.');
  const changes = execFileSync('git', ['status', '--porcelain'], { cwd: root, encoding: 'utf8' });
  if (changes.trim()) throw new Error('Commit or stash local changes before updating. No files were changed.');
  run('git', ['pull', '--ff-only']);
  run('npm', ['ci']);
  run(process.execPath, [join(root, 'scripts/install-native.js')]);
  run('npm', ['run', 'build']);
  const service = process.platform === 'darwin'
    ? join(homedir(), 'Library/LaunchAgents/io.agentharbor.app.plist')
    : join(homedir(), '.config/systemd/user/agent-harbor.service');
  if (existsSync(service)) run(process.execPath, [join(root, 'bin/agent-harbor.js'), 'restart']);
  else console.log('Build updated. Restart your custom service or manual process to use the new version.');
  run(process.execPath, [join(root, 'bin/agent-harbor.js'), '--version']);
} catch (error) {
  console.error(error.message);
  process.exit(1);
}
