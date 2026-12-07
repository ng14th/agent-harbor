import { mkdirSync, writeFileSync, existsSync, readFileSync, chmodSync, realpathSync, readdirSync, lstatSync, copyFileSync, statSync, renameSync, rmSync } from 'node:fs';
import { join, isAbsolute, dirname, basename } from 'node:path';
import { homedir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { apiKeyName, readApiCredential, applyApiCredential } from './api-credentials.js';
import { verifyApiKey } from './api-agent.js';
import { executable, providers } from './terminals.js';

const exec = promisify(execFile);
const supported = ['codex', 'claude', 'gemini'];
const inheritedAuth = {
  codex: ['CODEX_HOME', 'CODEX_SQLITE_HOME', 'CODEX_EXEC_SERVER_URL', 'CODEX_ACCESS_TOKEN', 'CODEX_API_KEY', 'OPENAI_API_KEY', 'OPENAI_BASE_URL', 'OPENAI_IDENTITY_TOKEN_FILE', 'OPENAI_WORKLOAD_IDENTITY_CONTEXT', 'CODEX_CLOUD_TASKS_MODE'],
  claude: ['CLAUDE_CONFIG_DIR', 'CLAUDE_SECURESTORAGE_CONFIG_DIR', 'ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'CLAUDE_CODE_OAUTH_TOKEN', 'ANTHROPIC_PROFILE', 'CLAUDE_CODE_USE_BEDROCK', 'CLAUDE_CODE_USE_VERTEX', 'CLAUDE_CODE_USE_FOUNDRY'],
  gemini: ['GEMINI_CLI_HOME', 'GEMINI_API_KEY', 'GOOGLE_API_KEY', 'GOOGLE_APPLICATION_CREDENTIALS', 'GOOGLE_GENAI_USE_VERTEXAI'],
};

export function createAccounts(store, directory, home = homedir(), apiFetch = fetch) {
  const statusCache = new Map();
  const pendingChecks = new Map();
  function setOrigin(account, origin) {
    store.set('accountOrigins', { ...(store.get('accountOrigins') || {}), [account.id]: origin });
  }
  function lineage(account) {
    const origins = store.get('accountOrigins') || {}, origin = origins[account.id];
    let rootAccountId = account.id;
    const seen = new Set([rootAccountId]);
    while (origins[rootAccountId]?.sourceAccountId) {
      const parent = origins[rootAccountId].sourceAccountId;
      if (seen.has(parent) || !get(parent)) break;
      seen.add(parent); rootAccountId = parent;
    }
    return { sourceAccountId: origin?.sourceAccountId || null, rootAccountId, cloneTeam: origin?.teamId ? { id: origin.teamId, name: origin.teamName, removed: !(store.get('teamFolders') || []).some(team => team.id === origin.teamId) } : null };
  }
  function recoverOrigins() {
    const origins = store.get('accountOrigins') || {}, before = JSON.stringify(origins);
    for (const team of store.get('teamFolders') || []) for (const member of team.members || []) {
      if (member.sourceAccountId && member.accountId !== member.sourceAccountId) origins[member.accountId] = { sourceAccountId: member.sourceAccountId, teamId: team.id, teamName: team.name };
    }
    const smallJson = path => { if (statSync(path).size > 64 * 1024) throw new Error('Metadata too large'); return JSON.parse(readFileSync(path, 'utf8')); };
    for (const account of list(true).filter(row => !row.system && !origins[row.id])) {
      try {
        const memberPath = dirname(configPath(account));
        const config = smallJson(join(memberPath, 'config.json'));
        if (config.accountId !== account.id || !get(config.sourceAccountId)) continue;
        const team = smallJson(join(dirname(dirname(memberPath)), 'team.json'));
        if (!team.members?.some(member => member.accountId === account.id && member.sourceAccountId === config.sourceAccountId)) continue;
        origins[account.id] = { sourceAccountId: config.sourceAccountId, teamId: team.id, teamName: team.name };
      } catch {}
    }
    if (JSON.stringify(origins) !== before) store.set('accountOrigins', origins);
  }
  function list(includeArchived = false) {
    const connections = store.get('accountConnections') || {};
    return [
      ...supported.map(provider => ({ id: `mac-${provider}`, name: process.platform === 'darwin' ? 'Mặc định trên Mac' : 'Mặc định trên máy chủ', provider, system: true })),
      ...store.db.prepare(`SELECT * FROM accounts ${includeArchived ? '' : 'WHERE archivedAt IS NULL'} ORDER BY createdAt`).all().map(row => ({ ...row, system: false })),
    ].map(account => ({ ...account, authMode: 'cli', connectionMode: 'cli', ...(connections[account.id] || {}) }));
  }
  function get(id) { return list(true).find(account => account.id === id); }
  function archive(account) {
    if (account.system) return account;
    store.db.prepare('UPDATE accounts SET archivedAt=? WHERE id=?').run(new Date().toISOString(), account.id);
    return get(account.id);
  }
  function restore(account) {
    if (account.system) throw new Error('Hồ sơ mặc định luôn có trong danh sách.');
    if (account.archivedAt && list().filter(row => !row.system).length >= 32) { const error = new Error('Tối đa 32 hồ sơ riêng đang hoạt động.'); error.status = 409; throw error; }
    store.db.prepare('UPDATE accounts SET archivedAt=NULL WHERE id=?').run(account.id);
    return get(account.id);
  }
  function configPath(account) {
    // Keep provider socket paths below macOS Unix-domain socket length limits.
    if (!account.system) return account.profilePath || join(directory, 'accounts', account.id.slice(-16), account.provider);
    return ({ codex: process.env.CODEX_HOME || join(home, '.codex'), claude: process.env.CLAUDE_CONFIG_DIR || join(home, '.claude'), gemini: process.env.GEMINI_CLI_HOME || home })[account.provider];
  }
  function create({ name, provider, path: chosenPath, authMode = 'cli', connectionMode = 'cli', apiKey, model = '' }) {
    validateConnection({ authMode, connectionMode, apiKey, model }, true);
    if (!supported.includes(provider)) throw new Error('Chỉ hỗ trợ tài khoản Codex, Claude và Gemini.');
    if (typeof name !== 'string' || !name.trim() || name.trim().length > 80) throw new Error('Tên tài khoản cần từ 1 đến 80 ký tự.');
    if (store.db.prepare('SELECT COUNT(*) AS count FROM accounts WHERE archivedAt IS NULL').get().count >= 32) throw new Error('Tối đa 32 tài khoản thêm mới.');
    const account = { id: `account-${randomUUID()}`, name: name.trim(), provider, createdAt: new Date().toISOString(), system: false, authMode, connectionMode, model };
    if (chosenPath !== undefined) {
      if (typeof chosenPath !== 'string' || !isAbsolute(chosenPath) || chosenPath.includes('\0')) throw new Error('Chọn đường dẫn tuyệt đối cho hồ sơ riêng.');
      const parent = realpathSync(dirname(chosenPath));
      const path = join(parent, basename(chosenPath));
      if (existsSync(path) && (lstatSync(path).isSymbolicLink() || !statSync(path).isDirectory() || readdirSync(path).some(entry => entry !== '.DS_Store'))) throw new Error('Folder hồ sơ phải trống và không phải symlink.');
      const protectedPaths = [join(home, '.codex'), join(home, '.claude'), join(home, '.gemini'), ...list(true).filter(row => row.provider !== 'gemini' || !row.system).map(configPath)].map(path => existsSync(path) ? realpathSync(path) : path);
      if (path === realpathSync(home) || protectedPaths.some(root => path === root || path.startsWith(root + '/'))) throw new Error('Chọn folder riêng bên ngoài hồ sơ mặc định và các tài khoản đã có.');
      account.profilePath = path;
    }
    const path = configPath(account);
    mkdirSync(path, { recursive: true, mode: 0o700 });
    chmodSync(path, 0o700);
    if (provider === 'codex') writeFileSync(join(path, 'config.toml'), 'cli_auth_credentials_store = "file"\n', { mode: 0o600 });
    if (provider === 'gemini') mkdirSync(join(path, '.gemini'), { mode: 0o700 });
    store.db.prepare('INSERT INTO accounts (id,name,provider,createdAt,profilePath) VALUES (?,?,?,?,?)').run(account.id, account.name, provider, account.createdAt, account.profilePath || null);
    if (authMode === 'api-key') saveKey(account, apiKey);
    store.set('accountConnections', { ...(store.get('accountConnections') || {}), [account.id]: { authMode, connectionMode, model } });
    return account;
  }
  function environment(account) {
    if (account.system) return { unset: [], values: {} };
    const path = configPath(account);
    const values = ({
      codex: { CODEX_HOME: path, CODEX_SQLITE_HOME: path },
      claude: { CLAUDE_CONFIG_DIR: path, CLAUDE_SECURESTORAGE_CONFIG_DIR: path },
      gemini: { GEMINI_CLI_HOME: path },
    })[account.provider];
    if (account.authMode === 'api-key') Object.assign(values, { HARBOR_API_KEY_FILE: join(path, apiKeyName), HARBOR_API_PROVIDER: account.provider });
    return { unset: [...inheritedAuth[account.provider], 'HARBOR_API_KEY_FILE', 'HARBOR_API_PROVIDER'], values };
  }
  function registerProfile({ name, provider, path }) {
    if (!supported.includes(provider)) throw new Error('Loại agent không hợp lệ.');
    path = realpathSync(path);
    if (!statSync(path).isDirectory()) throw new Error('Chọn folder hồ sơ trên Mac.');
    const existing = list(true).find(account => {
      if (account.provider !== provider) return false;
      try { return realpathSync(configPath(account)) === path; } catch { return false; }
    });
    if (existing) return existing;
    if (list().filter(account => !account.system).length >= 32) throw new Error('Tối đa 32 hồ sơ riêng đang hoạt động.');
    const account = { id: `account-${randomUUID()}`, name: name.slice(0, 80), provider, profilePath: path, createdAt: new Date().toISOString(), system: false };
    store.db.prepare('INSERT INTO accounts (id,name,provider,createdAt,profilePath) VALUES (?,?,?,?,?)').run(account.id, account.name, provider, account.createdAt, path);
    return account;
  }
  function args(account, action = 'agent') {
    const prefix = account.provider === 'codex' && !account.system ? ['-c', 'cli_auth_credentials_store="file"'] : [];
    if (action === 'agent') return prefix;
    if (account.provider === 'codex') return [...prefix, ...(action === 'login' ? ['login', '--device-auth'] : action === 'check' ? ['login', 'status'] : ['logout'])];
    if (account.provider === 'claude') return ['auth', ...(action === 'login' ? ['login', '--claudeai'] : action === 'check' ? ['status', '--json'] : ['logout'])];
    return [];
  }
  function loginCommand(account) {
    if (account.system) throw new Error('Tạo hồ sơ riêng để lấy lệnh đăng nhập độc lập.');
    if (account.authMode === 'api-key') throw new Error('Hồ sơ dùng API Key; cập nhật key trong cấu hình kết nối.');
    const quote = value => "'" + String(value).replace(/'/g, "'\"'\"'") + "'";
    const scope = environment(account);
    const command = ['/usr/bin/env', ...scope.unset.flatMap(key => ['-u', key]), ...Object.entries(scope.values).map(([key, value]) => `${key}=${value}`), providers[account.provider].command, ...args(account, 'login')].map(quote).join(' ');
    return `(\n  umask 077\n  mkdir -p -- ${quote(configPath(account))}\n  ${command}\n)`;
  }
  function copyProfile(source, name, path) {
    const account = create({ name, provider: source.provider, path });
    const files = source.provider === 'codex' ? ['auth.json', 'config.toml'] : source.provider === 'claude' ? ['.credentials.json', 'settings.json'] : ['.gemini/oauth_creds.json', '.gemini/google_accounts.json', '.gemini/settings.json'];
    for (const file of files) {
      const from = join(configPath(source), file), to = join(configPath(account), file);
      if (!existsSync(from)) continue;
      if (!statSync(from).isFile() || statSync(from).size > 1024 * 1024) throw new Error('File cấu hình tài khoản không hợp lệ.');
      mkdirSync(dirname(to), { recursive: true, mode: 0o700 });
      copyFileSync(from, to); chmodSync(to, 0o600);
    }
    if (source.authMode === 'api-key') {
      copyFileSync(join(configPath(source), apiKeyName), join(configPath(account), apiKeyName)); chmodSync(join(configPath(account), apiKeyName), 0o600);
      store.set('accountConnections', { ...(store.get('accountConnections') || {}), [account.id]: { authMode: source.authMode, connectionMode: source.connectionMode, model: source.model || '' } });
      Object.assign(account, { authMode: source.authMode, connectionMode: source.connectionMode, model: source.model || '' });
    }
    setOrigin(account, { sourceAccountId: source.id });
    return account;
  }
  async function run(account, action) {
    const command = executable(providers[account.provider].command);
    if (!command) throw new Error(`${providers[account.provider].name} chưa được cài trên Mac.`);
    const scope = environment(account);
    const env = { ...process.env };
    for (const key of scope.unset) delete env[key];
    Object.assign(env, scope.values);
    applyApiCredential(env);
    try {
      const result = await exec(command, args(account, action), { env, cwd: account.system ? home : configPath(account), timeout: 10_000, maxBuffer: 256 * 1024 });
      return { ok: true, output: account.provider === 'claude' ? result.stdout : result.stdout + result.stderr };
    } catch (error) {
      if (action === 'check' && error.code === 1) return { ok: false, output: account.provider === 'claude' ? error.stdout || '' : (error.stdout || '') + (error.stderr || '') };
      throw new Error(`Không ${action === 'logout' ? 'đăng xuất' : 'kiểm tra'} được ${providers[account.provider].name}. Kiểm tra CLI trên Mac.`);
    }
  }
  function validateConnection(value, requiredKey = false) {
    if (!['cli', 'api-key'].includes(value.authMode) || !['cli', 'api'].includes(value.connectionMode) || value.connectionMode === 'api' && value.authMode !== 'api-key') throw new Error('Chọn CLI hoặc API trực tiếp với API Key.');
    if ((requiredKey && value.authMode === 'api-key' || value.apiKey !== undefined) && (typeof value.apiKey !== 'string' || !/^[\x21-\x7e]{1,8192}$/.test(value.apiKey))) throw new Error('API Key không hợp lệ.');
    if (value.model && (typeof value.model !== 'string' || !/^[a-zA-Z0-9._:/-]{1,100}$/.test(value.model))) throw new Error('Tên model không hợp lệ.');
    if (value.connectionMode === 'api' && (typeof value.model !== 'string' || !/^[a-zA-Z0-9._:/-]{1,100}$/.test(value.model) || value.model === 'default')) throw new Error('Nhập tên model API cụ thể.');
  }
  function saveKey(account, key) {
    const path = configPath(account), file = join(path, apiKeyName);
    writeFileSync(file + '.tmp', JSON.stringify({ provider: account.provider, apiKey: key }), { mode: 0o600 }); renameSync(file + '.tmp', file); chmodSync(file, 0o600);
    if (account.provider === 'codex') { writeFileSync(join(path, 'auth.json.tmp'), JSON.stringify({ auth_mode: 'apikey', OPENAI_API_KEY: key }), { mode: 0o600 }); renameSync(join(path, 'auth.json.tmp'), join(path, 'auth.json')); }
    if (account.provider === 'gemini') {
      const file = join(path, '.gemini/settings.json'); let saved = {}; try { saved = JSON.parse(readFileSync(file, 'utf8')); } catch {}
      writeFileSync(file, JSON.stringify({ ...saved, security: { ...saved.security, auth: { ...saved.security?.auth, selectedType: 'gemini-api-key' } } }), { mode: 0o600 }); chmodSync(file, 0o600);
    }
    statusCache.delete(account.id);
  }
  function configureConnection(account, input) {
    if (account.system || account.authMode !== 'api-key') throw new Error('Chỉ cập nhật key của hồ sơ API riêng. Thêm hồ sơ mới để đổi chế độ kết nối.');
    const value = { authMode: account.authMode, connectionMode: account.connectionMode, model: input.model ?? account.model, apiKey: input.apiKey };
    validateConnection(value);
    if (input.apiKey !== undefined) saveKey(account, input.apiKey);
    store.set('accountConnections', { ...(store.get('accountConnections') || {}), [account.id]: { authMode: value.authMode, connectionMode: value.connectionMode, model: value.model } });
    statusCache.delete(account.id); return get(account.id);
  }
  async function check(account, verify = true) {
    if (account.authMode === 'api-key') {
      let result;
      try {
        const key = readApiCredential(join(configPath(account), apiKeyName), account.provider);
        if (verify) await verifyApiKey(account.provider, key, apiFetch);
        result = { status: 'logged-in', email: null, loginMethod: 'API Key', keyVerified: verify, checkedAt: new Date().toISOString() };
      } catch { result = { status: existsSync(join(configPath(account), apiKeyName)) ? 'unknown' : 'logged-out', email: null, loginMethod: 'API Key', keyVerified: false, checkedAt: new Date().toISOString() }; }
      statusCache.set(account.id, result); return result;
    }

    let loggedIn = false;
    let status = 'logged-out';
    let email = null;
    let loginMethod = null;
    const safeEmail = value => typeof value === 'string' && value.length <= 320 && /^[^\s@]+@[^\s@]+$/.test(value) ? value : null;
    function tokenEmail(token) {
      try { return safeEmail(JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8')).email); }
      catch { return null; }
    }
    try {
      if (account.provider === 'codex' || account.provider === 'claude') {
        const result = await run(account, 'check');
        if (account.provider === 'codex') {
          loggedIn = result.ok && (/logged in/i.test(result.output) || /api key configured/i.test(result.output)) && !/not logged in/i.test(result.output);
          if (loggedIn) {
            loginMethod = /api key/i.test(result.output) ? 'API key' : 'ChatGPT';
            try { const saved = JSON.parse(readFileSync(join(configPath(account), 'auth.json'), 'utf8')); email = tokenEmail(saved.tokens?.id_token); } catch {}
          }
        } else {
          try { const saved = JSON.parse(result.output); loggedIn = saved.loggedIn === true; if (loggedIn) email = safeEmail(saved.email); }
          catch { status = 'unknown'; }
        }
      } else {
        const path = join(configPath(account), '.gemini', 'oauth_creds.json');
        if (existsSync(path)) {
          try { const saved = JSON.parse(readFileSync(path, 'utf8')); loggedIn = Boolean(saved.refresh_token || saved.access_token); if (loggedIn) { email = tokenEmail(saved.id_token); loginMethod = 'Google OAuth'; } } catch { status = 'unknown'; }
        }
        if (loggedIn && !email) { try { email = safeEmail(JSON.parse(readFileSync(join(configPath(account), '.gemini/google_accounts.json'), 'utf8')).active); } catch {} }
        if (account.system && (process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY)) loggedIn = true;
      }
      if (loggedIn) status = 'logged-in';
    } catch { status = 'unknown'; }
    const result = { status, email, loginMethod, checkedAt: new Date().toISOString() };
    statusCache.set(account.id, result);
    return result;
  }
  async function ensureStatus(account) {
    const cached = statusCache.get(account.id);
    if (cached && (account.authMode === 'api-key' && existsSync(join(configPath(account), apiKeyName)) || Date.now() - Date.parse(cached.checkedAt) < 60_000)) return cached;
    if (!pendingChecks.has(account.id)) pendingChecks.set(account.id, check(account, false).finally(() => pendingChecks.delete(account.id)));
    return pendingChecks.get(account.id);
  }
  function snapshot(account) { return { ...account, ...lineage(account), path: configPath(account), apiKeyConfigured: account.authMode === 'api-key' && existsSync(join(configPath(account), apiKeyName)), installed: account.connectionMode === 'api' || Boolean(executable(providers[account.provider].command)), ...(statusCache.get(account.id) || { status: 'unchecked', checkedAt: null }) }; }
  async function logout(account) {
    if (account.authMode === 'api-key') { rmSync(join(configPath(account), apiKeyName), { force: true }); if (account.provider === 'codex') rmSync(join(configPath(account), 'auth.json'), { force: true }); statusCache.delete(account.id); return check(account, false); }
    if (account.provider === 'gemini') throw new Error('Gemini đăng xuất bằng /auth logout trong terminal.');
    await run(account, 'logout');
    return check(account);
  }
  recoverOrigins();
  return { list, get, archive, restore, create, registerProfile, environment, args, configPath, copyProfile, setOrigin, loginCommand, configureConnection, check, ensureStatus, snapshot, logout };
}
