import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, realpathSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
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
  // Re-read the newly updated helper after git pull rather than a pre-pull copy.
  const { discoverUpdateService, restartUpdateService } = await import('./update-service.js');
  const service = discoverUpdateService(root);
  if (service) restartUpdateService(service, { automatic: true });
  else console.log('Build updated. No matching running launchd/systemd user service was found. Register a service with agent-harbor install (or restart your manual process).');
  run(process.execPath, [join(root, 'bin/agent-harbor.js'), '--version']);
} catch (error) {
  console.error(error.message);
  process.exit(1);
}
