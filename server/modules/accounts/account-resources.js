import { lstatSync, realpathSync, statSync } from 'node:fs';
import { dirname, isAbsolute, resolve } from 'node:path';

export const sharedProviderFields = { codex: 'sharedCodexPath', claude: 'sharedClaudePath', gemini: 'sharedGeminiPath' };

export function accountResources(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Cấu hình tài nguyên không hợp lệ.');
  const directory = value => {
    if (typeof value !== 'string' || !isAbsolute(value) || value.includes('\0') ||
        !statSync(value, { throwIfNoEntry: false })?.isDirectory()) throw new Error('Chọn thư mục đang tồn tại trên máy chủ.');
    return realpathSync(value);
  };
  const paths = input.skillsPaths ?? [];
  if (!Array.isArray(paths) || paths.length > 32) throw new Error('Chọn tối đa 32 thư mục skills.');
  const selected = [...new Set(paths.map(path => typeof path === 'string' && isAbsolute(path) && /\.md$/i.test(path) && lstatSync(path, { throwIfNoEntry: false })?.isFile() ? realpathSync(path) : directory(path)))];
  if (selected.filter(path => statSync(path).isFile()).length > 1) throw new Error('Chỉ chọn một file agent.md.');
  return {
    skillsPaths: selected,
    ...Object.fromEntries(Object.values(sharedProviderFields).map(field => [field, input[field] === '' || input[field] === undefined ? '' : directory(input[field])])),
  };
}

export function hasLocalParents(home, file) {
  home = resolve(home);
  for (let parent = dirname(resolve(file)); parent !== home; parent = dirname(parent)) {
    if (dirname(parent) === parent) return false;
    const info = lstatSync(parent, { throwIfNoEntry: false });
    if (info && !info.isDirectory()) return false;
  }
  return true;
}
