import { agentTimeoutSeconds } from '../../../common/team-member-settings.js';
import { existsSync, realpathSync, statSync, lstatSync, readdirSync, readFileSync, mkdirSync, writeFileSync, chmodSync, rmSync, renameSync } from 'node:fs';
import { join, dirname, basename, isAbsolute } from 'node:path';
import { randomUUID } from 'node:crypto';
import { homedir } from 'node:os';
import { profileFolders } from '../accounts/profile-folders.js';
import { codexProfile, codexSelection } from '../accounts/codex-profile.js';
import { originalTeamAccount, antigravityProfileKey } from './antigravity-profile.js';
import { defaultAgentName } from '../../../common/agent-names.js';

// Working directories are separate from the managed folder holding agent credentials.
export function validateTeamWorkingDirectory(value, teamPath) {
  try {
    if (typeof value !== 'string' || !isAbsolute(value) || value.includes('\0')) throw new Error();
    const cwd = realpathSync(value), home = realpathSync(homedir());
    if (!statSync(cwd).isDirectory() || cwd === home || cwd.startsWith(home + '/.') ||
        ['/', '/Users', '/home', '/root', '/tmp', '/var', '/etc', '/private', '/opt'].includes(cwd)) throw new Error();
    if (teamPath && (cwd === teamPath || cwd.startsWith(teamPath + '/') || teamPath.startsWith(cwd + '/')))
      throw new Error();
    return cwd;
  } catch { throw Object.assign(new Error('Chọn thư mục làm việc đang tồn tại, riêng biệt với folder lưu Team và hồ sơ agent.'), { status: 400 }); }
}

