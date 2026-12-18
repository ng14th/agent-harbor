import { readFileSync } from 'node:fs';
import { spawn } from 'node:child_process';

const [file, ...args] = process.argv.slice(2);
const askpass = args[0] === '--harbor-askpass';
let environment;
try { environment = JSON.parse(readFileSync(file, 'utf8')); } catch {}
const command = askpass ? environment?.SUDO_ASKPASS || args[1] : environment?.HARBOR_SUDO_WRAPPER || '/usr/bin/sudo';
if (!command) process.exit(1);
const child = spawn(command, askpass ? [] : args, { env: { ...process.env, ...environment }, stdio: 'inherit' });
child.once('error', () => { console.error('Quyền sudo của phiên đã hết hiệu lực. Mở Thông tin phiên và nhập lại mật khẩu.'); process.exitCode = 1; });
child.once('exit', (code, signal) => { process.exitCode = code ?? (signal ? 1 : 0); });
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => { child.kill(signal); });
