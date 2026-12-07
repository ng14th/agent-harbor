import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { homedir } from 'node:os';
import { stat, realpath } from 'node:fs/promises';
const execute = promisify(execFile);
export async function chooseNativeFolder(path, { platform = process.platform, run = execute } = {}) {
  if (platform !== 'darwin') throw new Error('Hộp thoại thư mục thật hiện hỗ trợ máy chủ macOS.');
  let initial = typeof path === 'string' ? path : homedir();
  try { if (!(await stat(initial)).isDirectory()) initial = homedir(); } catch { initial = homedir(); }
  try {
    const script = 'on run argv\n set initialFolder to POSIX file (item 1 of argv)\n tell application "Finder"\n  activate\n  set picked to choose folder with prompt "Chọn thư mục cho Agent Harbor" default location initialFolder with invisibles\n end tell\n return POSIX path of picked\nend run';
    const { stdout } = await run('/usr/bin/osascript', ['-e', script, initial], { timeout: 300000, maxBuffer: 8192 });
    const selected = stdout.trimEnd();
    if (!(await stat(selected)).isDirectory()) throw new Error();
    return { path: await realpath(selected) };
  } catch (error) {
    if (error.stderr?.includes('(-128)')) return { cancelled: true };
    throw new Error('Không mở được hộp thoại thư mục trên máy chủ. Kiểm tra phiên đăng nhập và quyền Automation của macOS.');
  }
}
