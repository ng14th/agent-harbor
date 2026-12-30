import { agentTimeoutSeconds } from '../../../common/team-member-settings.js';
import { decodeAgentMarkdown } from '../../../common/agent-markdown.js';
import { attachmentCount } from '../../../common/attachment-limits.js';
import { execFileSync } from 'node:child_process';
import { gzipSync, gunzipSync } from 'node:zlib';
import { mkdirSync, readdirSync, readFileSync, statSync, realpathSync, writeFileSync, renameSync, linkSync, rmSync, chmodSync, existsSync } from 'node:fs';
import { basename, join, isAbsolute, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID, createHash } from 'node:crypto';
import { providers } from '../terminals/terminals.js';
import { createModelCatalog, efforts } from '../accounts/codex-models.js';
import { originalTeamAccount, antigravityProfileKey } from './antigravity-profile.js';
import { createAccountModels } from '../accounts/account-models.js';
import { readAgentSessionTokens, rememberAgentTokenSessions } from '../agents/session-tokens.js';
import { createTeamFolders } from './team-folders.js';
import { discoverResourceLibraries } from '../accounts/resource-library.js';
import { formats, resourceHome } from '../accounts/agent-formats/index.js';
import { preparedCodexArgs } from '../accounts/shared-codex.js';
import { queueTeamPrompt } from './team-inbox.js';
import { profileFolders } from '../accounts/profile-folders.js';
import { sharedProviderFields, inspectSharedProvider } from '../accounts/shared-provider.js';
import { homedir } from 'node:os';
import { providerEfforts } from '../agents/provider-runs.js';
import { accessMode, executionAccess, teamAccessVersion } from './team-access.js';
import { codexProfile, codexSelection } from '../accounts/codex-profile.js';
import { stringify as stringifyToml } from 'smol-toml';
import { createPromptQueue } from '../agents/prompt-queue.js';
import { teamAgentName } from '../../../common/agent-names.js';
import { clearSessionReviews } from '../workspace/workspace-review.js';
import { questionReviewVersion } from '../workspace/question-reviews.js';
import { readPromptLog, promptLogVersion } from './team-prompt-log.js';
import { readTeamRequestTokens } from './team-request-tokens.js';
import { turnWorkerAcceptanceRequired } from '../../../common/team-worker-acceptance.js';
import { teamFirstQuestion } from '../../../common/team-session-title.js';
import { setTimeout as delay } from 'node:timers/promises';
import { harnessVersion } from './team-harness.js';
import { defaultCoordinationPrompt, effectiveCoordinationRule, coordinationRules, teamPromptVersion, teamPromptFormatVersion } from './team-prompts.js';
import { subagentModelChoices } from './team-subagents.js';
import { subagentSettings, subagentChoices } from '../../../common/leader-subagent-settings.js';
import { inspectAgentModelOptions } from '../agents/agent-sessions.js';
import { createSessionAttachments } from '../workspace/session-attachments.js';
import { createImageStore } from '../workspace/images.js';
import { attachmentPrompt } from '../../../common/attachment-prompt.js';
import { teamMission, resolvedMissionAttachment } from './team-mission.js';
import { teamLiveActivityVersion, sanitizeLiveActivity } from '../agents/live-activity.js';

export const teamIdlePauseAfter = 60 * 60 * 1000;

const defaultPrompt = defaultCoordinationPrompt;
function text(value, label, max) {
  if (typeof value !== 'string' || !value.trim() || value.length > max) throw new Error(`${label} cần từ 1 đến ${max} ký tự.`);
  return value.trim();
}
function validateCoordinationRule(value) {
  if (typeof value !== 'string' || !value.trim()) throw new Error('Rule điều phối chung không được trống.');
  return decodeAgentMarkdown(Buffer.from(value, 'utf8'));
}
function directory(value) {
  if (typeof value !== 'string' || !isAbsolute(value) || !statSync(value, { throwIfNoEntry: false })?.isDirectory()) throw new Error('Cần đường dẫn tuyệt đối đến thư mục đang tồn tại trên Mac.');
  return realpathSync(value);
}
function readSmall(path) {
  const stat = statSync(path);
  if (!stat.isFile() || stat.size > 64 * 1024) throw new Error('File phải nhỏ hơn 64 KiB.');
  return readFileSync(path, 'utf8');
}
function parseEffort(value, provider) {
  if (value == null || value === '') return null;
  if (provider === 'gemini' ? typeof value !== 'string' || !/^[a-zA-Z0-9._-]{1,80}$/.test(value) : !efforts.includes(value)) throw new Error('Effort không hợp lệ.');
  return value;
}
function skillDirectories(paths) {
  if (!Array.isArray(paths) || paths.length > 32) throw new Error('Chọn tối đa 32 thư mục skills.');
  try { return [...new Set(paths.map(directory))]; }
  catch { throw new Error('skillsPaths phải chứa các thư mục skills đang tồn tại trên Mac.'); }
}
function savedSkillDirectories(paths) {
  return Array.isArray(paths) ? [...new Set(paths.filter(path => typeof path === 'string' && isAbsolute(path)).map(path => {
    try { return directory(path); } catch { return path; }
  }))] : [];
}
function configuredSkills(config) {
  const paths = config.skillsPaths ?? (config.skillsPath ? [config.skillsPath] : []);
  const appliedSkills = Array.isArray(config.teamAppliedSkillsPaths) ? config.teamAppliedSkillsPaths : null;
  if (!Array.isArray(paths) || !appliedSkills?.length) {
    return { rawSkills: skillDirectories(paths), appliedSkills };
  }
  // Team-managed copies can go stale and must remain removable in team settings.
  // Paths configured directly in config.json still have to exist.
  const managed = path => appliedSkills.includes(path);
  const authored = skillDirectories(paths.filter(path => !managed(path)));
  return { rawSkills: [...new Set([...authored, ...paths.filter(managed)])], appliedSkills };
}
const skillRevision = paths => createHash('sha256').update(JSON.stringify(paths)).digest('hex');
const revision = (path, config, instructions) => createHash('sha256').update(path).update('\0').update(config).update('\0').update(instructions).digest('hex');

function replaceFiles(updates) {
  const staged = [], committed = [];
  try {
    for (const update of updates.filter(row => row.content !== row.original)) {
      const temp = join(dirname(update.file), `.agent-${randomUUID()}.tmp`);
      staged.push({ ...update, temp });
      writeFileSync(temp, update.content, { mode: 0o600, flag: 'wx' });
      chmodSync(temp, (statSync(update.file, { throwIfNoEntry: false })?.mode ?? 0o600) & 0o777);
    }
    for (const update of updates) {
      if ((existsSync(update.file) ? (update.original !== null && statSync(update.file).size === Buffer.byteLength(update.original) ? readFileSync(update.file, 'utf8') : undefined) : null) !== update.original) {
        const error = new Error('Agent đã thay đổi. Đóng và mở lại phần chỉnh sửa để tải cấu hình mới.');
        error.status = 409; throw error;
      }
    }
    for (const update of staged) {
      if (update.exclusive) linkSync(update.temp, update.file); else renameSync(update.temp, update.file);
      committed.push(update);
    }
  } catch (error) {
    let restored = true;
    for (const update of committed) {
      try { if (update.original === null) rmSync(update.file, { force: true }); else writeFileSync(update.file, update.original); } catch { restored = false; }
    }
    if (restored && error.status === 409) throw error;
    throw new Error(restored ? 'Không lưu được file agent. Cấu hình được giữ nguyên; kiểm tra quyền ghi rồi thử lại.' : 'Lưu file chưa hoàn tất. Kiểm tra config.json và agent.md trước khi thử lại.');
  } finally {
    for (const update of staged) rmSync(update.temp, { force: true });
  }
}

