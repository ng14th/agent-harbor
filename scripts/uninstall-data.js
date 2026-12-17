import { lstatSync, mkdtempSync, renameSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';

// Keep the live tmux socket reachable without retaining application data.
export function removeServiceData(directory, report = console.log) {
  const root = lstatSync(directory, { throwIfNoEntry: false });
  if (!root) return;
  if (!root.isDirectory() || root.isSymbolicLink()) throw new Error('Refusing to remove a data path that is not a real directory: ' + directory);
  const socket = join(directory, 'tmux.sock');
  const info = lstatSync(socket, { throwIfNoEntry: false });
  if (info?.isSocket()) {
    const preserved = mkdtempSync(join(dirname(directory), 'terminal-monitor-tmux-'));
    const destination = join(preserved, 'tmux.sock');
    try { renameSync(socket, destination); }
    catch (error) { rmSync(preserved, { recursive: true, force: true }); throw error; }
    report('Preserved tmux socket (use tmux -S <path> attach): ' + destination);
  }
  rmSync(directory, { recursive: true, force: true });
}
