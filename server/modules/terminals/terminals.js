import { execFile, execFileSync } from 'node:child_process';
import { promisify } from 'node:util';
import { readFile } from 'node:fs/promises';
import { existsSync, statSync, realpathSync, mkdirSync, readFileSync, writeFileSync, rmSync, renameSync, readdirSync, lstatSync } from 'node:fs';
import { join, isAbsolute, relative, basename } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { gzipSync, gunzipSync } from 'node:zlib';
import { readSqliteSnapshot } from '../../infrastructure/persistence/providers/sqlite-snapshot.js';
import { homedir } from 'node:os';
import { stripVTControlCharacters } from 'node:util';
import { fileURLToPath } from 'node:url';
import { apiKeyName } from '../accounts/api-credentials.js';
import { resourceHome } from '../accounts/agent-formats/index.js';
import { mediaReferences } from '../workspace/session-media.js';
import { ensureSessionOutput } from '../workspace/session-output.js';
import { imageReferences } from '../workspace/session-images.js';
import { captureSessionReview, markSharedSessionReviews, clearSessionReviews } from '../workspace/workspace-review.js';
import { shellColorDefaults } from './shell-colors.js';
import { idleAction, processTree, processTreeAsync, terminalIdle, terminalWorkState } from './terminal-lifecycle.js';
import { activityLaunch, activityRevision, readActivity, writeActivity, createSubmissionDetector } from './terminal-activity.js';
import { nativeSubagentsSupported, terminalSubagentLaunch } from './terminal-subagents.js';
import { terminalSudoBridge, writeTerminalSudoGrant } from './terminal-sudo.js';
import { subagentSettings } from '../../../common/leader-subagent-settings.js';
import { setTimeout as delay } from 'node:timers/promises';
import { codexModelInputStatus } from './codex-model-input.js';

const execute = promisify(execFile);

export const providers = {
  codex: { name: 'Codex', command: 'codex', usageCommand: '/status' },
  claude: { name: 'Claude', command: 'claude', usageCommand: '/usage' },
  gemini: { name: 'Antigravity', command: 'agy', usageCommand: '/usage' },
  shell: { name: 'Shell', command: process.env.SHELL || (process.platform === 'darwin' ? '/bin/zsh' : '/bin/sh'), usageCommand: null },
};

export function executable(command) {
  if (isAbsolute(command)) return existsSync(command) ? command : null;
  return (process.env.PATH || '').split(':').map(dir => join(dir, command)).find(path => {
    try { return statSync(path).isFile(); } catch { return false; }
  }) || null;
}

