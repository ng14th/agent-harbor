import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { prunePty } from './prune-pty.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..'), key = `${process.platform}-${process.arch}`;
for (const path of ['dist/index.html', `native-bin/${key}`, 'node_modules']) if (!existsSync(join(root, path))) throw new Error(`Missing ${path}; run npm ci, npm run build:native and npm run build first.`);
const release = join(root, 'release', `agent-harbor-${key}`);
if (existsSync(release)) throw new Error(`Release already exists: ${release}. Move or remove it before rebuilding.`);
mkdirSync(release, { recursive: true });
for (const path of ['package.json', 'package-lock.json', 'README.md', 'server', 'common', 'apps/admin/package.json', 'apps/employee/package.json', 'apps/employee/server', 'conversation-team', 'bin', 'scripts', 'runtime/team-browser', 'dist', 'node_modules', `native-bin/${key}`]) { mkdirSync(dirname(join(release,path)),{recursive:true}); cpSync(join(root, path), join(release, path), { recursive: true }); }
const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
// npm.cmd needs cmd.exe on Windows; all arguments here are fixed application constants.
const result = spawnSync(npm, ['prune', '--omit=dev', '--ignore-scripts', '--no-audit'], { cwd: release, stdio: 'inherit', shell: process.platform === 'win32' });
if (result.error || result.status !== 0) throw result.error || new Error('Runtime dependency pruning failed');
prunePty(release);
for (const name of ['.vite', '.cache']) rmSync(join(release, 'node_modules', name), { recursive: true, force: true });
console.log(`Release created: ${release}`);
console.log('Native runtimes are required; incomplete installations fail startup.');