export function createTeams(store, dataDir, accounts, terminals, { now = Date.now, accountModels = createAccountModels(accounts, dataDir) } = {}) {
  const modelCatalog = createModelCatalog(accounts);
  const folders = createTeamFolders(store, accounts, (id, includeArchived) => library(id, includeArchived), {
    busy,
    activeRuns() {
      const active = new Set(terminals.list().filter(session => session.status === 'running' || session.statusKnown === false).map(session => session.id));
      return records().filter(record => !record.archivedAt && (active.has(record.terminalId || record.sessionId) || archiving.has(record.id) || restoring.has(record.id)));
    },
  });
  accounts.setMemberLookup?.(account => {
    const teamId = store.get('accountOrigins')?.[account.id]?.teamId;
    const team = folders.list().find(row => row.id === teamId || !teamId && row.members?.some(item => item.accountId === account.id));
    if (team) return library(team.id).agents.find(agent => agent.accountId === account.id);
    if (store.get('agentLibrary')?.path) return library().agents.find(agent => agent.accountId === account.id && !agent.metadataPending);
  });
  function syncAgent(agent, saveRole = false, options) {
    if (agent.metadataPending) return agent;
    const account = accounts.get(agent.accountId);
    accounts.prepareResources?.(account, account.resources, agent, saveRole, options);
    return agent;
  }
  function library(teamId, includeArchived = false, { resources = true, diagnostics = resources } = {}) {
    const team = teamId && teamId !== 'legacy' ? folders.get(teamId) : null;
    let saved = store.get('agentLibrary') || {}, excludedMemberIds = [];
    if (team?.profileLibrary) saved = { path: team.path, coordinationPrompt: team.coordinationPrompt };
    else if (team) {
      const manifest = JSON.parse(readFileSync(join(team.path, 'team.json'), 'utf8'));
      saved = { path: team.agentsPath, coordinationPrompt: manifest.coordinationPrompt };
      excludedMemberIds = manifest.excludedMemberIds || [];
    }
    const result = { path: saved.path || '', leaderId: null, skillsPath: '', skillsPaths: [], ...Object.fromEntries(Object.values(sharedProviderFields).map(field => [field, ''])), defaultSharedCodexPath: join(homedir(), '.codex'), defaultSharedClaudePath: join(homedir(), '.claude'), defaultSharedGeminiPath: join(homedir(), '.gemini'), coordinationPrompt: effectiveCoordinationRule(saved.coordinationPrompt), coordinationRules, agents: [], errors: [] };
    if (!result.path) return result;
    const sharedSkills = store.get('teamSkills:' + result.path);
    const legacySkills = new Map();
    const excludedPaths = new Set((store.get('teamExcludedAgents:' + result.path) || []).map(agent => agent.path));
    let entries;
    try { entries = team?.profileLibrary ? profileFolders(result.path, accounts).map(profile => ({ name: profile.folder.split('/').at(-1), profile })) : readdirSync(result.path, { withFileTypes: true }).filter(entry => entry.isDirectory()).sort((a, b) => a.name.localeCompare(b.name)); }
    catch { result.errors.push({ folder: result.path, error: 'Không đọc được thư mục thư viện.' }); return result; }
    for (const id of team?.additionalAccountIds || saved.additionalAccountIds || []) {
      const account = accounts.get(id);
      if (!account || account.archivedAt) continue;
      const path = accounts.configPath(account), name = path.split('/').at(-1);
      const existing = entries.find(entry => entry.profile?.path === path || (entry.profile?.folder || join(result.path, entry.name)) === path);
      if (existing) continue;
      entries.push({ name: entries.some(entry => entry.name === name) ? `${name}-${id.slice(-8)}` : name, profile: { folder: path, path, provider: account.provider, account } });
    }
    for (const entry of entries) {
      try {
        const path = entry.profile?.folder || join(result.path, entry.name);
        if (excludedPaths.has(path) || excludedMemberIds.includes(entry.name) || existsSync(join(path, 'team.json'))) continue;
        const missing = ['agent.md', 'config.json'].filter(file => !existsSync(join(path, file)));
        if (!entry.profile && missing.length === 2 && ['auth.json', 'config.toml'].some(file => existsSync(join(path, file)))) continue;
        if (!entry.profile && missing.length) throw new Error(`Thiếu ${missing.join(', ')}. Mở folder này bằng Mở folder agents để dùng hồ sơ CLI và bổ sung cấu hình sau.`);
        const nativeAccount = entry.profile && (entry.profile.account || accounts.list(true).find(account => {
          try { return account.provider === entry.profile.provider && realpathSync(accounts.configPath(account)) === entry.profile.path; } catch { return false; }
        }));
        if (entry.profile && !nativeAccount) throw new Error('Hồ sơ mới được thêm trên Mac. Mở lại folder để đăng ký tài khoản này.');
        if (nativeAccount?.archivedAt && !includeArchived) continue;
        const defaults = nativeAccount && { provider: nativeAccount.provider, accountId: nativeAccount.id, model: nativeAccount.connectionMode === 'api' ? nativeAccount.model : 'default', effort: null, skillsPath: '' };
        const instructions = missing.includes('agent.md') ? `# ${nativeAccount.name}\n\nThực hiện nhiệm vụ theo prompt điều phối của team.\n` : readSmall(join(path, 'agent.md'));
        text(instructions, 'agent.md', 64 * 1024);
        const configText = missing.includes('config.json') ? JSON.stringify(defaults, null, 2) + '\n' : readSmall(join(path, 'config.json'));
        const config = JSON.parse(configText);
        if (!config || typeof config !== 'object' || Array.isArray(config)) throw new Error('config.json phải chứa một object.');
        const account = originalTeamAccount(accounts, accounts.get(config.accountId));
        if (!account || !['codex', 'claude', 'gemini'].includes(account.provider)) throw new Error('accountId phải trỏ tới tài khoản agent đã thêm trên web.');
        if (account.archivedAt && !includeArchived) continue;
        if (config.provider !== undefined && config.provider !== account.provider) throw new Error('provider phải khớp loại tài khoản của agent.');
        const profile = account.provider === 'codex' && account.connectionMode !== 'api' ? codexProfile(accounts.configPath(account)) : null;
        const sharedProfile = account.provider === 'gemini';
        const sharedSelection = sharedProfile ? accounts.modelSelection(account) : null;
        const selection = sharedProfile ? sharedSelection : profile ? codexSelection(profile, config) : config;
        const model = text(selection.model, 'Model', 100);
        if (!/^[a-zA-Z0-9._:/-]+$/.test(model)) throw new Error('Tên model không hợp lệ.');
        const { rawSkills, appliedSkills } = resources ? configuredSkills(config) : { rawSkills: [], appliedSkills: [] };
        const sharedField = sharedProviderFields[account.provider];
        const sharedSource = { [sharedField]: config[sharedField] ? (resources ? directory(config[sharedField]) : config[sharedField]) : '' };
        const effort = parseEffort(selection.effort, account.provider);
        if (account.provider === 'claude' && effort && !providerEfforts[account.provider].includes(effort)) throw new Error('Effort không được CLI của agent này hỗ trợ.');
        result.agents.push({ id: entry.name, name: config.name === undefined ? teamAgentName({ id: entry.name, name: entry.name }) : text(config.name, 'Tên agent', 80), path, provider: account.provider, connectionMode: account.connectionMode, authMode: account.authMode, instructions, accountId: account.id, accountName: account.name, ...(account.id !== config.accountId ? { metadataAccountId: config.accountId } : {}), ...(sharedProfile ? { sharedProfile: true, profilePath: accounts.configPath(account), modelRevision: sharedSelection.revision } : {}), model, effort, timeoutSeconds: agentTimeoutSeconds(config.timeoutSeconds), accessMode: accessMode(config.accessMode), leaderSubagentSettings: subagentSettings(config.leaderSubagentSettings), ...sharedSource, metadataPending: missing.length > 0, revision: revision(path, configText + '\0' + (profile?.content || '') + '\0' + (sharedSelection?.revision || ''), instructions) });
        legacySkills.set(entry.name, { rawSkills, appliedSkills });
      } catch (error) {
        result.errors.push({ folder: entry.name, error: error instanceof SyntaxError ? 'config.json không đúng định dạng JSON.' : error.code ? 'Không đọc được agent.md, config.json hoặc thư mục skills.' : error.message });
      }
    }
    const infer = result.agents.map(agent => {
      const { rawSkills, appliedSkills } = legacySkills.get(agent.id);
      return appliedSkills === null ? rawSkills : [];
    });
    const implicit = infer.length && new Set(infer.map(paths => JSON.stringify(paths))).size === 1 ? infer[0] : [];
    // Saved team selections are authoritative; [] explicitly disables legacy inference.
    result.skillsPaths = resources ? savedSkillDirectories(sharedSkills ?? implicit) : [];
    result.skillsPath = result.skillsPaths[0] || '';
    if (resources && diagnostics) {
      const sharedLibrary = discoverResourceLibraries(result.skillsPaths);
      result.resourceDiagnostics = {
        skills: sharedLibrary.skills.length, rules: sharedLibrary.rules.length,
        skippedExternalSkillAliases: sharedLibrary.skippedExternalSkillAliases, skillsLimitReached: sharedLibrary.skillsLimitReached,
      };
    }
    for (const agent of result.agents) {
      const { rawSkills, appliedSkills } = legacySkills.get(agent.id);
      const legacyPersonal = rawSkills.filter(path => !(appliedSkills ?? result.skillsPaths).includes(path));
      const personal = store.get(personalSkillsKey(result.path, agent));
      agent.personalSkillsPaths = resources ? savedSkillDirectories(personal ?? legacyPersonal) : [];
      agent.skillsRevision = skillRevision(agent.personalSkillsPaths);
      agent.skillsPaths = resources ? [...new Set([...result.skillsPaths, ...agent.personalSkillsPaths])].filter(path => { try { return !!directory(path); } catch { return false; } }) : [];
      agent.skillsPath = agent.skillsPaths[0] || '';
    }
    for (const [provider, field] of Object.entries(sharedProviderFields)) {
      const matching = result.agents.filter(agent => agent.provider === provider);
      if (matching.length && new Set(matching.map(agent => agent[field])).size === 1) result[field] = matching[0][field];
    }
    const leader = store.get('teamLeader:' + (teamId || 'legacy'));
    if (leader && result.agents.some(agent => agent.id === leader.id && agent.accountId === leader.accountId))
      result.leaderId = leader.id;
    return result;
  }
  function configure(input) {
    const saved = store.get('agentLibrary') || {};
    const path = directory(input.path);
    const value = { ...(saved.path === path ? saved : {}), path, coordinationPrompt: input.coordinationPrompt === undefined ? saved.coordinationPrompt || defaultPrompt : text(input.coordinationPrompt, 'Prompt điều phối', 6000) };
    return store.transaction(() => {
      store.set('agentLibrary', value);
      const catalog = library();
      folders.assertAvailable(catalog.agents.map(agent => accounts.get(agent.accountId)), 'legacy', path);
      for (const agent of catalog.agents) syncAgent(agent);
      return catalog;
    });
  }
  function ensureMetadata(agent) {
    const files = [
      ['config.json', JSON.stringify({ provider: agent.provider, accountId: agent.accountId, model: agent.model, effort: agent.effort, timeoutSeconds: agent.timeoutSeconds, accessMode: agent.accessMode, skillsPath: '' }, null, 2) + '\n'],
      ['agent.md', agent.instructions],
    ];
    for (const [name, content] of files) if (!existsSync(join(agent.path, name))) writeFileSync(join(agent.path, name), content, { mode: 0o600, flag: 'wx' });
  }
  function personalSkillsKey(path, agent) {
    return 'teamAgentSkills:' + JSON.stringify([path, agent.metadataAccountId || agent.accountId]);
  }
  function setPersonalSkills(id, input, teamId, progress = () => {}) {
    const catalog = library(teamId), agent = catalog.agents.find(row => row.id === id);
    if (!agent) { const error = new Error('Không tìm thấy folder agent hợp lệ.'); error.status = 404; throw error; }
    if (input.revision !== agent.skillsRevision) {
      const error = new Error('Skills riêng đã thay đổi. Mở lại phần chọn skills.'); error.status = 409; throw error;
    }
    const paths = skillDirectories(input.paths);
    progress('apply-config');
    store.set(personalSkillsKey(catalog.path, agent), paths);
    progress('prepare-resources');
    return syncAgent(getAgent(id, teamId));
  }
  function setSkills(input, teamId, progress = () => {}) {
    if (input.provider !== undefined && !Object.hasOwn(sharedProviderFields, input.provider)) throw new Error('Loại agent không hợp lệ.');
    const catalog = library(teamId);
    const removing = input.removePath !== undefined;
    if (removing && (typeof input.removePath !== 'string' || !isAbsolute(input.removePath) || Object.keys(input).length !== 1)) throw new Error('Chọn một thư mục skills chung để bỏ.');
    if (removing && !catalog.skillsPaths.includes(input.removePath)) return { ...catalog, updated: 0 };
    const paths = removing ? catalog.skillsPaths.filter(path => path !== input.removePath) : input.paths === undefined ? input.path === undefined ? undefined : [directory(input.path)] : skillDirectories(input.paths);
    const sources = {};
    for (const [provider, field] of Object.entries(sharedProviderFields)) {
      if (input[field] === undefined) continue;
      if (input.provider && input.provider !== provider) throw new Error('Thư mục dùng chung phải khớp loại agent đã chọn.');
      if (typeof input[field] !== 'string') throw new Error('Thư mục dùng chung phải là đường dẫn hoặc chuỗi rỗng.');
      sources[field] = input[field] ? directory(input[field]) : '';
      inspectSharedProvider(provider, sources[field]);
    }
    if (paths === undefined && !Object.keys(sources).length) throw new Error('Chọn skills hoặc thư mục dùng chung để áp dụng.');
    const matching = catalog.agents.filter(agent => (!input.provider || agent.provider === input.provider) && (paths !== undefined || Object.hasOwn(sources, sharedProviderFields[agent.provider])));
    if (!matching.length && !(removing && catalog.path)) throw new Error('Không có agent phù hợp trong team để áp dụng.');
    progress('apply-config');
    const updates = [];
    for (const agent of matching) {
      ensureMetadata(agent);
      const file = realpathSync(join(agent.path, 'config.json'));
      if (updates.some(update => update.file === file)) continue;
      const original = readSmall(file), field = sharedProviderFields[agent.provider];
      const config = JSON.parse(original);
      if (paths !== undefined) {
        const raw = savedSkillDirectories(config.skillsPaths ?? (config.skillsPath ? [config.skillsPath] : []));
        const base = raw.filter(path => !(config.teamAppliedSkillsPaths ?? catalog.skillsPaths).includes(path));
        const inherited = paths.filter(path => !base.includes(path));
        config.skillsPaths = [...new Set([...paths, ...base])];
        config.skillsPath = config.skillsPaths[0] || '';
        // Mark only copied team paths; a separate personal choice can overlap.
        if (!input.provider) config.teamAppliedSkillsPaths = inherited;
      }
      if (Object.hasOwn(sources, field)) config[field] = sources[field];
      updates.push({ file, original, content: JSON.stringify(config, null, 2) + '\n' });
    }
    replaceFiles(updates);
    if (paths !== undefined && !input.provider) {
      try { store.set('teamSkills:' + catalog.path, paths); }
      catch (error) {
        replaceFiles(updates.map(update => ({ ...update, original: update.content, content: update.original })));
        throw error;
      }
    }
    const updated = library(teamId);
    const prepared = updated.agents.filter(agent => matching.some(row => row.id === agent.id));
    for (const [index, agent] of prepared.entries()) { progress('prepare-resources', index + 1, prepared.length); syncAgent(agent); }
    return { ...updated, updated: matching.length };
  }

  function getAgent(id, teamId) {
    const agent = library(teamId, false, { diagnostics: false }).agents.find(row => row.id === id);
    if (!agent) { const error = new Error('Không tìm thấy folder agent hợp lệ.'); error.status = 404; throw error; }
    return agent;
  }
  function setLeader(teamId, id) {
    folders.get(teamId);
    if (id !== null && (typeof id !== 'string' || !id)) throw new Error('Leader không hợp lệ.');
    const agent = id === null ? null : getAgent(id, teamId);
    store.set('teamLeader:' + teamId, agent ? { id: agent.id, accountId: agent.accountId } : null);
    return { leaderId: agent?.id || null };
  }
  function validateLeader(input, teamId) {
    if (!store.get('teamLeader:' + teamId)) return null;
    const { leaderId } = library(teamId);
    if (leaderId) {
      if (input.leaderId !== undefined && input.leaderId !== leaderId)
        throw Object.assign(new Error('Leader của team đã thay đổi. Mở lại cấu hình phiên.'), { status: 409 });
      if (!Array.isArray(input.agentIds) || !input.agentIds.includes(leaderId))
        throw new Error('Leader của team phải tham gia phiên.');
      input.leaderId = leaderId;
    }
    return leaderId;
  }
  async function models(id, teamId, selectedModel) {
    const agent = getAgent(id, teamId);
    if (agent.sharedProfile) return accountModels.catalog(accounts.get(agent.accountId), selectedModel);
    if (agent.connectionMode === 'api') return { models: [], custom: true, efforts: [] };
    if (agent.provider === 'claude') return accountModels.catalog(accounts.get(agent.accountId), selectedModel);
    if (agent.provider !== 'codex') return { models: [], custom: true, efforts: providerEfforts[agent.provider] };
    try { return { models: await modelCatalog(accounts.get(agent.accountId)) }; }
    catch (error) { error.status = 503; throw error; }
  }
  async function update(id, input, teamId, progress = () => {}) {
    const agent = getAgent(id, teamId);
    if (input.revision !== agent.revision) {
      const error = new Error('Agent đã thay đổi. Đóng và mở lại phần chỉnh sửa để tải cấu hình mới.'); error.status = 409; throw error;
    }
    const name = input.name === undefined ? agent.name : text(input.name, 'Tên agent', 80);
    const model = text(input.model, 'Model', 100);
    if (!/^[a-zA-Z0-9._:/-]+$/.test(model)) throw new Error('Tên model không hợp lệ.');
    const effort = parseEffort(input.effort, agent.provider);
    const syncModel = agent.sharedProfile && (model !== agent.model || effort !== agent.effort);
    if (syncModel || agent.provider === 'claude' && agent.connectionMode !== 'api' && (model !== agent.model || effort !== agent.effort)) await accountModels.validate(accounts.get(agent.accountId), { model, effort });
    const mode = accessMode(input.accessMode === undefined ? agent.accessMode : input.accessMode);
    const timeoutSeconds = agentTimeoutSeconds(input.timeoutSeconds === undefined ? agent.timeoutSeconds : input.timeoutSeconds);
    const helperApply = input.leaderSubagentApply ?? 'future';
    if (!['future','active'].includes(helperApply) || (helperApply === 'active' && input.leaderSubagentSettings === undefined))
      throw new Error('Phạm vi áp dụng cấu hình subagents không hợp lệ.');
    let helperDefaults = agent.leaderSubagentSettings;
    if (input.leaderSubagentSettings !== undefined) {
      if (library(teamId, false, { resources: false, diagnostics: false }).leaderId !== id)
        throw new Error('Chỉ lưu cấu hình subagents cho Leader của Team.');
      helperDefaults = subagentSettings(input.leaderSubagentSettings, agent.leaderSubagentSettings);
      if (JSON.stringify(helperDefaults) !== JSON.stringify(agent.leaderSubagentSettings) &&
          (helperDefaults.model || helperDefaults.effort))
        await leaderSubagentModels(id, teamId, helperDefaults);
    }
    const helperChanged = JSON.stringify(helperDefaults) !== JSON.stringify(agent.leaderSubagentSettings);
    async function finish(saved) {
      if (input.leaderSubagentSettings === undefined || helperApply === 'future') return saved;
      const report = { applied: 0, unchanged: 0, disabled: 0, deferred: 0, failed: [] };
      const sessions = terminals.list();
      for (const record of records()) {
        if (record.archivedAt || record.teamId !== (teamId || 'legacy') ||
            !record.members?.some(m => m.id === record.leaderId && m.accountId === agent.accountId)) continue;
        const current = state(record, false, sessions);
        if (!current.hasTerminal || !['running','idle'].includes(current.status) || !current.canContinue) continue;
        try {
          const conf = configuration(record.sessionId);
          if (conf.leaderId !== id) continue;
          if (!conf.leaderSubagentsEnabled) { report.disabled++; continue; }
          if (JSON.stringify(conf.leaderSubagentSettings) === JSON.stringify(helperDefaults)) { report.unchanged++; continue; }
          // Each update uses the session's revision and own provider catalog.
          // A concurrent toggle/change fails safely rather than re-enabling it.
          const result = await setLeaderSubagents(record.sessionId, { enabled: true, settings: helperDefaults, revision: conf.leaderSubagentsRevision });
          report.applied++;
          if (result.deferred) report.deferred++;
        } catch (error) {
          report.failed.push({ name: record.name, error: error.status === 409 ? 'Phiên đã thay đổi; thử lại.' : 'Không áp dụng được cấu hình model/effort cho phiên này.' });
        }
      }
      return { ...saved, leaderSubagentApplyResult: report };
    }


    if (agent.provider === 'claude' && effort && !providerEfforts[agent.provider].includes(effort)) throw new Error('Effort không được CLI của agent này hỗ trợ.');
    text(input.instructions, 'agent.md', 64 * 1024);
    if (Buffer.byteLength(input.instructions, 'utf8') > 64 * 1024) throw new Error('agent.md phải nhỏ hơn hoặc bằng 64 KiB UTF-8.');
    if (agent.connectionMode === 'api' && (model === 'default' || effort)) throw new Error('API trực tiếp cần tên model cụ thể; effort dùng mặc định của model.');
    if (agent.connectionMode !== 'api' && agent.provider === 'codex' && (model !== agent.model || effort !== agent.effort)) {
      const catalog = await models(id, teamId);
      const selected = catalog.models.find(row => row.id === model);
      if (!selected || (effort && !selected.efforts.includes(effort))) throw new Error('Model hoặc effort không được tài khoản này hỗ trợ.');
    }
    const verified = getAgent(id, teamId);
    if (verified.revision !== input.revision) {
      const error = new Error('Agent đã thay đổi. Mở lại phần chỉnh sửa.'); error.status = 409; throw error;
    }
    // Removing a legacy model fallback requires a real native profile repair,
    // even when the effective model/effort did not change in the UI. Only
    // already initialized profiles qualify for the metadata-only path.
    const metadataOnly = !agent.metadataPending && model === agent.model && effort === agent.effort && input.instructions === agent.instructions;
    const account = accounts.get(agent.accountId);
    const nativeProfile = metadataOnly && agent.provider === 'codex' && agent.connectionMode !== 'api' ? codexProfile(accounts.configPath(account)) : null;
    const nativeReady = !nativeProfile || existsSync(nativeProfile.file) &&
      (model === 'default' ? !Object.hasOwn(nativeProfile.config, 'model') : nativeProfile.config.model === model) &&
      (effort === null ? !Object.hasOwn(nativeProfile.config, 'model_reasoning_effort') : nativeProfile.config.model_reasoning_effort === effort);
    // Name and execution access are metadata for future sessions. Do not
    // rewrite agent.md/native model configuration or refresh resources here.
    // The original complete agent and model/role revision must still match.
    if (metadataOnly && nativeReady) {
      if (name === agent.name && mode === agent.accessMode && timeoutSeconds === agent.timeoutSeconds && !helperChanged) return finish(verified);
      progress('apply-config');
      const configFile = realpathSync(join(agent.path, 'config.json')), roleFile = realpathSync(join(agent.path, 'agent.md'));
      const configText = readSmall(configFile), role = readSmall(roleFile);
      const profile = nativeProfile;
      const modelRevision = agent.sharedProfile ? accounts.modelSelection(account).revision : '';
      if (revision(agent.path, configText + '\0' + (profile?.content || '') + '\0' + (modelRevision || ''), role) !== input.revision)
        throw Object.assign(new Error('Agent đã thay đổi. Mở lại phần chỉnh sửa.'), { status: 409 });
      const config = JSON.parse(configText);
      if (name !== agent.name) config.name = name;
      if (mode !== agent.accessMode) config.accessMode = mode;
      if (timeoutSeconds !== agent.timeoutSeconds) config.timeoutSeconds = timeoutSeconds;
      if (helperChanged) config.leaderSubagentSettings = helperDefaults;
      const updates = [{ file: configFile, original: configText, content: JSON.stringify(config, null, 2) + '\n' }, { file: roleFile, original: role, content: role }];
      if (profile) {
        const exists = existsSync(profile.file), content = exists ? profile.content : null;
        updates.push({ file: exists ? realpathSync(profile.file) : profile.file, original: content, content });
      }
      replaceFiles(updates);
      return finish(getAgent(id, teamId));
    }
    progress('agent-role');
    ensureMetadata(agent);
    const configFile = realpathSync(join(agent.path, 'config.json'));
    const roleFile = realpathSync(join(agent.path, 'agent.md'));
    const configText = readSmall(configFile), instructions = readSmall(roleFile);
    const config = { ...JSON.parse(configText), name, model, effort, timeoutSeconds, accessMode: mode, ...(helperChanged ? { leaderSubagentSettings: helperDefaults } : {}) };
    const updates = [{ file: configFile, original: configText, content: JSON.stringify(config, null, 2) + '\n' }, { file: roleFile, original: instructions, content: input.instructions }];
    if (agent.provider === 'codex' && agent.connectionMode !== 'api') {
      const profile = codexProfile(accounts.configPath(accounts.get(agent.accountId)));
      if (model === 'default') delete profile.config.model; else profile.config.model = model;
      if (effort === null) delete profile.config.model_reasoning_effort; else profile.config.model_reasoning_effort = effort;
      updates.push({ file: existsSync(profile.file) ? realpathSync(profile.file) : profile.file, original: existsSync(profile.file) ? profile.content : null, content: stringifyToml(profile.config) });
    }
    replaceFiles(updates);
    if (syncModel) {
      try { accounts.setModelSelection(accounts.get(agent.accountId), { model, effort }, agent.modelRevision); }
      catch (error) { replaceFiles(updates.map(update => ({ file: update.file, original: update.content, content: update.original }))); throw error; }
    }
    const roleOnly = input.instructions !== instructions && model === agent.model && effort === agent.effort;
    progress('sync-role-resources');
    return finish(syncAgent(getAgent(id, teamId), true, roleOnly ? { previousRole: instructions } : undefined));
  }
  const records = () => store.get('teamRuns') || [];
  const removing = new Set();
  const archiving = new Set();
  const restoring = new Set();
  const archiveLimit = 96 * 1024 * 1024;
  const failure = (message, status = 409) => Object.assign(new Error(message), { status });
  const runPath = record => join(dataDir, 'team-runs', record.id);
  const archivePath = record => join(runPath(record), 'archive.json.gz');
  const exportMember = ({ id, name, provider, connectionMode, model, effort, accountId, accessMode, timeoutSeconds, sessionModelOverride }) => ({ id, name, provider, connectionMode, model, effort, accountId, accessMode, timeoutSeconds: agentTimeoutSeconds(timeoutSeconds), ...(sessionModelOverride === true ? { sessionModelOverride: true } : {}) });
  const publicMember = member => ({ ...exportMember(member), id: member.archiveSourceId || member.id });
  const modelChangeFields = ['model', 'effort', 'modelRevision'];
  const hasModelChange = value => value && modelChangeFields.some(field => Object.hasOwn(value, field));
  const memberKey = member => member.archiveSourceId || member.id;
  const contextRevision = job => Object.hasOwn(job, 'contextRevision') ? job.contextRevision : job.configurationRevision || null;
  function sessionModelMeta(member) {
    const account = accounts.get(member.accountId);
    if (!account || account.archivedAt || (account.connectionMode || 'cli') !== (member.connectionMode || 'cli') || account.provider !== member.provider)
      return { modelEditable: false, modelEditWarning: 'Tài khoản của thành viên không còn tương thích.' };
    if (member.connectionMode === 'api')
      return { modelEditable: false, modelEditWarning: 'Không đổi model của phiên API đã tồn tại vì lịch sử gắn với model. Tạo phiên mới để dùng model khác.' };
    try {
      const accountRevision = accounts.modelSelection(account).revision;
      return { modelEditable: true, modelRevision: createHash('sha256').update(JSON.stringify([memberKey(member), member.revision, member.accountId, member.provider, member.connectionMode, accountRevision])).digest('hex') };
    } catch { return { modelEditable: false, modelEditWarning: 'Không đọc được cấu hình model của tài khoản.' }; }
  }
  function readSessionJob(sessionId) {
    const record = findRun(sessionId), file = join(dataDir, 'team-runs', record.id, 'job.json');
    if (!existsSync(file)) throw Object.assign(new Error('Không còn cấu hình của phiên này.'), { status: 410 });
    return { record, file, job: JSON.parse(readFileSync(file, 'utf8')) };
  }
  async function sessionMemberModels(sessionId, agentId, selectedModel) {
    const { job } = readSessionJob(sessionId);
    const member = job.members.find(row => memberKey(row) === agentId);
    if (!member) throw Object.assign(new Error('Không tìm thấy agent trong phiên team.'), { status: 404 });
    const meta = sessionModelMeta(member);
    if (!meta.modelEditable) throw failure(meta.modelEditWarning);
    const catalog = await accountModels.catalog(accounts.get(member.accountId), selectedModel || member.model);
    if (sessionModelMeta(member).modelRevision !== meta.modelRevision) throw failure('Model/effort của thành viên đã thay đổi. Mở lại cấu hình phiên.');
    // A resumed native conversation cannot reliably reset a previously explicit
    // model or reasoning level to an implicit provider default.
    const models = member.model !== 'default' ? catalog.models.filter(model => model.id !== 'default') : catalog.models;
    return { ...catalog, models, modelRevision: meta.modelRevision, requiresExplicitEffort: Boolean(member.effort) };
  }
  // Validate overrides before any job or resource mutation. Existing members
  // use the saved identity and the account's current catalog, not team defaults.
  async function validateSessionModelOverrides(input, sessionId) {
    const settings = input.memberSettings;
    if (settings === undefined) return new Map();
    const saved = sessionId ? readSessionJob(sessionId) : null;
    const ids = input.agentIds ?? saved?.job.members.map(memberKey);
    if (!settings || typeof settings !== 'object' || Array.isArray(settings) || !Array.isArray(ids) ||
      Object.keys(settings).some(id => !ids.includes(id))) throw new Error('Cấu hình thành viên phiên không hợp lệ.');
    const selections = Object.entries(settings).filter(([, value]) => hasModelChange(value));
    if (!selections.length) return new Map();
    if (ids.length < 2 || ids.length > 10 || new Set(ids).size !== ids.length) throw new Error('Chọn từ 2 đến 10 folder agent khác nhau.');
    let agents;
    const validated = new Map();
    for (const [id, value] of selections) {
      if (!value || typeof value !== 'object' || Array.isArray(value) || !modelChangeFields.every(field => Object.hasOwn(value, field)) ||
        typeof value.model !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,99}$/.test(value.model) ||
        value.effort !== null && (typeof value.effort !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,79}$/.test(value.effort))) throw new Error('Model hoặc effort của thành viên không hợp lệ.');
      const existing = saved?.job.members.find(member => memberKey(member) === id);
      if (!existing) agents ||= library(saved?.record.teamId || input.teamId, false, { resources: false }).agents;
      const agent = existing || agents.find(row => row.id === id);
      const meta = existing ? sessionModelMeta(existing) : { modelEditable: true, modelRevision: agent?.revision };
      if (!meta.modelEditable) throw failure(meta.modelEditWarning);
      if (!agent || value.modelRevision !== meta.modelRevision) throw failure('Model/effort của thành viên đã thay đổi. Mở lại cấu hình phiên.');
      if (existing && (existing.model !== 'default' && value.model === 'default' || existing.effort && !value.effort))
        throw new Error('Chọn model và effort cụ thể để giữ nguyên phiên native đã lưu.');
      const account = accounts.get(agent.accountId);
      const next = await accountModels.validate(account, { model: value.model, effort: value.effort });
      if (existing && sessionModelMeta(existing).modelRevision !== meta.modelRevision) throw failure('Model/effort của thành viên đã thay đổi. Mở lại cấu hình phiên.');
      validated.set(id, { ...next, revision: meta.modelRevision, memberRevision: agent.revision, accountId: agent.accountId, ...(existing ? { saved: true } : {}) });
    }
    return validated;
  }
  function recheckSavedModels(members, overrides) {
    for (const member of members) {
      const override = overrides.get(memberKey(member));
      if (override?.saved && sessionModelMeta(member).modelRevision !== override.revision)
        throw failure('Model/effort của thành viên đã thay đổi. Mở lại cấu hình phiên.');
    }
  }
  function requireModelEditRunner(record, overrides) {
    if (!overrides.size) return;
    const current = state(record, true);
    const live = terminals.list().some(session => session.id === current.terminalId && session.status === 'running');
    if (!live || current.sessionModelUpdatesSupported) return;
    if (current.status !== 'idle' || current.pending || current.pauseRequested) throw failure('Phiên đang dùng runner cũ. Đợi lượt hiện tại hoàn tất rồi lưu lại model/effort.');
    resume(record.sessionId, true);
  }
  function memberPolicies(members, leaderId, settings, { forceLeader = false, modelOverrides = null } = {}) {
    const ids = new Set(members.map(member => member.archiveSourceId || member.id));
    if (settings !== undefined && (!settings || typeof settings !== 'object' || Array.isArray(settings) ||
      Object.keys(settings).some(id => !ids.has(id)))) throw new Error('Cấu hình thành viên phiên không hợp lệ.');
    return members.map(member => {
      const key = member.archiveSourceId || member.id, value = settings && Object.hasOwn(settings, key) ? settings[key] : undefined;
      if (value !== undefined && (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).some(k => !['accessMode','timeoutSeconds', ...(modelOverrides ? modelChangeFields : [])].includes(k)))) throw new Error('Cấu hình thành viên phiên không hợp lệ.');
      const mode = accessMode(value && Object.hasOwn(value,'accessMode') ? value.accessMode : member.accessMode);
      const timeoutSeconds = agentTimeoutSeconds(value && Object.hasOwn(value,'timeoutSeconds') ? value.timeoutSeconds : member.timeoutSeconds);
      const override = hasModelChange(value) ? modelOverrides?.get(key) : null;
      if (hasModelChange(value) && (!override || override.memberRevision !== member.revision || override.revision !== value.modelRevision ||
        override.accountId !== member.accountId || override.model !== value.model || override.effort !== value.effort))
        throw failure('Model/effort của thành viên đã thay đổi. Mở lại cấu hình phiên.');
      return { ...member, accessMode: member.id === leaderId && forceLeader ? 'full-access' : mode, timeoutSeconds,
        ...(override ? { model: override.model, effort: override.effort, sessionModelOverride: true } : {}) };
    });
  }
  function nextSessionMembers(job, input, modelOverrides) {
    const keys = job.members.map(member => member.archiveSourceId || member.id);
    const ids = input.agentIds === undefined ? keys : input.agentIds;
    if (!Array.isArray(ids) || ids.length < 2 || ids.length > 10 || new Set(ids).size !== ids.length || ids.some(id => !keys.includes(id))) throw new Error('Chọn từ 2 đến 10 thành viên đang thuộc phiên.');
    const leader = job.members.find(member => member.id === job.leaderId);
    if (!leader || !ids.includes(leader.archiveSourceId || leader.id)) throw new Error('Không được gỡ Leader khỏi phiên.');
    return memberPolicies(job.members.filter(member => ids.includes(member.archiveSourceId || member.id)), job.leaderId, input.memberSettings, { forceLeader: leader.accessMode === 'full-access', modelOverrides });
  }
  const archiveFingerprint = member => createHash('sha256').update(JSON.stringify([
    member.path, member.name, member.provider, member.connectionMode || 'cli', member.authMode,
    member.accountId, member.model, member.effort, member.libraryAccessMode ?? member.accessMode, member.instructions,
    member.skillsRevision, member[sharedProviderFields[member.provider]] || '',
  ])).digest('hex');
  const publicArchive = ({ sessionId, name, cwd, teamId, createdAt, archivedAt, members, leaderId }) => ({ sessionId, name, cwd, teamId, createdAt, archivedAt, members, leaderId });
  const listArchives = () => records().filter(row => row.archivedAt).map(publicArchive);
  const archiveStatus = sessionId => {
    const record = records().find(row => row.sessionId === sessionId || row.terminalId === sessionId);
    return !record ? null : archiving.has(record.id) ? 'archiving' : restoring.has(record.id) ? 'restoring' : record.archivedAt ? 'archived' : null;
  };
  const readJSON = (path, fallback) => existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : fallback;
  const apiFile = file => /^api-[a-zA-Z0-9_-]{1,200}[.]json$/.test(file);
  function writePrivate(file, data) {
    const temp = file + '.' + randomUUID() + '.tmp';
    try { writeFileSync(temp, data, { mode: 0o600, flag: 'wx' }); renameSync(temp, file); }
    finally { rmSync(temp, { force: true }); }
  }
  async function archive(sessionId) {
    const record = findRun(sessionId), dir = runPath(record), current = state(record, true);
    if (!current.canContinue) throw failure('Không còn cấu hình của phiên team.', 410);
    const terminal = terminals.list().find(row => row.id === current.terminalId);
    if (terminal?.statusKnown === false) throw failure('Chưa xác nhận được trạng thái tiến trình team.');
    const job = readJSON(join(dir, 'job.json'));
    const queue = promptQueue(sessionId), queueKey = 'prompt-queue:team:' + record.id, active = queue.read().active;
    archiving.add(record.id);
    let committed = false;
    try {
      if (current.hasTerminal) {
        queue.pause(true);
        const pids = () => {
          const saved = readJSON(join(dir, 'state.json'), {});
          return [
            saved.runnerPid, ...(saved.agentSessions || []).flatMap(agent => Number.isInteger(agent.pid) && agent.pid > 1 ? [agent.pid, -agent.pid] : []),
          ];
        };
        const running = pids();
        if (active && current.promptControlsVersion === 1) {
          writePrivate(join(dir, 'interrupt.json'), '{}');
          for (let i = 0; i < 50 && queue.read().active; i++) await delay(20);
        }
        const live = new Set([...running, ...pids()].filter(pid => Number.isInteger(pid) && Math.abs(pid) > 1 && Math.abs(pid) !== process.pid));
        terminals.remove(current.terminalId);
        for (let i = 0; i < 100 && live.size; i++) {
          for (const pid of live) {
            try { process.kill(pid, 0); }
            catch (error) { if (error.code !== 'ESRCH') throw error; live.delete(pid); }
          }
          if (live.size) await delay(20);
        }
        if (live.size) throw failure('Agent chưa dừng hoàn toàn. Thử lưu trữ lại.');
      }
      const saved = readJSON(join(dir, 'state.json'), { messages: [], taskPrompt: job.prompt });
      if (!Array.isArray(saved.messages)) throw failure('Không đọc được lịch sử hội thoại.');
      const { messages, requestId, taskPrompt, result, resultVerification, error, lastStatus, harness, revision, configurationRevision, contextRevision: savedContextRevision } = saved;
      const agentSessions = (saved.agentSessions || []).map(({ id, provider, sessionId }) => ({ id, provider, sessionId }));
      const apiFiles = readdirSync(dir, { withFileTypes: true }).filter(entry => entry.isFile() && apiFile(entry.name)).map(entry => entry.name);
      const queued = queue.read();
      const pending = ['next-prompt.json', 'steer.json'].map(file => readJSON(join(dir, file), null)).filter(Boolean)
        .map(item => ({ id: randomUUID(), text: item.text || item.prompt, prompt: item.prompt || item.text, attachments: item.attachments || [], createdAt: new Date(now()).toISOString(), revision: 1 }));
      const payload = {
        version: 1,
        state: { messages, requestId, taskPrompt, result, resultVerification, error, lastStatus, harness, revision, configurationRevision, contextRevision: savedContextRevision, agentSessions, status: 'idle' },
        sessions: readJSON(join(dir, 'agent-sessions.json'), {}),
        api: Object.fromEntries(apiFiles.map(file => [file, readJSON(join(dir, file))])),
        queue: { ...queued, active: null, last: queued.last || active, waiting: true, paused: false, needsContinuation: false, items: [...queued.items, ...pending] },
        // Never serialize the executable job, member scopes, arguments or sudo grants.
        job: { prompt: job.prompt, attachments: job.attachments, coordinationPrompt: job.coordinationPrompt, promptLanguage: job.promptLanguage,
          taskOverride: job.taskOverride, taskMission: job.taskMission, startEmpty: job.startEmpty, harnessVersion: job.harnessVersion, configurationRevision: job.configurationRevision, contextRevision: job.contextRevision,
          leaderSubagentModels: job.leaderSubagentModels,
          members: job.members.map(member => ({ ...exportMember(member), sourceId: member.archiveSourceId || member.id,
            fingerprint: archiveFingerprint(member) })) },
      };
      const plain = JSON.stringify(payload);
      if (Buffer.byteLength(plain) > archiveLimit) throw failure('Nội dung phiên vượt giới hạn lưu trữ (96 MiB).');
      writePrivate(archivePath(record), gzipSync(plain));
      const archived = { ...record, firstQuestion: undefined, archivedAt: new Date(now()).toISOString(), phase: 'archived' };
      store.transaction(() => {
        store.set(queueKey, null);
        store.set('teamRuns', records().map(row => row.id === record.id ? archived : row));
      }, { mode: 'deferred' });
      committed = true;
      for (const file of ['job.json', 'state.json', 'state.tmp', 'agent-sessions.json', 'agent-sessions.json.tmp', 'next-prompt.json', 'steer.json', 'pause.json', 'interrupt.json', ...apiFiles]) rmSync(join(dir, file), { force: true });
      return publicArchive(archived);
    } finally {
      if (!committed) rmSync(archivePath(record), { force: true });
      archiving.delete(record.id);
    }
  }
  function readArchive(sessionId) {
    const record = findRun(sessionId, true);
    if (!record.archivedAt) throw failure('Phiên team chưa được lưu trữ.');
    try {
      const path = archivePath(record);
      if (statSync(path).size > archiveLimit) throw new Error();
      const payload = JSON.parse(gunzipSync(readFileSync(path), { maxOutputLength: archiveLimit }).toString('utf8'));
      if (payload.version !== 1 || !Array.isArray(payload.state.messages) || !Array.isArray(payload.job.members)) throw new Error();
      return { record, payload };
    } catch { throw failure('Không đọc được bản lưu trữ. Bản lưu trữ vẫn được giữ.', 410); }
  }
  function archivedConversation(sessionId, before, includeRequestId = false) {
    const row = records().find(item => item.sessionId === sessionId && item.archivedAt);
    if (!row) throw failure('Không tìm thấy phiên lưu trữ.', 404);
    const { payload } = readArchive(sessionId);
    const { messages: savedMessages, result, resultVerification, error, taskPrompt } = payload.state;
    const display = new Set(['task', 'steer', 'steer_status', 'assignment', 'reply', 'error', 'result', 'leader_result', 'leader_report', 'approval_denied', 'coordinator_validation', 'interrupted', 'cancelled',
      'approval_request', 'approval_decision', 'consultation_request', 'privileged_request', 'subagent_review']);
    const saved = savedMessages.filter(message => display.has(message?.kind) && typeof message.text === 'string');
    if (typeof taskPrompt === 'string' && taskPrompt && !saved.some(message => message.kind === 'task')) saved.unshift({ kind: 'task', agentId: 'user', text: taskPrompt });
    const resultKind = resultVerification === 'leader-unverified' ? 'leader_result' : 'result';
    const lastTask = saved.findLastIndex(message => message.kind === 'task');
    const lastFinal = saved.findLastIndex(message => ['result', 'leader_result'].includes(message.kind));
    if (typeof result === 'string' && result && (lastFinal <= lastTask || saved[lastFinal]?.kind !== resultKind || saved[lastFinal]?.text !== result)) saved.push({ kind: resultKind, agentId: 'system', text: result });
    if (typeof error === 'string' && error && !saved.some(message => message.kind === 'error' && message.text === error)) saved.push({ kind: 'error', agentId: 'system', text: error });
    let index = Math.min(before ?? saved.length, saved.length), size = 0;
    const messages = [];
    while (index > 0 && messages.length < 48) {
      const { kind, text, at, agentId, target, requestId } = saved[index - 1];
      const body = text.length > 256 * 1024 ? text.slice(0, 256 * 1024) + '…' : text;
      if (messages.length && size + body.length > 256 * 1024) break;
      const start = saved.slice(0, index - 1).findLastIndex(message => message.kind === 'task');
      const acceptance = kind === 'leader_result' ? { workerAcceptanceRequired: turnWorkerAcceptanceRequired({ ...payload.state, messages: saved }, start, index - 1) } : {};
      messages.push({ kind, text: body, at, agentId, target, ...(includeRequestId && requestId ? { requestId } : {}), ...acceptance });
      size += body.length; index--;
    }
    // Only displayed messages, never agent context, role files, jobs or credentials.
    return { messages: messages.reverse(), before: index || null };
  }
  function archivePlan(record, payload) {
    let agents;
    try { agents = library(record.teamId, false, { resources: false }).agents; }
    catch { throw failure('Không đọc được thư viện team. Khôi phục thư viện trước khi mở phiên.'); }
    const original = new Map();
    const compatible = (saved, agent) => agent.provider === saved.provider && (agent.connectionMode || 'cli') === (saved.connectionMode || 'cli');
    const options = [];
    for (const saved of payload.job.members) {
      const agent = agents.find(agent => agent.id === saved.sourceId);
      const sameAccount = agent && compatible(saved, agent) && agent.accountId === saved.accountId;
      // A model/effort selection or a display name is not an agent identity.
      // Compare the original fingerprint using the archived display/preferences so
      // existing archives work too. Keep every identity/access/role check intact.
      const sameConfiguration = sameAccount && (archiveFingerprint(agent) === saved.fingerprint ||
        archiveFingerprint({ ...agent, name: saved.name, model: saved.model, effort: saved.effort }) === saved.fingerprint);
      if (sameConfiguration) original.set(saved.id, agent.id);
      else options.push({ id: saved.id, name: saved.name, provider: saved.provider,
        reason: sameAccount ? 'configuration' : agent ? 'identity' : 'unavailable' });
    }
    const assigned = new Set(original.values());
    for (const slot of options) {
      const saved = payload.job.members.find(member => member.id === slot.id);
      slot.options = agents.filter(agent => compatible(saved, agent) && !assigned.has(agent.id))
        .map(({ id, name, provider }) => ({ id, name, provider }));
    }
    return { original, options };
  }
  function archiveRequiresSudo(sessionId) {
    const record = records().find(row => row.sessionId === sessionId && row.archivedAt);
    if (!record) throw failure('Không tìm thấy phiên lưu trữ.', 404);
    return record.fullServerAccess !== false;
  }
  function archiveRestoreOptions(sessionId) {
    const { record, payload } = readArchive(sessionId);
    return { ...publicArchive(record), requiresSudo: record.fullServerAccess !== false, replacementsRequired: archivePlan(record, payload).options };
  }
  async function restoreArchive(sessionId, { replacements = {}, accountLocks = new Set() } = {}) {
    const { record, payload } = readArchive(sessionId), dir = runPath(record);
    const { original, options } = archivePlan(record, payload);
    if (!replacements || Array.isArray(replacements) || typeof replacements !== 'object' ||
        Object.keys(replacements).some(id => !options.some(slot => slot.id === id)) ||
        options.some(slot => !Object.hasOwn(replacements, slot.id) || !slot.options.some(agent => agent.id === replacements[slot.id]))) {
      throw Object.assign(failure('Chọn agent thay thế tương thích trước khi khôi phục.'), { replacementsRequired: options });
    }
    const sourceIds = payload.job.members.map(member => original.get(member.id) || replacements[member.id]);
    if (new Set(sourceIds).size !== sourceIds.length) throw failure('Mỗi vị trí cần một agent khác nhau.');
    const { name, cwd, coordinationPrompt, promptLanguage, members, command } = prepareRun({
      ...record, agentIds: sourceIds, leaderId: sourceIds[payload.job.members.findIndex(member => member.id === record.leaderId)],
      fullServerAccess: false, coordinationPrompt: payload.job.coordinationPrompt || defaultPrompt, promptLanguage: payload.job.promptLanguage,
    }, accountLocks, true, null, record.employeeRestricted === true, record.employeeTeamPolicy === true);
    for (const member of members) bindMemberProfile(member);
    const rebound = members.map((member, index) => {
      const saved = payload.job.members[index], same = original.has(saved.id);
      return { ...member, timeoutSeconds: agentTimeoutSeconds(saved.timeoutSeconds),
        ...(same ? { accessMode: record.employeeRestricted ? record.employeeTeamPolicy ? member.accessMode : 'default' : accessMode(saved.accessMode), ...(saved.sessionModelOverride === true ? { model: saved.model, effort: saved.effort, sessionModelOverride: true } : {}) } : {}),
        id: saved.id, archiveSourceId: member.id };
    });
    const job = { id: record.id, path: dir, teamId: record.teamId, dataDir, name, cwd, coordinationPrompt, promptLanguage, members: rebound, command,
      ...(record.employeeRestricted ? { employeeRestricted: true, ...(record.employeeTeamPolicy ? { employeeTeamPolicy: true } : {}) } : {}),
      leaderId: record.leaderId, fullServerAccess: false, leaderSubagentsEnabled: record.leaderSubagentsEnabled,
      leaderSubagentSettings: record.leaderSubagentSettings, leaderSubagentsRevision: randomUUID(), leaderSubagentModels: payload.job.leaderSubagentModels,
      prompt: payload.job.prompt, attachments: payload.job.attachments, taskOverride: payload.job.taskOverride, taskMission: payload.job.taskMission, ...(payload.job.startEmpty ? { startEmpty: true } : {}),
      harnessVersion: payload.job.harnessVersion, configurationRevision: payload.job.configurationRevision, contextRevision: payload.job.contextRevision };
    // Keep transcript slots stable; changed agents start with shared context instead of another identity's native session.
    const sessions = Object.fromEntries(Object.entries(payload.sessions).filter(([id]) => original.has(id)));
    const restoredState = { ...payload.state, agentSessions: payload.state.agentSessions.filter(agent => original.has(agent.id)) };
    const queueKey = 'prompt-queue:team:' + record.id;
    const updated = { ...record, archivedAt: undefined, pendingMemberPolicy: undefined, phase: 'stopped', fullServerAccess: false,
      members: rebound.map(exportMember), accountIds: [...new Set(rebound.map(member => member.accountId))],
      archiveReinitializations: options.map(slot => ({ id: slot.id, previousName: slot.name, replacementId: replacements[slot.id] })) };
    const files = new Map([['state.json', restoredState], ['agent-sessions.json', sessions], ['job.json', job]]);
    const sessionIds = new Set(Object.values(sessions).map(session => session.sessionId));
    for (const [file, value] of Object.entries(payload.api)) {
      if (apiFile(file) && sessionIds.has(file.slice(4, -5))) files.set(file, value);
    }
    let result;
    try {
      for (const [file, value] of files) writePrivate(join(dir, file), JSON.stringify(value));
      store.transaction(() => {
        store.set(queueKey, payload.queue);
        store.set('teamRuns', records().map(row => row.id === record.id ? updated : row));
      }, { mode: 'deferred' });
      result = resume(record.sessionId);
      restoring.add(record.id);
      let ready = false;
      for (let attempt = 0; attempt < 125; attempt++) {
        const saved = readJSON(join(dir, 'state.json'), {});
        const terminal = terminals.list().find(row => row.id === result.session.id);
        if (terminal?.status === 'running' && Number.isInteger(saved.runnerPid) && ['idle', 'paused'].includes(saved.status)) {
          ready = true; break;
        }
        if (!terminal || terminal.statusKnown !== false && terminal.status === 'stopped') break;
        await delay(40);
      }
      if (!ready) throw failure('Team chưa nạp xong hội thoại. Bản lưu trữ vẫn được giữ.');
    } catch (error) {
      if (result?.session) terminals.remove(result.session.id);
      store.set('teamRuns', records().map(row => row.id === record.id ? record : row));
      store.set(queueKey, null);
      for (const file of files.keys()) rmSync(join(dir, file), { force: true });
      throw error;
    } finally { restoring.delete(record.id); }
    rmSync(archivePath(record), { force: true });
    return { ...result, sessionId: record.sessionId, run: state(findRun(record.sessionId), true) };
  }

  function state(record, includeMessages = false, sessions = terminals.list()) {
    let saved;
    try { saved = JSON.parse(readFileSync(join(dataDir, 'team-runs', record.id, 'state.json'), 'utf8')); }
    catch { saved = { status: 'running', messages: [] }; }
    const terminalId = record.terminalId || record.sessionId;
    const session = sessions.find(row => row.id === terminalId);
    if (['running', 'idle', 'paused', 'pausing'].includes(saved.status) && session?.status !== 'running' && session?.statusKnown !== false) saved.status = 'stopped';
    const pauseRequested = existsSync(join(dataDir, 'team-runs', record.id, 'pause.json'));
    let status = pauseRequested && ['running', 'idle'].includes(saved.status) ? 'pausing' : saved.status;
    if (session?.status !== 'running' && ['stopped', 'hibernated'].includes(record.phase)) status = record.phase;
    // Old hibernated records use the same resumable pause as a manual stop.
    if (status === 'hibernated') status = 'stopped';
    if (['completed','cancelled'].includes(status)) status = session?.status === 'running' ? 'idle' : 'stopped';
    const path = join(dataDir, 'team-runs', record.id), jobFile = join(path, 'job.json');
    let prompt;
    if (!record.firstQuestion && !saved.messages?.some(message => message.kind === 'task')) {
      try { prompt = JSON.parse(readFileSync(jobFile, 'utf8')).prompt; } catch {}
    }
    const firstQuestion = record.startEmpty && !saved.messages?.some(message => message.kind === 'task') ? null : teamFirstQuestion({ ...record, messages: saved.messages, prompt });
    const savedQueue=createPromptQueue(store,'team:'+record.id).read();
    const reserved=savedQueue.active;
    const directPrompt=reserved?.directDispatch&&!saved.messages?.some(m=>m.kind==='task'&&m.requestId===reserved.id)?{id:reserved.id,text:reserved.text,at:reserved.createdAt}:null;
    const pending = existsSync(join(path, 'next-prompt.json')) || Boolean(directPrompt);
    const awaitingInput = status === 'paused' && !savedQueue.active;
    const configurationLocked = !['stopped', 'hibernated'].includes(status) && !awaitingInput && (['running', 'paused', 'pausing'].includes(status) || pending || pauseRequested);
    const lastActiveAt = Math.max(record.lastActiveAt || Date.parse(record.createdAt) || 0, statSync(join(path, 'state.json'), { throwIfNoEntry: false })?.mtimeMs || 0, statSync(jobFile, { throwIfNoEntry: false })?.mtimeMs || 0);
    const pendingPolicy = record.pendingMemberPolicy && saved.configurationRevision !== record.pendingMemberPolicy.revision && session?.status === 'running';
    if(includeMessages && saved.liveActivity){
      const visibleMembers=pendingPolicy&&['running','pausing'].includes(status)?record.pendingMemberPolicy.previousMembers:record.members;
      saved.liveActivity=sanitizeLiveActivity(saved.liveActivity,{cwd:record.cwd,requestId:saved.requestId,agentIds:(visibleMembers||[]).map(member=>member.id)});
    }
    const visibleMembers = pendingPolicy && ['running', 'pausing'].includes(status) ? record.pendingMemberPolicy.previousMembers : record.members;
    const roster = sessionRoster(record, visibleMembers, record.leaderId);
    const repairRequired = roster.removed.length > 0;
    return { ...record, removedSessionMemberKeys: undefined, ...(visibleMembers ? { members: roster.members, leaderId: roster.leaderId } : {}), ...(repairRequired ? { historicalMembers: [...(record.historicalMembers || []), ...roster.removed], requiresMemberConfiguration: true } : {}), pendingMemberPolicy: undefined, memberPolicyPending: Boolean(pendingPolicy), terminalId, firstQuestion, lastActiveAt, hasTerminal: Boolean(session), canContinue: existsSync(jobFile), pending, ...(includeMessages ? {...saved,directPrompt} : {}), status, configurationLocked, pauseSupported: Boolean(saved.pauseSupported), pauseRequested };
  }
  function completions(since) {
    return records().flatMap(record => {
      if (record.archivedAt || archiving.has(record.id) || restoring.has(record.id)) return [];
      const path = join(dataDir, 'team-runs', record.id, 'state.json');
      try {
        if (statSync(path).mtimeMs < since) return [];
        const { messages } = JSON.parse(readFileSync(path, 'utf8'));
        return (messages || []).slice(-128).filter(message => ['result', 'leader_result'].includes(message.kind)).map(message => {
          const agent = record.members?.find(member => member.id === message.agentId);
          return { id: record.sessionId, at: Date.parse(message.at), sessionTitle: record.name, agentName: agent?.name, provider: agent?.provider, response: message.text, ...(message.kind === 'leader_result' ? { resultVerification: 'leader-unverified' } : {}) };
        });
      } catch { return []; }
    });
  }
  function busy(accountId) {
    const account = accounts.get(accountId);
    const active = new Set(terminals.list().filter(session => session.status === 'running' || account?.provider === 'gemini' && session.statusKnown === false).map(session => session.id));
    const matches = id => id === accountId || account?.provider === 'gemini' && accounts.get(id)?.provider === 'gemini' && antigravityProfileKey(accounts, accounts.get(id)) === antigravityProfileKey(accounts, account);
    return records().some(record => [...record.accountIds, ...(record.pendingMemberPolicy && state(record).memberPolicyPending ?
      record.pendingMemberPolicy.previousAccountIds : [])].some(matches) && (
      archiving.has(record.id) || restoring.has(record.id) ||
      !record.archivedAt && active.has(record.terminalId || record.sessionId) &&
      (account?.provider === 'gemini' || ['running', 'idle', 'paused', 'pausing'].includes(state(record).status) || existsSync(join(dataDir, 'team-runs', record.id, 'next-prompt.json')))
    ));
  }
  function prepareRun(input, accountLocks, creating = false, modelOverrides = null, employeeRestricted = false, employeeTeamPolicy = false) {
    if (input.leaderSubagentsEnabled !== undefined && typeof input.leaderSubagentsEnabled !== 'boolean') throw new Error('Tùy chọn subagents không hợp lệ.');
    subagentSettings(input.leaderSubagentSettings);
    const name = text(input.name, 'Tên phiên', 80);
    const cwd = directory(input.cwd);
    const coordinationPrompt = validateCoordinationRule(input.coordinationPrompt);
    const promptLanguage = input.promptLanguage ?? 'vi';
    if (!['vi', 'en'].includes(promptLanguage)) throw new Error('Ngôn ngữ prompt phải là vi hoặc en.');
    if (!Array.isArray(input.agentIds) || input.agentIds.length < (employeeRestricted ? 1 : 2) || input.agentIds.length > 10 || new Set(input.agentIds).size !== input.agentIds.length) throw new Error(employeeRestricted ? 'Chọn Leader và tối đa 9 nhân viên khác.' : 'Chọn từ 2 đến 10 folder agent khác nhau.');
    const catalog = library(input.teamId, false, { resources: false });
    if (catalog.leaderId && input.leaderId !== catalog.leaderId)
      throw Object.assign(new Error('Leader của team đã thay đổi. Mở lại cấu hình phiên.'), { status: 409 });
    let members = input.agentIds.map(id => {
      const agent = catalog.agents.find(row => row.id === id);
      if (!agent) throw new Error(`Folder agent không hợp lệ: ${String(id).slice(0, 80)}. Tải lại thư viện để kiểm tra.`);
      const account = accounts.get(agent.accountId);
      if (account.archivedAt) throw new Error(`Tài khoản ${account.name} đã bị xóa. Chọn tài khoản đang kết nối trước khi mở phiên.`);
      const command = account.connectionMode === 'api' ? process.execPath : accounts.cliCommand(account);
      if (!command) throw new Error(`${providers[account.provider].name} chưa được cài trên Mac.`);
      return { ...agent, libraryAccessMode: agent.accessMode, ...(employeeRestricted ? employeeTeamPolicy ? {} : { accessMode: 'default' } : id === catalog.leaderId && id === input.leaderId ? { accessMode: 'full-access' } : {}), command, scope: accounts.environment(account), args: accounts.args(account) };
    });
    members = memberPolicies(members, input.leaderId, input.memberSettings, { forceLeader: !employeeRestricted && catalog.leaderId === input.leaderId, modelOverrides });
    folders.assertAvailable(members.map(member => accounts.get(member.accountId)), input.teamId || 'legacy', catalog.path);
    if (!members.some(member => member.id === input.leaderId)) throw new Error('Trưởng nhóm phải thuộc các agent đã chọn.');
    const active = terminals.list().filter(session => session.status === 'running');
    if ((creating && active.length >= 32) || members.some(member => accountLocks.has(member.accountId) || active.some(session => session.accountId === member.accountId && ['login', 'logout', 'check', 'install'].includes(session.kind)))) {
      const error = new Error('Tối đa 32 phiên; tài khoản thành viên cần hoàn tất đăng nhập/đăng xuất trước.');
      error.status = 409; throw error;
    }
    if (input.fullServerAccess && members.some(member => member.connectionMode === 'api')) throw new Error('Quyền sudo theo phiên chỉ hỗ trợ agent kết nối CLI.');
    const command = members.find(member => member.id === input.leaderId).command;
    return { name, cwd, coordinationPrompt, promptLanguage, members, command, catalog };
  }
  function bindMemberProfile(member) {
    const account = accounts.get(member.accountId);
    const home = resourceHome(member.provider, accounts.configPath(account));
    member.systemProfile = account.system;
    if (!account.system) member.resourceHome = home;
    if (!account.system && member.provider === 'codex' && member.connectionMode !== 'api') member.args = [...member.args, ...preparedCodexArgs(home)];
    member.skillsPaths = account.system ? [] : [join(home, formats[member.provider].skills)];
    delete member.skillsPath;
    for (const field of Object.values(sharedProviderFields)) delete member[field];
    member.sharedInstructions = '';
    member.sharedResourcePath = '';
  }
  function start(input, accountLocks, sudoEnvironment = null, modelOverrides = null, policy = null) {
    const employeeRestricted = policy?.employeeRestricted === true;
    const employeeTeamPolicy = employeeRestricted && policy?.employeeTeamPolicy === true;
    if (employeeRestricted && ((!employeeTeamPolicy && (input.fullServerAccess || sudoEnvironment)) || input.memberSettings !== undefined || (input.leaderSubagentsEnabled && policy?.allowLeaderSupport !== true))) throw new Error('Employee task không được cấp quyền nâng cao.');
    if (input.fullServerAccess && !sudoEnvironment) throw new Error('Cần xác thực mật khẩu sudo trước khi tạo phiên toàn quyền.');
    // All sessions can wait for their first message; legacy clients may still send a prompt.
    const startEmpty = input.prompt === undefined || input.prompt === '';
    if (startEmpty && (input.attachments?.length || input.mediaAttachments !== undefined &&
      (!Array.isArray(input.mediaAttachments) || input.mediaAttachments.length))) throw new Error('Gửi tệp đính kèm trong tin nhắn đầu tiên của phiên.');
    const missionPrompt = startEmpty ? '' : text(input.prompt, 'Nhiệm vụ', 6000);
    let prompt = missionPrompt;
    if (!Array.isArray(input.attachments || []) || (input.attachments || []).length > attachmentCount) throw new Error('Mỗi lượt hỗ trợ tối đa 10 đính kèm.');
    const { name, cwd, coordinationPrompt, promptLanguage, members, command } = prepareRun(input, accountLocks, true, modelOverrides, employeeRestricted, employeeTeamPolicy);
    for (const member of members) bindMemberProfile(member);
    const id = randomUUID();
    const path = join(dataDir, 'team-runs', id);
    const imageStore = createImageStore(dataDir, scopeId => scopeId === id ? { key: id, active: true } : null);
    let attachments, published;
    try {
      published = createSessionAttachments(dataDir).publish(id, input.mediaAttachments);
      attachments = (input.attachments || []).map(item => {
        if (!item || typeof item.dataUrl !== 'string' || item.file !== undefined && typeof item.file !== 'boolean') throw new Error('Đính kèm không hợp lệ.');
        return imageStore[item.file ? 'uploadFile' : 'upload']({ scopeId: id, name: item.name, dataUrl: item.dataUrl });
      });
      attachments.push(...published.items);
      if (attachments.length > attachmentCount) throw new Error('Mỗi lượt hỗ trợ tối đa 10 đính kèm.');
      if (attachments.length) prompt = text(attachmentPrompt(prompt, attachments), 'Nhiệm vụ', 6000);
    } catch (error) { published?.rollback(); imageStore.clear(id); throw error; }
    try {
      mkdirSync(path, { recursive: true, mode: 0o700 });
      const job = { id, name, cwd, prompt, attachments, ...(employeeRestricted ? { employeeRestricted: true, ...(employeeTeamPolicy ? { employeeTeamPolicy: true } : {}) } : {}), ...(startEmpty ? { startEmpty: true } : { taskMission: { prompt: missionPrompt, attachments: attachments.map(resolvedMissionAttachment), revision: randomUUID() } }), coordinationPrompt, promptLanguage, dataDir, harnessVersion, leaderSubagentsEnabled: input.leaderSubagentsEnabled === true, leaderSubagentSettings: subagentSettings(input.leaderSubagentSettings), leaderSubagentModels: input.leaderSubagentModels || [], leaderSubagentsRevision: randomUUID(), fullServerAccess: input.fullServerAccess === true, ...(sudoEnvironment ? { sudoEnvironment } : {}), leaderId: input.leaderId, members, command, path, teamId: input.teamId || 'legacy' };
      writeFileSync(join(path, 'job.json'), JSON.stringify(job), { mode: 0o600 });
      if (startEmpty) writeFileSync(join(path, 'state.json'), JSON.stringify({
        status: 'idle', revision: 0, messages: [], result: null, error: null, agentSessions: [],
        configurationSupported: true, sessionModelUpdatesSupported: true, promptControlsVersion: 1, directPromptVersion: 1,
        teamCancelVersion: 1, teamBrowserVersion: 1, steerStatusSupported: true, memberPolicySupported: true, leaderSubagentsSupported: true,
        leaderSubagentSettingsSupported: true, pauseSupported: true, diagnosticsVersion: 1, promptPolicyVersion: teamPromptVersion,
        promptFormatVersion: teamPromptFormatVersion, questionReviewVersion, accessPolicyVersion: teamAccessVersion,
        promptLogVersion, liveActivityVersion: teamLiveActivityVersion,
      }), { mode: 0o600 });
      const leader = members.find(member => member.id === input.leaderId);
      const session = terminals.create({ name: `Team · ${name}`.slice(0, 80), provider: leader.provider, cwd, accountId: leader.accountId }, 'team', { command: process.execPath, args: [fileURLToPath(new URL('./team-runner.js', import.meta.url)), join(path, 'job.json')] });
      const run = { id, sessionId: session.id, name, ...(employeeRestricted ? { employeeRestricted: true, ...(employeeTeamPolicy ? { employeeTeamPolicy: true } : {}) } : {}), ...(startEmpty ? { startEmpty: true } : {}), firstQuestion: startEmpty ? null : prompt, lastActiveAt: now(), cwd, fullServerAccess: job.fullServerAccess, leaderSubagentsEnabled: job.leaderSubagentsEnabled, leaderSubagentSettings: job.leaderSubagentSettings, teamId: input.teamId || 'legacy', createdAt: session.createdAt, leaderId: leader.id, members: members.map(exportMember), accountIds: [...new Set(members.map(member => member.accountId))] };
      store.set('teamRuns', [run, ...records()]);
      published.release();
      return { session, run: { ...run, status: startEmpty ? 'idle' : 'running' } };
    } catch (error) { published.rollback(); imageStore.clear(id); rmSync(path, { recursive: true, force: true }); throw error; }
  }
  function findRun(sessionId, allowArchived = false) {
    const record = records().find(row => row.sessionId === sessionId || row.terminalId === sessionId);
    if (!record) { const error = new Error('Không tìm thấy phiên team.'); error.status = 404; throw error; }
    if (removing.has(record.id)) throw Object.assign(new Error('Phiên team đang được xóa.'), { status: 409 });
    if (archiving.has(record.id) || restoring.has(record.id) || record.archivedAt && !allowArchived) throw failure('Phiên team đang được lưu trữ hoặc đã lưu trữ.');
    return record;
  }
  async function memberUsage(sessionId, agentId) {
    const record = findRun(sessionId), path = join(dataDir, 'team-runs', record.id);
    const job = JSON.parse(readFileSync(join(path, 'job.json'), 'utf8'));
    const member = job.members.find(member => member.id === agentId);
    if (!member) throw Object.assign(new Error('Không tìm thấy agent trong phiên team.'), { status: 404 });
    const leader = member.id === job.leaderId;
    const mode = executionAccess(member, job, leader);
    return { sessionId: record.sessionId, sessionName: job.name || record.name, agentId, provider: member.provider || 'codex',
      configuration: { role: leader ? 'leader' : 'member', instructions: member.instructions || '', model: member.model || 'default', effort: member.effort || null, accessMode: mode, readOnly: leader && mode !== 'full-access' },
      ...await readAgentSessionTokens({ ...job, path }, agentId) };
  }
  async function requestTokens(sessionId) {
    const record = findRun(sessionId), path = join(dataDir, 'team-runs', record.id);
    const job = JSON.parse(readFileSync(join(path, 'job.json'), 'utf8'));
    const saved = JSON.parse(readFileSync(join(path, 'state.json'), 'utf8'));
    return readTeamRequestTokens({ ...job,path },saved.messages);
  }
  function promptLog(sessionId, entryId) {
    const record = findRun(sessionId);
    return readPromptLog(join(dataDir, 'team-runs', record.id), entryId);
  }
  function touch(sessionId) {
    if (records().some(record => (record.sessionId === sessionId || record.terminalId === sessionId) && removing.has(record.id)) || archiveStatus(sessionId)) return;
    const record = findRun(sessionId);
    store.set('teamRuns', records().map(row => row.id === record.id ? { ...row, lastActiveAt: now() } : row));
  }
  function stop(sessionId, phase = 'stopped') {
    const record = findRun(sessionId), current = state(record, true);
    terminals.remove(record.terminalId || record.sessionId);
    if (phase === 'stopped') promptQueue(sessionId).pause(['running', 'pausing'].includes(current.status));
    const updated = { ...record, phase, phaseChangedAt: now(), lastActiveAt: now() };
    store.set('teamRuns', records().map(row => row.id === record.id ? updated : row));
    return { run: state(updated, true) };
  }
  async function removeRuntime(terminalId) {
    const record = findRun(terminalId);
    if ((record.terminalId || record.sessionId) !== terminalId) return false;
    const ownedPane = () => terminals.list().find(row => row.id === terminalId && row.kind === 'team');
    const terminal = ownedPane();
    if (!terminal) return false;
    if (terminal.statusKnown === false) throw failure('Chưa xác nhận được trạng thái tiến trình team.');
    const pid = terminal.pid;
    const runner = fileURLToPath(new URL('./team-runner.js', import.meta.url));
    const job = join(runPath(record), 'job.json');
    const expected = [process.execPath, runner, job].join(' ');
    const stillOwnsRunner = () => {
      if (!Number.isSafeInteger(pid) || pid <= 1 || pid === process.pid) return false;
      try {
        return execFileSync('/bin/ps', ['-ww', '-p', String(pid), '-o', 'command='], {
          encoding: 'utf8', timeout: 1000, stdio: ['ignore', 'pipe', 'ignore'],
        }).trim() === expected;
      } catch { return false; }
    };
    const queue = promptQueue(terminalId);
    removing.add(record.id);
    try {
      // Closing the tty first can leave detached provider CLIs alive on macOS.
      // Signal only the job-specific runner independently verified both as the
      // owned tmux pane PID and by its exact OS command line.
      if (terminal.status === 'running' && stillOwnsRunner()) {
        try { process.kill(pid, 'SIGTERM'); } catch (error) { if (error.code !== 'ESRCH') throw error; }
        for (let i = 0; i < 100 && stillOwnsRunner(); i++) await delay(20);
        if (stillOwnsRunner()) throw failure('Agent chưa dừng hoàn toàn. Thử dừng phiên lại.');
        const remainingPane = ownedPane();
        if (remainingPane?.statusKnown === false || remainingPane?.pid && remainingPane.pid !== pid) {
          throw failure('Tiến trình team đã thay đổi. Thử dừng phiên lại.');
        }
      }
      if (!terminals.remove(terminalId)) return false;
      queue.clear();
      return true;
    } finally { removing.delete(record.id); }
  }
  async function remove(sessionId) {
    const record = findRun(sessionId, true), current = record.archivedAt ? { terminalId: record.terminalId || record.sessionId } : state(record, true);
    removing.add(record.id);
    try {
      terminals.remove(current.terminalId);
      // Let the runner finish saving and updating its queue before deleting either.
      if (current.hasTerminal && Number.isInteger(current.runnerPid) && current.runnerPid > 0) {
        let exited = false;
        for (let attempt = 0; attempt < 100; attempt++) {
          try { process.kill(current.runnerPid, 0); }
          catch (error) { if (error.code !== 'ESRCH') throw error; exited = true; break; }
          await delay(20);
        }
        if (!exited) throw Object.assign(new Error('Agent chưa dừng hoàn toàn. Thử xóa phiên lại.'), { status: 409 });
      }
      rmSync(join(dataDir, 'team-runs', record.id), { recursive: true, force: true, maxRetries: 3, retryDelay: 20 });
      const imageScopeIds = [...new Set([record.id, record.sessionId, current.terminalId])];
      store.settings.delete('prompt-queue:team:' + record.id);
      clearSessionReviews(store, imageScopeIds);
      store.set('teamRuns', records().filter(row => row.id !== record.id));
      return { imageScopeIds };
    } finally { removing.delete(record.id); }
  }
  function sweepIdle() {
    const runs = records(), events = [];
    if (!runs.length) return events;
    const sessions = terminals.list();
    for (const record of runs) {
      if (removing.has(record.id) || record.archivedAt || archiving.has(record.id) || restoring.has(record.id)) continue;
      const current = state(record, true, sessions), session = sessions.find(row => row.id === current.terminalId);
      if (!current.canContinue || session?.statusKnown === false) continue;
      if (current.status !== 'idle') continue;
      const queue = promptQueue(record.sessionId).read();
      if (queue.active || !queue.waiting && (current.pending || !queue.paused && queue.items.some(item => !item.editing && !item.error))) continue;
      if (now() - current.lastActiveAt < teamIdlePauseAfter) continue;
      stop(record.sessionId); events.push({ id: current.terminalId, action: 'stop' });
    }
    return events;
  }
  function missionFor(record, job) {
    const images = createImageStore(dataDir, scopeId => scopeId === record.id ? { key: record.id, active: true } : null);
    return teamMission(job, source => {
      try { return resolvedMissionAttachment(images.attachments(record.id, [{ source }])[0]); }
      catch { return null; }
    });
  }
  function taskConfiguration(record, job) {
    const mission = missionFor(record, job);
    return { taskPrompt: mission.prompt, taskAttachments: mission.attachments, taskRevision: mission.revision };
  }
  function currentTaskRequestId(record, job) {
    let saved;
    try { saved = JSON.parse(readFileSync(join(dataDir, 'team-runs', record.id, 'state.json'), 'utf8')); } catch { saved = {}; }
    const active = promptQueue(record.sessionId).read().active;
    const last = saved.messages?.findLast(message => message.kind === 'task');
    return saved.harness?.currentRequestId || saved.requestId || active?.continuationOf || active?.id || last?.at || job.id || record.id;
  }
  function withTaskAttachments(record, input, save) {
    const published = createSessionAttachments(dataDir).publish(record.id, input.mediaAttachments);
    try {
      if ((published.items.length || input.taskAttachmentSources !== undefined) && typeof input.taskPrompt !== 'string') throw new Error('Nhiệm vụ của team không hợp lệ.');
      const result = save({ ...input, publishedTaskAttachments: published.items.map(resolvedMissionAttachment) });
      published.release();
      return result;
    } catch (error) { published.rollback(); throw error; }
  }
  function prepareTaskUpdate(record, job, input) {
    if (input.taskPrompt === undefined) return { job, updates: [] };
    if (job.startEmpty) throw new Error('Phiên này nhận nhiệm vụ qua hội thoại. Gửi tin nhắn cho team.');
    const current = taskConfiguration(record, job);
    if (input.taskRevision !== current.taskRevision) throw Object.assign(new Error('Nhiệm vụ đã thay đổi. Mở lại cấu hình phiên để tải bản mới.'), { status: 409 });
    const cleanPrompt = text(input.taskPrompt, 'Nhiệm vụ của team', 6000);
    const retained = input.taskAttachmentSources === undefined ? current.taskAttachments.map(item => item.source) : input.taskAttachmentSources;
    if (!Array.isArray(retained) || retained.length > attachmentCount || new Set(retained).size !== retained.length || retained.some(source => !current.taskAttachments.some(item => item.source === source))) throw new Error('Đính kèm nhiệm vụ không hợp lệ.');
    const attachments = [...new Map([...retained.map(source => current.taskAttachments.find(item => item.source === source)), ...(input.publishedTaskAttachments || [])].map(item => [item.source, item])).values()];
    if (attachments.length > attachmentCount) throw new Error('Mỗi nhiệm vụ hỗ trợ tối đa 10 đính kèm.');
    if (cleanPrompt === current.taskPrompt && JSON.stringify(attachments) === JSON.stringify(current.taskAttachments)) return { job, updates: [] };
    const prompt = text(attachmentPrompt(cleanPrompt, attachments), 'Nhiệm vụ của team', 6000);
    const marker = join(dataDir, 'team-runs', record.id, 'steer.json');
    if (existsSync(marker)) throw Object.assign(new Error('Trưởng nhóm đang nhận yêu cầu steer trước.'), { status: 409 });
    const revision = randomUUID(), taskRequestId = currentTaskRequestId(record, job);
    let runtimeAttachments;
    try {
      runtimeAttachments = createImageStore(dataDir, scopeId => scopeId === record.id ? { key: record.id, active: true } : null).attachments(record.id, attachments);
    } catch { throw new Error('Không còn tệp đính kèm nhiệm vụ. Bỏ tệp không còn tồn tại hoặc tải lại trước khi lưu.'); }
    return { job: { ...job, taskMission: { prompt: cleanPrompt, attachments, revision }, taskOverride: { requestId: taskRequestId, prompt, revision } },
      updates: [{ file: marker, exclusive: true, original: null, content: JSON.stringify({ steerId: randomUUID(), text: cleanPrompt, prompt, attachments: runtimeAttachments, replaceTask: true, taskRequestId }) }] };
  }
  // A saved execution snapshot is also historical evidence. Keep the old job
  // and transcript intact until an administrator saves the repaired roster,
  // but never present removed identities as selectable or restart them.
  function sessionRoster(record, members, leaderId) {
    const team = folders.list().find(row => row.id === (record.teamId || 'legacy'));
    const excluded = team ? store.get('teamExcludedAgents:' + team.agentsPath) || [] : [];
    const removedKeys = new Set(record.removedSessionMemberKeys || []);
    const available = (members || []).filter(member => {
      if (removedKeys.has(JSON.stringify([member.id, member.accountId]))) return false;
      const account = accounts.get(member.accountId);
      if (!account || account.archivedAt) return false;
      return !excluded.some(row => row.accountId === member.accountId &&
        basename(row.path || '') === memberKey(member));
    });
    const removed = (members || []).filter(member => !available.includes(member));
    const leader = available.find(member => member.id === leaderId);
    return { members: available, removed, leaderId: leader?.id || null };
  }
  const repairMessage = 'Agent của phiên đã bị gỡ. Mở Cấu hình phiên để chọn lại Leader và thành viên trước khi tiếp tục.';
  function assertSessionRoster(record, job) {
    const roster = sessionRoster(record, job?.members || record.members, job?.leaderId || record.leaderId);
    if (roster.removed.length || (record.members?.length && !roster.leaderId)) throw failure(repairMessage);
  }
  function configuration(sessionId) {
    const record = findRun(sessionId), path = join(dataDir, 'team-runs', record.id, 'job.json');
    if (!existsSync(path)) { const error = new Error('Không còn cấu hình của phiên này.'); error.status = 410; throw error; }
    const job = JSON.parse(readFileSync(path, 'utf8'));
    const { taskPrompt, taskRevision, taskAttachments } = taskConfiguration(record, job);
    const roster = sessionRoster(record, job.members, job.leaderId);
    return { taskPrompt, taskRevision, taskAttachments, startEmpty: job.startEmpty === true, name: job.name, cwd: job.cwd, coordinationPrompt: effectiveCoordinationRule(job.coordinationPrompt), promptLanguage: job.promptLanguage || 'vi', leaderSubagentsEnabled: job.leaderSubagentsEnabled === true, leaderSubagentSettings: subagentSettings(job.leaderSubagentSettings), leaderSubagentsRevision: job.leaderSubagentsRevision || 'initial', fullServerAccess: Boolean(job.fullServerAccess), leaderId: roster.members.find(member => member.id === roster.leaderId)?.archiveSourceId || roster.leaderId, agentIds: roster.members.map(memberKey), members: roster.members.map(member => ({ ...publicMember(member), ...sessionModelMeta(member) })), requiresMemberConfiguration: roster.removed.length > 0, revision: job.configurationRevision || 'initial' };
  }
  const subagentCatalogs = new Map();
  async function resolveSubagentOptions(leader, selectedModel) {
    const key = JSON.stringify([leader.accountId, leader.revision, leader.model, selectedModel]);
    const cached = subagentCatalogs.get(key);
    if (cached && Date.now() - cached.at < 300_000) return cached.value;
    let catalog = [], warning;
    try {
      const account = accounts.get(leader.accountId);
      if (leader.connectionMode !== 'api' && account) {
        if (leader.provider === 'codex') catalog = await modelCatalog(account);
        else catalog = await inspectAgentModelOptions({ ...leader, command: accounts.cliCommand(account), args: accounts.args(account), scope: accounts.environment(account) }, leader.cwd || dataDir, selectedModel);
      }
    } catch { warning = 'Không tải được danh sách model/effort. Có thể dùng Mặc định hoặc cấu hình hiện tại của leader.'; }
    const value = { provider: leader.provider, models: subagentModelChoices(leader, catalog), ...(warning ? { warning } : {}) };
    if (!warning) subagentCatalogs.set(key, { at: Date.now(), value });
    return value;
  }
  async function leaderSubagentOptions(leaderId, teamId, model) {
    return resolveSubagentOptions(getAgent(leaderId, teamId), model);
  }
  async function sessionSubagentOptions(sessionId, model) {
    const record = findRun(sessionId), job = JSON.parse(readFileSync(join(dataDir, 'team-runs', record.id, 'job.json'), 'utf8'));
    return resolveSubagentOptions({ ...job.members.find(member => member.id === job.leaderId), cwd: job.cwd }, model);
  }
  async function leaderSubagentModels(leaderId, teamId, value) {
    const settings = subagentSettings(value);
    const { models } = await leaderSubagentOptions(leaderId, teamId, settings.model);
    subagentChoices(models, settings);
    return models;
  }
  async function setLeaderSubagents(sessionId, input) {
    if (!input || typeof input.enabled !== 'boolean' || Object.keys(input).some(key => !['enabled', 'revision', 'settings', 'taskPrompt', 'taskRevision', 'taskAttachmentSources', 'mediaAttachments', 'agentIds', 'memberSettings', 'memberRevision', 'coordinationPrompt'].includes(key))) throw new Error('Tùy chọn subagents không hợp lệ.');
    const record = findRun(sessionId), file = join(dataDir, 'team-runs', record.id, 'job.json');
    if (!existsSync(file)) { const error = new Error('Không còn cấu hình của phiên này.'); error.status = 410; throw error; }
    const original = readFileSync(file, 'utf8'), job = JSON.parse(original);
    assertSessionRoster(record, job);
    if (input.revision !== (job.leaderSubagentsRevision || 'initial')) { const error = new Error('Cấu hình subagents đã thay đổi. Mở lại hộp cấu hình.'); error.status = 409; throw error; }
    const leader = job.members.find(member => member.id === job.leaderId);
    const editsMembers = input.agentIds !== undefined || input.memberSettings !== undefined;
    const editsRule = input.coordinationPrompt !== undefined;
    if ((editsMembers || editsRule) && input.memberRevision !== (job.configurationRevision || 'initial')) throw failure('Cấu hình thành viên đã thay đổi. Mở lại hộp cấu hình.');
    const coordinationPrompt = editsRule ? validateCoordinationRule(input.coordinationPrompt) : job.coordinationPrompt;
    const ruleChanged = editsRule && coordinationPrompt !== effectiveCoordinationRule(job.coordinationPrompt);
    const modelOverrides = editsMembers ? await validateSessionModelOverrides(input, sessionId) : new Map();
    const members = editsMembers ? nextSessionMembers(job, input, modelOverrides) : job.members;
    const policyShape = rows => rows.map(({ id, accountId, accessMode }) => [id, accountId, accessMode]);
    const modelOnly = modelOverrides.size > 0 && !ruleChanged && JSON.stringify(policyShape(members)) === JSON.stringify(policyShape(job.members));
    if (modelOverrides.size && !modelOnly) throw failure('Lưu thay đổi thành viên, quyền hoặc rule riêng trước khi đổi model/effort để giữ lịch sử native.');
    const membersChanged = editsMembers && JSON.stringify(members.map(publicMember)) !== JSON.stringify(job.members.map(publicMember));
    const settings = subagentSettings(input.settings, subagentSettings(job.leaderSubagentSettings));
    const policyChanged = input.enabled !== (job.leaderSubagentsEnabled === true) || JSON.stringify(settings) !== JSON.stringify(subagentSettings(job.leaderSubagentSettings));
    const models = policyChanged && input.enabled ? (await resolveSubagentOptions(leader, settings.model)).models : job.leaderSubagentModels || [];
    if (policyChanged && input.enabled) subagentChoices(models, settings);
    if (readFileSync(file, 'utf8') !== original) throw failure('Cấu hình đã thay đổi. Mở lại hộp cấu hình.');
    recheckSavedModels(job.members, modelOverrides);
    requireModelEditRunner(record, modelOverrides);
    const { task, next } = withTaskAttachments(record, input, fields => {
      const task = prepareTaskUpdate(record, job, fields);
      if (readFileSync(file, 'utf8') !== original) { const error = new Error('Cấu hình đã thay đổi. Mở lại hộp cấu hình.'); error.status = 409; throw error; }
      const nextConfigurationRevision = randomUUID();
      const next = { ...task.job, leaderSubagentsEnabled: input.enabled, leaderSubagentSettings: settings, leaderSubagentModels: models, leaderSubagentsRevision: randomUUID(),
        coordinationPrompt, ...(membersChanged || ruleChanged ? { members, configurationRevision: nextConfigurationRevision, contextRevision: modelOnly ? contextRevision(job) : nextConfigurationRevision } : {}) };
      const content = JSON.stringify(next);
      replaceFiles([{ file, original, content }, ...task.updates]);
      try { store.set('teamRuns', records().map(row => row.id === record.id ? { ...row, leaderSubagentsEnabled: input.enabled, leaderSubagentSettings: settings,
        ...(membersChanged ? { members: members.map(exportMember), accountIds: [...new Set(members.map(member => member.accountId))],
          pendingMemberPolicy: { revision: next.configurationRevision, previousMembers: state(record, true).members || job.members.map(exportMember), previousAccountIds: [...new Set([...(state(record).memberPolicyPending ? record.pendingMemberPolicy.previousAccountIds : []), ...record.accountIds])] } } : ruleChanged && record.pendingMemberPolicy ? { pendingMemberPolicy: state(record, true).memberPolicyPending ? { ...record.pendingMemberPolicy, revision: next.configurationRevision } : undefined } : {}) } : row)); }
      catch (error) { replaceFiles([{ file, original: content, content: original }]); for (const update of task.updates) if (existsSync(update.file) && readFileSync(update.file, 'utf8') === update.content) rmSync(update.file, { force: true }); throw error; }
      return { task, next };
    });
    const current = state(findRun(sessionId), true);
    const { taskPrompt, taskRevision, taskAttachments } = taskConfiguration(record, next);
    return { taskChanged: task.updates.length > 0, membersChanged, ruleChanged, taskPrompt, taskRevision, taskAttachments, enabled: input.enabled, settings, revision: next.leaderSubagentsRevision, memberRevision: next.configurationRevision || 'initial', deferred: !current.leaderSubagentSettingsSupported && ['running', 'pausing'].includes(current.status) };
  }
  function updateConfiguration(sessionId, input, accountLocks, sudoEnvironment = null, modelOverrides = new Map()) {
    const record = findRun(sessionId), current = state(record, true);
    if (current.configurationLocked) {
      const error = new Error('Đợi phiên xử lý xong lượt hiện tại trước khi đổi cấu hình.'); error.status = 409; throw error;
    }
    const previous = configuration(sessionId);
    if (input.leaderSubagentsRevision !== undefined && input.leaderSubagentsRevision !== previous.leaderSubagentsRevision) { const error = new Error('Cấu hình subagents đã thay đổi. Mở lại hộp cấu hình.'); error.status = 409; throw error; }
    if (input.revision !== previous.revision) { const error = new Error('Cấu hình đã thay đổi. Mở lại hộp cấu hình để tải bản mới.'); error.status = 409; throw error; }
    const fullServerAccess = input.fullServerAccess ?? previous.fullServerAccess;
    if (typeof fullServerAccess !== 'boolean') throw new Error('Tùy chọn toàn quyền không hợp lệ.');
    if (fullServerAccess && !previous.fullServerAccess && !sudoEnvironment) throw new Error('Cần xác thực mật khẩu sudo để cấp quyền cho phiên.');
    const existingSettings = Object.fromEntries(previous.members.filter(member => input.agentIds?.includes(member.id)).map(member => [member.id, { timeoutSeconds: member.timeoutSeconds, ...(member.id !== previous.leaderId || input.leaderId === previous.leaderId ? { accessMode: member.accessMode } : {}) }]));
    const prepared = prepareRun({ ...input, promptLanguage: input.promptLanguage ?? previous.promptLanguage, memberSettings: input.memberSettings ?? existingSettings, fullServerAccess, leaderSubagentsEnabled: input.leaderSubagentsEnabled ?? previous.leaderSubagentsEnabled, teamId: record.teamId }, accountLocks, false, modelOverrides);
    // A session-specific choice must survive later settings edits. Replacing
    // a member is a new identity and uses that member's own defaults.
    for (const member of prepared.members) {
      const saved = previous.members.find(row => row.id === member.id && row.accountId === member.accountId && row.provider === member.provider && row.connectionMode === member.connectionMode);
      if (!modelOverrides.has(member.id) && saved?.sessionModelOverride === true) Object.assign(member, { model: saved.model, effort: saved.effort, sessionModelOverride: true });
    }
    const file = join(dataDir, 'team-runs', record.id, 'job.json'), original = readFileSync(file, 'utf8');
    const { catalog, ...snapshot } = prepared;
    const oldJob = JSON.parse(original);
    const shape = job => [job.cwd, job.leaderId, job.fullServerAccess, effectiveCoordinationRule(job.coordinationPrompt), job.members.map(member=>[member.id,member.accountId,member.path,member.provider,member.connectionMode,member.revision,member.accessMode])];
    const preserveContext = modelOverrides.size > 0 && JSON.stringify(shape(oldJob)) === JSON.stringify(shape({ ...snapshot, leaderId: input.leaderId, fullServerAccess }));
    if (modelOverrides.size && !preserveContext) throw failure('Lưu thay đổi thành viên, quyền hoặc rule riêng trước khi đổi model/effort để giữ lịch sử native.');
    recheckSavedModels(oldJob.members, modelOverrides);
    for (const member of prepared.members) bindMemberProfile(member);
    requireModelEditRunner(record, modelOverrides);
    withTaskAttachments(record, input, fields => {
      const task = prepareTaskUpdate(record, JSON.parse(original), fields);
      const nextConfigurationRevision = randomUUID();
      const job = { ...task.job, ...snapshot, leaderSubagentSettings: subagentSettings(input.leaderSubagentSettings, previous.leaderSubagentSettings), leaderSubagentsEnabled: input.leaderSubagentsEnabled ?? previous.leaderSubagentsEnabled, leaderSubagentModels: input.leaderSubagentModels || JSON.parse(original).leaderSubagentModels || [], leaderSubagentsRevision: randomUUID(), fullServerAccess, sudoEnvironment: fullServerAccess ? sudoEnvironment || JSON.parse(original).sudoEnvironment : undefined, leaderId: input.leaderId, configurationRevision: nextConfigurationRevision, contextRevision: preserveContext ? contextRevision(oldJob) : nextConfigurationRevision };
      const historicalMembers = [...new Map([...(record.historicalMembers || []), ...(record.members || []).filter(member => !job.members.some(next => next.id === member.id && next.accountId === member.accountId))].map(member => [member.id, member])).values()];
      const updated = { ...record, historicalMembers, removedSessionMemberKeys: undefined, pendingMemberPolicy: undefined, name: job.name, cwd: job.cwd, fullServerAccess, leaderSubagentsEnabled: job.leaderSubagentsEnabled, leaderSubagentSettings: job.leaderSubagentSettings, leaderId: job.leaderId, members: job.members.map(exportMember), accountIds: [...new Set(job.members.map(member => member.accountId))] };
      if (current.status === 'idle' && current.hasTerminal && !current.configurationSupported) resume(sessionId, true);
      const sessionsFile = join(dataDir, 'team-runs', record.id, 'agent-sessions.json');
      if (existsSync(sessionsFile)) rememberAgentTokenSessions({ ...JSON.parse(original), path: join(dataDir, 'team-runs', record.id) }, JSON.parse(readFileSync(sessionsFile, 'utf8')));
      replaceFiles([{ file, original, content: JSON.stringify(job) }, ...task.updates]);
      try {
        store.transaction(() => {
          store.set('teamRuns', records().map(row => row.id === record.id ? updated : row));
          const leader = job.members.find(member => member.id === job.leaderId);
          store.terminals.updateTeam(record.terminalId || record.sessionId, { name: `Team · ${job.name}`.slice(0, 80), cwd: job.cwd, provider: leader.provider, accountId: leader.accountId });
        }, { mode: 'deferred' });
      } catch (error) { replaceFiles([{ file, original: JSON.stringify(job), content: original }]); for (const update of task.updates) if (existsSync(update.file) && readFileSync(update.file, 'utf8') === update.content) rmSync(update.file, { force: true }); throw error; }
    });
    return configuration(sessionId);
  }
  function requireOriginalAntigravity(record) {
    if (record.accountIds.some(id => {
      const account = accounts.get(id);
      return account?.provider === 'gemini' && originalTeamAccount(accounts, account).id !== account.id;
    })) throw Object.assign(new Error('Phiên này dùng clone Antigravity cũ. Tạo phiên team mới để dùng hồ sơ gốc; lịch sử phiên được giữ nguyên.'), { status: 409 });
  }
  function validateResume(sessionId, accountLocks = new Set()) {
    const record = findRun(sessionId), current = state(record, true);
    if (!current.canContinue) { const error = new Error('Không còn cấu hình của phiên này. Tạo phiên mới từ team.'); error.status = 410; throw error; }
    requireOriginalAntigravity(record);
    assertSessionRoster(record);
    if (record.accountIds.some(id => !accounts.get(id))) { const error = new Error('Agent của phiên đã bị xóa. Chỉnh Cấu hình phiên để chọn agents còn tồn tại.'); error.status = 409; throw error; }
    folders.assertAvailable(record.accountIds.map(id => accounts.get(id)), record.teamId || 'legacy');
    const sessions = terminals.list(), existing = sessions.find(session => session.id === current.terminalId);
    if (existing?.statusKnown === false) throw failure('Chưa xác nhận được trạng thái tiến trình team.');
    if (record.accountIds.some(id => accountLocks.has(id) || accounts.get(id)?.archivedAt || sessions.some(row => row.accountId === id && ['login','logout','check','install'].includes(row.kind) && row.status === 'running'))) throw failure('Tài khoản thành viên đang được xử lý. Hoàn tất rồi tiếp tục phiên.');
    if (existing?.status !== 'running' && sessions.filter(row => row.status === 'running').length >= 32) throw failure('Tối đa 32 phiên đang chạy.');
    const file = join(dataDir, 'team-runs', record.id, 'job.json'), original = readFileSync(file,'utf8'), job = JSON.parse(original);
    assertSessionRoster(record, job);
    if (job.members.some(member => member.provider === 'gemini' && member.connectionMode !== 'api' && basename(member.command || job.command || '') === 'gemini')) throw failure('Phiên team này dùng Gemini CLI cũ. Tạo phiên mới để dùng Antigravity CLI.');
    directory(job.cwd);
    const stateFile = join(dataDir, 'team-runs', record.id, 'state.json');
    if (existsSync(stateFile)) {
      try { if (!Array.isArray(JSON.parse(readFileSync(stateFile,'utf8')).messages)) throw new Error(); }
      catch { throw failure('Không đọc được lịch sử phiên. Giữ các file hiện có và tạo phiên mới để tiếp tục.'); }
    }
    return { record, current, sessions, existing, file, original, job };
  }
  const resumeGrantFile = record => join(dataDir,'team-runs',record.id,'sudo-resume-grant.json');
  function setResumeSudoGrant(sessionId, environment) {
    const record = records().find(row => row.sessionId === sessionId || row.terminalId === sessionId);
    if (!record) return;
    const file = resumeGrantFile(record);
    if (!environment) { rmSync(file,{force:true}); return; }
    const checked = validateResume(sessionId);
    if (!checked.job.fullServerAccess || checked.job.members.some(member => member.connectionMode==='api')) throw failure('Phiên này không được cấp sudo.');
    writePrivate(file,JSON.stringify(environment));
  }
  // Host policy is separate from the coordination rule and member identity.
  // Changing its broker must not reset native conversations or replay work.
  function serverAccess(sessionId) {
    const record = findRun(sessionId), current = state(record, true);
    const job = JSON.parse(readFileSync(join(runPath(record), 'job.json'), 'utf8'));
    const restricted = (record.employeeRestricted === true || job.employeeRestricted === true) && !(record.employeeTeamPolicy === true && job.employeeTeamPolicy === true);
    return { restricted, supported: !restricted && !job.members.some(m => m.connectionMode === 'api'),
      enabled: job.fullServerAccess === true, status: current.status, hasTerminal: current.hasTerminal };
  }
  function applyServerAccess(sessionId, enabled, environment = null) {
    const record = findRun(sessionId), file = join(runPath(record), 'job.json'), original = readFileSync(file, 'utf8');
    const job = JSON.parse(original);
    if ((record.employeeRestricted === true || job.employeeRestricted === true) && !(record.employeeTeamPolicy === true && job.employeeTeamPolicy === true)) {
      if (enabled) throw failure('Employee task không được cấp quyền nâng cao.', 403);
      return { applied: false, restricted: true };
    }
    if (enabled && (job.members.some(m => m.connectionMode === 'api') || !environment))
      throw failure('Team sử dụng API trực tiếp hoặc chưa có quyền sudo máy chủ.', 409);
    if (!enabled && !job.fullServerAccess && !record.fullServerAccess && !job.sudoEnvironment && !existsSync(resumeGrantFile(record))) return { applied: false };
    const grantFile = resumeGrantFile(record), previousGrant = existsSync(grantFile) ? readFileSync(grantFile, 'utf8') : null;
    const next = { ...job, fullServerAccess: enabled, configurationRevision: randomUUID(), contextRevision: contextRevision(job) };
    delete next.sudoEnvironment;
    try {
      if (enabled) writePrivate(grantFile, JSON.stringify(environment)); else rmSync(grantFile, {force:true});
      replaceFiles([{ file, original, content: JSON.stringify(next) }]);
      store.set('teamRuns', records().map(row => row.id === record.id ? {...row, fullServerAccess: enabled} : row));
    } catch (error) {
      if (existsSync(file) && readFileSync(file, 'utf8') === JSON.stringify(next)) replaceFiles([{file, original:JSON.stringify(next), content:original}]);
      if (previousGrant !== null) writePrivate(grantFile, previousGrant); else rmSync(grantFile,{force:true});
      throw error;
    }
    return { applied: true, enabled };
  }
  // Employee is an ownership boundary, not a separate permission tier.
  // Re-read the Admin's catalog before a new turn; upgrade legacy Employee
  // sessions only at a safe request boundary and never accept client overrides.
  function syncEmployeeMemberAccess(sessionId) {
    const record = findRun(sessionId);
    if (!record.employeeRestricted) return { applied: false };
    const file = join(runPath(record),'job.json'), original = readFileSync(file,'utf8'), job = JSON.parse(original);
    if (job.employeeRestricted !== true || record.teamId !== job.teamId) throw failure('Nguồn cấu hình task Nhân viên không hợp lệ.');
    const catalog = library(record.teamId, false, { resources: false, diagnostics: false });
    const leader = job.members.find(member => member.id === job.leaderId);
    if (!leader || (catalog.leaderId && catalog.leaderId !== (leader.archiveSourceId || leader.id))) throw failure('Leader của Team đã thay đổi. Tạo task mới theo cấu hình hiện tại.');
    const members = job.members.map(member => {
      const agent = catalog.agents.find(row => row.id === (member.archiveSourceId || member.id) && row.accountId === member.accountId && row.provider === member.provider && row.connectionMode === member.connectionMode);
      if (!agent) throw failure('Thành viên của Team đã đổi hoặc bị gỡ. Tạo task mới theo cấu hình hiện tại.');
      return { ...member, accessMode: accessMode(agent.accessMode), libraryAccessMode: accessMode(agent.accessMode) };
    });
    const changed = job.employeeTeamPolicy !== true || record.employeeTeamPolicy !== true ||
      members.some((member,i) => member.accessMode !== job.members[i].accessMode || member.libraryAccessMode !== job.members[i].libraryAccessMode);
    if (!changed) return { applied: false };
    const current = state(record,true), queue = promptQueue(sessionId).read();
    if (['running','pausing'].includes(current.status) || queue.active && !queue.paused) throw failure('Đợi lượt Team hiện tại kết thúc để áp dụng quyền mới.');
    const next = { ...job, members, employeeTeamPolicy: true, configurationRevision: randomUUID(), contextRevision: contextRevision(job) };
    replaceFiles([{file, original, content:JSON.stringify(next)}]);
    try {
      store.set('teamRuns',records().map(row=>row.id===record.id?{...row,employeeTeamPolicy:true,members:members.map(exportMember)}:row));
    } catch(error) { replaceFiles([{file,original:JSON.stringify(next),content:original}]); throw error; }
    return { applied: true };
  }
  function clearResumeSudoGrants() { for (const record of records()) rmSync(resumeGrantFile(record),{force:true}); }
  function resume(sessionId, upgradeIdleRunner = false, preserveJob = false) {
    const { record,current,sessions,existing } = validateResume(sessionId);
    // Reopen older idle runners with native sessions; never interrupt active work.
    const outdated = current.status === 'idle' && !current.pending && !current.pauseRequested && (current.teamCancelVersion !== 1 || current.teamBrowserVersion !== 1 && existsSync(join(runPath(record), 'team-browser-capability.json')) || current.diagnosticsVersion !== 1 || current.liveActivityVersion !== teamLiveActivityVersion || current.promptPolicyVersion !== teamPromptVersion || current.promptFormatVersion !== teamPromptFormatVersion || current.questionReviewVersion !== questionReviewVersion || current.promptLogVersion !== promptLogVersion || !current.memberPolicySupported || !current.steerStatusSupported || record.leaderSubagentsEnabled && !current.leaderSubagentSettingsSupported || current.accessPolicyVersion !== teamAccessVersion);
    if (!upgradeIdleRunner && !outdated && existing?.status === 'running' && (['running', 'paused', 'pausing'].includes(current.status) || current.status === 'idle' && Array.isArray(current.agentSessions))) { touch(sessionId); return { session: existing }; }
    if (existing?.status !== 'running' && sessions.filter(session => session.status === 'running').length >= 32) { const error = new Error('Tối đa 32 phiên đang chạy.'); error.status = 409; throw error; }
    const path = join(dataDir, 'team-runs', record.id), jobFile = join(path, 'job.json');
    const originalJob = readFileSync(jobFile, 'utf8'), job = JSON.parse(originalJob);
    if (!preserveJob && job.coordinationPrompt !== effectiveCoordinationRule(job.coordinationPrompt)) {
      job.coordinationPrompt = effectiveCoordinationRule(job.coordinationPrompt);
      replaceFiles([{ file: jobFile, original: originalJob, content: JSON.stringify(job) }]);
    }
    if (job.members.some(member => member.provider === 'gemini' && member.connectionMode !== 'api' && basename(member.command || job.command || '') === 'gemini')) {
      const error = new Error('Phiên team này dùng Gemini CLI cũ. Tạo phiên mới để dùng Antigravity CLI.'); error.status = 409; throw error;
    }
    // Opening a saved conversation must never replay its first model request.
    if (existsSync(join(path, 'state.json'))) {
      try { if (!Array.isArray(JSON.parse(readFileSync(join(path, 'state.json'), 'utf8')).messages)) throw new Error(); }
      catch { throw new Error('Không đọc được lịch sử phiên. Giữ các file hiện có và tạo phiên mới để tiếp tục.'); }
    } else writeFileSync(join(path, 'state.json'), JSON.stringify({ status: 'idle', messages: [], result: null, error: null }), { mode: 0o600 });
    const launch = { command: process.execPath, args: [fileURLToPath(new URL('./team-runner.js', import.meta.url)), jobFile] };
    const leader = job.members.find(member => member.id === job.leaderId);
    const session = existing ? terminals.restart(existing.id, launch) : terminals.create({ name: `Team · ${record.name}`.slice(0, 80), provider: leader.provider || accounts.get(leader.accountId).provider, cwd: job.cwd, accountId: leader.accountId }, 'team', launch);
    try { store.set('teamRuns', records().map(row => row.id === record.id ? { ...row, terminalId: session.id, phase: 'running', lastActiveAt: now() } : row)); }
    catch (error) { if (!existing) terminals.remove(session.id); throw error; }
    return { session };
  }
  function reopen(sessionId, { reauthorize = false } = {}) {
    const {record,current} = validateResume(sessionId);
    const path = join(dataDir, 'team-runs', record.id), queue = promptQueue(sessionId);
    const queueKey = 'prompt-queue:team:' + record.id;
    const oldQueue = reauthorize ? store.get(queueKey) : undefined;
    const markerNames = ['next-prompt.json','steer.json','pause.json','interrupt.json'];
    const oldMarkers = reauthorize ? new Map(markerNames.map(name => {
      const file=join(path,name); return [file,existsSync(file)?readFileSync(file):null];
    })) : null;
    try {
      if (['stopped','hibernated','failed','completed','paused'].includes(current.status)) {
        for (const name of ['next-prompt.json','steer.json']) {
          const file=join(path,name); if(!existsSync(file)) continue;
          const item=JSON.parse(readFileSync(file,'utf8'));
          queue.add({...item,id:undefined,text:item.text||item.prompt},{limit:6000}); rmSync(file);
        }
        queue.wait();
        for (const name of ['pause.json','interrupt.json']) rmSync(join(path,name),{force:true});
      }
      return resume(sessionId,current.status==='paused'||reauthorize,reauthorize);
    } catch(error) {
      if (reauthorize) {
        store.set(queueKey,oldQueue??null);
        for(const [file,content] of oldMarkers) { if(content===null)rmSync(file,{force:true});else writePrivate(file,content); }
      }
      throw error;
    }
  }
  function setPaused(sessionId, paused) {
    const record = findRun(sessionId), current = state(record, true);
    if (!['running', 'idle', 'paused', 'pausing'].includes(current.status)) throw Object.assign(new Error('Phiên team đã dừng.'), { status: 409 });
    if (current.promptControlsVersion === 1) {
      if (paused) pausePrompt(sessionId); else resumePrompt(sessionId);
      return { run: state(record, true) };
    }
    const upgrade = paused && !current.pauseSupported && current.status === 'idle' && !current.pending;
    if (!current.pauseSupported && !upgrade) { const error = new Error('Đợi lượt hiện tại của runner cũ hoàn tất để sử dụng tạm dừng.'); error.status = 409; throw error; }
    if (!['running', 'idle', 'paused', 'pausing'].includes(current.status)) { const error = new Error('Phiên team đã dừng.'); error.status = 409; throw error; }
    const file = join(dataDir, 'team-runs', record.id, 'pause.json');
    if (paused) writeFileSync(file, JSON.stringify({ requestedAt: new Date().toISOString() }), { mode: 0o600 });
    else rmSync(file, { force: true });
    if (upgrade) {
      try { resume(sessionId, true); }
      catch (error) { rmSync(file, { force: true }); throw error; }
    }
    return { run: state(record, true) };
  }
  function followup(sessionId, input, accountLocks) {
    if(promptQueue(sessionId).read().cancelRequest)throw failure('Đang hủy lệnh…');
    const prompt = text(input.prompt, 'Yêu cầu tiếp theo', 6000);
    const record = findRun(sessionId);
    const current = state(record, true);
    assertSessionRoster(record);
    if (['running', 'paused', 'pausing'].includes(current.status)) { const error = new Error(['paused', 'pausing'].includes(current.status) ? 'Tiếp tục phiên team trước khi gửi yêu cầu mới.' : 'Team đang xử lý yêu cầu trước.'); error.status = 409; throw error; }
    if (!current.canContinue) { const error = new Error('Không còn cấu hình của phiên này. Tạo phiên mới từ team.'); error.status = 410; throw error; }
    const sessions = terminals.list();
    if (record.accountIds.some(id => !accounts.get(id) || accounts.get(id).archivedAt)) { const error = new Error('Một hồ sơ đã gỡ hoặc bị xóa. Chỉnh Cấu hình phiên để chọn agents còn tồn tại trước khi gửi tiếp.'); error.status = 409; throw error; }
    if (record.accountIds.some(id => accountLocks.has(id) || sessions.some(session => session.accountId === id && ['login', 'logout', 'check', 'install'].includes(session.kind) && session.status === 'running'))) {
      const error = new Error('Tài khoản đang đăng nhập/đăng xuất. Hoàn tất xác thực rồi gửi tiếp.'); error.status = 409; throw error;
    }
    const path = join(dataDir, 'team-runs', record.id);
    const upgrade = current.status === 'idle' && !current.pending && !current.pauseRequested && (current.teamCancelVersion !== 1 || current.teamBrowserVersion !== 1 && existsSync(join(runPath(record), 'team-browser-capability.json')) || current.diagnosticsVersion !== 1 || current.liveActivityVersion !== teamLiveActivityVersion || current.promptPolicyVersion !== teamPromptVersion || current.promptFormatVersion !== teamPromptFormatVersion || current.questionReviewVersion !== questionReviewVersion || current.promptLogVersion !== promptLogVersion || record.leaderSubagentsEnabled && !current.leaderSubagentSettingsSupported || current.accessPolicyVersion !== teamAccessVersion);
    if (upgrade) resume(sessionId, true);
    queueTeamPrompt(path, prompt);
    if (promptQueue(sessionId).read().waiting) promptQueue(sessionId).resume();
    // The first replacement may not have written its new state yet. Resuming
    // again would see the legacy checkpoint and kill that replacement mid-turn.
    try { if (!upgrade) resume(sessionId); }
    catch (error) { rmSync(join(path, 'next-prompt.json'), { force: true }); throw error; }
    return { queued: true, sessionId };
  }
  function promptQueue(sessionId) { const record = findRun(sessionId); return createPromptQueue(store, 'team:' + record.id); }
  function promptState(sessionId) {
    const current = state(findRun(sessionId), true), saved = promptQueue(sessionId).read();
    return { ...saved, recent: undefined, supported: current.promptControlsVersion === 1 || ['idle', 'stopped', 'hibernated'].includes(current.status), available: current.canContinue, processing: Boolean(saved.cancelRequest||saved.active)||['running', 'pausing'].includes(current.status), canceling:Boolean(saved.cancelRequest), cancelSupported:current.teamCancelVersion===1, paused: !saved.cancelRequest&&(saved.paused || ['paused', 'pausing'].includes(current.status)), pausing: !saved.cancelRequest&&(current.status === 'pausing' || existsSync(join(dataDir, 'team-runs', findRun(sessionId).id, 'interrupt.json'))), canSteer: true, steerHelp: current.steerStatusSupported ? 'Steer gửi tới agent đang hỗ trợ trực tiếp; nếu không hỗ trợ thì lưu cho lượt điều phối kế tiếp.' : 'Runner cũ: steer được lưu cho lượt điều phối kế tiếp. Tạm dừng rồi tiếp tục để dùng trạng thái steer và timeout mới.' };
  }
  function ensurePromptRunner(sessionId) {
    const record = findRun(sessionId), current = state(record, true);
    assertSessionRoster(record);
    requireOriginalAntigravity(record);
    folders.assertAvailable(record.accountIds.map(id => accounts.get(id)), record.teamId || 'legacy');
    if (!current.canContinue) throw Object.assign(new Error('Không còn cấu hình của phiên team.'), { status: 410 });
    if (current.promptControlsVersion !== 1 && !['idle', 'stopped', 'hibernated'].includes(current.status)) throw Object.assign(new Error('Đợi lượt hiện tại hoàn tất hoặc tạo phiên team mới để dùng hàng đợi.'), { status: 409 });
    const noActiveTurn = !promptQueue(sessionId).read().active;
    const outdatedMemberPolicy = noActiveTurn && ['idle', 'paused'].includes(current.status) && (!current.memberPolicySupported || !current.steerStatusSupported);
    const outdatedAccess = ['idle', 'paused'].includes(current.status) && current.accessPolicyVersion !== teamAccessVersion;
    const outdatedDirect=noActiveTurn&&current.status==='idle'&&current.directPromptVersion!==1;
    const outdatedBrowser=noActiveTurn&&current.status==='idle'&&!current.pending&&!current.pauseRequested&&current.teamBrowserVersion!==1&&existsSync(join(runPath(record), 'team-browser-capability.json'));
    if (!current.hasTerminal || ['stopped', 'hibernated'].includes(current.status) || current.promptControlsVersion !== 1 || outdatedAccess || outdatedMemberPolicy || outdatedDirect || outdatedBrowser || current.status === 'idle' && (current.teamCancelVersion !== 1 || current.liveActivityVersion !== teamLiveActivityVersion || current.promptPolicyVersion !== teamPromptVersion || current.promptFormatVersion !== teamPromptFormatVersion || current.questionReviewVersion !== questionReviewVersion || current.promptLogVersion !== promptLogVersion || current.leaderSubagentsEnabled && !current.leaderSubagentSettingsSupported)) resume(sessionId, true);
  }
  function addPrompt(sessionId, input) {
    const current=state(findRun(sessionId),true);
    ensurePromptRunner(sessionId);
    if(promptQueue(sessionId).read().cancelRequest)throw failure('Đang hủy yêu cầu. Đợi agent kết thúc.');
    if (input.resume && promptState(sessionId).pausing) throw Object.assign(new Error('Đang tạm dừng. Đợi lượt xử lý dừng rồi tiếp tục.'), { status: 409 });
    const queue = promptQueue(sessionId);
    if (input.editingId) queue.replace(input.editingId, input.revision, input, { resume: input.resume === true, limit: 6000 });
    else queue.addTeamPrompt(input, { resume: input.resume === true, replaceCurrent: input.replaceCurrent === true, limit: 6000, direct:['idle','stopped','hibernated'].includes(current.status)&&!current.pending&&!current.pauseRequested });
    if (input.resume) rmSync(join(dataDir, 'team-runs', findRun(sessionId).id, 'pause.json'), { force: true });
    return promptState(sessionId);
  }
  function pausePrompt(sessionId, edit = false) {
    ensurePromptRunner(sessionId);
    const record = findRun(sessionId), current = state(record, true), queue = promptQueue(sessionId), path = join(dataDir, 'team-runs', record.id);
    if(queue.read().cancelRequest)throw failure('Đang hủy yêu cầu. Đợi agent kết thúc.');
    queue.pause(['running', 'pausing'].includes(current.status));
    writeFileSync(join(path, 'pause.json'), JSON.stringify({ requestedAt: new Date().toISOString() }), { mode: 0o600 });
    if (current.status === 'running') writeFileSync(join(path, 'interrupt.json'), '{}', { mode: 0o600 });
    const saved = queue.read(), previous = saved.active || saved.last;
    const lastTask = current.messages?.findLast(message => message.kind === 'task');
    const restore = previous || (lastTask ? { text: lastTask.text, prompt: lastTask.text, attachments: [] } : null);
    return { ...promptState(sessionId), ...(edit ? { restore } : {}) };
  }
  function cancelPrompt(sessionId,expectedId) {
    const record=findRun(sessionId),current=state(record,true),queue=promptQueue(sessionId),saved=queue.read();
    const target=saved.active||saved.paused&&saved.needsContinuation&&saved.last;
    if(!target||saved.cancelRequest||saved.active?.finalizing||expectedId!==target.id)return promptState(sessionId);
    // Old active runners cannot acknowledge the new cancel protocol. Never
    // turn a cancel into a pause or restart a live provider to emulate it.
    if(current.teamCancelVersion!==1)throw failure('Runner cũ chưa hỗ trợ hủy riêng. Đợi lượt hiện tại hoàn tất hoặc tạm dừng.');
    if(!current.hasTerminal)throw failure('Phiên team đã dừng.');
    const changed=queue.requestTeamCancel(target.id,current.requestId);
    if(changed.cancelRequest?.itemId===target.id||saved.active?.directPending&&!changed.active){
      const path=join(dataDir,'team-runs',record.id);
      // Supersede a genuine pause requested for this same turn, if any.
      rmSync(join(path,'pause.json'),{force:true});
      rmSync(join(path,'interrupt.json'),{force:true});
    }
    return promptState(sessionId);
  }
  function resumePrompt(sessionId) {
    ensurePromptRunner(sessionId);
    const current = state(findRun(sessionId), true), queue = promptQueue(sessionId), saved = queue.read();
    if(saved.cancelRequest)throw failure('Đang hủy yêu cầu. Đợi agent kết thúc.');
    if (current.status === 'pausing' || promptState(sessionId).pausing) throw Object.assign(new Error('Đang tạm dừng. Đợi lượt xử lý dừng rồi tiếp tục.'), { status: 409 });
    queue.resume();
    rmSync(join(dataDir, 'team-runs', findRun(sessionId).id, 'pause.json'), { force: true });
    if (saved.needsContinuation && !saved.items.some(item => !item.editing && !item.error)) queue.add({ text: 'Tiếp tục từ chỗ đã dừng.', prompt: 'Continue from where you stopped. Keep completed work and finish the current task.', attachments: [] }, { limit: 6000, continuationOf: current.harness?.currentRequestId || saved.last?.continuationOf || saved.last?.id });
    return promptState(sessionId);
  }
  function steerPrompt(sessionId, itemId, revision) {
    ensurePromptRunner(sessionId);
    const queue = promptQueue(sessionId), path = join(dataDir, 'team-runs', findRun(sessionId).id), marker = join(path, 'steer.json');
    if(queue.read().cancelRequest)throw failure('Đang hủy yêu cầu. Đợi agent kết thúc.');
    if (promptState(sessionId).pausing) throw Object.assign(new Error('Đang tạm dừng. Đợi lượt xử lý dừng rồi tiếp tục.'), { status: 409 });
    if (queue.read().paused || queue.read().waiting) {
      queue.resumeWith(itemId, revision);
      rmSync(join(path, 'pause.json'), { force: true });
      return promptState(sessionId);
    }
    const current = state(findRun(sessionId), true);
    if (current.status !== 'running') return promptState(sessionId);
    if (existsSync(marker)) throw Object.assign(new Error('Trưởng nhóm đang nhận yêu cầu steer trước.'), { status: 409 });
    const pending = queue.read().items.find(item => item.id === itemId);
    if (pending?.editing || pending?.error) throw Object.assign(new Error('Lưu chỉnh sửa trước khi steer.'), { status: 409 });
    const item = queue.remove(itemId, revision), temporary = marker + '.' + randomUUID();
    try {
      writeFileSync(temporary, JSON.stringify({ ...item, steerId: item.id }), { mode: 0o600, flag: 'wx' }); linkSync(temporary, marker); queue.delivered(item);
    } catch (error) { queue.add(item, { limit: 6000 }); throw error; }
    finally { rmSync(temporary, { force: true }); }
    return promptState(sessionId);
  }
  return { records, completions, archive, archiveStatus, listArchives, archivedConversation, archiveRestoreOptions, archiveRequiresSudo, restoreArchive, memberUsage, requestTokens, promptLog, library, setLeader, validateLeader, configure, setSkills, setPersonalSkills, models, update, configuration, updateConfiguration, leaderSubagentModels, leaderSubagentOptions, sessionSubagentOptions, sessionMemberModels, setLeaderSubagents, validateSessionModelOverrides, start, followup, validateResume, setResumeSudoGrant, clearResumeSudoGrants, serverAccess, applyServerAccess, syncEmployeeMemberAccess, resume, reopen, setPaused, stop, removeRuntime, remove, touch, sweepIdle, busy, folders, promptQueue, promptState, addPrompt, pausePrompt, cancelPrompt, resumePrompt, steerPrompt, list: (sessions = terminals.list()) => records().filter(record => !record.archivedAt && !archiving.has(record.id) && !restoring.has(record.id)).map(record => state(record, false, sessions)), get: sessionId => { const record = records().find(row => row.sessionId === sessionId || row.terminalId === sessionId); return record && !record.archivedAt && !archiving.has(record.id) && !restoring.has(record.id) ? state(record, true) : null; } };
}
