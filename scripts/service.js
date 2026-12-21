import { mkdirSync, writeFileSync, existsSync, unlinkSync, readFileSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { removeServiceData } from './uninstall-data.js';
import { serviceArgs, serviceConfigPath, existingServiceOwnedBy, plistValue as xml } from './service-args.js';

if (process.platform !== 'darwin') throw new Error('Dịch vụ launchd chỉ hỗ trợ macOS.');
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const label = 'io.agentharbor.app';
const domain = `gui/${process.getuid()}`;
const agents = join(homedir(), 'Library/LaunchAgents');
const data = join(homedir(), '.local/share/terminal-monitor');
const plist = serviceConfigPath();
const { command, port, noStart } = serviceArgs();
function unload(strict = false) {
  try { execFileSync('launchctl', ['bootout', `${domain}/${label}`], { stdio: 'pipe' }); }
  catch (error) {
    if (strict) {
      try { execFileSync('launchctl', ['print', `${domain}/${label}`], { stdio: 'pipe' }); }
      catch { return; }
      throw error;
    }
  }
}
async function load() {
  for (let attempt = 0; ; attempt++) {
    try { execFileSync('launchctl', ['bootstrap', domain, plist], { stdio: 'pipe' }); break; }
    catch (error) { if (attempt >= 4) throw error; await delay(500); }
  }
}

if (command === 'uninstall') {
  unload(true);
  if (existsSync(plist)) unlinkSync(plist);
  removeServiceData(data);
  console.log('Đã gỡ dịch vụ web và xóa dữ liệu tại ' + data + '. Các phiên tmux không bị dừng; dữ liệu phiên trên web đã bị xóa.');
} else if (command === 'install') {
  if (noStart && existingServiceOwnedBy(root)) {
    console.log('Agent Harbor is already installed. Existing service was left unchanged.');
    process.exit(0);
  }
  if (!existsSync(join(root, 'dist/index.html'))) throw new Error('Chạy npm run build trước.');
  mkdirSync(agents, { recursive: true });
  mkdirSync(data, { recursive: true, mode: 0o700 });
  const origin = 'http://localhost:4310';
  const path = [...new Set([dirname(process.execPath), '/opt/homebrew/bin', '/usr/local/bin', ...process.env.PATH.split(':')])].join(':');
  writeFileSync(plist, `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>Label</key><string>${label}</string>
<key>ProgramArguments</key><array><string>${xml(process.execPath)}</string><string>${xml(join(root, 'server/index.js'))}</string></array>
<key>WorkingDirectory</key><string>${xml(root)}</string>
<key>EnvironmentVariables</key><dict>
<key>PATH</key><string>${xml(path)}</string>
<key>HOST</key><string>127.0.0.1</string>
<key>PORT</key><string>4310</string>
<key>PUBLIC_ORIGIN</key><string>${xml(origin)}</string>
<key>ALLOWED_CLIENT_CIDRS</key><string>127.0.0.1/32,::1/128</string>
<key>WORKSPACE_ROOT</key><string>${xml(join(homedir(), 'project'))}</string>
</dict>
<key>RunAtLoad</key><${noStart ? 'false' : 'true'}/><key>KeepAlive</key><${noStart ? 'false' : 'true'}/>
<key>StandardOutPath</key><string>${xml(join(data, 'service.log'))}</string>
<key>StandardErrorPath</key><string>${xml(join(data, 'service-error.log'))}</string>
<key>ThrottleInterval</key><integer>5</integer>
</dict></plist>`, { mode: 0o600 });
  if (noStart) {
    console.log('Agent Harbor installed without starting. Run agent-harbor start [port].');
    process.exit(0);
  }
  unload();
  // launchd can briefly reject bootstrap while the previous job is exiting.
  await load();
  console.log(`Đã cài ${label}. Truy cập ${origin}`);
  console.log('Chỉ truy cập cục bộ trên Mac; không mở cổng trên LAN.');
} else if (command === 'start' || command === 'restart') {
  if (!existsSync(plist)) throw new Error('Run agent-harbor install first.');
  const original = readFileSync(plist, 'utf8');
  const startupEnabled = original.replace(/(<key>(?:RunAtLoad|KeepAlive)<\/key>\s*)<false\/>/g, '$1<true/>');
  const config = port === undefined ? startupEnabled : startupEnabled
    .replace(/(<key>PORT<\/key>\s*<string>)[^<]*(<\/string>)/, (_, before, after) => `${before}${port}${after}`)
    .replace(/(<key>PUBLIC_ORIGIN<\/key>\s*<string>)[^<]*(<\/string>)/, (_, before, after) => `${before}http://localhost:${port}${after}`);
  if (config !== original || port !== undefined) {
    unload(true);
    writeFileSync(plist, config, { mode: 0o600 });
  } else if (command === 'restart') unload();
  await load();
  if (port !== undefined) console.log(`Agent Harbor: http://localhost:${port}`);
} else if (command === 'stop') {
  unload();
} else if (command === 'status') {
  execFileSync('launchctl', ['print', `${domain}/${label}`], { stdio: 'inherit' });
}
