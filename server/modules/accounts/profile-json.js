import { parse as parseToml, stringify as stringifyToml } from 'smol-toml';
import { writeFileSync, renameSync, rmSync, existsSync, lstatSync, readFileSync, chmodSync, statSync } from 'node:fs';
import { join, isAbsolute, resolve } from 'node:path';
import { homedir } from 'node:os';
import { randomUUID } from 'node:crypto';

export function parseProfileJson(provider, input) {
  if (!['claude', 'codex'].includes(provider)) throw new Error('Nhập JSON chỉ hỗ trợ Claude và Codex.');
  if (typeof input !== 'string' || Buffer.byteLength(input) > 48 * 1024) throw new Error('JSON cấu hình tối đa 48 KB.');
  let value;
  try { value = JSON.parse(input); } catch { throw new Error('JSON cấu hình không hợp lệ.'); }
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Cấu hình phải là một JSON object.');
  const credential = value => typeof value === 'string' && value.trim().length > 0;
  if (provider === 'claude') {
    if (!value.env || typeof value.env !== 'object' || Array.isArray(value.env) || Object.values(value.env).some(value => typeof value !== 'string')) throw new Error('Claude settings.json cần env với các giá trị dạng chuỗi.');
    if (!credential(value.env.ANTHROPIC_AUTH_TOKEN) && !credential(value.env.ANTHROPIC_API_KEY)) throw new Error('env cần ANTHROPIC_AUTH_TOKEN hoặc ANTHROPIC_API_KEY.');
    if (value.env.ANTHROPIC_BASE_URL) {
      let url;
      try { url = new URL(value.env.ANTHROPIC_BASE_URL); } catch { throw new Error('ANTHROPIC_BASE_URL phải là URL thuần, không chứa Markdown.'); }
      if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new Error('ANTHROPIC_BASE_URL phải là URL HTTP/HTTPS.');
    }
  } else if (!credential(value.OPENAI_API_KEY) && !['access_token', 'refresh_token', 'id_token'].every(key => credential(value.tokens?.[key]))) throw new Error('Codex auth.json cần OPENAI_API_KEY hoặc bộ tokens đăng nhập đầy đủ.');
  return value;
}
export function parseProfileImport(provider, input, existingToml = '') {
  const files = [];
  if (input.profileJson !== undefined && input.profileJson !== '') {
    const value = parseProfileJson(provider, input.profileJson);
    files.push({ name: provider === 'claude' ? 'settings.json' : 'auth.json', content: JSON.stringify(value, null, 2) + '\n' });
  }
  if (input.configToml !== undefined && input.configToml !== '') {
    if (provider !== 'codex') throw new Error('config.toml chỉ hỗ trợ Codex.');
    if (typeof input.configToml !== 'string' || Buffer.byteLength(input.configToml) > 48 * 1024) throw new Error('config.toml tối đa 48 KB.');
    let config;
    try { config = parseToml(input.configToml); } catch { throw new Error('config.toml không hợp lệ. Dán TOML vào ô config.toml và JSON vào ô auth.json.'); }
    if (!Object.keys(config).length) throw new Error('config.toml không được trống.');
    files.push({ name: 'config.toml', content: input.configToml });
  }
  if (input.modelCatalogPath !== undefined && input.modelCatalogPath !== '') {
    if (provider !== 'codex') throw new Error('Danh sách model chỉ hỗ trợ Codex CLI.');
    const value = input.modelCatalogPath;
    if (typeof value !== 'string' || value.length > 4096 || value.includes('\0') || !value.trim() || (!isAbsolute(value.trim()) && !value.trim().startsWith('~/'))) throw new Error('Nhập đường dẫn tuyệt đối đến codex-models.json trên máy chủ.');
    const path = value.trim().startsWith('~/') ? resolve(homedir(), value.trim().slice(2)) : value.trim();
    let content;
    try {
      const stat = statSync(path);
      if (!stat.isFile() || stat.size > 2 * 1024 * 1024) throw new Error();
      content = readFileSync(path);
    } catch { throw new Error('Không đọc được file danh sách model hoặc file lớn hơn 2 MiB.'); }
    let catalog;
    try { catalog = JSON.parse(content.toString('utf8')); } catch { throw new Error('Danh sách model không phải JSON hợp lệ.'); }
    if (!catalog || typeof catalog !== 'object' || !Array.isArray(catalog.models)) throw new Error('Danh sách model cần JSON object có mảng models.');
    const supplied = files.find(file => file.name === 'config.toml');
    let config;
    try { config = parseToml(supplied?.content ?? existingToml); } catch { throw new Error('config.toml hiện có không hợp lệ. Nhập lại cấu hình TOML.'); }
    config.model_catalog_json = 'codex-models.json';
    if (supplied) supplied.content = stringifyToml(config);
    else files.push({ name: 'config.toml', content: stringifyToml(config) });
    files.push({ name: 'codex-models.json', content });
  }
  if (!files.length) throw new Error(provider === 'codex' ? 'Nhập config.toml, auth.json hoặc đường dẫn codex-models.json.' : 'Nhập nội dung settings.json.');
  return files;
}
export function saveProfileFiles(path, files) {
  const staged = [], replaced = [];
  try {
    for (const item of files) {
      const file = join(path, item.name);
      const stat = existsSync(file) ? lstatSync(file) : null;
      if (stat && (!stat.isFile() || stat.isSymbolicLink())) throw new Error('File cấu hình phải là file thường trong hồ sơ.');
      const original = stat ? readFileSync(file) : null;
      const temp = join(path, '.profile-' + randomUUID() + '.tmp');
      staged.push({ file, temp, original, mode: stat?.mode & 0o777 });
      writeFileSync(temp, item.content, { flag: 'wx', mode: 0o600 });
    }
    for (const item of staged) { renameSync(item.temp, item.file); replaced.push(item); }
  } catch (error) {
    for (const item of replaced.reverse()) {
      if (item.original === null) rmSync(item.file, { force: true });
      else { writeFileSync(item.file, item.original); chmodSync(item.file, item.mode); }
    }
    throw error;
  } finally { for (const item of staged) rmSync(item.temp, { force: true }); }
}
export function saveProfileJson(path, provider, value) {
  saveProfileFiles(path, [{ name: provider === 'claude' ? 'settings.json' : 'auth.json', content: JSON.stringify(value, null, 2) + '\n' }]);
}