export function createTeamFolders(store, accounts, legacyLibrary, { busy = () => false, activeRuns = () => [] } = {}) {
  const records = () => store.get('teamFolders') || [];
  function list() {
    const legacy = store.get('agentLibrary');
    return [...records(), ...(legacy?.path ? [{ id: 'legacy', name: legacy.name || 'Agents hiện có', path: legacy.path, agentsPath: legacy.path, legacy: true, ...(legacy.defaultCwd ? { defaultCwd: legacy.defaultCwd } : {}), additionalAccountIds: legacy.additionalAccountIds || [] }] : [])];
  }
  function get(id) {
    const team = list().find(row => row.id === id);
    if (!team) { const error = new Error('Không tìm thấy team.'); error.status = 404; throw error; }
    return team;
  }
  function assertAvailable(sources, teamId, agentsPath) {
    const profiles = sources.filter(account => account?.provider === 'gemini').map(account => antigravityProfileKey(accounts, account));
    if (!profiles.length) return;
    if (new Set(profiles).size !== profiles.length) throw Object.assign(new Error('Mỗi hồ sơ Antigravity gốc chỉ được thêm một lần trong team.'), { status: 409 });
    const conflict = (account, owner) => {
      if (account?.provider === 'gemini' && profiles.includes(antigravityProfileKey(accounts, account))) throw Object.assign(new Error(`Hồ sơ Antigravity gốc đang thuộc team "${owner}". Gỡ khỏi team đó trước khi dùng ở team khác.`), { status: 409 });
    };
    for (const other of list()) {
      if (other.id === teamId || agentsPath && other.agentsPath === agentsPath) continue;
      for (const agent of legacyLibrary(other.id, true).agents) conflict(accounts.get(agent.accountId), other.name);
    }
    for (const run of activeRuns()) {
      if (run.teamId === teamId) continue;
      for (const id of run.accountIds) conflict(accounts.get(id), run.name);
    }
  }
  function rename(id, input) {
    const team = get(id);
    const name = typeof input.name === 'string' ? input.name.trim() : '';
    if (!name || name.length > 80) throw new Error('Tên team phải có từ 1 đến 80 ký tự.');
    const workspace = Object.hasOwn(input, 'defaultCwd') ? { defaultCwd: validateTeamWorkingDirectory(input.defaultCwd, team.path) } : {};
    const updated = { ...team, name, ...workspace };
    const manifest = !team.legacy && !team.profileLibrary ? join(team.path, 'team.json') : null;
    const original = manifest ? readFileSync(manifest, 'utf8') : null;
    const temp = manifest ? join(team.path, `.team-${randomUUID()}.tmp`) : null;
    let replaced = false;
    try {
      return store.transaction(() => {
        if (manifest) {
          const saved = JSON.parse(original);
          if (saved.id !== team.id) throw new Error('Folder team đã thay đổi. Mở lại folder trước khi đổi tên.');
          writeFileSync(temp, JSON.stringify({ ...saved, name, ...workspace }, null, 2) + '\n', { mode: statSync(manifest).mode & 0o777, flag: 'wx' });
          renameSync(temp, manifest); replaced = true;
        }
        if (team.legacy) store.set('agentLibrary', { ...store.get('agentLibrary'), name, ...workspace });
        else store.set('teamFolders', records().map(row => row.id === id ? updated : row));
        return updated;
      });
    } catch (error) {
      if (replaced) writeFileSync(manifest, original);
      throw error;
    } finally { if (temp) rmSync(temp, { force: true }); }
  }
  function setDefaultCwd(id, value) {
    return rename(id, { name: get(id).name, defaultCwd: value });
  }
  function remove(id) {
    const team = get(id);
    const clones = accounts.teamClones(id);
    if (legacyLibrary(id, true).agents.some(agent => agent.provider === 'gemini' && busy(agent.accountId))) throw Object.assign(new Error('Dừng các phiên đang dùng Antigravity của team trước khi xóa team.'), { status: 409 });
    store.transaction(() => {
      accounts.archiveTeamClones(id);
      store.set('teamLeader:' + id, null);
      store.set('teamFolders', records().filter(row => row.id !== id && row.path !== team.path));
      if (store.get('agentLibrary')?.path === team.path) store.set('agentLibrary', null);
    });
    accounts.removeProfiles(clones);
    if (!team.legacy && !team.profileLibrary) rmSync(team.path, { recursive: true, force: true });
    accounts.refreshResources();
    return { ok: true };
  }
  function copyMember(source, team, agentsPath, position, inherited, createdFolders, progress = () => {}) {
    const name = defaultAgentName(source);
    const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'agent';
    let memberId = `${position}-${slug}`, folder = join(agentsPath, memberId);
    while (existsSync(folder) || (team.excludedMemberIds || []).includes(memberId)) { memberId = `${++position}-${slug}`; folder = join(agentsPath, memberId); }
    mkdirSync(folder, { mode: 0o700 });
    createdFolders?.push(folder);
    const sharedProfile = source.provider === 'gemini';
    progress(sharedProfile ? 'link-profile' : 'clone-profile');
    const account = sharedProfile ? source : accounts.copyProfile(source, `${team.name} · ${name}`.slice(0, 80), folder);
    if (!sharedProfile) accounts.setOrigin(account, { sourceAccountId: source.id, teamId: team.id, teamName: team.name, generatedName: account.name });
    let role = inherited.find(agent => agent.accountId === source.id);
    for (const sourceFolder of [accounts.configPath(source), dirname(accounts.configPath(source))]) {
      if (!role && existsSync(join(sourceFolder, 'agent.md')) && existsSync(join(sourceFolder, 'config.json'))) {
        const config = JSON.parse(readFileSync(join(sourceFolder, 'config.json'), 'utf8'));
        if (config.accountId === source.id) role = { ...config, instructions: readFileSync(join(sourceFolder, 'agent.md'), 'utf8') };
      }
    }
    const selection = sharedProfile || source.provider === 'claude' && !role ? accounts.modelSelection(account) : source.provider === 'codex' && source.connectionMode !== 'api' ? codexSelection(codexProfile(accounts.configPath(account)), role) : { model: source.connectionMode === 'api' ? source.model : role?.model || 'default', effort: role?.effort || null };
    progress('agent-role');
    writeFileSync(join(folder, 'agent.md'), role?.instructions || `# ${name}\n\nThực hiện nhiệm vụ theo prompt điều phối. Khi là trưởng nhóm, phân công và tổng hợp; khi là thành viên, làm việc được giao và báo cáo kết quả cùng kiểm tra.\n`, { mode: 0o600, flag: 'wx' });
    writeFileSync(join(folder, 'config.json'), JSON.stringify({ ...(source.system ? { name } : {}), provider: source.provider, accountId: account.id, sourceAccountId: source.id, ...(sharedProfile ? { sharedProfile: true } : {}), model: selection.model, effort: selection.effort, accessMode: role?.accessMode || 'default', timeoutSeconds: agentTimeoutSeconds(role?.timeoutSeconds), skillsPath: role?.skillsPath || '', skillsPaths: role?.skillsPaths || (role?.skillsPath ? [role.skillsPath] : []), sharedCodexPath: role?.sharedCodexPath || '', sharedClaudePath: role?.sharedClaudePath || '', sharedGeminiPath: role?.sharedGeminiPath || '' }, null, 2) + '\n', { mode: 0o600, flag: 'wx' });
    return { id: memberId, name, accountId: account.id, sourceAccountId: source.id, ...(sharedProfile ? { sharedProfile: true } : {}) };
  }
  function create(input, progress = () => {}) {
    if (typeof input.name !== 'string' || !input.name.trim() || input.name.length > 80) throw new Error('Tên team cần từ 1 đến 80 ký tự.');
    if (input.coordinationPrompt !== undefined && (typeof input.coordinationPrompt !== 'string' || !input.coordinationPrompt.trim() || input.coordinationPrompt.length > 6000)) throw new Error('Prompt điều phối cần từ 1 đến 6000 ký tự.');
    if (!Array.isArray(input.accountIds) || input.accountIds.length < 2 || input.accountIds.length > 10 || new Set(input.accountIds).size !== input.accountIds.length) throw new Error('Chọn từ 2 đến 10 tài khoản agent khác nhau.');
    const sources = input.accountIds.map(id => {
      const account = accounts.get(id);
      if (!account || account.archivedAt || !['codex', 'claude', 'gemini'].includes(account.provider)) throw new Error('Chọn tài khoản agent đang có trong danh sách.');
      const source = originalTeamAccount(accounts, account);
      if (source.archivedAt) throw new Error('Tài khoản Antigravity gốc đã bị xóa. Chọn tài khoản đang kết nối.');
      return source;
    });
    assertAvailable(sources);
    if (typeof input.path !== 'string' || !isAbsolute(input.path) || input.path.includes('\0')) throw new Error('Chọn folder riêng cho team.');
    const path = join(realpathSync(dirname(input.path)), basename(input.path));
    if (existsSync(path) && (lstatSync(path).isSymbolicLink() || !statSync(path).isDirectory() || readdirSync(path).some(name => name !== '.DS_Store'))) throw new Error('Chọn folder trống cho team mới; dùng Mở folder team nếu team đã có.');
    const workspace = input.defaultCwd === undefined ? {} : { defaultCwd: validateTeamWorkingDirectory(input.defaultCwd, path) };
    const inherited = legacyLibrary().agents;
    const id = `team-${randomUUID()}`, createdAt = new Date().toISOString();
    const madeRoot = !existsSync(path);
    if (madeRoot) mkdirSync(path, { mode: 0o700 });
    chmodSync(path, 0o700);
    const agentsPath = join(path, 'agents');
    let started = false;
    try {
      return store.transaction(() => {
        started = true;
        mkdirSync(agentsPath, { mode: 0o700 });
        const members = sources.map((source, index) => copyMember(source, { id, name: input.name.trim() }, agentsPath, index + 1, inherited, undefined, stage => progress(stage, index + 1, sources.length)));
        const team = { id, name: input.name.trim(), path, agentsPath, createdAt, members, ...workspace };
        writeFileSync(join(path, 'team.json'), JSON.stringify({ ...team, coordinationPrompt: input.coordinationPrompt || legacyLibrary().coordinationPrompt }, null, 2) + '\n', { mode: 0o600, flag: 'wx' });
        store.set('teamFolders', [...records(), team]);
        const prepared = legacyLibrary(id).agents;
        for (const [index, agent] of prepared.entries()) {
          progress('prepare-resources', index + 1, prepared.length);
          accounts.prepareResources(accounts.get(agent.accountId), undefined, agent, true);
        }
        progress('apply-config');
        return team;
      });
    } catch (error) {
      if (!started) throw error;
      rmSync(agentsPath, { recursive: true, force: true });
      rmSync(join(path, 'team.json'), { force: true });
      if (madeRoot) rmSync(path, { recursive: true, force: true });
      throw error;
    }
  }
  function open(path) {
    if (typeof path !== 'string' || !isAbsolute(path)) throw new Error('Chọn folder team trên Mac.');
    path = realpathSync(path);
    if (!statSync(path).isDirectory()) throw new Error('Chọn một folder đang tồn tại trên Mac.');
    const file = join(path, 'team.json');
    if (!existsSync(file)) {
      return store.transaction(() => {
        const sources = profileFolders(path, accounts).map(profile => accounts.registerProfile({ ...profile, name: basename(profile.folder) }));
        assertAvailable(sources, records().find(row => row.path === path)?.id, path);
        const existing = records().find(row => row.path === path);
        const folder = { id: existing?.id || `folder-${randomUUID()}`, name: existing?.name || basename(path), path, agentsPath: path, profileLibrary: true, additionalAccountIds: existing?.additionalAccountIds || [], ...(existing?.defaultCwd ? { defaultCwd: existing.defaultCwd } : {}), createdAt: existing?.createdAt || new Date().toISOString() };
        store.set('teamFolders', [...records().filter(row => row.id !== folder.id), folder]);
        return folder;
      });
    }
    if (!statSync(file).isFile() || statSync(file).size > 64 * 1024) throw new Error('team.json không hợp lệ.');
    const saved = JSON.parse(readFileSync(file, 'utf8'));
    if (typeof saved.id !== 'string' || !/^team-[a-f0-9-]+$/.test(saved.id) || typeof saved.name !== 'string' || !Array.isArray(saved.members) || saved.members.length > 10) throw new Error('Folder không chứa cấu hình team hợp lệ.');
    if (new Set(saved.members.map(member => member?.id)).size !== saved.members.length || new Set(saved.members.map(member => member?.accountId)).size !== saved.members.length) throw new Error('Thành viên trong team bị trùng.');
    const agentsPath = realpathSync(join(path, 'agents'));
    if (!agentsPath.startsWith(path + '/')) throw new Error('Folder agent phải nằm trong team.');
    for (const member of saved.members) {
      if (typeof member.id !== 'string' || !/^[a-zA-Z0-9_-]+$/.test(member.id)) throw new Error('Tên folder thành viên không hợp lệ.');
      const account = accounts.get(member.accountId);
      if (!account || !['codex', 'claude', 'gemini'].includes(account.provider)) throw new Error('Hồ sơ thành viên chưa được đăng ký hoặc không thuộc folder team.');
      if (account.provider === 'gemini') {
        const folder = join(agentsPath, member.id), config = JSON.parse(readFileSync(join(folder, 'config.json'), 'utf8'));
        if (lstatSync(folder).isSymbolicLink() || realpathSync(folder) !== folder || config.accountId !== account.id) throw new Error('Liên kết hồ sơ Antigravity gốc không hợp lệ.');
      } else {
        const folder = realpathSync(join(agentsPath, member.id));
        const profile = realpathSync(accounts.configPath(account));
        if (!folder.startsWith(agentsPath + '/') || (profile !== folder && profile !== join(folder, 'auth'))) throw new Error('Hồ sơ thành viên chưa được đăng ký hoặc không thuộc folder team.');
      }
    }
    assertAvailable(saved.members.map(member => accounts.get(member.accountId)), saved.id, agentsPath);
    let workspace = {};
    if (saved.defaultCwd) {
      try { workspace.defaultCwd = validateTeamWorkingDirectory(saved.defaultCwd, path); } catch {}
    }
    const team = { id: saved.id, name: saved.name, createdAt: saved.createdAt, path, agentsPath, members: saved.members, ...workspace };
    store.set('teamFolders', [...records().filter(row => row.id !== team.id), team]);
    return team;
  }
  function addMembers(id, input, progress = () => {}) {
    const team = get(id);
    const catalog = legacyLibrary(team.id);
    const rememberSkills = () => {
      const key = 'teamSkills:' + catalog.path;
      if (store.get(key) == null && catalog.agents.length && catalog.skillsPaths.length) store.set(key, catalog.skillsPaths);
    };
    if (!Array.isArray(input.accountIds) || !input.accountIds.length || input.accountIds.length > 10 || new Set(input.accountIds).size !== input.accountIds.length) throw new Error('Chọn từ 1 đến 10 tài khoản agent khác nhau.');
    const sources = input.accountIds.map(accountId => {
      const account = accounts.get(accountId);
      if (!account || account.archivedAt || !['codex', 'claude', 'gemini'].includes(account.provider)) throw new Error('Chọn tài khoản agent đang có trong danh sách.');
      if (accounts.snapshot(account).sourceAccountId) throw new Error('Chỉ chọn tài khoản gốc để thêm agent vào team.');
      const source = originalTeamAccount(accounts, account);
      if (source.archivedAt) throw new Error('Tài khoản Antigravity gốc đã bị xóa. Chọn tài khoản đang kết nối.');
      return source;
    });
    assertAvailable(sources, team.id, team.agentsPath);
    if (team.profileLibrary || team.legacy) {
      const existingIds = new Set([...(team.additionalAccountIds || []), ...legacyLibrary(team.id).agents.map(agent => agent.accountId)]);
      if (sources.some(source => existingIds.has(source.id))) { const error = new Error('Agent đã có trong folder này.'); error.status = 409; throw error; }
      const excludedKey = 'teamExcludedAgents:' + catalog.path, excluded = store.get(excludedKey) || [];
      const inlinePaths = new Set(team.profileLibrary ? profileFolders(team.path, accounts).map(profile => profile.folder) : readdirSync(team.agentsPath).map(name => join(team.agentsPath, name)));
      const restoredInline = new Set(excluded.filter(agent => inlinePaths.has(agent.path)).map(agent => agent.accountId));
      const updated = { ...team, additionalAccountIds: [...(team.additionalAccountIds || []), ...sources.filter(source => !restoredInline.has(source.id)).map(source => source.id)] };
      progress('link-profile');
      return store.transaction(() => {
        if (team.legacy) store.set('agentLibrary', { ...store.get('agentLibrary'), additionalAccountIds: updated.additionalAccountIds });
        else store.set('teamFolders', records().map(row => row.id === team.id ? updated : row));
        store.set(excludedKey, excluded.filter(agent => !input.accountIds.includes(agent.accountId)));
        rememberSkills();
        for (const agent of legacyLibrary(team.id).agents) {
          if (agent.metadataPending || !sources.some(source => source.id === agent.accountId) || excluded.some(row => row.accountId === agent.accountId)) continue;
          progress('prepare-resources');
          accounts.prepareResources(accounts.get(agent.accountId), undefined, agent, true);
        }
        progress('apply-config');
        return updated;
      });
    }
    if (team.members.length + sources.length > 10) throw new Error('Mỗi team tối đa 10 agent.');
    const existingIds = new Set(team.members.flatMap(member => [member.accountId, member.sourceAccountId]));
    if (sources.some(source => existingIds.has(source.id))) { const error = new Error('Tài khoản này đã có trong team.'); error.status = 409; throw error; }
    const manifest = join(team.path, 'team.json'), original = readFileSync(manifest, 'utf8');
    const saved = JSON.parse(original);
    if (saved.id !== team.id || JSON.stringify(saved.members) !== JSON.stringify(team.members)) { const error = new Error('Folder team đã thay đổi. Mở lại folder trước khi thêm agent.'); error.status = 409; throw error; }
    const agentsPath = realpathSync(team.agentsPath);
    if (!agentsPath.startsWith(realpathSync(team.path) + '/')) throw new Error('Folder thành viên phải nằm trong team.');
    const made = [], temp = join(team.path, `.team-${randomUUID()}.tmp`);
    let replaced = false;
    try {
      return store.transaction(() => {
        const inherited = legacyLibrary().agents;
        const added = sources.map((source, index) => copyMember(source, { ...team, excludedMemberIds: saved.excludedMemberIds }, agentsPath, team.members.length + index + 1, inherited, made, stage => progress(stage, index + 1, sources.length)));
        const updated = { ...team, members: [...team.members, ...added] };
        writeFileSync(temp, JSON.stringify({ ...saved, members: updated.members }, null, 2) + '\n', { mode: statSync(manifest).mode & 0o777, flag: 'wx' });
        renameSync(temp, manifest); replaced = true;
        store.set('teamFolders', records().map(row => row.id === team.id ? updated : row));
        rememberSkills();
        const prepared = legacyLibrary(id).agents.filter(agent => added.some(row => row.id === agent.id));
        for (const [index, agent] of prepared.entries()) {
          progress('prepare-resources', index + 1, prepared.length);
          accounts.prepareResources(accounts.get(agent.accountId), undefined, agent, true);
        }
        progress('apply-config');
        return updated;
      });
    } catch (error) {
      if (replaced) writeFileSync(manifest, original);
      for (const path of made) rmSync(path, { recursive: true, force: true });
      throw error;
    } finally { rmSync(temp, { force: true }); }
  }
  function markRemovedSessionMembers(teamId, agents) {
    const runs = store.get('teamRuns') || [];
    let changed = false;
    const next = runs.map(run => {
      if (run.archivedAt || (run.teamId || 'legacy') !== teamId) return run;
      const removed = (run.members || []).filter(member => agents.some(agent => agent.accountId === member.accountId &&
        (agent.id === member.id || run.members.filter(row => row.accountId === member.accountId).length === 1)));
      if (!removed.length) return run;
      const keys = new Set(run.removedSessionMemberKeys || []);
      const size = keys.size;
      for (const member of removed) keys.add(JSON.stringify([member.id, member.accountId]));
      if (size === keys.size) return run;
      changed = true;
      return { ...run, removedSessionMemberKeys: [...keys] };
    });
    if (changed) store.set('teamRuns', next);
  }
  function removeMember(id, agentId, isBusy = () => false) {
    const team = get(id), catalog = legacyLibrary(team.id);
    const excluded = (store.get('teamExcludedAgents:' + catalog.path) || []).find(row => row.path === join(team.agentsPath, agentId));
    const excludedAccount = excluded && accounts.get(excluded.accountId);
    const ownedExcluded = excludedAccount && accounts.snapshot(excludedAccount).cloneTeam?.id === team.id && accounts.snapshot(excludedAccount).sourceAccountId;
    const agent = catalog.agents.find(agent => agent.id === agentId) || (ownedExcluded ? { id: agentId, path: excluded.path, accountId: excluded.accountId } : null);
    if (!agent) { const error = new Error('Agent không còn trong team này.'); error.status = 404; throw error; }
    const account = accounts.get(agent.accountId);
    if (activeRuns().some(run => run.teamId === team.id && (run.members || []).some(member => member.accountId === agent.accountId && member.id === agent.id)))
      throw Object.assign(new Error('Tạm dừng các phiên đang sử dụng agent trước khi gỡ thành viên.'), { status: 409 });
    if (account?.provider === 'gemini' && busy(account.id)) throw Object.assign(new Error('Dừng các phiên đang dùng Antigravity của team trước khi gỡ thành viên.'), { status: 409 });
    const snapshot = account && accounts.snapshot(account);
    const member = team.members?.find(member => member.id === agent.id && member.accountId === account?.id);
    const sourceAccountId = snapshot?.sourceAccountId || member?.sourceAccountId;
    const owned = Boolean(sourceAccountId && sourceAccountId !== account?.id && (snapshot?.cloneTeam?.id === team.id || !snapshot?.cloneTeam && member) && !team.legacy && !team.profileLibrary);
    let staged = null, folder = null, detached = [];
    if (owned) {
      if (isBusy(account)) { const error = new Error('Kết thúc các phiên đang dùng agent clone trước khi gỡ và xóa folder.'); error.status = 409; throw error; }
      folder = join(team.agentsPath, agent.id);
      const agentsRoot = realpathSync(team.agentsPath), teamRoot = realpathSync(team.path);
      const parent = accounts.get(sourceAccountId);
      const profile = realpathSync(accounts.configPath(account));
      if (lstatSync(folder).isSymbolicLink() || realpathSync(folder) !== join(agentsRoot, agent.id) || !agentsRoot.startsWith(teamRoot + '/') || (profile !== realpathSync(folder) && profile !== join(realpathSync(folder), 'auth'))) throw new Error('Folder clone không nằm đúng vị trí do team quản lý.');
      if (parent && realpathSync(accounts.configPath(parent)).startsWith(realpathSync(folder) + '/')) throw new Error('Không được xóa folder chứa hồ sơ tài khoản gốc.');
      if (list().some(other => other.id !== team.id && legacyLibrary(other.id).agents.some(member => member.accountId === account.id))) { const error = new Error('Clone còn được liên kết với team khác. Gỡ liên kết đó trước khi xóa.'); error.status = 409; throw error; }
    }
    const manifest = !team.legacy && !team.profileLibrary ? join(team.path, 'team.json') : null;
    const original = manifest ? readFileSync(manifest, 'utf8') : null;
    const saved = manifest ? JSON.parse(original) : null;
    if (saved && (saved.id !== team.id || JSON.stringify(saved.members) !== JSON.stringify(team.members))) {
      const error = new Error('Danh sách thành viên đã thay đổi. Tải lại team trước khi gỡ agent.'); error.status = 409; throw error;
    }
    const updated = { ...team, ...(team.members ? { members: team.members.filter(member => member.id !== agent.id) } : {}), additionalAccountIds: (team.additionalAccountIds || []).filter(accountId => accountId !== agent.accountId) };
    const temp = manifest ? join(team.path, `.team-${randomUUID()}.tmp`) : null;
    let replaced = false;
    try {
      store.transaction(() => {
        if (owned) { staged = join(team.path, `.team-removed-${randomUUID()}`); renameSync(folder, staged); }
        if (manifest) {
          const excludedMemberIds = [...new Set([...(saved.excludedMemberIds || []), agent.id])];
          writeFileSync(temp, JSON.stringify({ ...saved, members: updated.members, excludedMemberIds }, null, 2) + '\n', { mode: statSync(manifest).mode & 0o777, flag: 'wx' });
          renameSync(temp, manifest); replaced = true;
        }
        if (catalog.leaderId === agent.id) store.set('teamLeader:' + id, null);
        markRemovedSessionMembers(team.id, [agent]);
        if (team.legacy) store.set('agentLibrary', { ...store.get('agentLibrary'), additionalAccountIds: updated.additionalAccountIds });
        else store.set('teamFolders', records().map(row => row.id === team.id ? updated : row));
        const excludedKey = 'teamExcludedAgents:' + catalog.path;
        store.set(excludedKey, [...(store.get(excludedKey) || []), { path: agent.path, accountId: agent.accountId }]);
        const skillsKey = 'teamSkills:' + catalog.path;
        if (store.get(skillsKey) == null && catalog.skillsPaths.length) store.set(skillsKey, catalog.skillsPaths);
        if (owned) {
          accounts.forgetProfiles([account]);
        }
        if (account?.provider === 'gemini') detached = accounts.archiveDetachedAntigravityClones(isBusy);
      });
    } catch (error) {
      if (replaced) writeFileSync(manifest, original);
      if (staged) renameSync(staged, folder);
      throw error;
    } finally { if (temp) rmSync(temp, { force: true }); }
    if (staged) rmSync(staged, { recursive: true, force: true });
    else if (account && !account.system) accounts.prepareResources(account);
    accounts.removeProfiles(detached);
    return updated;
  }
  function detachAccounts(accountIds, commit) {
    const ids = new Set(accountIds), changes = [], staged = [], replaced = [];
    for (const team of list()) {
      const catalog = legacyLibrary(team.id, true);
      const matched = catalog.agents.filter(agent => ids.has(agent.accountId));
      for (const member of team.members || []) if (ids.has(member.accountId) && !matched.some(agent => agent.id === member.id)) matched.push({ ...member, path: join(team.agentsPath, member.id) });
      if (!matched.length && !(team.additionalAccountIds || []).some(id => ids.has(id))) continue;
      const updated = { ...team, ...(team.members ? { members: team.members.filter(member => !ids.has(member.accountId)) } : {}), additionalAccountIds: (team.additionalAccountIds || []).filter(id => !ids.has(id)) };
      const manifest = !team.legacy && !team.profileLibrary ? join(team.path, 'team.json') : null;
      const original = manifest ? readFileSync(manifest, 'utf8') : null, saved = manifest ? JSON.parse(original) : null;
      if (saved && (saved.id !== team.id || JSON.stringify(saved.members) !== JSON.stringify(team.members))) throw new Error('Danh sách thành viên đã thay đổi. Tải lại team trước khi gỡ hồ sơ.');
      changes.push({ team, catalog, matched, updated });
      if (manifest) staged.push({ file: manifest, original, temp: join(team.path, `.team-${randomUUID()}.tmp`), content: JSON.stringify({ ...saved, members: updated.members, excludedMemberIds: [...new Set([...(saved.excludedMemberIds || []), ...matched.map(agent => agent.id)])] }, null, 2) + '\n' });
    }
    try {
      return store.transaction(() => {
        for (const update of staged) writeFileSync(update.temp, update.content, { mode: statSync(update.file).mode & 0o777, flag: 'wx' });
        for (const { team, catalog, matched, updated } of changes) {
          if (matched.some(agent => agent.id === catalog.leaderId)) store.set('teamLeader:' + team.id, null);
          markRemovedSessionMembers(team.id, matched);
          if (team.legacy) store.set('agentLibrary', { ...store.get('agentLibrary'), additionalAccountIds: updated.additionalAccountIds });
          else store.set('teamFolders', records().map(row => row.id === team.id ? updated : row));
          const key = 'teamExcludedAgents:' + catalog.path, previous = store.get(key) || [];
          store.set(key, [...previous, ...matched.filter(agent => !previous.some(row => row.path === agent.path)).map(agent => ({ path: agent.path, accountId: agent.accountId }))]);
          const skillsKey = 'teamSkills:' + catalog.path;
          if (store.get(skillsKey) == null && catalog.skillsPaths.length) store.set(skillsKey, catalog.skillsPaths);
        }
        for (const update of staged) { renameSync(update.temp, update.file); replaced.push(update); }
        const result = commit();
        return result;
      });
    } catch (error) {
      for (const update of replaced) writeFileSync(update.file, update.original);
      throw error;
    } finally { for (const update of staged) rmSync(update.temp, { force: true }); }
  }
  return { list, get, create, open, remove, addMembers, removeMember, detachAccounts, rename, setDefaultCwd, assertAvailable };
}