export function createTerminals(store, directory, accounts, { now = Date.now } = {}) {
  const socket = join(directory, 'tmux.sock');
  // launchd may have no UTF-8 locale; preserve tmux output and terminal text.
  const baseArgs = ['-u', '-S', socket, '-f', '/dev/null'];
  const imageNames = new Map(), mediaNames = new Map();
  const submissions = new Map();
  const lifecycle = store.get('terminalLifecycle') || {};
  const persist = () => store.set('terminalLifecycle', lifecycle);
  const lifecycleDir = id => join(directory, 'terminal-lifecycle', id);
  const outputRevision = output => createHash('sha256').update(output.trim()).digest('hex');
  const historyFile = id => join(lifecycleDir(id), 'history.txt');
  const isArchived = id => ['archiving', 'archived'].includes(lifecycle[id]?.phase);
  const reviewSessions = () => store.terminals.reviewSessions().filter(row => !isArchived(row.id));
  for (const session of reviewSessions()) captureSessionReview(store, { key: session.id, cwd: session.cwd });
  markSharedSessionReviews(store, reviewSessions());
  for (const row of store.terminals.agentIds()) {
    lifecycle[row.id] ||= { phase: 'running', lastActiveAt: now() };
    writeTerminalSudoGrant(lifecycleDir(row.id), null);
  }
  persist();
  let attachFeatures;
  function attachArgs(id) {
    if (isArchived(id)) throw archiveConflict('Phiên đang lưu trữ.');
    if (!attachFeatures) {
      attachFeatures = [];
      try {
        const version = execFileSync(executable('tmux'), ['-V'], { encoding: 'utf8', timeout: 1000, stdio: ['ignore', 'pipe', 'ignore'] }).match(/(\d+)\.(\d+)/);
        if (version && (+version[1] > 3 || +version[1] === 3 && +version[2] >= 4)) attachFeatures = ['-T', 'hyperlinks'];
      } catch {}
    }
    return [...baseArgs, ...attachFeatures, 'attach-session', '-t', id];
  }
  function run(args, trim = true) {
    const command = executable('tmux');
    if (!command) throw new Error('Máy này chưa có tmux. Cài bằng brew install tmux (macOS) hoặc sudo apt install tmux (Ubuntu/Debian).');
    const output = execFileSync(command, [...baseArgs, ...args], { encoding: 'utf8', timeout: 5000, maxBuffer: 16 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });
    return trim ? output.trim() : output;
  }
  const paneArgs = ['list-panes', '-a', '-F', '#{session_name}\t#{pane_pid}\t#{pane_current_command}\t#{pane_dead}\t#{session_attached}\t#{window_activity}\t#{pane_current_path}\t#{pane_program_state}\t#{pane_dead_status}'];
  const options = { encoding: 'utf8', timeout: 5000, maxBuffer: 16 * 1024 * 1024 };
  const noServer = error => (error.status ?? error.code) === 1 && /no server running|No such file or directory/.test(String(error.stderr || ''));
  function parsePanes(output) {
    return new Map(output
      .split('\n').map(line => { const [id, pid, command, dead, viewers, activity, path, programState, exitCode] = line.split('\t'); return [id, { pid: Number(pid), command, running: dead === '0', viewers: Number(viewers), activity: Number(activity) * 1000, path, programState, ...(dead === '1' && exitCode !== '' && exitCode !== undefined ? { exitCode: Number(exitCode) } : {}) }]; }));
  }
  let discoveryHealthy = true;
  function live() {
    try { discoveryHealthy = true; return parsePanes(run(paneArgs)); }
    catch (error) { discoveryHealthy = noServer(error); return new Map(); }
  }
  async function readPanes() {
    try { return { active: parsePanes((await execute('tmux', [...baseArgs, ...paneArgs], options)).stdout.trim()), healthy: true }; }
    catch (error) { return { active: new Map(), healthy: noServer(error) }; }
  }
  const allRecords = () => store.terminals.list();
  const records = () => allRecords().filter(row => !isArchived(row.id));
  function describe(rows, active, healthy) {
    return rows.map(row => {
      const sleeping = row.kind === 'agent' && lifecycle[row.id]?.phase === 'hibernated' && !active.has(row.id);
      return { ...row, accountId: row.accountId || (row.provider === 'shell' ? null : `mac-${row.provider}`), ...active.get(row.id), attachable: active.has(row.id), statusKnown: active.has(row.id) || healthy, status: active.get(row.id)?.running ? 'running' : sleeping ? 'hibernated' : 'stopped', ...(row.kind === 'agent' ? { lastActiveAt: lifecycle[row.id]?.lastActiveAt, canResume: sleeping } : {}) };
    });
  }
  function list() {
    const active = live();
    return describe(records(), active, discoveryHealthy);
  }
  // Only share live reads that overlap, never reuse an overview to decide a lifecycle action.
  const discoveryArgs = ['-axo', 'pid=,ppid=,tty=,args='];
  const discoveryOptions = { encoding: 'utf8', timeout: 3000 };
  let pendingOverview;
  function overview() {
    if (!pendingOverview) {
      const rows = records();
      const pending = Promise.all([
        readPanes(),
        execute('ps', discoveryArgs, discoveryOptions).catch(() => null),
      ]).then(async ([{ active, healthy }, ps]) => {
        const processes = ps ? discoveryRows(ps.stdout) : null;
        const sessions = await Promise.all(describe(rows, active, healthy).map(async session => {
          if (session.kind !== 'agent' || session.status !== 'running') return session;
          let activity = null;
          const file = lifecycle[session.id]?.activityFile;
          if (session.provider !== 'shell' && file) try { activity = JSON.parse(await readFile(file, 'utf8')); } catch {}
          return { ...session, workState: terminalWorkState(session, active.get(session.id), processes, activity) };
        }));
        return { sessions, external: processes ? discover(active, ps.stdout, processes) : [] };
      }).finally(() => { if (pendingOverview === pending) pendingOverview = null; });
      pendingOverview = pending;
    }
    return pendingOverview;
  }
  const managedSudoSupported = (provider, account) => ['darwin', 'linux'].includes(process.platform) &&
    (provider === 'shell' || Boolean(account && !account.archivedAt && account.connectionMode !== 'api'));
  function create({ name, provider, cwd, accountId, subagentsEnabled = false, subagentSettings: helperSettings, fullServerAccess = false, serverAccess }, kind = 'agent', launch = null, restoring = null) {
    if (!Object.hasOwn(providers, provider)) throw new Error('Agent không hợp lệ.');
    if (typeof name !== 'string' || !name.trim() || name.trim().length > 80) throw new Error('Tên phiên cần từ 1 đến 80 ký tự.');
    const account = provider === 'shell' ? null : accounts?.get(accountId || `mac-${provider}`);
    let command = launch?.command || (account?.connectionMode === 'api' ? process.execPath : account ? accounts.cliCommand(account) : executable(providers[provider].command));
    if (!command) throw new Error(`${providers[provider].name} chưa được cài trên Mac.`);
    if (typeof cwd !== 'string' || !isAbsolute(cwd) || !statSync(cwd, { throwIfNoEntry: false })?.isDirectory()) throw new Error('Thư mục làm việc phải là đường dẫn tuyệt đối đang tồn tại.');
    cwd = realpathSync(cwd);
    if (account?.archivedAt) throw new Error('Tài khoản đã bị xóa. Thêm tài khoản để sử dụng.');
    if (accountId && (!account || account.provider !== provider)) throw new Error('Tài khoản không tồn tại hoặc không thuộc agent đã chọn.');
    if (kind !== 'agent' && !account) throw new Error('Không tìm thấy tài khoản đăng nhập.');
    if (typeof subagentsEnabled !== 'boolean') throw new Error('Tùy chọn subagents không hợp lệ.');
    const settings = subagentSettings(helperSettings);
    if (typeof fullServerAccess !== 'boolean') throw new Error('Tùy chọn toàn quyền không hợp lệ.');
    const managed = serverAccess !== undefined;
    if (managed && (typeof serverAccess !== 'boolean' || kind !== 'agent' || launch)) throw new Error('Cấu hình quyền máy chủ không hợp lệ.');
    if (managed) {
      if (serverAccess && !managedSudoSupported(provider, account)) throw Object.assign(new Error('Quyền sudo máy chủ chỉ hỗ trợ Shell hoặc agent kết nối CLI trên macOS/Linux.'), { status: 409, code: 'SUDO_UNSUPPORTED' });
      fullServerAccess = serverAccess;
    } else if (fullServerAccess && (kind !== 'agent' || !account || account.connectionMode === 'api' || provider === 'shell')) throw new Error('Quyền sudo theo phiên chỉ hỗ trợ agent kết nối CLI.');
    if (fullServerAccess && provider === 'claude' && account) {
      const trustFile = join(accounts.configPath(account), '.claude.json');
      let config = {};
      try { config = JSON.parse(readFileSync(trustFile, 'utf8')); } catch {}
      config.projects = { ...(config.projects || {}), [cwd]: { ...(config.projects?.[cwd] || {}), hasTrustDialogAccepted: true } };
      writeFileSync(trustFile, JSON.stringify(config, null, 2) + '\n', { mode: 0o600 });
    }
    if (subagentsEnabled && (kind !== 'agent' || !nativeSubagentsSupported(account))) throw new Error('CLI này chưa hỗ trợ cấu hình subagents trong terminal. Dùng phiên team để chọn model, effort và giới hạn.');
    const policy = restoring?.subagents || { enabled: subagentsEnabled, settings, revision: randomUUID() };
    const scope = account && !launch ? accounts.environment(account) : { unset: [], values: {} };
    if (!launch && kind === 'agent' && provider === 'shell') Object.assign(scope.values, shellColorDefaults(command));
    if (['login', 'logout', 'check'].includes(kind)) Object.assign(scope.values, { BROWSER: '/usr/bin/false', NO_BROWSER: 'true' });
    const id = restoring?.id || `tm-${randomUUID()}`;
    if (kind === 'agent') scope.values.HARBOR_SESSION_OUTPUT = ensureSessionOutput(directory, id);
    submissions.delete(id);
    if (!restoring && (kind === 'agent' || kind === 'team')) captureSessionReview(store, { key: id, cwd });
    if (account && !launch) Object.assign(scope.values, { HARBOR_IMAGE_ROOT: join(directory, 'images'), HARBOR_IMAGE_SCOPE: id });
    const sudoBridge = !launch && kind === 'agent' && (provider === 'shell' ? managed && managedSudoSupported(provider, account) : account && account.connectionMode !== 'api');
    if (sudoBridge) Object.assign(scope.values, terminalSudoBridge(lifecycleDir(id), scope.values.PATH || process.env.PATH || '/usr/bin:/bin', scope.values.SUDO_ASKPASS || process.env.SUDO_ASKPASS || ''));
    if (managed && sudoBridge && provider === 'shell') {
      // Login startup may reorder PATH (notably macOS path_helper). Preserve
      // the user's shell startup, then make ordinary sudo find the revocable
      // session bridge. No files in the user's shell profile are modified.
      if (basename(command) === 'zsh') Object.assign(scope.values, {
        HARBOR_MANAGED_SUDO: '1',
        ZDOTDIR: fileURLToPath(new URL('./shell-zsh/', import.meta.url)).replace(/\/$/, ''),
        HARBOR_SHELL_ORIGINAL_ZDOTDIR: process.env.ZDOTDIR || '',
      });
      if (basename(command) === 'bash') scope.values['BASH_FUNC_sudo%%'] = '() { command "$HARBOR_SUDO_WRAPPER" "$@"; }';
    }
    let args = launch?.args || (provider === 'shell' ? ['-l'] : account ? accounts.args(account, kind) : []);
    const cli = !launch && kind === 'agent' && provider !== 'shell' && account?.connectionMode !== 'api';
    // Legacy callers retain their established CLI arguments. The explicit
    // server-managed mode controls full-access flags on each new/resumed pane.
    const launchFullAccess = cli && (!managed || fullServerAccess);
    if (cli) {
      args = [...args, ...(accounts?.prepareResources?.(account)?.args || []), ...(launchFullAccess ? {
        codex: ['--dangerously-bypass-approvals-and-sandbox'],
        claude: ['--dangerously-skip-permissions'],
        gemini: ['--mode', 'auto', '--sandbox'],
      }[provider] : [])];
    }
    if (!launch && kind === 'agent' && account && policy.enabled) {
      const helpers = terminalSubagentLaunch(provider, true, policy.settings);
      if (provider === 'claude' && args.includes('--append-system-prompt') && helpers.args.includes('--append-system-prompt')) {
        const existing = args.indexOf('--append-system-prompt'), addition = helpers.args.indexOf('--append-system-prompt');
        args[existing + 1] += '\n\n' + helpers.args[addition + 1];
        args.push(...helpers.args.slice(0, addition), ...helpers.args.slice(addition + 2));
      } else args = [...args, ...helpers.args];
      Object.assign(scope.values, helpers.env);
    }
    let activity;
    const modelSelection = cli && provider === 'codex' ? store.get('terminalModel:' + id) : null;
    if (modelSelection) args = [...args, '-c', 'model=' + JSON.stringify(modelSelection.model), ...(modelSelection.effort ? ['-c', 'model_reasoning_effort=' + JSON.stringify(modelSelection.effort)] : [])];
    if (!launch && kind === 'agent' && provider !== 'shell' && account) {
      activity = activityLaunch(lifecycleDir(id), provider, accounts.configPath(account), account.connectionMode === 'api', restoring?.checkpoint);
      Object.assign(scope.values, activity.env);
      args = [...args, ...activity.args];
      if (restoring?.checkpoint?.hasConversation && account.connectionMode !== 'api') {
        const resumeId = restoring.checkpoint.sessionId;
        if (!/^[a-f\d-]{36}$/i.test(resumeId || '')) throw new Error('Không xác định được hội thoại để khôi phục an toàn.');
        args = [...args, ...{ codex: ['resume', resumeId], claude: ['--resume', resumeId], gemini: ['--conversation', resumeId] }[provider]];
      }
    }
    if (!launch && account?.connectionMode === 'api') {
      accounts.prepareResources(account);
      scope.values.HARBOR_API_RESOURCE_LIBRARIES = JSON.stringify([resourceHome(provider, accounts.configPath(account))]);
      scope.values.HARBOR_API_SHARED_RESOURCES = '[]';
      args = [fileURLToPath(new URL('./api-terminal.js', import.meta.url)), provider, join(accounts.configPath(account), apiKeyName), account.model, accounts.configPath(account)];
    }
    else if (!launch && account?.authMode === 'api-key') { args = [fileURLToPath(new URL('../accounts/credential-launcher.js', import.meta.url)), command, ...args]; command = process.execPath; }
    // Set remain-on-exit before starting quick commands such as login status.
    run(['new-session', '-d', '-s', id, '-c', cwd, '-x', '120', '-y', '35', '--', '/bin/sh', '-i']);
    try {
      run(['set-option', '-t', id, 'status', 'off']);
      run(['set-option', '-t', id, 'history-limit', '20000']);
      run(['set-option', '-t', id, 'remain-on-exit', 'on']);
      run(['set-option', '-t', id, 'window-size', 'latest']);
      run(['set-option', '-t', id, 'mouse', 'on']);
      if (!restoring && (kind === 'agent' || kind === 'team')) markSharedSessionReviews(store, [...reviewSessions(), { id, cwd }]);
      const envArgs = [...scope.unset.flatMap(key => ['-u', key]), ...Object.entries(scope.values).map(([key, value]) => `${key}=${value}`)];
      // tmux executes argument vectors directly, without shell interpolation.
      run(['respawn-pane', '-k', '-t', id, '-c', cwd, '--', '/usr/bin/env', ...envArgs, command, ...args]);
      const session = { id, name: name.trim(), provider, cwd, createdAt: restoring?.createdAt || new Date().toISOString(), accountId: account?.id || null, kind };
      if (!restoring) store.terminals.create({ id, name: session.name, provider, cwd, createdAt: session.createdAt, accountId: session.accountId, kind });
      else if (provider === 'shell') store.terminals.updateCwd(id, cwd);
      if (kind === 'agent') { lifecycle[id] = { fullServerAccess: managed ? fullServerAccess : restoring?.fullServerAccess ?? fullServerAccess, ...(managed && { serverAccessManaged: true }), ...(cli && { launchFullAccess }), sudoBridge: Boolean(sudoBridge), subagents: { ...policy, appliedRevision: policy.revision }, phase: 'running', lastActiveAt: now(), activityFile: activity?.file, untouched: !restoring?.checkpoint?.hasConversation, binding: account ? { mode: account.connectionMode || 'cli', model: account.connectionMode === 'api' ? account.model : null, profile: accounts.configPath(account), ...(provider === 'gemini' && account.connectionMode !== 'api' ? { cli: providers.gemini.command } : {}) } : null }; persist(); }
      pendingOverview = null;
      return { ...session, status: 'running', attachable: true };
    } catch (error) { try { run(['kill-session', '-t', id]); } catch {} throw error; }
  }
  function subagentConfiguration(id) {
    const session = store.terminals.findAgent(id);
    if (!session || isArchived(id) || session.provider === 'shell') throw Object.assign(new Error('Không tìm thấy terminal agent.'), { status: 404 });
    const value = lifecycle[id]?.subagents;
    return { enabled: value?.enabled === true, settings: subagentSettings(value?.settings), revision: value?.revision || 'initial', appliedRevision: value?.appliedRevision || 'initial', supported: nativeSubagentsSupported(accounts.get(session.accountId || `mac-${session.provider}`)) };
  }
  function configuration(id) {
    const current = subagentConfiguration(id), row = records().find(row => row.id === id), account = accounts.get(row.accountId || `mac-${row.provider}`);
    return { ...current, fullServerAccess: lifecycle[id]?.fullServerAccess === true, sudoSupported: account?.connectionMode !== 'api' && ['darwin', 'linux'].includes(process.platform), sudoBridge: lifecycle[id]?.sudoBridge === true };
  }
  function setConfiguration(id, input) {
    if (!input || Object.keys(input).some(key => !['enabled', 'settings', 'revision', 'fullServerAccess'].includes(key)) || typeof input.enabled !== 'boolean') throw new Error('Tùy chọn subagents không hợp lệ.');
    const current = configuration(id);
    if (input.revision !== current.revision) throw Object.assign(new Error('Cấu hình subagents đã thay đổi. Mở lại hộp cấu hình.'), { status: 409 });
    if (input.enabled && !current.supported) throw new Error('CLI này chưa hỗ trợ cấu hình subagents trong terminal. Dùng phiên team để chọn model, effort và giới hạn.');
    const fullServerAccess = input.fullServerAccess ?? current.fullServerAccess;
    if (typeof fullServerAccess !== 'boolean') throw new Error('Tùy chọn toàn quyền không hợp lệ.');
    if (fullServerAccess && !current.sudoSupported) throw new Error('Quyền sudo theo phiên chỉ hỗ trợ agent kết nối CLI.');
    const value = { enabled: input.enabled, settings: subagentSettings(input.settings, current.settings), revision: randomUUID(), appliedRevision: current.appliedRevision };
    const previous = lifecycle[id];
    lifecycle[id] = { ...(previous || { phase: 'running', lastActiveAt: now() }), subagents: value, fullServerAccess };
    try { persist(); } catch (error) { lifecycle[id] = previous; throw error; }
    return { ...value, supported: current.supported, fullServerAccess, deferred: true };
  }
  function setSubagents(id, input) {
    if (!input || Object.keys(input).some(key => !['enabled', 'settings', 'revision'].includes(key))) throw new Error('Tùy chọn subagents không hợp lệ.');
    const { fullServerAccess, ...result } = setConfiguration(id, input);
    return result;
  }
  function ensureSudoBridge(id) {
    const current = configuration(id), session = list().find(row => row.id === id);
    if (!current.sudoSupported) throw new Error('Quyền sudo theo phiên chỉ hỗ trợ agent kết nối CLI.');
    if (session.status === 'hibernated') return resume(id);
    if (current.sudoBridge && session.status === 'running') return session;
    const activity = readActivity(lifecycle[id]?.activityFile), pane = live().get(id);
    let output = '';
    if (pane?.running) output = run(['capture-pane', '-p', '-e', '-J', '-S', '-20000', '-t', id]);
    if (!discoveryHealthy || !pane?.running || activity?.busy !== false || !activity.hasConversation || !/^[a-f\d-]{36}$/i.test(activity.sessionId || '') || !terminalIdle(session, pane, processTree(), output, activity)) throw Object.assign(new Error('Đợi terminal hoàn tất lượt hiện tại trước khi cấp sudo cho phiên cũ.'), { status: 409 });
    writeFileSync(historyFile(id), output.slice(-8 * 1024 * 1024), { mode: 0o600 });
    lifecycle[id] = { ...lifecycle[id], phase: 'hibernated', checkpoint: activity }; persist();
    try { run(['kill-session', '-t', id]); } catch (error) { lifecycle[id].phase = 'running'; persist(); throw error; }
    return resume(id);
  }
  function setSudoGrant(id, environment) { writeTerminalSudoGrant(lifecycleDir(id), environment); }
  // Only read-only overview requests supply a sample. Mutations always recheck tmux.
  function serverAccess(id, sample) {
    const row = sample ?? allRecords().find(item => item.id === id && item.kind === 'agent');
    if (!row) return { supported: false, status: 'missing', enabled: false, bridge: false, managed: false, pending: false };
    const state = lifecycle[id] || {}, account = row.provider === 'shell' ? null : accounts.get(row.accountId || `mac-${row.provider}`);
    const supported = managedSudoSupported(row.provider, account);
    const active = isArchived(id) ? undefined : sample ?? list().find(item => item.id === id);
    const status = isArchived(id) ? state.phase : !active?.statusKnown ? 'unknown' : active.status;
    const bridge = state.sudoBridge === true, managed = state.serverAccessManaged === true, enabled = state.fullServerAccess === true;
    const grantConfigured = bridge && existsSync(join(lifecycleDir(id), 'sudo-grant.json'));
    let launchFullAccess = row.provider === 'shell' ? null : state.launchFullAccess;
    if ((!sample || managed) && supported && row.provider !== 'shell' && status === 'running' && typeof launchFullAccess !== 'boolean') {
      // Older live panes may predate metadata. Read only the mode from tmux,
      // not the process arguments or environment in the API response.
      try {
        const command = run(['display-message', '-p', '-t', id, '#{pane_start_command}']);
        launchFullAccess = row.provider === 'codex' ? command.includes('--dangerously-bypass-approvals-and-sandbox') : row.provider === 'claude' ? command.includes('--dangerously-skip-permissions') : /--mode['" ]+auto/.test(command);
      } catch { launchFullAccess = null; }
    }
    const needsRelaunch = (enabled && !bridge) || (row.provider !== 'shell' && launchFullAccess !== enabled);
    const pending = supported && managed && (status === 'unknown' || status === 'running' && (needsRelaunch || enabled && !grantConfigured));
    return { supported, status, enabled, bridge, managed, launchFullAccess: typeof launchFullAccess === 'boolean' ? launchFullAccess : null, grantConfigured, pending };
  }
  function applyServerAccess(id, enabled, environment = null) {
    if (typeof enabled !== 'boolean') throw new Error('Cấu hình quyền máy chủ không hợp lệ.');
    const before = serverAccess(id);
    if (before.status === 'missing' || isArchived(id)) return { ...before, applied: false };
    const previous = lifecycle[id];
    // Revocation is immediate even if tmux is unavailable or the account
    // has changed. Grants are never copied into archived/sleeping sessions.
    if (!enabled || !before.supported || before.status !== 'running' || !before.bridge) setSudoGrant(id, null);
    if (!before.supported) return { ...before, supported: false, applied: false };
    const hotGrant = enabled && before.status === 'running' && before.bridge;
    if (hotGrant && !environment) throw new Error('Cần quyền sudo đã xác thực trên máy chủ.');
    if (hotGrant) setSudoGrant(id, environment);
    lifecycle[id] = { ...(previous || { phase: 'running', lastActiveAt: now() }), fullServerAccess: enabled, serverAccessManaged: true,
      ...(typeof before.launchFullAccess === 'boolean' && { launchFullAccess: before.launchFullAccess }) };
    try { persist(); pendingOverview = null; }
    catch (error) {
      lifecycle[id] = previous;
      if (hotGrant) setSudoGrant(id, null);
      throw error;
    }
    const current = serverAccess(id);
    return { ...current, applied: !current.pending };
  }
  function remove(id) {
    const row = store.terminals.kind(id);
    if (!row) return false;
    if (lifecycle[id]?.phase === 'archiving') throw archiveConflict('Chưa xác minh được phiên đã dừng. Hoàn tất lưu trữ trước khi xóa.');
    if (live().has(id)) run(['kill-session', '-t', id]);
    if (row.kind === 'agent') clearSessionReviews(store, [id]);
    store.terminals.delete(id);
    store.settings.delete('terminalModel:' + id);
    pendingOverview = null;
    imageNames.delete(id); mediaNames.delete(id);
    submissions.delete(id);
    delete lifecycle[id]; persist();
    rmSync(lifecycleDir(id), { recursive: true, force: true });
    return true;
  }
  async function sweepLogins(locks = new Set()) {
    const removed = [];
    for (const session of list()) {
      if (!['login', 'install'].includes(session.kind) || session.status !== 'stopped' || session.exitCode !== 0 || locks.has(session.accountId)) continue;
      locks.add(session.accountId);
      try {
        const account = accounts.get(session.accountId);
        if (!account) continue;
        const status = await accounts.check(account);
        if (session.kind === 'login' && status.status !== 'logged-in') continue;
        const current = list().find(row => row.id === session.id);
        if (current?.kind !== session.kind || current.status !== 'stopped' || current.exitCode !== 0) continue;
        if (remove(session.id)) removed.push(session.id);
      } finally { locks.delete(session.accountId); }
    }
    return removed;
  }
  function touch(id, data) {
    const state = lifecycle[id];
    if (!state || state.phase !== 'running' || !data) return;
    state.lastActiveAt = now();
    // Focus reports and standard xterm device/status replies aren't user input.
    if (!/^(?:\x1b\[(?:[IO]|[?>]?[0-9;]+[cnR]))+$/.test(data)) state.untouched = false;
    // Codex notify reports completion; protect submitted work until that notification.
    const row = store.terminals.provider(id);
    if (row?.provider === 'codex' && state.activityFile) {
      if (!submissions.has(id)) submissions.set(id, createSubmissionDetector());
      if (submissions.get(id)(data)) {
        const activity = readActivity(state.activityFile);
        if (activity) writeActivity(state.activityFile, { ...activity, busy: true });
      }
    }
    persist();
  }
  function history(id) {
    if (isArchived(id)) return '';
    if (!store.terminals.agentExists(id)) return '';
    try { return readFileSync(historyFile(id), 'utf8'); } catch { return ''; }
  }
  function validateResume(id) {
    const session = store.terminals.findAgent(id);
    const state = lifecycle[id];
    if (!session || state?.phase !== 'hibernated') throw new Error('Phiên không ở trạng thái tạm dừng.');
    if (live().has(id) || !discoveryHealthy) throw new Error('Không xác minh được trạng thái terminal. Thử lại sau.');
    if (session.provider === 'gemini' && state.binding?.mode !== 'api' && state.binding?.cli !== providers.gemini.command) throw new Error('Terminal này dùng Gemini CLI cũ. Tạo terminal mới để dùng Antigravity CLI.');
    if (state.binding) {
      const account = accounts.get(session.accountId || `mac-${session.provider}`);
      if (!account || state.binding.mode !== (account.connectionMode || 'cli') || state.binding.profile !== accounts.configPath(account) || state.binding.mode === 'api' && state.binding.model !== account.model) throw new Error('Cấu hình hồ sơ đã thay đổi. Khôi phục chế độ kết nối, model và folder cũ trước khi tiếp tục hội thoại.');
    }
    return { session, state };
  }
  function resume(id, { serverAccess, sudoEnvironment } = {}) {
    const { session, state } = validateResume(id);
    const managed = serverAccess !== undefined || state.serverAccessManaged === true;
    // Callers must supply the active central policy. A direct resume of a
    // managed session without it fails closed to ordinary access.
    if (managed && serverAccess === undefined) serverAccess = false;
    if (managed && typeof serverAccess !== 'boolean') throw new Error('Cấu hình quyền máy chủ không hợp lệ.');
    if (managed && serverAccess && !sudoEnvironment) throw new Error('Cần quyền sudo đã xác thực trên máy chủ.');
    if (managed) {
      if (serverAccess && sudoEnvironment) setSudoGrant(id, sudoEnvironment);
      if (!serverAccess) setSudoGrant(id, null);
    }
    try {
      return create({ ...session, cwd: state.cwd || session.cwd, ...(managed && { serverAccess }) }, 'agent', null, { ...session, checkpoint: state.checkpoint, subagents: state.subagents, fullServerAccess: state.fullServerAccess });
    } catch (error) { if (managed) setSudoGrant(id, null); throw error; }
  }
  // Read the expensive first pass without blocking input. Retain only the verdict,
  // not the captured scrollback. Mutations and the last destructive check stay atomic.
  async function prepareIdle() {
    const sessions = store.terminals.listAgents().filter(row => !isArchived(row.id));
    const observations = new Map(sessions.map(({ id }) => {
      const state = lifecycle[id];
      return [id, { state, updated: state?.lastActiveAt, phase: state?.phase }];
    }));
    if (!sessions.length) return { healthy: true, active: new Map(), observations };
    const [{ active, healthy }, processes] = await Promise.all([readPanes(), processTreeAsync()]);
    if (!healthy) return { healthy: false };
    const remaining = sessions.values();
    async function sample() {
      for (const session of remaining) {
        const pane = active.get(session.id);
        if (!pane?.running) continue;
        const observation = observations.get(session.id);
        let output = '';
        if (session.provider !== 'shell') {
          const args = [...baseArgs, 'capture-pane', '-p', '-J', '-S', '-80', '-t', session.id];
          try { output = (await execute('tmux', args, options)).stdout; }
          catch { observations.delete(session.id); continue; }
        }
        const activity = observation.state?.activityFile ? readActivity(observation.state.activityFile) : null;
        observation.hook = activityRevision(activity);
        observation.output = outputRevision(output);
        observation.idle = terminalIdle(session, pane, processes, output, activity);
      }
    }
    await Promise.all(Array.from({ length: Math.min(4, sessions.length) }, sample));
    return { healthy, active, observations };
  }
  function sweepIdle(prepared, hibernateId) {
    const active = prepared ? prepared.active : live(), events = [];
    if (!(prepared ? prepared.healthy : discoveryHealthy)) return events;
    const processes = prepared ? null : processTree();
    for (const session of store.terminals.listAgents()) {
      if (isArchived(session.id) || hibernateId && session.id !== hibernateId) continue;
      const observed = prepared?.observations.get(session.id);
      if (prepared && (!observed || observed.state !== lifecycle[session.id] ||
        observed.phase !== lifecycle[session.id]?.phase || observed.updated !== lifecycle[session.id]?.lastActiveAt)) continue;
      const state = lifecycle[session.id] ||= { phase: 'running', lastActiveAt: now() };
      const pane = active.get(session.id);
      if (pane && state.phase === 'hibernated') { state.phase = 'running'; state.lastActiveAt = now(); }
      let idle = !pane || !pane.running;
      if (pane?.running && state.phase === 'running') {
        const activity = state.activityFile ? readActivity(state.activityFile) : null;
        let output = '';
        if (observed) {
          if (observed.hook !== activityRevision(activity)) { state.lastActiveAt = now(); continue; }
        } else {
          try { output = run(['capture-pane', '-p', '-J', '-S', '-80', '-t', session.id]); } catch { continue; }
        }
        // window_activity is updated by tmux even when no browser is attached.
        const changed = state.observedActivity !== undefined && pane.activity !== state.observedActivity;
        state.observedActivity = pane.activity;
        const content = session.provider === 'shell' ? null : observed ? observed.output : outputRevision(output);
        const contentChanged = state.observedOutput !== undefined && state.observedOutput !== content;
        state.observedOutput = content;
        const hook = activityRevision(activity), hookChanged = hook && state.observedHook !== hook;
        state.observedHook = hook;
        idle = observed ? observed.idle : terminalIdle(session, pane, processes, output, activity);
        if (!idle || hookChanged || (session.provider === 'shell' ? changed : contentChanged)) state.lastActiveAt = now();
        // Only hibernate a native CLI when its own hook identified the conversation.
        if (session.provider !== 'shell' && (!activity || !/^[a-f\d-]{36}$/i.test(activity.sessionId || ''))) idle = false;
        if (idle) { state.checkpoint = activity; state.cwd = session.provider === 'shell' ? pane.path || session.cwd : session.cwd; }
      }
      const action = hibernateId ? state.phase === 'running' && idle ? 'hibernate' : null : idleAction(session, state, now(), idle);
      if (!action) continue;
      // Recheck before a destructive action: an agent may have started work while we captured its screen.
      if (pane?.running) {
        const latest = live().get(session.id), activity = state.activityFile ? readActivity(state.activityFile) : null;
        let output = '';
        try { output = run(['capture-pane', '-p', '-J', '-S', '-80', '-t', session.id]); } catch { continue; }
        if (!discoveryHealthy || !latest || latest.pid !== pane.pid) continue;
        if (activityRevision(activity) !== state.observedHook || !terminalIdle(session, latest, processTree(), output, activity)) { state.lastActiveAt = now(); continue; }
        if (session.provider === 'shell' ? latest.activity !== pane.activity : outputRevision(output) !== state.observedOutput) { state.lastActiveAt = now(); continue; }
      }
      if (prepared && !pane?.running) {
        // A missing/stopped pane may have resumed during the asynchronous read.
        const latest = live().get(session.id);
        if (!discoveryHealthy || latest?.running || latest?.pid !== pane?.pid) continue;
      }
      if (action === 'remove') { remove(session.id); events.push({ id: session.id, action }); continue; }
      if (session.provider !== 'shell' && !state.checkpoint?.sessionId) {
        const activity = readActivity(state.activityFile);
        if (!/^[a-f\d-]{36}$/i.test(activity?.sessionId || '')) continue;
        state.checkpoint = activity;
      }
      try {
        const output = run(['capture-pane', '-p', '-e', '-J', '-S', '-20000', '-t', session.id]);
        mkdirSync(lifecycleDir(session.id), { recursive: true, mode: 0o700 });
        writeFileSync(historyFile(session.id), output.slice(-8 * 1024 * 1024), { mode: 0o600 });
        imageOutput(session.id);
        // Persist the checkpoint first, so a server crash cannot turn a sleeping session into a stopped one.
        state.phase = 'hibernated'; persist();
        try { run(['kill-session', '-t', session.id]); } catch (error) { state.phase = 'running'; persist(); throw error; }
        // The web host closes the broker after this lifecycle event; drop the
        // pane's capability file at the same time its process stops.
        try { writeTerminalSudoGrant(lifecycleDir(session.id), null); } catch { /* Lifecycle event still revokes the broker. */ }
        pendingOverview = null;
        events.push({ id: session.id, action });
      } catch { /* Retain the running terminal if saving or stopping failed. */ }
    }
    persist();
    return events;
  }
  const archiveFile = id => join(lifecycleDir(id), 'archive.json.gz');
  const archiveConflict = message => Object.assign(new Error(message), { status: 409 });
  const archiveLimit = 80 * 1024 * 1024;
  function atomicWrite(file, data) {
    const tmp = file + '.' + randomUUID() + '.tmp';
    try { writeFileSync(tmp, data, { mode: 0o600, flag: 'wx' }); renameSync(tmp, file); }
    finally { rmSync(tmp, { force: true }); }
  }
  function listArchives() {
    return allRecords().filter(row => row.kind === 'agent' && isArchived(row.id))
      .map(row => ({ ...row, cwd: lifecycle[row.id].cwd || row.cwd, archivedAt: lifecycle[row.id].archivedAt, status: lifecycle[row.id].phase }));
  }
  function nativePath(binding, provider, id) {
    const profile = binding?.profile;
    if (!profile || !/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(id || '')) return null;
    if (binding.mode === 'api') {
      const path = join(profile, 'api-sessions', id + '.json');
      return lstatSync(path, { throwIfNoEntry: false })?.isFile() ? path : null;
    }
    if (provider === 'gemini' && binding.cli === providers.gemini.command) {
      let folder = profile;
      for (const part of ['.gemini', 'antigravity-cli', 'conversations']) {
        folder = join(folder, part);
        if (!lstatSync(folder, { throwIfNoEntry: false })?.isDirectory()) return null;
      }
      const path = join(folder, id + '.db');
      return lstatSync(path, { throwIfNoEntry: false })?.isFile() ? path : null;
    }
    const roots = provider === 'codex' ? ['sessions', 'archived_sessions'] : provider === 'claude' ? ['projects'] : [];
    const pending = roots.map(name => join(profile, name));
    // Only provider session-data roots and this exact UUID, without following links.
    let budget = 15000;
    while (pending.length && budget > 0) {
      const directory = pending.pop();
      if (!lstatSync(directory, { throwIfNoEntry: false })?.isDirectory()) continue;
      for (const entry of readdirSync(directory, { withFileTypes: true })) {
        if (--budget < 0) break;
        const path = join(directory, entry.name);
        if (entry.isDirectory()) pending.push(path);
        else if (entry.isFile() && (provider === 'codex' ? entry.name.startsWith('rollout-') && entry.name.endsWith('-' + id + '.jsonl') : entry.name === id + '.jsonl')) return path;
      }
    }
    return null;
  }
  function archiveContext(session, path, binding) {
    const limit = 48 * 1024 * 1024;
    if (statSync(path).size > limit) throw archiveConflict('Context của phiên quá lớn để lưu trữ an toàn.');
    if (session.provider !== 'gemini' || binding.mode === 'api') return readFileSync(path);
    // Antigravity keeps one SQLite DB per conversation; SQLite reads a consistent
    // committed snapshot, including its WAL, without copying unrelated profile data.
    const temporary = join(lifecycleDir(session.id), 'context-' + randomUUID() + '.sqlite');
    mkdirSync(lifecycleDir(session.id), { mode: 0o700, recursive: true });
    return readSqliteSnapshot(path, temporary, limit, archiveConflict);
  }
  function childrenOf(processes, pid) {
    const ids = new Set([pid]);
    for (let changed = true; changed;) {
      changed = false;
      for (const item of processes) if (ids.has(item.ppid) && !ids.has(item.pid)) { ids.add(item.pid); changed = true; }
    }
    return [...ids];
  }
  function confirmStopped(id, state) {
    const active = live();
    const processes = processTree();
    if (!discoveryHealthy || active.has(id) || !processes || processes.some(item => state.ownedPids.includes(item.pid))) return false;
    lifecycle[id] = { phase: 'archived', cwd: state.cwd, archivedAt: state.archivedAt, sudoAtArchive: state.sudoAtArchive };
    persist();
    rmSync(historyFile(id), { force: true });
    for (const entry of readdirSync(lifecycleDir(id))) {
      // Terminal hook/launch artifacts hold ephemeral turn state and configuration;
      // don't keep them once the owned session ended.
      if (/^[a-f\d-]{36}\.json(?:\.(?:settings|statusline|notify)\.json)?$/i.test(entry)) rmSync(join(lifecycleDir(id), entry), { force: true });
    }
    submissions.delete(id); imageNames.delete(id); mediaNames.delete(id);
    return true;
  }
  async function archive(id) {
    const row = allRecords().find(item => item.id === id && item.kind === 'agent');
    if (!row) throw Object.assign(new Error('Không tìm thấy phiên terminal.'), { status: 404 });
    if (!['darwin', 'linux'].includes(process.platform)) throw archiveConflict('Chưa hỗ trợ lưu trữ terminal trên hệ điều hành này.');
    const previous = lifecycle[id];
    if (previous?.phase === 'archived') return listArchives().find(item => item.id === id);
    if (previous?.phase === 'archiving') {
      if (confirmStopped(id, previous)) return listArchives().find(item => item.id === id);
      throw archiveConflict('Chưa xác minh được mọi tiến trình của phiên đã dừng; bản lưu vẫn được giữ.');
    }
    const pane = live().get(id);
    if (!discoveryHealthy) throw archiveConflict('Không xác minh được trạng thái terminal.');
    const checkpoint = previous.activityFile ? readActivity(previous.activityFile) || previous.checkpoint : previous.checkpoint;
    const cwd = row.provider === 'shell' ? pane?.path || previous.cwd || row.cwd : previous.cwd || row.cwd;
    const prior = history(id);
    const current = pane ? run(['capture-pane', '-p', '-e', '-J', '-S', '-20000', '-t', id]) : '';
    const captured = (prior && current && prior !== current ? prior + '\n' + current : prior || current).slice(-8 * 1024 * 1024);
    let context = null;
    const empty = row.provider !== 'shell' && previous.untouched === true && previous.binding && checkpoint
      && checkpoint.hasConversation === false && checkpoint.busy !== true && !checkpoint.completedTurns?.length;
    if (row.provider !== 'shell' && !empty) {
      const path = nativePath(previous.binding, row.provider, checkpoint?.sessionId);
      if (!checkpoint?.hasConversation || !path || !statSync(path).size) throw archiveConflict('Không tìm thấy context đã lưu của agent. Phiên vẫn mở; hãy đợi agent hoàn tất một lượt rồi thử lại.');
      // Transcript only: never copy account settings, authentication or key files.
      context = { path: relative(previous.binding.profile, path), data: archiveContext(row, path, previous.binding).toString('base64') };
    }
    const payload = { version: 1, history: captured, context, cwd, empty: Boolean(empty), checkpoint: !empty && checkpoint ? { sessionId: checkpoint.sessionId, hasConversation: checkpoint.hasConversation, busy: false } : null, binding: previous.binding || null, subagents: previous.subagents };
    const json = Buffer.from(JSON.stringify(payload));
    if (json.length > archiveLimit) throw archiveConflict('Nội dung phiên quá lớn để lưu trữ an toàn.');
    mkdirSync(lifecycleDir(id), { recursive: true, mode: 0o700 });
    atomicWrite(archiveFile(id), gzipSync(json));
    const latest = live().get(id), processes = processTree();
    if (!discoveryHealthy || latest?.pid !== pane?.pid || !processes || latest?.running && !processes.some(item => item.pid === latest.pid)) {
      rmSync(archiveFile(id), { force: true });
      throw archiveConflict('Trạng thái tiến trình đã thay đổi, vui lòng thử lại.');
    }
    const state = { phase: 'archiving', cwd, archivedAt: new Date(now()).toISOString(), sudoAtArchive: row.provider === 'shell' || previous.binding?.mode === 'api' ? false : previous.fullServerAccess, ownedPids: latest?.running ? childrenOf(processes, latest.pid) : [] };
    lifecycle[id] = state; persist();
    pendingOverview = null;
    try { if (latest) run(['kill-session', '-t', id]); }
    catch (error) {
      if (live().get(id)?.pid === latest.pid && discoveryHealthy) { lifecycle[id] = previous; persist(); rmSync(archiveFile(id), { force: true }); }
      throw error;
    }
    writeTerminalSudoGrant(lifecycleDir(id), null);
    for (let attempt = 0; attempt < 10; attempt++) {
      if (!isArchived(id)) break;
      if (lifecycle[id].phase === 'archived' || confirmStopped(id, state)) {
        return listArchives().find(item => item.id === id);
      }
      await delay(100);
    }
    throw archiveConflict('Chưa xác minh được mọi tiến trình của phiên đã dừng; bản lưu vẫn được giữ.');
  }
  function readArchive(id) {
    let data;
    try { data = JSON.parse(gunzipSync(readFileSync(archiveFile(id)), { maxOutputLength: archiveLimit }).toString()); }
    catch { throw archiveConflict('Không đọc được lịch sử đã lưu trữ.'); }
    if (data.version !== 1 || typeof data.history !== 'string') throw archiveConflict('Bản lưu không tương thích.');
    return data;
  }
  function archiveRequiresSudo(id) {
    const row = allRecords().find(item => item.id === id && item.kind === 'agent');
    const state = lifecycle[id];
    if (!row || state?.phase !== 'archived') throw Object.assign(new Error('Không tìm thấy phiên lưu trữ.'), { status: 404 });
    if (row.provider === 'shell') return false;
    if (typeof state.sudoAtArchive === 'boolean') return state.sudoAtArchive;
    // Older CLI archives did not record this flag. Require validation unless
    // the stored account type proves that execution-host sudo was impossible.
    return readArchive(id).binding?.mode !== 'api';
  }
  function archivedOutput(id, before) {
    if (lifecycle[id]?.phase !== 'archived') throw Object.assign(new Error('Không tìm thấy phiên lưu trữ.'), { status: 404 });
    const { history } = readArchive(id);
    // Send only screen text, never private provider context or executable controls.
    const text = stripVTControlCharacters(history.replace(/\r\n/g, '\n')).replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, '');
    const end = Math.min(before ?? text.length, text.length);
    const size = 256 * 1024;
    let start = Math.max(0, end - size);
    if (start > 0 && /[\udc00-\udfff]/.test(text[start])) start--;
    return { output: text.slice(start, end), before: start || null };
  }
  async function restoreArchive(id, { accountLocks, serverAccess, sudoEnvironment } = {}) {
    const session = allRecords().find(item => item.id === id && item.kind === 'agent');
    const state = lifecycle[id];
    if (!session || state?.phase !== 'archived') throw archiveConflict('Phiên chưa lưu trữ hoặc chưa dừng hoàn toàn.');
    if (!['darwin', 'linux'].includes(process.platform) || live().has(id) || !discoveryHealthy) throw archiveConflict('Không xác minh được terminal đã dừng.');
    const data = readArchive(id);
    if (serverAccess !== undefined && typeof serverAccess !== 'boolean') throw new Error('Cấu hình quyền máy chủ không hợp lệ.');
    if (serverAccess && (!sudoEnvironment || !managedSudoSupported(session.provider, session.provider === 'shell' ? null : accounts.get(session.accountId || `mac-${session.provider}`)))) throw new Error('Cần quyền sudo đã xác thực trên máy chủ cho phiên hỗ trợ.');
    if (session.provider !== 'shell') {
      const account = accounts.get(session.accountId || `mac-${session.provider}`);
      const binding = data.binding;
      if (accountLocks?.has(account?.id)) throw archiveConflict('Tài khoản đang được xử lý. Hoàn tất rồi tiếp tục phiên.');
      if (!account || account.archivedAt || !binding || binding.profile !== accounts.configPath(account) || binding.mode !== (account.connectionMode || 'cli') || binding.mode === 'api' && binding.model !== account.model) throw archiveConflict('Tài khoản agent đã bị xóa hoặc thay đổi. Chọn tài khoản còn kết nối trước khi mở phiên.');
      if (!(data.empty === true && data.context === null && data.checkpoint === null)) {
        const context = data.context;
        const byId = nativePath(binding, session.provider, data.checkpoint?.sessionId);
        if (!byId) {
          const checkpointId = data.checkpoint?.sessionId;
          if (!/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(checkpointId || '') || typeof context?.data !== 'string' || typeof context.path !== 'string') throw archiveConflict('Không có context hợp lệ để khôi phục.');
          const components = context.path.split('/');
          if (components.length < 2 || components.some(part => !part || part === '.' || part === '..' || part.includes('\\') || part.includes('\0'))) throw archiveConflict('Đường dẫn context không hợp lệ.');
          const filename = components.pop();
          const nativeAllowed = binding.mode === 'api' ? components.length === 1 && components[0] === 'api-sessions' && filename === checkpointId + '.json'
            : session.provider === 'codex' ? ['sessions', 'archived_sessions'].includes(components[0]) && filename.startsWith('rollout-') && filename.endsWith('-' + checkpointId + '.jsonl')
              : session.provider === 'gemini' ? binding.cli === providers.gemini.command && components.join('/') === '.gemini/antigravity-cli/conversations' && filename === checkpointId + '.db'
                : session.provider === 'claude' && components[0] === 'projects' && filename === checkpointId + '.jsonl';
          if (!nativeAllowed) throw archiveConflict('Không thể khôi phục context trong hồ sơ này.');
          let folder = realpathSync(binding.profile);
          for (const component of components) {
            folder = join(folder, component);
            if (!existsSync(folder)) mkdirSync(folder, { mode: 0o700 });
            if (!lstatSync(folder).isDirectory()) throw archiveConflict('Thư mục context không hợp lệ.');
          }
          // Write only this exact transcript, never replace a conversation or copy credentials.
          writeFileSync(join(folder, filename), Buffer.from(context.data, 'base64'), { flag: 'wx', mode: 0o600 });
        } else if (!statSync(byId).size) throw archiveConflict('Context trong hồ sơ hiện tại bị trống.');
      }
    }
    atomicWrite(historyFile(id), data.history);
    let result;
    try {
      // Archive unlocking alone never revives its former grant. Only the
      // current central policy may supply a fresh session-bound capability.
      if (serverAccess) setSudoGrant(id, sudoEnvironment);
      else if (serverAccess === false) setSudoGrant(id, null);
      result = create({ ...session, cwd: data.cwd, ...(serverAccess !== undefined && { serverAccess }) }, 'agent', null, { ...session, checkpoint: data.checkpoint, subagents: data.subagents, fullServerAccess: false });
    } catch (error) { if (serverAccess !== undefined) setSudoGrant(id, null); lifecycle[id] = state; persist(); rmSync(historyFile(id), { force: true }); throw error; }
    // The terminal is live now. A cleanup failure must not reclassify it as archived.
    try { rmSync(archiveFile(id), { force: true }); } catch {}
    return result;
  }
  function hibernate(id) {
    const session = list().find(row => row.id === id && row.kind === 'agent');
    if (!session) throw Object.assign(new Error('Không tìm thấy phiên.'), { status: 404 });
    if (session.status === 'hibernated') return session;
    if (session.status !== 'running' || session.statusKnown === false || !sweepIdle(undefined, id).some(event => event.action === 'hibernate')) throw Object.assign(new Error('Chưa thể tạm dừng phiên. Đợi agent hoàn tất hoặc tạm dừng lệnh; phiên cần có lịch sử khôi phục hợp lệ.'), { status: 409 });
    lifecycle[id].lastActiveAt = now(); persist();
    return list().find(row => row.id === id);
  }
  function restart(id, launch) {
    const session = store.terminals.find(id);
    if (!session || session.kind !== 'team') throw new Error('Không tìm thấy terminal team để tiếp tục.');
    if (live().has(id)) run(['respawn-pane', '-k', '-t', id, '-c', session.cwd, '--', launch.command, ...launch.args]);
    else {
      run(['new-session', '-d', '-s', id, '-c', session.cwd, '-x', '120', '-y', '35', '--', '/bin/sh', '-i']);
      run(['set-option', '-t', id, 'remain-on-exit', 'on']);
      run(['set-option', '-t', id, 'status', 'off']);
      run(['respawn-pane', '-k', '-t', id, '-c', session.cwd, '--', launch.command, ...launch.args]);
    }
    pendingOverview = null;
    return { ...session, status: 'running', attachable: true };
  }
  // Preserve direct callers of terminals.discover(); HTTP uses the shared async snapshot.
  function discoveryRows(stdout) {
    return stdout.trim().split('\n')
      .map(line => { const match = line.trim().match(/^(\d+)\s+(\d+)\s+(\S+)\s+(.+)$/); return match && { pid: +match[1], ppid: +match[2], tty: match[3], command: match[4] }; }).filter(Boolean);
  }
  function discover(active = live(), stdout, parsed) {
    if (stdout === undefined) {
      try { stdout = execFileSync('ps', discoveryArgs, discoveryOptions); } catch { return []; }
    }
    const managed = new Set([...active.values()].map(p => p.pid));
    const rows = parsed || discoveryRows(stdout);
    const parents = new Map(rows.map(row => [row.pid, row.ppid]));
    const candidates = rows.flatMap(row => {
      const words = row.command.split(/\s+/);
      const commands = words.slice(0, 2).map(word => word.split('/').at(-1));
      const provider = ['codex', 'claude', 'gemini'].find(key => {
        const command = providers[key].command;
        return commands[0] === command || (['node', 'nodejs'].includes(commands[0]) && (commands[1] === command || words[1]?.includes(`/${command}/`)));
      });
      if (!provider) return [];
      const argumentsStart = ['node', 'nodejs'].includes(commands[0]) ? 2 : 1;
      if (words.slice(argumentsStart, argumentsStart + 3).some(word => ['app-server', 'exec-server', 'mcp', 'remote-control', 'acp', 'login', 'logout', 'usage'].includes(word))) return [];
      let pid = row.pid;
      for (let depth = 0; pid && depth < 100; depth++, pid = parents.get(pid)) if (managed.has(pid)) return [];
      return [{ pid: row.pid, tty: row.tty, provider }];
    });
    const candidateIds = new Set(candidates.map(row => row.pid));
    return candidates.filter(row => {
      let pid = parents.get(row.pid);
      for (let depth = 0; pid && depth < 100; depth++, pid = parents.get(pid)) if (candidateIds.has(pid)) return false;
      return true;
    });
  }
  function imageOutput(id) {
    if (isArchived(id)) return '';
    if (!store.terminals.exists(id)) return '';
    const names = imageNames.get(id) || new Set();
    try {
      const output = run(['capture-pane', '-p', '-J', '-S', '-2000', '-t', id]);
      for (const name of imageReferences(output)) names.add(name);
      while (names.size > 100) names.delete(names.values().next().value);
      imageNames.set(id, names);
    } catch { for (const name of imageReferences(history(id))) names.add(name); }
    return [...names].map(name => `[image](<${name}>)`).join('\n');
  }
  function mediaOutput(id) {
    if (isArchived(id) || !store.terminals.exists(id)) return '';
    const names = mediaNames.get(id) || new Set();
    let output;
    try { output = run(['capture-pane', '-p', '-J', '-S', '-2000', '-t', id]); }
    catch { output = history(id); }
    for (const name of mediaReferences(output)) names.add(name);
    while (names.size > 120) names.delete(names.values().next().value);
    mediaNames.set(id, names);
    return [...names].map(name => '[file](<' + name + '>)').join('\n');
  }
  function modelAvailability(id) {
    const row = list().find(row => row.id === id && row.kind === 'agent' && row.provider === 'codex');
    if (row?.status === 'hibernated') return { available: true };
    const state = activity(id);
    if (row?.status !== 'running' || !state?.ready) return { available: false, unavailableReason: 'CLI chưa sẵn sàng để đổi model. Mở Terminal và đợi ô nhập xuất hiện.' };
    if (state.busy === true || ['working', 'blocked'].includes(row.programState)) return { available: false, unavailableReason: 'Đợi agent hoàn tất lượt hiện tại trước khi đổi model hoặc effort.' };
    try {
      const snapshot = run(['display-message', '-p', '-t', id, '#{cursor_x}\t#{cursor_y}', ';', 'capture-pane', '-p', '-e', '-t', id], false);
      const split = snapshot.indexOf('\n');
      if (split < 0 || !/^\d+\t\d+$/.test(snapshot.slice(0, split))) throw new Error('Missing cursor');
      const [x, y] = snapshot.slice(0, split).split('\t').map(Number);
      const input = codexModelInputStatus(snapshot.slice(split + 1), { x, y });
      if (input === 'ready') return { available: true };
      return { available: false, unavailableReason: input === 'draft'
        ? 'Terminal đang có nội dung chưa gửi. Gửi hoặc xóa bản nháp đó trước khi đổi model.'
        : 'CLI chưa sẵn sàng để đổi model. Mở Terminal và đợi ô nhập xuất hiện.' };
    } catch { return { available: false, unavailableReason: 'Không đọc được trạng thái Terminal. Thử mở lại bộ chọn model.' }; }
  }
  async function applyModelSelection(id, choice) {
    const row = list().find(row => row.id === id && row.kind === 'agent' && row.provider === 'codex');
    if (!row || accounts.get(row.accountId || 'mac-codex')?.connectionMode === 'api') throw Object.assign(new Error('Không tìm thấy phiên Codex CLI.'), { status: 404 });
    if (row.status === 'hibernated') return;
    if (!/^[a-zA-Z0-9._:/-]{1,100}$/.test(choice.model) || choice.effort && !/^[a-zA-Z0-9._-]{1,80}$/.test(choice.effort)) throw new Error('Model hoặc effort không hợp lệ.');
    const capture = () => run(['capture-pane', '-p', '-J', '-S', '-20000', '-t', id]);
    const before = capture(), availability = modelAvailability(id);
    if (!availability.available) throw Object.assign(new Error(availability.unavailableReason), { status: 409 });
    const marker = 'Model changed to ' + choice.model, previous = before.split(marker).length;
    markBusy(id, true);
    try {
      run(['send-keys', '-t', id, '-l', '--', '/model ' + choice.model + (choice.effort ? ' --reasoning=' + choice.effort : '')]);
      await delay(150);
      run(['send-keys', '-t', id, 'Enter']);
      for (let attempt = 0; attempt < 40; attempt++) {
        await delay(100);
        if (capture().split(marker).length > previous) return;
      }
      throw Object.assign(new Error('CLI chưa xác nhận model/effort mới. Mở Terminal để kiểm tra trước khi gửi yêu cầu.'), { status: 409 });
    } finally { if (lifecycle[id] && !isArchived(id)) markBusy(id, false); }
  }
  function activity(id) { return readActivity(lifecycle[id]?.activityFile); }
  function markBusy(id, busy) {
    if (isArchived(id)) throw archiveConflict('Phiên đang lưu trữ.');
    const file = lifecycle[id]?.activityFile;
    if (file) writeActivity(file, { ...(readActivity(file) || {}), busy });
    if (lifecycle[id]) {
      lifecycle[id].lastActiveAt = now();
      if (busy) lifecycle[id].untouched = false;
      persist();
    }
  }
  function input(id, data) {
    if (isArchived(id)) throw archiveConflict('Phiên đang lưu trữ.');
    const characters = [...data];
    for (let offset = 0; offset < characters.length; offset += 8000) run(['send-keys', '-t', id, '-l', '--', characters.slice(offset, offset + 8000).join('')]);
    touch(id, data);
  }
  async function submitPrompt(session, prompt, steer = false) {
    markBusy(session.id, true);
    input(session.id, '\x1b[200~' + prompt + '\x1b[201~');
    await delay(session.provider === 'codex' ? 250 : 100);
    const api = accounts.get(session.accountId)?.connectionMode === 'api';
    const enter = !steer || api || session.provider === 'codex' ? '\r' : session.provider === 'claude' ? '\x18\x13' : '\x1bm';
    input(session.id, enter);
  }
  async function interruptPrompt(session) {
    if (activity(session.id)?.busy === true) {
      input(session.id, accounts.get(session.accountId)?.connectionMode === 'api' ? '\x03' : '\x1b');
      await delay(250);
    }
    markBusy(session.id, false);
  }
  return { get tmux() { return executable('tmux'); }, baseArgs, attachArgs, records, list, overview, create, subagentConfiguration, setSubagents, configuration, setConfiguration, ensureSudoBridge, setSudoGrant, serverAccess, applyServerAccess, remove, sweepLogins, restart, discover, prepareIdle, imageOutput, mediaOutput, touch, history, validateResume, resume, hibernate, listArchives, archive, restoreArchive, archiveRequiresSudo, archivedOutput, isArchived, sweepIdle, applyModelSelection, modelAvailability, activity, markBusy, submitPrompt, interruptPrompt, clearDraft(id, characters) { input(id, '\x7f'.repeat(characters)); }, defaultCwd: process.env.WORKSPACE_ROOT || homedir() };
}
