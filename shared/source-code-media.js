// Source files are shown as text, never fed into a renderer or interpreter.
export const sourceCodeExtensions = Object.freeze([
  'js', 'jsx', 'ts', 'tsx', 'mjs', 'cjs', 'mts', 'cts', 'html', 'htm', 'css', 'scss', 'sass', 'less',
  'vue', 'svelte', 'astro', 'py', 'pyi', 'rb', 'php', 'go', 'rs', 'java', 'kt', 'kts', 'scala',
  'c', 'h', 'cc', 'cpp', 'cxx', 'hpp', 'cs', 'swift', 'm', 'mm', 'dart', 'lua', 'r', 'pl',
  'sh', 'bash', 'zsh', 'fish', 'ps1', 'bat', 'cmd', 'sql', 'xml', 'yaml', 'yml', 'toml', 'jsonc',
  'graphql', 'gql', 'proto', 'ex', 'exs', 'erl', 'hs', 'tf', 'zig', 'diff', 'patch',
]);
export const sourceCodeBaseNames = Object.freeze([
  'Dockerfile', 'Containerfile', 'Makefile', 'Gemfile', 'Rakefile', 'Jenkinsfile', 'Procfile',
]);
const extensionSet = new Set(sourceCodeExtensions);
const nameSet = new Set(sourceCodeBaseNames.map(name => name.toLowerCase()));
export function isSourceCodeMedia(value) {
  if (typeof value !== 'string') return false;
  const name = value.split(/[\\/]/).at(-1).toLowerCase();
  return !name.startsWith('.') && (nameSet.has(name) || extensionSet.has(name.split('.').at(-1)) && name.includes('.'));
}
