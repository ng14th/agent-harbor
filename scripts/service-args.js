export function serviceArgs(args = process.argv.slice(2)) {
  const [command, value, ...extra] = args;
  if (!['install', 'uninstall', 'start', 'stop', 'restart', 'status'].includes(command)
      || extra.length || (value !== undefined && command !== 'start')) {
    throw new Error('Usage: agent-harbor install|uninstall|start [port]|stop|restart|status|update|--version');
  }
  if (value === undefined) return { command };
  const port = Number(value);
  if (!/^\d+$/.test(value) || !Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('Port must be an integer between 1 and 65535.');
  }
  return { command, port };
}
