import { mkdirSync, writeFileSync, renameSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const quote = value => "'" + value.replace(/'/g, "'\"'\"'") + "'";
export function terminalSudoBridge(directory, path, originalAskpass = process.env.SUDO_ASKPASS || '') {
  const bin = join(directory, 'sudo-bin'), file = join(directory, 'sudo-grant.json');
  mkdirSync(bin, { recursive: true, mode: 0o700 });
  const wrapper = join(bin, 'sudo'), script = fileURLToPath(new URL('./terminal-sudo-command.js', import.meta.url));
  const askpass = join(bin, 'askpass');
  writeFileSync(wrapper, '#!/bin/sh\nexec ' + [process.execPath, script, file].map(quote).join(' ') + ' "$@"\n', { mode: 0o700 });
  writeFileSync(askpass, '#!/bin/sh\nexec ' + [process.execPath, script, file, '--harbor-askpass', originalAskpass].map(quote).join(' ') + '\n', { mode: 0o700 });
  return { PATH: bin + ':' + path, HARBOR_SUDO_WRAPPER: wrapper, SUDO_ASKPASS: askpass };
}

export function writeTerminalSudoGrant(directory, environment) {
  const file = join(directory, 'sudo-grant.json');
  if (!environment) { rmSync(file, { force: true }); return; }
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  // Only the revocable capability is written here; the password stays in the broker.
  writeFileSync(file + '.tmp', JSON.stringify(environment), { mode: 0o600 });
  renameSync(file + '.tmp', file);
}
