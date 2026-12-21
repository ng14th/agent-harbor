import { mkdirSync, writeFileSync, existsSync, unlinkSync, readFileSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { removeServiceData } from './uninstall-data.js';
import { serviceArgs, serviceConfigPath, existingServiceOwnedBy, systemdValue as serviceValue } from './service-args.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const unitName = 'agent-harbor.service';
const units = join(homedir(), '.config/systemd/user');
const unit = serviceConfigPath('linux');
const data = join(homedir(), '.local/share/terminal-monitor');
const systemctl = (...args) => execFileSync('systemctl', ['--user', ...args], { stdio: 'inherit' });
const unitPath = value => `"${serviceValue(value)}"`;
const { command, port, noStart } = serviceArgs();

const deferredStart = '# Agent Harbor: deferred start\n';

if (command === 'install') {
  if (noStart && existingServiceOwnedBy(root, 'linux')) {
    console.log('Agent Harbor is already installed. Existing service was left unchanged.');
    process.exit(0);
  }
  mkdirSync(units, { recursive: true });
  mkdirSync(data, { recursive: true, mode: 0o700 });
  const path = [...new Set([dirname(process.execPath), ...process.env.PATH.split(':')])].join(':');
  writeFileSync(unit, `${noStart ? deferredStart : ''}[Unit]\nDescription=Agent Harbor\nAfter=network.target\n\n[Service]\nType=simple\nWorkingDirectory=${unitPath(root)}\nExecStart=${unitPath(process.execPath)} ${unitPath(join(root, 'server/index.js'))}\nEnvironment="NODE_ENV=production"\nEnvironment="HOST=127.0.0.1"\nEnvironment="PORT=4310"\nEnvironment="PUBLIC_ORIGIN=http://localhost:4310"\nEnvironment="ALLOWED_CLIENT_CIDRS=127.0.0.1/32,::1/128"\nEnvironment="WORKSPACE_ROOT=${serviceValue(join(homedir(), 'project'))}"\nEnvironment="PATH=${serviceValue(path)}"\nRestart=on-failure\nRestartSec=3\n\n[Install]\nWantedBy=default.target\n`, { mode: 0o600 });
  if (noStart) {
    console.log('Agent Harbor installed without starting. Run agent-harbor start [port].');
    process.exit(0);
  }
  systemctl('daemon-reload');
  systemctl('enable', '--now', unitName);
  console.log('Agent Harbor: http://localhost:4310');
} else if (command === 'uninstall') {
  if (existsSync(unit)) { systemctl('disable', '--now', unitName); unlinkSync(unit); systemctl('daemon-reload'); }
  removeServiceData(data);
  console.log('Removed Agent Harbor service and data in ' + data + '. Tmux sessions were not stopped; web session records were deleted.');
} else if (['start', 'stop', 'restart', 'status'].includes(command)) {
  if (!existsSync(unit)) throw new Error('Run agent-harbor install first.');
  const original = readFileSync(unit, 'utf8');
  const shouldEnable = original.startsWith(deferredStart) && ['start', 'restart'].includes(command);
  if (port !== undefined || shouldEnable) {
    const enabled = shouldEnable ? original.slice(deferredStart.length) : original;
    const config = port === undefined ? enabled : enabled
      .replace(/^Environment="PORT=[^"]*"$/m, `Environment="PORT=${port}"`)
      .replace(/^Environment="PUBLIC_ORIGIN=[^"]*"$/m, `Environment="PUBLIC_ORIGIN=http://localhost:${port}"`);
    writeFileSync(unit, (shouldEnable ? deferredStart : '') + config, { mode: 0o600 });
    systemctl('daemon-reload');
    if (shouldEnable) {
      systemctl('enable', '--now', unitName);
      writeFileSync(unit, config, { mode: 0o600 });
    } else systemctl('restart', unitName);
    if (port !== undefined) console.log(`Agent Harbor: http://localhost:${port}`);
  } else systemctl(command, unitName);
}
