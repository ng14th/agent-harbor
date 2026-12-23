import { mkdirSync, writeFileSync, existsSync, readFileSync, chmodSync, realpathSync, lstatSync, copyFileSync, statSync, renameSync, rmSync } from 'node:fs';
import { join, isAbsolute, dirname, basename } from 'node:path';
import { homedir } from 'node:os';
import { randomUUID, createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { apiKeyName, readApiCredential, applyApiCredential } from './api-credentials.js';
import { accountFamilyIds } from '../../../shared/account-family.js';
import { defaultAgentName } from '../../../shared/agent-names.js';
import { verifyApiKey } from '../agents/api-agent.js';
import { executable, providers } from '../terminals/terminals.js';
import { accountResources, sharedProviderFields } from './account-resources.js';
import { prepareSharedProvider } from './shared-provider.js';
import { copyResources, updateResourceGuideRole } from './resource-copy.js';
import { decodeAgentMarkdown } from '../../../shared/agent-markdown.js';
import { codexProfile, codexSelection, localizeCodexCatalog } from './codex-profile.js';

import { parse as parseToml, stringify as stringifyToml } from 'smol-toml';
import { parseProfileImport, saveProfileFiles, saveProfileJson } from './profile-json.js';

const exec = promisify(execFile);
const supported = ['codex', 'claude', 'gemini'];
const antigravityFiles = ['.gemini/antigravity-cli/antigravity-oauth-token', '.gemini/antigravity-cli/settings.json'];
const inheritedAuth = {
  codex: ['CODEX_HOME', 'CODEX_SQLITE_HOME', 'CODEX_EXEC_SERVER_URL', 'CODEX_ACCESS_TOKEN', 'CODEX_API_KEY', 'OPENAI_API_KEY', 'OPENAI_BASE_URL', 'OPENAI_IDENTITY_TOKEN_FILE', 'OPENAI_WORKLOAD_IDENTITY_CONTEXT', 'CODEX_CLOUD_TASKS_MODE'],
  claude: ['CLAUDE_CONFIG_DIR', 'CLAUDE_SECURESTORAGE_CONFIG_DIR', 'ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'CLAUDE_CODE_OAUTH_TOKEN', 'ANTHROPIC_PROFILE', 'ANTHROPIC_BASE_URL', 'ANTHROPIC_MODEL', 'ANTHROPIC_DEFAULT_HAIKU_MODEL', 'ANTHROPIC_DEFAULT_SONNET_MODEL', 'ANTHROPIC_DEFAULT_OPUS_MODEL', 'ANTHROPIC_DEFAULT_FABLE_MODEL', 'CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC', 'CLAUDE_CODE_USE_BEDROCK', 'CLAUDE_CODE_USE_VERTEX', 'CLAUDE_CODE_USE_FOUNDRY'],
  gemini: ['GEMINI_CLI_HOME', 'ANTIGRAVITY_GEMINI_DIR', 'ANTIGRAVITY_APP_DATA_DIR', 'ANTIGRAVITY_CONFIG_REL_DIR', 'ANTIGRAVITY_CREDENTIAL_SCOPE', 'AGY_ACCOUNT', 'AGY_ADC_AUTH', 'GEMINI_API_KEY', 'GOOGLE_API_KEY', 'GOOGLE_APPLICATION_CREDENTIALS', 'GOOGLE_GENAI_USE_VERTEXAI'],
};

export function createAccounts(store, directory, home = homedir(), apiFetch = fetch) {
  const statusCache = new Map(), statusVersions = new Map();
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
    if (origin?.rootAccountId && get(origin.rootAccountId)) rootAccountId = origin.rootAccountId;
    const team = origin?.teamId ? (store.get('teamFolders') || []).find(row => row.id === origin.teamId) : null;
    // Display live team names, not the historical name from clone creation.
    const removed = !team || Array.isArray(team.members) && !team.members.some(member => member.accountId === account.id);
    return { sourceAccountId: origin?.sourceAccountId || null, rootAccountId, cloneTeam: origin?.teamId ? { id: origin.teamId, name: team?.name || origin.teamName, removed } : null };
  }
  function recoverOrigins() {
    const origins = store.get('accountOrigins') || {}, before = JSON.stringify(origins);
    for (const team of store.get('teamFolders') || []) for (const member of team.members || []) {
      if (member.sourceAccountId && member.accountId !== member.sourceAccountId) {
        const previous = origins[member.accountId];
        origins[member.accountId] = { ...(previous?.sourceAccountId === member.sourceAccountId && previous?.teamId === team.id ? previous : {}), sourceAccountId: member.sourceAccountId, teamId: team.id, teamName: team.name };
      }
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
  function cloneDisplayName(account, origins, teams, profiles) {
    const origin = origins[account.id], team = origin?.teamId && teams.get(origin.teamId);
    if (account.system || account.archivedAt || origin?.customName || !team || team.legacy || team.profileLibrary || !team.agentsPath) return account.name;
    const member = team.members?.find(member => member.accountId === account.id && member.sourceAccountId === origin.sourceAccountId && member.sourceAccountId !== account.id);
    const source = member && profiles.get(member.sourceAccountId);
    if (!member || !source || source.provider !== account.provider || ![join(team.agentsPath, member.id), join(team.agentsPath, member.id, 'auth')].includes(account.profilePath)) return account.name;
    const name = typeof member.name === 'string' && member.name ? member.name : defaultAgentName(source);
    // Old versions stored only the generated account label, not its provenance;
    // startup also refreshed origin.teamName and lost the original prefix.
    // A legacy fallback requires the exact generated folder slug AND full
    // member-name suffix, never a raw prefix search across account names.
    const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'agent';
    const suffix = ' · ' + name;
    const legacyGenerated = account.name === (origin.teamName + suffix).slice(0, 80) ||
      (typeof member.name === 'string' && /^\d+-/.test(member.id) && member.id.replace(/^\d+-/, '') === slug &&
        account.name.length > suffix.length && account.name.endsWith(suffix));
    const generated = origin.generatedName !== undefined ? account.name === origin.generatedName : legacyGenerated;
    return generated ? (team.name + suffix).slice(0, 80) : account.name;
  }
  function list(includeArchived = false) {
    const connections = store.get('accountConnections') || {}, resources = store.get('accountResources') || {};
    const profiles = [
      ...supported.map(provider => ({ id: `mac-${provider}`, name: process.platform === 'darwin' ? 'Mặc định trên Mac' : 'Mặc định trên máy chủ', provider, system: true })),
      ...store.db.prepare('SELECT * FROM accounts ORDER BY createdAt').all().map(row => ({ ...row, system: false })),
    ];
    const origins = store.get('accountOrigins') || {}, teams = new Map((store.get('teamFolders') || []).map(team => [team.id, team]));
    const byId = new Map(profiles.map(account => [account.id, account]));
    return profiles.filter(account => includeArchived || !account.archivedAt).map(account => ({ ...account, name: cloneDisplayName(account, origins, teams, byId), authMode: 'cli', connectionMode: 'cli', ...(connections[account.id] || {}), resources: resources[account.id] }));
  }
  function get(id) { return list(true).find(account => account.id === id); }
  function family(account) {
    const origins = store.get('accountOrigins') || {};
    const profiles = list(true);
    const known = new Set(profiles.map(profile => profile.id));
    const ids = accountFamilyIds(profiles.map(profile => ({ id: profile.id, sourceAccountId: known.has(origins[profile.id]?.sourceAccountId) ? origins[profile.id].sourceAccountId : origins[profile.id]?.rootAccountId })), account.id);
    return profiles.filter(profile => ids.has(profile.id));
  }
  function teamClones(teamId) {
    const origins = store.get('accountOrigins') || {};
    return list(true).filter(account => origins[account.id]?.teamId === teamId);
  }
  function archiveTeamClones(teamId, isBusy = () => false) {
    const completed = { ...(store.get('completedAccountRemovals') || {}) };
    for (const account of teamClones(teamId)) {
      if (account.archivedAt || isBusy(account)) continue;
      const archived = archive(account);
      completed[account.id] = archived.archivedAt;
    }
    store.set('completedAccountRemovals', completed);
  }
  function archiveRemovedTeamClones(isBusy = () => false) {
    const activeTeams = new Set((store.get('teamFolders') || []).map(team => team.id));
    const origins = store.get('accountOrigins') || {};
    for (const teamId of new Set(Object.values(origins).map(origin => origin.teamId).filter(Boolean))) if (!activeTeams.has(teamId)) archiveTeamClones(teamId, isBusy);
  }
  // Legacy Antigravity copies resolve to their original during team operations.
  // Retire only proven, excluded copies; their original profile stays registered.
  function archiveDetachedAntigravityClones(isBusy = () => false) {
    const teams = store.get('teamFolders') || [], origins = store.get('accountOrigins') || {};
    const completed = { ...(store.get('completedAccountRemovals') || {}) }, removed = [];
    for (const account of list().filter(row => !row.system && row.provider === 'gemini')) {
      const origin = origins[account.id], team = teams.find(row => row.id === origin?.teamId);
      const source = origin?.sourceAccountId && get(origin.sourceAccountId);
      if (!source || source.archivedAt || !Array.isArray(team?.members) || team.legacy || team.profileLibrary) continue;
      if (teams.some(row => row.members?.some(member => member.accountId === account.id || member.sourceAccountId === account.id) || row.additionalAccountIds?.includes(account.id))) continue;
      const excluded = store.get('teamExcludedAgents:' + team.agentsPath) || [];
      const memberPath = dirname(configPath(account));
      if (!memberPath.startsWith(team.agentsPath + '/') || dirname(memberPath) !== team.agentsPath ||
        !excluded.some(row => row.path === memberPath && [origin.sourceAccountId, account.id].includes(row.accountId))) continue;
      try { if (isBusy(account)) continue; } catch { continue; } // Unknown runtime ownership: leave it alone.
      completed[account.id] = archive(account).archivedAt; removed.push(account);
    }
    if (removed.length) store.set('completedAccountRemovals', completed);
    return removed;
  }
  function archive(account) {
    if (account.system) return account;
    const path = configPath(account);
    if (!store.get('ownedProfiles')?.[account.id] && lstatSync(path, { throwIfNoEntry: false })?.isDirectory()) recordOwnedProfile(account, path);
    if (account.archivedAt) return account;
    store.db.prepare('UPDATE accounts SET archivedAt=?, profilePath=NULL WHERE id=?').run(new Date().toISOString(), account.id);
    return get(account.id);
  }
  function configPath(account) {
    // Keep provider socket paths below macOS Unix-domain socket length limits.
    if (!account.system) return account.profilePath || join(directory, 'accounts', account.id.slice(-16), account.provider);
    return ({ codex: process.env.CODEX_HOME || join(home, '.codex'), claude: process.env.CLAUDE_CONFIG_DIR || join(home, '.claude'), gemini: home })[account.provider];
  }
  let lookupMember = () => null;
  function setMemberLookup(lookup) { lookupMember = lookup; }
  function prepareResources(account, resources = account.resources, member = lookupMember(account), saveRole = false, { previousRole } = {}) {
    if (account.system || account.archivedAt) return { args: [], instructions: '' };
    const path = configPath(account), field = sharedProviderFields[account.provider];
    if (!lstatSync(path, { throwIfNoEntry: false })?.isDirectory() || realpathSync(path) !== (account.profilePath || join(realpathSync(directory), 'accounts', account.id.slice(-16), account.provider))) throw new Error('Folder hồ sơ riêng không hợp lệ.');
    if (account.provider === 'gemini') antigravityDirectory(path);
    const skillsPaths = [...new Set([...(member?.skillsPaths || []), ...(resources?.skillsPaths || [])])];
    let role = member?.instructions;
    const localRole = join(realpathSync(path), 'agent.md');
    const clone = store.get('accountOrigins')?.[account.id]?.teamId;
    const imported = resources?.skillsPaths?.find(file => /\.md$/i.test(file) && lstatSync(file, { throwIfNoEntry: false })?.isFile());
    if (imported && imported !== localRole) {
      if (statSync(imported).size > 64 * 1024) throw new Error('agent.md phải nhỏ hơn hoặc bằng 64 KiB UTF-8.');
      role = decodeAgentMarkdown(readFileSync(imported));
      resources.skillsPaths = resources.skillsPaths.map(file => file === imported ? localRole : file);
      saveRole = true;
    }
    if ((clone && role) || imported) {
      const info = lstatSync(localRole, { throwIfNoEntry: false });
      if (info && (!info.isFile() || info.size > 64 * 1024)) throw new Error('agent.md riêng không hợp lệ.');
      if (!info || saveRole) {
        const temporary = localRole + '.' + randomUUID();
        try {
          writeFileSync(temporary, role, { flag: 'wx', mode: 0o600 });
          renameSync(temporary, localRole);
        } finally { rmSync(temporary, { force: true }); }
      } else role = readFileSync(localRole, 'utf8');
    }
    const source = member?.[field] || resources?.[field];
    const options = { skillsPaths: skillsPaths.filter(file => file !== imported), role };
    const roleOnly = saveRole && typeof previousRole === 'string' && (!imported || imported === localRole);
    const quick = roleOnly ? updateResourceGuideRole(account.provider, path, previousRole, role) : null;
    const settings = quick || prepareSharedProvider(account.provider, source, path, options);
    // Keep CLI sessions bound to their private home. Only mirror into a registered member directory.
    const team = member && (store.get('teamFolders') || []).find(row => row.members?.some(item => item.accountId === account.id && item.id === member.id));
    if (team && member.path === join(team.agentsPath, member.id) && dirname(member.path) === team.agentsPath &&
        realpathSync(member.path) === member.path && (path === member.path || path === join(member.path, 'auth') || account.provider === 'gemini')) {
      // Same profile/member directory already has the role update. Preserve
      // its resource ledger instead of walking the same files a second time.
      if (!(quick && path === member.path) && !(roleOnly && updateResourceGuideRole(account.provider, member.path, previousRole, role))) {
        copyResources(account.provider, member.path, source, { ...options, memberRoot: true, args: settings.args });
      }
    }
    return settings;
  }
  function refreshResources() {
    for (const account of list()) {
      if (account.system) continue;
      try { prepareResources(account); }
      catch { console.warn('Không đồng bộ được tài nguyên:', account.id); }
    }
  }
  function recordOwnedProfile(account, path) {
    const { dev, ino } = statSync(path);
    store.set('ownedProfiles', { ...(store.get('ownedProfiles') || {}), [account.id]: { path, canonical: realpathSync(path), dev, ino } });
  }
  function removeOwnedProfiles(profiles) {
    const owned = store.get('ownedProfiles') || {};
    for (const account of profiles) {
      const saved = owned[account.id], path = account.archivedAt && saved ? saved.path : configPath(account);
      if (account.system || !saved || saved.path !== path) continue;
      const info = lstatSync(path, { throwIfNoEntry: false });
      if (!info?.isDirectory() || realpathSync(path) !== saved.canonical || info.dev !== saved.dev || info.ino !== saved.ino) continue;
      const origin = store.get('accountOrigins')?.[account.id];
      const managed = join(directory, 'accounts', account.id.slice(-16), account.provider);
      const target = path === managed || origin?.teamId && basename(path) === 'auth' && basename(dirname(dirname(path))) === 'agents' ? dirname(path) : path;
      if (list().some(row => { const root = row.system && row.provider === 'gemini' ? join(configPath(row), '.gemini') : configPath(row); return root === target || root.startsWith(target + '/') || row.system && target.startsWith(root + '/'); })) continue;
      rmSync(target, { recursive: true, force: true });
      delete owned[account.id];
    }
    store.set('ownedProfiles', owned);
  }
  function forgetProfiles(profiles) {
    profiles = profiles.filter(account => !account.system);
    const ids = new Set(profiles.map(account => account.id)), origins = { ...(store.get('accountOrigins') || {}) };
    for (const account of list(true)) {
      if (ids.has(account.id) || !origins[account.id]) continue;
      const root = lineage(account).rootAccountId;
      if (root !== account.id && !ids.has(root)) origins[account.id] = { ...origins[account.id], rootAccountId: root };
    }
    for (const key of ['accountOrigins', 'accountConnections', 'accountResources', 'ownedProfiles', 'completedAccountRemovals']) {
      const saved = key === 'accountOrigins' ? origins : { ...(store.get(key) || {}) };
      for (const id of ids) delete saved[id];
      store.set(key, saved);
    }
    store.set('pendingAccountRemovals', (store.get('pendingAccountRemovals') || []).filter(id => !ids.has(id)));
    for (const account of profiles) {
      store.db.prepare('DELETE FROM accounts WHERE id=?').run(account.id);
      const keys = [`usageSince:${account.id}`, `usage:account:${account.id}`];
      if (!list().some(other => configPath(other) === configPath(account))) keys.push(`accountModel:${account.provider}:${configPath(account)}`);
      for (const key of keys) store.db.prepare('DELETE FROM settings WHERE key=?').run(key);
      statusCache.delete(account.id); statusVersions.delete(account.id); pendingChecks.delete(account.id);
    }
  }
  function removeProfiles(profiles) {
    const owned = store.get('ownedProfiles') || {};
    profiles = profiles.filter(account => !account.system).map(account => ({ ...account, profilePath: account.profilePath || owned[account.id]?.path || configPath(account) }));
    if (!profiles.length) return;
    removeOwnedProfiles(profiles);
    store.db.exec('BEGIN IMMEDIATE');
    try { forgetProfiles(profiles); store.db.exec('COMMIT'); }
    catch (error) { store.db.exec('ROLLBACK'); throw error; }
  }
  function saveResources(account, resources, progress = () => {}) {
    progress('prepare-resources');
    prepareResources(account, resources);
    progress('apply-config');
    store.set('accountResources', { ...(store.get('accountResources') || {}), [account.id]: resources });
  }
  function configureResources(account, input, progress = () => {}) {
    if (account.system || account.archivedAt) throw new Error('Chọn hồ sơ riêng đang hoạt động để thêm tài nguyên.');
    saveResources(account, accountResources(input), progress);
    return get(account.id);
  }
  function create({ name, provider, path: chosenPath, authMode = 'cli', connectionMode = 'cli', apiKey, model = '', profileJson, configToml, modelCatalogPath, installProfile = false, resources }, isBusy = () => false, progress = () => {}) {
    if (resources !== undefined) resources = accountResources(resources);
    if (installProfile && (authMode !== 'cli' || connectionMode !== 'cli' || profileJson !== undefined || configToml !== undefined || modelCatalogPath !== undefined)) throw new Error('Cài bằng lệnh chỉ dùng cho hồ sơ CLI.');
    const imported = profileJson === undefined && configToml === undefined && modelCatalogPath === undefined ? null : parseProfileImport(provider, { profileJson, configToml, modelCatalogPath });
    if (imported && (authMode !== 'cli' || connectionMode !== 'cli')) throw new Error('Nhập JSON chỉ dùng cho hồ sơ CLI riêng.');
    validateConnection({ authMode, connectionMode, apiKey, model }, true);
    if (!supported.includes(provider)) throw new Error('Chỉ hỗ trợ tài khoản Codex, Claude và Antigravity.');
    if (typeof name !== 'string' || !name.trim() || name.trim().length > 80) throw new Error('Tên tài khoản cần từ 1 đến 80 ký tự.');
    const account = { id: `account-${randomUUID()}`, name: name.trim(), provider, createdAt: new Date().toISOString(), system: false, authMode, connectionMode, model };
    if (chosenPath !== undefined) {
      if (typeof chosenPath !== 'string' || !isAbsolute(chosenPath) || chosenPath.includes('\0')) throw new Error('Chọn đường dẫn tuyệt đối cho hồ sơ riêng.');
      const parent = realpathSync(dirname(chosenPath));
      const path = join(parent, basename(chosenPath));
      if (existsSync(path) && (lstatSync(path).isSymbolicLink() || !statSync(path).isDirectory())) throw new Error('Folder hồ sơ phải là thư mục thật, không phải symlink.');
      if (installProfile || (!imported && authMode === 'cli' && connectionMode === 'cli')) {
        const existing = list().find(row => {
          const root = configPath(row);
          return (existsSync(root) ? realpathSync(root) : root) === path;
        });
        if (existing) {
          if (existing.system) throw new Error('Chọn folder hồ sơ riêng, không dùng folder mặc định trên máy chủ.');
          if (existing.provider !== provider) throw new Error('Folder này thuộc ' + providers[existing.provider].name + '. Chọn đúng loại agent hoặc folder khác.');
          if (isBusy(existing) && (resources || existing.authMode !== 'cli' || existing.connectionMode !== 'cli')) {
            const error = new Error('Dừng phiên đang dùng hồ sơ trước khi đổi cấu hình.'); error.status = 409; throw error;
          }
          progress('prepare-profile');
          if (resources) saveResources({ ...existing, connectionMode }, resources, progress);
          else progress('apply-config');
          if (existing.authMode !== 'cli' || existing.connectionMode !== 'cli') {
            if (provider === 'gemini' && existing.authMode === 'api-key') configureAntigravityKey(path, false);
            store.db.exec('BEGIN IMMEDIATE');
            try {
              store.set('accountConnections', { ...(store.get('accountConnections') || {}), [existing.id]: { authMode: 'cli', connectionMode: 'cli', model: '' } });
              store.db.exec('COMMIT');
            } catch (error) { store.db.exec('ROLLBACK'); throw error; }
            statusCache.delete(existing.id);
          }
          if (existing.name !== account.name) {
            store.db.prepare('UPDATE accounts SET name=? WHERE id=?').run(account.name, existing.id);
            const origin = (store.get('accountOrigins') || {})[existing.id];
            if (origin?.teamId) setOrigin(existing, { ...origin, customName: true });
          }
          return get(existing.id);
        }
      }
      const protectedPaths = [join(home, '.codex'), join(home, '.claude'), join(home, '.gemini'), ...list().filter(row => row.provider !== 'gemini' || !row.system).map(configPath)].map(path => existsSync(path) ? realpathSync(path) : path);
      if (path === realpathSync(home) || protectedPaths.some(root => path === root || path.startsWith(root + '/'))) throw new Error('Chọn folder riêng bên ngoài hồ sơ mặc định và các tài khoản đã có.');
      account.profilePath = path;
    }
    if (store.db.prepare('SELECT COUNT(*) AS count FROM accounts WHERE archivedAt IS NULL').get().count >= 32) throw new Error('Tối đa 32 tài khoản thêm mới.');
    const path = configPath(account);
    const created = !existsSync(path);
    progress('prepare-profile');
    mkdirSync(path, { recursive: true, mode: 0o700 });
    chmodSync(path, 0o700);
    if (provider === 'codex' && !existsSync(join(path, 'config.toml'))) writeFileSync(join(path, 'config.toml'), 'cli_auth_credentials_store = "file"\n', { mode: 0o600 });
    if (provider === 'gemini') antigravityDirectory(path);
    if (imported) saveProfileFiles(path, imported);
    progress('prepare-resources');
    prepareResources(account, resources, null);
    progress('apply-config');
    store.db.prepare('INSERT INTO accounts (id,name,provider,createdAt,profilePath) VALUES (?,?,?,?,?)').run(account.id, account.name, provider, account.createdAt, account.profilePath || null);
    if (authMode === 'api-key') saveKey(account, apiKey);
    store.set('accountConnections', { ...(store.get('accountConnections') || {}), [account.id]: { authMode, connectionMode, model } });
    if (resources) store.set('accountResources', { ...(store.get('accountResources') || {}), [account.id]: resources });
    if (created) recordOwnedProfile(account, path);
    return { ...account, resources };
  }
  function cliCommand(account) {
    const seen = new Set(); let current = account;
    while (current && !current.system && !seen.has(current.id)) {
      seen.add(current.id);
      const candidate = join(configPath(current), '.harbor-installer-home', '.local', 'bin', providers[account.provider].command);
      try { if (statSync(candidate).isFile()) return candidate; } catch {}
      current = get(lineage(current).sourceAccountId);
    }
    return executable(providers[account.provider].command) || (account.provider === 'gemini' ? executable(join(home, '.local', 'bin', 'agy')) : null);
  }
  function credentialVersion(account) {
    const files = account.provider === 'claude' ? ['settings.json', '.credentials.json', '.claude.json'] : account.provider === 'codex' ? ['auth.json', 'config.toml'] : antigravityFiles;
    return [...files, apiKeyName].map(file => {
      try { const info = statSync(join(configPath(account), file)); return [info.mtimeMs, info.ctimeMs, info.size].join(':'); } catch { return '-'; }
    }).join('|');
  }
  function environment(account) {
    if (account.system) return { unset: [], values: {} };
    const path = configPath(account);
    if (account.provider === 'gemini' && !account.archivedAt) {
      antigravityDirectory(path);
      const token = lstatSync(join(path, antigravityFiles[0]), { throwIfNoEntry: false });
      if (token && !token.isFile()) throw new Error('Token Antigravity phải là file thường bên trong hồ sơ riêng.');
      if (account.authMode === 'api-key' && account.connectionMode === 'cli') configureAntigravityKey(path, true);
    }
    const values = ({
      codex: { CODEX_HOME: path, CODEX_SQLITE_HOME: path },
      claude: { CLAUDE_CONFIG_DIR: path, CLAUDE_SECURESTORAGE_CONFIG_DIR: path },
      // Antigravity reads ~/.gemini and defaults to the OS-wide keyring.
      gemini: { HOME: path, USERPROFILE: path, AGY_CLI_FORCE_FILE_TOKEN_STORAGE: '1', AGY_ENABLE_SHARED_SERVER: 'false' },
    })[account.provider];
    const command = cliCommand(account);
    if (command?.includes('/.harbor-installer-home/')) values.PATH = dirname(command) + ':' + (process.env.PATH || '');
    if (account.authMode === 'api-key') Object.assign(values, { HARBOR_API_KEY_FILE: join(path, apiKeyName), HARBOR_API_PROVIDER: account.provider });
    return { unset: [...inheritedAuth[account.provider], 'HARBOR_API_KEY_FILE', 'HARBOR_API_PROVIDER'], values };
  }
  function registerProfile({ name, provider, path }) {
    if (!supported.includes(provider)) throw new Error('Loại agent không hợp lệ.');
    path = realpathSync(path);
    if (!statSync(path).isDirectory()) throw new Error('Chọn folder hồ sơ trên Mac.');
    const existing = list().find(account => {
      if (account.provider !== provider) return false;
      try { return realpathSync(configPath(account)) === path; } catch { return false; }
    });
    if (existing) return existing;
    if (list().filter(account => !account.system).length >= 32) throw new Error('Tối đa 32 hồ sơ riêng đang hoạt động.');
    const account = { id: `account-${randomUUID()}`, name: name.slice(0, 80), provider, profilePath: path, createdAt: new Date().toISOString(), system: false };
    store.db.prepare('INSERT INTO accounts (id,name,provider,createdAt,profilePath) VALUES (?,?,?,?,?)').run(account.id, account.name, provider, account.createdAt, path);
    return account;
  }
  function modelAccount(account) {
    account = get(account.id);
    if (!account || account.archivedAt) throw Object.assign(new Error('Không tìm thấy tài khoản đang hoạt động.'), { status: 409 });
    if (account.provider !== 'gemini') return account;
    const source = get(lineage(account).rootAccountId);
    if (!source || source.archivedAt) throw Object.assign(new Error('Không tìm thấy hồ sơ gốc đang hoạt động.'), { status: 409 });
    return source;
  }
  function modelKey(account) { return 'accountModel:' + account.provider + ':' + realpathSync(configPath(account)); }
  function modelSelection(account) {
    account = modelAccount(account);
    let model = 'default', effort = null, content = '';
    if (account.connectionMode === 'api') model = account.model;
    else if (account.provider === 'codex') {
      const profile = codexProfile(configPath(account));
      ({ model, effort } = codexSelection(profile)); content = profile.content;
    } else {
      const saved = store.get(modelKey(account));
      if (saved) ({ model, effort } = saved);
      else if (account.provider === 'claude') {
        const file = join(configPath(account), 'settings.json');
        if (existsSync(file)) {
          if (statSync(file).size > 1024 * 1024) throw new Error('File cấu hình quá lớn.');
          content = readFileSync(file, 'utf8'); const settings = JSON.parse(content);
          model = settings.model || 'default'; effort = settings.effortLevel || null;
        }
      }
    }
    const revision = createHash('sha256').update(configPath(account)).update(JSON.stringify({ model, effort, content })).digest('hex');
    return { model, effort, revision };
  }
  function setModelSelection(account, input, revision) {
    account = modelAccount(account);
    if (modelSelection(account).revision !== revision) throw Object.assign(new Error('Model/effort đã thay đổi. Mở lại phần cấu hình để tải lựa chọn mới.'), { status: 409 });
    if (account.connectionMode === 'api') configureConnection(account, { model: input.model });
    else if (account.provider === 'codex') {
      const profile = codexProfile(configPath(account));
      if (input.model === 'default') delete profile.config.model; else profile.config.model = input.model;
      if (!input.effort) delete profile.config.model_reasoning_effort; else profile.config.model_reasoning_effort = input.effort;
      saveProfileFiles(configPath(account), [{ name: 'config.toml', content: stringifyToml(profile.config) }]);
    } else store.set(modelKey(account), { model: input.model, effort: input.effort });
    return modelSelection(get(account.id));
  }
  function args(account, action = 'agent') {
    const prefix = account.provider === 'codex' && !account.system ? ['-c', 'cli_auth_credentials_store="file"'] : [];
    if (action === 'agent') {
      if (account.provider === 'codex' || account.connectionMode === 'api') return prefix;
      const selection = modelSelection(account);
      return [...prefix, ...(selection.model !== 'default' ? ['--model', selection.model] : []), ...(selection.effort ? ['--effort', selection.effort] : [])];
    }
    if (account.provider === 'codex') return [...prefix, ...(action === 'login' ? ['login', '--device-auth'] : action === 'check' ? ['login', 'status'] : ['logout'])];
    if (account.provider === 'claude') return ['auth', ...(action === 'login' ? ['login', '--claudeai'] : action === 'check' ? ['status', '--json'] : ['logout'])];
    return action === 'login' ? ['login', '--no-browser'] : action === 'check' ? ['login', '--status'] : ['logout'];
  }
  function loginCommand(account, platform = process.platform === 'win32' ? 'windows' : process.platform === 'darwin' ? 'macos' : 'linux') {
    if (!['macos', 'linux', 'windows'].includes(platform)) throw new Error('Hệ điều hành không hợp lệ.');
    if (account.system) throw new Error('Tạo hồ sơ riêng để lấy lệnh đăng nhập độc lập.');
    if (account.authMode === 'api-key') throw new Error('Hồ sơ dùng API Key; cập nhật key trong cấu hình kết nối.');
    const quote = value => "'" + String(value).replace(/'/g, "'\"'\"'") + "'";
    const scope = environment(account);
    const binary = platform === (process.platform === 'win32' ? 'windows' : process.platform === 'darwin' ? 'macos' : 'linux') ? cliCommand(account) : null;
    if (platform === 'windows') {
      const psQuote = value => "'" + String(value).replace(/'/g, "''") + "'";
      const keys = [...new Set([...scope.unset, ...Object.keys(scope.values)])];
      const save = keys.map(key => `  $saved[${psQuote(key)}] = [Environment]::GetEnvironmentVariable(${psQuote(key)}, 'Process')`);
      const clear = scope.unset.map(key => `    [Environment]::SetEnvironmentVariable(${psQuote(key)}, $null, 'Process')`);
      const set = Object.entries(scope.values).map(([key, value]) => `    [Environment]::SetEnvironmentVariable(${psQuote(key)}, ${psQuote(value)}, 'Process')`);
      const command = [binary || providers[account.provider].command, ...args(account, 'login')].map(psQuote).join(' ');
      return ['& {', '  $saved = @{}', ...save, '  try {', `    New-Item -ItemType Directory -Force -Path ${psQuote(configPath(account))} -ErrorAction Stop | Out-Null`, ...clear, ...set, `    & ${command}`, '  } finally {', "    foreach ($key in $saved.Keys) { [Environment]::SetEnvironmentVariable($key, $saved[$key], 'Process') }", '  }', '}'].join('\n');
    }
    const command = ['/usr/bin/env', ...scope.unset.flatMap(key => ['-u', key]), ...Object.entries(scope.values).map(([key, value]) => `${key}=${value}`), binary || providers[account.provider].command, ...args(account, 'login')].map(quote).join(' ');
    return `(\n  umask 077\n  mkdir -p -- ${quote(configPath(account))}\n  ${command}\n)`;
  }
  function copyProfile(source, name, path) {
    const account = create({ name, provider: source.provider, path, resources: source.resources });
    const files = source.provider === 'codex' ? ['auth.json', 'config.toml'] : source.provider === 'claude' ? ['.credentials.json', 'settings.json'] : antigravityFiles;
    for (const file of files) {
      const from = join(configPath(source), file), to = join(configPath(account), file);
      if (!existsSync(from)) continue;
      const info = source.provider === 'gemini' ? lstatSync(from) : statSync(from);
      if (!info.isFile() || info.size > 1024 * 1024) throw new Error('File cấu hình tài khoản không hợp lệ.');
      mkdirSync(dirname(to), { recursive: true, mode: 0o700 });
      copyFileSync(from, to); chmodSync(to, 0o600);
    }
    if (source.provider === 'codex') localizeCodexCatalog(configPath(account), configPath(source));
    if (source.authMode === 'api-key') {
      copyFileSync(join(configPath(source), apiKeyName), join(configPath(account), apiKeyName)); chmodSync(join(configPath(account), apiKeyName), 0o600);
      store.set('accountConnections', { ...(store.get('accountConnections') || {}), [account.id]: { authMode: source.authMode, connectionMode: source.connectionMode, model: source.model || '' } });
      Object.assign(account, { authMode: source.authMode, connectionMode: source.connectionMode, model: source.model || '' });
    }
    setOrigin(account, { sourceAccountId: source.id });
    if (source.provider === 'claude' && source.connectionMode !== 'api') {
      const selection = modelSelection(source);
      store.set(modelKey(account), { model: selection.model, effort: selection.effort });
    }
    return account;
  }
  async function run(account, action) {
    const command = cliCommand(account);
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
  function antigravityDirectory(home) {
    let directory = home;
    for (const name of ['.gemini', 'antigravity-cli']) {
      directory = join(directory, name);
      const info = lstatSync(directory, { throwIfNoEntry: false });
      if (info && !info.isDirectory()) throw new Error('Cấu hình Antigravity cần thư mục thật bên trong hồ sơ riêng.');
      mkdirSync(directory, { recursive: true, mode: 0o700 });
    }
    return directory;
  }
  function configureAntigravityKey(home, enabled) {
    const directory = antigravityDirectory(home), file = join(directory, 'settings.json');
    const info = lstatSync(file, { throwIfNoEntry: false });
    if (info && (!info.isFile() || info.size > 1024 * 1024)) throw new Error('settings.json của Antigravity phải là file thường dưới 1 MiB.');
    const settings = info ? JSON.parse(readFileSync(file, 'utf8')) : {};
    if (enabled === (settings.modelProvider === 'gemini')) return;
    if (enabled) settings.modelProvider = 'gemini';
    else delete settings.modelProvider;
    saveProfileFiles(directory, [{ name: 'settings.json', content: JSON.stringify(settings, null, 2) + '\n' }]);
  }
  function saveKey(account, key) {
    const path = configPath(account), file = join(path, apiKeyName);
    writeFileSync(file + '.tmp', JSON.stringify({ provider: account.provider, apiKey: key }), { mode: 0o600 }); renameSync(file + '.tmp', file); chmodSync(file, 0o600);
    if (account.provider === 'codex') { writeFileSync(join(path, 'auth.json.tmp'), JSON.stringify({ auth_mode: 'apikey', OPENAI_API_KEY: key }), { mode: 0o600 }); renameSync(join(path, 'auth.json.tmp'), join(path, 'auth.json')); }
    if (account.provider === 'gemini' && account.connectionMode === 'cli') configureAntigravityKey(path, true);
    statusCache.delete(account.id);
  }
  function configureProfileJson(account, input) {
    if (account.system || account.archivedAt || account.authMode !== 'cli' || account.connectionMode !== 'cli') throw new Error('Chỉ nhập JSON vào hồ sơ CLI riêng đang hoạt động.');
    const toml = join(configPath(account), 'config.toml');
    const files = parseProfileImport(account.provider, input, account.provider === 'codex' && existsSync(toml) ? readFileSync(toml, 'utf8') : '');
    saveProfileFiles(configPath(account), files);
    statusCache.delete(account.id);
    return get(account.id);
  }
  function configureConnection(account, input) {
    if (account.system || account.authMode !== 'api-key') throw new Error('Chỉ cập nhật key của hồ sơ API riêng. Thêm hồ sơ mới để đổi chế độ kết nối.');
    const value = { authMode: account.authMode, connectionMode: account.connectionMode, model: input.model ?? account.model, apiKey: input.apiKey };
    validateConnection(value);
    if (input.modelCatalogPath) {
      if (account.provider !== 'codex' || account.connectionMode !== 'cli') throw new Error('Danh sách model chỉ hỗ trợ Codex CLI.');
      const toml = join(configPath(account), 'config.toml');
      const files = parseProfileImport('codex', { modelCatalogPath: input.modelCatalogPath }, existsSync(toml) ? readFileSync(toml, 'utf8') : '');
      saveProfileFiles(configPath(account), files);
    }
    if (input.apiKey !== undefined) saveKey(account, input.apiKey);
    store.set('accountConnections', { ...(store.get('accountConnections') || {}), [account.id]: { authMode: value.authMode, connectionMode: value.connectionMode, model: value.model } });
    statusCache.delete(account.id); return get(account.id);
  }
  async function check(account, verify = true) {
    statusVersions.set(account.id, credentialVersion(account));
    let gatewayWithoutToken = false;
    if (account.authMode === 'api-key') {
      let result;
      try {
        const key = readApiCredential(join(configPath(account), apiKeyName), account.provider);
        if (verify) await verifyApiKey(account.provider, key, apiFetch);
        result = { status: 'logged-in', email: null, loginMethod: 'API Key', keyVerified: verify, checkedAt: new Date().toISOString() };
      } catch { result = { status: existsSync(join(configPath(account), apiKeyName)) ? 'unknown' : 'logged-out', email: null, loginMethod: 'API Key', keyVerified: false, checkedAt: new Date().toISOString() }; }
      statusCache.set(account.id, result); return result;
    }

    if (account.provider === 'codex' && !account.system) {
      let config;
      try { config = parseToml(readFileSync(join(configPath(account), 'config.toml'), 'utf8')); } catch {}
      const provider = config?.model_providers?.[config.model_provider];
      if (typeof provider?.experimental_bearer_token === 'string' && provider.experimental_bearer_token.trim()) {
        const result = { status: 'logged-in', email: null, loginMethod: 'TOML API · chưa xác minh', keyVerified: false, checkedAt: new Date().toISOString() };
        statusCache.set(account.id, result); return result;
      }
    }
    if (account.provider === 'claude' && !account.system) {
      let env;
      try { env = JSON.parse(readFileSync(join(configPath(account), 'settings.json'), 'utf8')).env; } catch {}
      gatewayWithoutToken = Boolean(env?.ANTHROPIC_BASE_URL && !env.ANTHROPIC_AUTH_TOKEN && !env.ANTHROPIC_API_KEY);
      if (env?.ANTHROPIC_AUTH_TOKEN || env?.ANTHROPIC_API_KEY) {
        const result = { status: 'logged-in', email: null, loginMethod: 'JSON API · chưa xác minh', needsApiSetup: false, keyVerified: false, checkedAt: new Date().toISOString() };
        statusCache.set(account.id, result); return result;
      }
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
      } else if (!account.archivedAt) {
        const result = await run(account, 'check');
        loggedIn = result.ok;
        if (loggedIn) {
          email = safeEmail(result.output.match(/[^\s<>()@]+@[^\s<>()@]+/)?.[0]);
          loginMethod = 'Antigravity CLI';
        }
      }
      if (loggedIn) status = 'logged-in';
    } catch { status = 'unknown'; }
    const needsApiSetup = gatewayWithoutToken && status === 'logged-out';
    if (needsApiSetup) loginMethod = 'Thiếu token API trong hồ sơ riêng · cần cài lại CLI';
    const result = { status, email, loginMethod, needsApiSetup, checkedAt: new Date().toISOString() };
    statusCache.set(account.id, result);
    return result;
  }
  async function ensureStatus(account) {
    const cached = statusCache.get(account.id);
    if (cached && statusVersions.get(account.id) === credentialVersion(account) && (account.authMode === 'api-key' && existsSync(join(configPath(account), apiKeyName)) || Date.now() - Date.parse(cached.checkedAt) < 60_000)) return cached;
    if (!pendingChecks.has(account.id)) pendingChecks.set(account.id, check(account, false).finally(() => pendingChecks.delete(account.id)));
    return pendingChecks.get(account.id);
  }
  function snapshot(account) { let selection = null; try { selection = modelSelection(account); } catch {} return { modelSelection: selection, ...account, ...lineage(account), path: configPath(account), apiKeyConfigured: account.authMode === 'api-key' && existsSync(join(configPath(account), apiKeyName)), installed: account.connectionMode === 'api' || Boolean(cliCommand(account)), ...(statusCache.get(account.id) || { status: 'unchecked', checkedAt: null }) }; }
  async function logout(account) {
    if (account.authMode === 'api-key') { rmSync(join(configPath(account), apiKeyName), { force: true }); if (account.provider === 'codex') rmSync(join(configPath(account), 'auth.json'), { force: true }); statusCache.delete(account.id); return check(account, false); }
    if (account.provider === 'codex' && !account.system) {
      let config;
      try { config = parseToml(readFileSync(join(configPath(account), 'config.toml'), 'utf8')); } catch {}
      if (config?.model_providers && Object.values(config.model_providers).some(provider => provider.experimental_bearer_token)) {
        for (const provider of Object.values(config.model_providers)) delete provider.experimental_bearer_token;
        saveProfileFiles(configPath(account), [{ name: 'config.toml', content: stringifyToml(config) }]);
      }
    }
    if (account.provider === 'claude' && !account.system) {
      let settings;
      try { settings = JSON.parse(readFileSync(join(configPath(account), 'settings.json'), 'utf8')); } catch {}
      if (settings?.env?.ANTHROPIC_AUTH_TOKEN || settings?.env?.ANTHROPIC_API_KEY) {
        delete settings.env.ANTHROPIC_AUTH_TOKEN; delete settings.env.ANTHROPIC_API_KEY;
        saveProfileJson(configPath(account), account.provider, settings);
      }
    }
    await run(account, 'logout');
    return check(account);
  }
  recoverOrigins();
  return { setMemberLookup, refreshResources, removeOwnedProfiles, removeProfiles, forgetProfiles, list, get, family, teamClones, archive, archiveTeamClones, archiveRemovedTeamClones, archiveDetachedAntigravityClones, create, registerProfile, environment, cliCommand, args, configPath, copyProfile, setOrigin, loginCommand, modelAccount, modelSelection, setModelSelection, configureConnection, configureProfileJson, configureResources, prepareResources, check, ensureStatus, snapshot, logout };
}
