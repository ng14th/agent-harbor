const quote = value => "'" + String(value).replace(/'/g, "'\"'\"'") + "'";
export function installerCommand(provider, path, command) {
  if (!['claude', 'codex', 'gemini'].includes(provider)) throw new Error('Agent không hỗ trợ cài CLI.');
  if (typeof path !== 'string' || !path.startsWith('/') || path.includes('\0')) throw new Error('Chọn folder hồ sơ tuyệt đối.');
  if (typeof command !== 'string' || !command.trim() || command.length > 32000 || command.includes('\0')) throw new Error('Nhập lệnh cài CLI (tối đa 32000 ký tự).');
  const variables = { claude: ['CLAUDE_CONFIG_DIR', 'CLAUDE_SECURESTORAGE_CONFIG_DIR'], codex: ['CODEX_HOME', 'CODEX_SQLITE_HOME'], gemini: ['GEMINI_CLI_HOME'] }[provider];
  return '(\n  umask 077\n  cd -- ' + quote(path) + ' || exit\n' +
    variables.map(name => '  export ' + name + '=' + quote(path)).join('\n') +
    '\n  set -o pipefail\n  ' + command.trim() + '\n)';
}
