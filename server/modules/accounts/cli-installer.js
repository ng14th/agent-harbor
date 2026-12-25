import { mkdirSync, writeFileSync, rmSync, lstatSync, realpathSync, symlinkSync, chmodSync, readlinkSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { installerCommand } from '../../../common/installer-command.js';

export function prepareInstallerHome(profile, provider) {
  const path = realpathSync(profile), installerHome = join(path, '.harbor-installer-home');
  const current = lstatSync(installerHome, { throwIfNoEntry: false });
  if (current && (!current.isDirectory() || current.isSymbolicLink())) throw new Error('Thư mục cài riêng không hợp lệ.');
  mkdirSync(installerHome, { recursive: true, mode: 0o700 }); chmodSync(installerHome, 0o700);
  const links = provider === 'claude' ? [['.claude', path], ['.claude.json', join(path, '.claude.json')]] : provider === 'codex' ? [['.codex', path]] : [['.gemini', join(path, '.gemini')]];
  if (provider === 'gemini') mkdirSync(join(path, '.gemini'), { recursive: true, mode: 0o700 });
  for (const [name, target] of links) {
    const link = join(installerHome, name), info = lstatSync(link, { throwIfNoEntry: false });
    if (!info) symlinkSync(target, link);
    else if (!info.isSymbolicLink()) throw new Error('Đường dẫn cấu hình trong thư mục cài riêng không hợp lệ.');
    else {
      // A dangling onboarding file symlink is valid until the installer creates it.
      if (readlinkSync(link) !== target) throw new Error('Liên kết cấu hình trong thư mục cài riêng không hợp lệ.');
    }
  }
  return installerHome;
}

export function startCliInstaller({ account, command, dataDir, accounts, terminals, progress = () => {} }) {
  if (account.system || account.archivedAt || account.authMode !== 'cli' || account.connectionMode !== 'cli') throw new Error('Cài CLI cần hồ sơ riêng đang hoạt động.');
  const path = accounts.configPath(account);
  const script = installerCommand(account.provider, path, command);
  progress('prepare-installation');
  const installerHome = prepareInstallerHome(path, account.provider);
  const directory = join(dataDir, 'installers'); mkdirSync(directory, { recursive: true, mode: 0o700 });
  const file = join(directory, randomUUID() + '.sh');
  writeFileSync(file, '#!/bin/bash\nrm -- "$0"\n' + script + '\nharbor_install_status=$?\nif [ "$harbor_install_status" -eq 0 ]; then printf \'\\nCài CLI hoàn tất.\\n\'; else printf \'\\nCài CLI thất bại (mã %s).\\n\' "$harbor_install_status"; fi\nexit "$harbor_install_status"\n', { flag: 'wx', mode: 0o600 });
  const scope = accounts.environment(account);
  // Only the installer child receives a private home; the service/user home is unchanged.
  scope.values.HOME = installerHome;
  try {
    progress('start-installer');
    return terminals.create({ name: ('Cài CLI · ' + account.name).slice(0, 80), provider: account.provider, cwd: path, accountId: account.id }, 'install', {
      command: '/usr/bin/env',
      args: [...scope.unset.flatMap(key => ['-u', key]), ...Object.entries(scope.values).map(([key, value]) => key + '=' + value), '/bin/bash', file],
    });
  } catch { rmSync(file, { force: true }); throw new Error('Không khởi chạy được terminal cài CLI.'); }
}
