import { spawn } from 'node:child_process';
import { applyApiCredential } from './api-credentials.js';
try {
  const env = applyApiCredential({ ...process.env });
  if (process.execve) process.execve(process.argv[2], process.argv.slice(2), env);
  const child = spawn(process.argv[2], process.argv.slice(3), { env, stdio: 'inherit' });
  // TTY Ctrl+C already reaches the child's foreground process group.
  process.on('SIGINT', () => {});
  for (const signal of ['SIGTERM', 'SIGHUP']) process.on(signal, () => child.kill(signal));
  child.once('error', () => { console.error('Không khởi chạy được CLI.'); process.exit(1); });
  child.once('exit', code => process.exit(code ?? 1));
} catch { console.error('Không đọc được API Key của hồ sơ.'); process.exit(1); }
