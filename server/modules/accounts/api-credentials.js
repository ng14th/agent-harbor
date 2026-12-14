import { readFileSync, statSync } from 'node:fs';

export const apiKeyName = '.harbor-api-key.json';
export function readApiCredential(file, provider) {
  try {
    if (!statSync(file).isFile() || statSync(file).size > 16 * 1024) throw new Error();
    const value = JSON.parse(readFileSync(file, 'utf8'));
    if (value.provider !== provider || typeof value.apiKey !== 'string' || !/^[\x21-\x7e]{1,8192}$/.test(value.apiKey)) throw new Error();
    return value.apiKey;
  } catch { throw new Error('Chưa có API Key hợp lệ trong hồ sơ riêng.'); }
}
export function applyApiCredential(env) {
  if (!env.HARBOR_API_KEY_FILE) return env;
  const provider = env.HARBOR_API_PROVIDER;
  const name = { codex: 'OPENAI_API_KEY', claude: 'ANTHROPIC_API_KEY', gemini: 'GEMINI_API_KEY' }[provider];
  if (!name) throw new Error('Loại API Key không hợp lệ.');
  env[name] = readApiCredential(env.HARBOR_API_KEY_FILE, provider);
  delete env.HARBOR_API_KEY_FILE; delete env.HARBOR_API_PROVIDER;
  return env;
}
