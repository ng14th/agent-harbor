import { homedir } from 'node:os';
import { join } from 'node:path';
import { existsSync, readFileSync } from 'node:fs';

export const plistValue = value => String(value).replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[char]);
export const systemdValue = value => String(value).replaceAll('%', '%%').replaceAll('\\', '\\\\').replaceAll('"', '\\"');

export function serviceConfigPath(platform = process.platform, home = homedir()) {
  return platform === 'darwin'
    ? join(home, 'Library/LaunchAgents/io.agentharbor.app.plist')
    : join(home, '.config/systemd/user/agent-harbor.service');
}

export function existingServiceOwnedBy(root, platform = process.platform) {
  const config = serviceConfigPath(platform);
  if (!existsSync(config)) return false;
  const source = readFileSync(config, 'utf8');
  const entry = join(root, 'server/index.js');
  const working = platform === 'darwin'
    ? source.match(/<key>WorkingDirectory<\/key>\s*<string>([^<]*)<\/string>/)?.[1]
    : source.match(/^WorkingDirectory="(.*)"$/m)?.[1];
  const args = platform === 'darwin'
    ? source.match(/<key>ProgramArguments<\/key>\s*<array>([\s\S]*?)<\/array>/)?.[1]
    : source.match(/^ExecStart=(.*)$/m)?.[1];
  const escape = platform === 'darwin' ? plistValue : systemdValue;
  const expectedTail = platform === 'darwin' ? `<string>${escape(entry)}</string>` : `"${escape(entry)}"`;
  if (working !== escape(root) || !args?.trim().endsWith(expectedTail)) {
    throw new Error('Agent Harbor service already belongs to a different installation. Its configuration was left unchanged. Run this command from the installed Agent Harbor directory or uninstall the other service first.');
  }
  return true;
}

export function serviceArgs(args = process.argv.slice(2)) {
  const [command, value, ...extra] = args;
  if (command === 'install' && value === '--no-start' && !extra.length) return { command, noStart: true };
  if (!['install', 'uninstall', 'start', 'stop', 'restart', 'status'].includes(command)
      || extra.length || (value !== undefined && command !== 'start')) {
    throw new Error('Usage: agent-harbor install [--no-start]|uninstall|start [port]|stop|restart|status|update|--version');
  }
  if (value === undefined) return { command };
  const port = Number(value);
  if (!/^\d+$/.test(value) || !Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('Port must be an integer between 1 and 65535.');
  }
  return { command, port };
}
