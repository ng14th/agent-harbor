import { lstatSync, readdirSync, realpathSync, statSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';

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
  return {
    skillsPaths: [...new Set(paths.map(directory))],
    ...Object.fromEntries(Object.values(sharedProviderFields).map(field => [field, input[field] === '' || input[field] === undefined ? '' : directory(input[field])])),
  };
}

export function linkAccountSkills(paths, destination, link) {
  const isSkill = path => statSync(join(path, 'SKILL.md'), { throwIfNoEntry: false })?.isFile();
  for (const path of paths) {
    if (!statSync(path, { throwIfNoEntry: false })?.isDirectory()) continue;
    const skills = isSkill(path) ? [path] : readdirSync(path).filter(name => !name.startsWith('.')).map(name => join(path, name)).filter(isSkill);
    for (const skill of skills) link(skill, join(destination, basename(skill)));
  }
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
