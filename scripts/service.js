import { mkdirSync, writeFileSync, existsSync, unlinkSync, readFileSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { createSecureContext } from 'node:tls';
import { createClientGate } from '../server/infrastructure/network.js';
import { setTimeout as delay } from 'node:timers/promises';
import { removeServiceData } from './uninstall-data.js';

if (process.platform !== 'darwin') throw new Error('Dịch vụ launchd chỉ hỗ trợ macOS.');
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const label = 'vn.lab14.terminal-monitor';
const domain = `gui/${process.getuid()}`;
const agents = join(homedir(), 'Library/LaunchAgents');
const data = join(homedir(), '.local/share/terminal-monitor');
const plist = join(agents, `${label}.plist`);
const xml = value => String(value).replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[char]);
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

if (process.argv[2] === 'uninstall') {
  unload(true);
  if (existsSync(plist)) unlinkSync(plist);
  removeServiceData(data);
  console.log('Đã gỡ dịch vụ web và xóa dữ liệu tại ' + data + '. Các phiên tmux không bị dừng; dữ liệu phiên trên web đã bị xóa.');
} else if (process.argv[2] === 'install') {
  if (!existsSync(join(root, 'dist/index.html'))) throw new Error('Chạy npm run build trước.');
  mkdirSync(agents, { recursive: true });
  mkdirSync(data, { recursive: true, mode: 0o700 });
  const deploymentFile = join(data, 'deployment.json');
  const saved = existsSync(deploymentFile) ? JSON.parse(readFileSync(deploymentFile, 'utf8')) : {};
  const vpnAddress = process.env.VPN_ADDRESS ?? saved.vpnAddress ?? '';
  if (vpnAddress && !createClientGate(['100.96.0.0/12'])(vpnAddress)) throw new Error('VPN_ADDRESS phải là IP Mesh trong 100.96.0.0/12.');
  const cert = join(data, 'tls/certificates/terminal.lab14.io.vn.crt');
  const key = join(data, 'tls/certificates/terminal.lab14.io.vn.key');
  if (vpnAddress) createSecureContext({ cert: readFileSync(cert), key: readFileSync(key) });
  const origin = vpnAddress ? 'https://terminal.lab14.io.vn:8443' : 'http://localhost:4310';
  const path = [...new Set([dirname(process.execPath), '/opt/homebrew/bin', '/usr/local/bin', ...process.env.PATH.split(':')])].join(':');
  writeFileSync(plist, `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>Label</key><string>${label}</string>
<key>ProgramArguments</key><array><string>${xml(process.execPath)}</string><string>${xml(join(root, 'server/index.js'))}</string></array>
<key>WorkingDirectory</key><string>${xml(root)}</string>
<key>EnvironmentVariables</key><dict>
<key>PATH</key><string>${xml(path)}</string>
<key>HOST</key><string>${xml(vpnAddress || '127.0.0.1')}</string>
<key>PORT</key><string>${vpnAddress ? '8443' : '4310'}</string>
<key>PUBLIC_ORIGIN</key><string>${xml(origin)}</string>
<key>ALLOWED_CLIENT_CIDRS</key><string>${vpnAddress ? '100.96.0.0/12' : '127.0.0.1/32,::1/128'}</string>
${vpnAddress ? `<key>TLS_CERT_FILE</key><string>${xml(cert)}</string><key>TLS_KEY_FILE</key><string>${xml(key)}</string><key>VPN_ONLY</key><string>1</string><key>LOCAL_PORT</key><string>4310</string>` : ''}
<key>WORKSPACE_ROOT</key><string>${xml(join(homedir(), 'project'))}</string>
</dict>
<key>RunAtLoad</key><true/><key>KeepAlive</key><true/>
<key>StandardOutPath</key><string>${xml(join(data, 'service.log'))}</string>
<key>StandardErrorPath</key><string>${xml(join(data, 'service-error.log'))}</string>
<key>ThrottleInterval</key><integer>5</integer>
</dict></plist>`, { mode: 0o600 });
  unload();
  // launchd can briefly reject bootstrap while the previous job is exiting.
  await load();
  writeFileSync(deploymentFile, JSON.stringify({ vpnAddress }, null, 2) + '\n', { mode: 0o600 });
  console.log(`Đã cài ${label}. Truy cập ${origin}`);
  console.log(vpnAddress ? `Chỉ lắng nghe trên IP Mesh ${vpnAddress}; cần Cloudflare One Client/WARP.` : 'Chỉ truy cập cục bộ trên Mac; không mở cổng trên LAN.');
} else if (process.argv[2] === 'start') {
  if (!existsSync(plist)) throw new Error('Run agent-harbor install first.');
  await load();
} else if (process.argv[2] === 'stop') {
  unload();
} else if (process.argv[2] === 'restart') {
  if (!existsSync(plist)) throw new Error('Run agent-harbor install first.');
  unload(); await load();
} else if (process.argv[2] === 'status') {
  execFileSync('launchctl', ['print', `${domain}/${label}`], { stdio: 'inherit' });
} else throw new Error('Dùng: agent-harbor install|uninstall|start|stop|restart|status');
