import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { stat, realpath } from 'node:fs/promises';
const execute = promisify(execFile);

export async function chooseNativeFile(path, { platform = process.platform, run = execute, prompt = 'Chọn private key SSH cho Agent Harbor' } = {}) {
  if (platform !== 'darwin') throw new Error('Hộp thoại chọn file hiện hỗ trợ máy chủ macOS.');
  let initial = typeof path === 'string' && path ? path : join(homedir(), '.ssh');
  try { if (!(await stat(initial)).isDirectory()) initial = dirname(initial); } catch { initial = homedir(); }
  try {
    const script = 'on run argv\n set initialFolder to POSIX file (item 1 of argv)\n tell application "Finder"\n  activate\n  set picked to choose file with prompt (item 2 of argv) default location initialFolder with invisibles\n end tell\n return POSIX path of picked\nend run';
    const { stdout } = await run('/usr/bin/osascript', ['-e', script, initial, prompt], { timeout: 300000, maxBuffer: 8192 });
    const selected = stdout.trimEnd();
    if (!(await stat(selected)).isFile()) throw new Error();
    return { path: await realpath(selected) };
  } catch (error) {
    if (error.stderr?.includes('(-128)')) return { cancelled: true };
    throw new Error('Không mở được hộp thoại chọn file trên máy chủ. Kiểm tra phiên đăng nhập và quyền Automation của macOS.');
  }
}
