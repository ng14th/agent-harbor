import { basename } from 'node:path';
import { fileURLToPath } from 'node:url';

// zsh expands these escapes at each prompt. Print the exit status color before
// the symbol and reset it so command output retains its own ANSI colors.
export const zshShellPrompt = '%F{green}%n@%m%f %F{blue}%1~%f %(?.%F{green}.%F{red})%#%f ';

const macZshDefaults = fileURLToPath(new URL('./shell-zsh/', import.meta.url)).replace(/\/$/, '');

export function shellColorDefaults(command, { platform = process.platform, env = process.env } = {}) {
  if (env.HARBOR_SHELL_COLORS === '0' || env.NO_COLOR) return {};
  const values = {};
  // Login startup files still run normally and can replace either default.
  if (basename(command) === 'zsh' && !env.PS1 && !env.PROMPT) {
    if (platform === 'darwin') Object.assign(values, {
      ZDOTDIR: macZshDefaults,
      HARBOR_SHELL_ORIGINAL_ZDOTDIR: env.ZDOTDIR || '',
      HARBOR_SHELL_PROMPT: zshShellPrompt,
    });
    else values.PS1 = zshShellPrompt;
  }
  // macOS BSD ls honors CLICOLOR only on an interactive terminal, without an alias.
  if (platform === 'darwin' && !Object.hasOwn(env, 'CLICOLOR')) values.CLICOLOR = '1';
  return values;
}
