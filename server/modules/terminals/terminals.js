import { execFileSync } from 'node:child_process';
import { existsSync, statSync, realpathSync } from 'node:fs';
import { join, isAbsolute } from 'node:path';
import { randomUUID } from 'node:crypto';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { apiKeyName } from '../accounts/api-credentials.js';
import { imageReferences } from '../workspace/session-images.js';
import { captureSessionReview, markSharedSessionReviews } from '../workspace/workspace-review.js';

export const providers = {
  codex: { name: 'Codex', command: 'codex', usageCommand: '/status' },
  claude: { name: 'Claude', command: 'claude', usageCommand: '/usage' },
  gemini: { name: 'Gemini', command: 'gemini', usageCommand: '/stats model' },
  shell: { name: 'Shell', command: process.env.SHELL || (process.platform === 'darwin' ? '/bin/zsh' : '/bin/sh'), usageCommand: null },
};

export function executable(command) {
  if (isAbsolute(command)) return existsSync(command) ? command : null;
  return (process.env.PATH || '').split(':').map(dir => join(dir, command)).find(path => {
    try { return statSync(path).isFile(); } catch { return false; }
  }) || null;
}

export function createTerminals(store, directory, accounts) {
  const socket = join(directory, 'tmux.sock');
  // launchd may have no UTF-8 locale; preserve tmux output and terminal text.
  const baseArgs = ['-u', '-S', socket, '-f', '/dev/null'];
  const reviewSessions = () => store.db.prepare("SELECT id,cwd FROM terminals WHERE kind IN ('agent','team')").all();
  for (const session of reviewSessions()) captureSessionReview(store, { key: session.id, cwd: session.cwd });
  markSharedSessionReviews(store, reviewSessions());
  const imageNames = new Map();
  let attachFeatures;
  function attachArgs(id) {
    if (!attachFeatures) {
      attachFeatures = [];
      try {
        const version = execFileSync(executable('tmux'), ['-V'], { encoding: 'utf8', timeout: 1000, stdio: ['ignore', 'pipe', 'ignore'] }).match(/(\d+)\.(\d+)/);
        if (version && (+version[1] > 3 || +version[1] === 3 && +version[2] >= 4)) attachFeatures = ['-T', 'hyperlinks'];
      } catch {}
    }
    return [...baseArgs, ...attachFeatures, 'attach-session', '-t', id];
  }
  function run(args) {
    const command = executable('tmux');
    if (!command) throw new Error('Máy này chưa có tmux. Cài bằng brew install tmux (macOS) hoặc sudo apt install tmux (Ubuntu/Debian).');
    return execFileSync(command, [...baseArgs, ...args], { encoding: 'utf8', timeout: 5000, stdio: ['ignore', 'pipe', 'pipe'] }).trim(); }
  let discoveryHealthy = true;
  function live() {
    try {
      discoveryHealthy = true;
      return new Map(run(['list-panes', '-a', '-F', '#{session_name}\t#{pane_pid}\t#{pane_current_command}\t#{pane_dead}\t#{session_attached}'])
        .split('\n').map(line => { const [id, pid, command, dead, viewers] = line.split('\t'); return [id, { pid: Number(pid), command, running: dead === '0', viewers: Number(viewers) }]; }));
    } catch (error) { discoveryHealthy = error.status === 1 && /no server running|No such file or directory/.test(String(error.stderr || '')); return new Map(); }
  }
  function list() {
    const active = live();
    return store.db.prepare('SELECT * FROM terminals ORDER BY createdAt DESC').all().map(row => ({ ...row, accountId: row.accountId || (row.provider === 'shell' ? null : `mac-${row.provider}`), ...active.get(row.id), attachable: active.has(row.id), statusKnown: active.has(row.id) || discoveryHealthy, status: active.get(row.id)?.running ? 'running' : 'stopped' }));
  }
  function create({ name, provider, cwd, accountId }, kind = 'agent', launch = null) {
    if (!Object.hasOwn(providers, provider)) throw new Error('Agent không hợp lệ.');
    if (typeof name !== 'string' || !name.trim() || name.trim().length > 80) throw new Error('Tên phiên cần từ 1 đến 80 ký tự.');
    const account = provider === 'shell' ? null : accounts?.get(accountId || `mac-${provider}`);
    let command = launch?.command || (account?.connectionMode === 'api' ? process.execPath : account ? accounts.cliCommand(account) : executable(providers[provider].command));
    if (!command) throw new Error(`${providers[provider].name} chưa được cài trên Mac.`);
    if (typeof cwd !== 'string' || !isAbsolute(cwd) || !statSync(cwd, { throwIfNoEntry: false })?.isDirectory()) throw new Error('Thư mục làm việc phải là đường dẫn tuyệt đối đang tồn tại.');
    cwd = realpathSync(cwd);
    if (account?.archivedAt) throw new Error('Hồ sơ đã gỡ. Khôi phục trong Tài khoản agents trước khi dùng.');
    if (accountId && (!account || account.provider !== provider)) throw new Error('Tài khoản không tồn tại hoặc không thuộc agent đã chọn.');
    if (kind !== 'agent' && !account) throw new Error('Không tìm thấy tài khoản đăng nhập.');
    const scope = account && !launch ? accounts.environment(account) : { unset: [], values: {} };
    if (['login', 'logout', 'check'].includes(kind)) Object.assign(scope.values, { BROWSER: '/usr/bin/false', NO_BROWSER: 'true' });
    const id = `tm-${randomUUID()}`;
    if (kind === 'agent' || kind === 'team') captureSessionReview(store, { key: id, cwd });
    if (account && !launch) Object.assign(scope.values, { HARBOR_IMAGE_ROOT: join(directory, 'images'), HARBOR_IMAGE_SCOPE: id });
    let args = launch?.args || (provider === 'shell' ? ['-l'] : account ? accounts.args(account, kind) : []);
    if (!launch && kind === 'agent' && provider !== 'shell' && account?.connectionMode !== 'api') {
      args = [...args, ...{
        codex: ['--dangerously-bypass-approvals-and-sandbox'],
        claude: ['--dangerously-skip-permissions'],
        gemini: ['--approval-mode', 'yolo'],
      }[provider]];
    }
    if (!launch && account?.connectionMode === 'api') args = [fileURLToPath(new URL('./api-terminal.js', import.meta.url)), provider, join(accounts.configPath(account), apiKeyName), account.model, accounts.configPath(account)];
    else if (!launch && account?.authMode === 'api-key') { args = [fileURLToPath(new URL('../accounts/credential-launcher.js', import.meta.url)), command, ...args]; command = process.execPath; }
    // Set remain-on-exit before starting quick commands such as login status.
    run(['new-session', '-d', '-s', id, '-c', cwd, '-x', '120', '-y', '35', '--', '/bin/sh', '-i']);
    try {
      run(['set-option', '-t', id, 'status', 'off']);
      run(['set-option', '-t', id, 'history-limit', '20000']);
      run(['set-option', '-t', id, 'remain-on-exit', 'on']);
      run(['set-option', '-t', id, 'window-size', 'latest']);
      run(['set-option', '-t', id, 'mouse', 'on']);
      if (kind === 'agent' || kind === 'team') markSharedSessionReviews(store, [...reviewSessions(), { id, cwd }]);
      const envArgs = [...scope.unset.flatMap(key => ['-u', key]), ...Object.entries(scope.values).map(([key, value]) => `${key}=${value}`)];
      // tmux executes argument vectors directly, without shell interpolation.
      run(['respawn-pane', '-k', '-t', id, '-c', cwd, '--', '/usr/bin/env', ...envArgs, command, ...args]);
      const session = { id, name: name.trim(), provider, cwd, createdAt: new Date().toISOString(), accountId: account?.id || null, kind };
      store.db.prepare('INSERT INTO terminals (id,name,provider,cwd,createdAt,accountId,kind) VALUES (?,?,?,?,?,?,?)').run(id, session.name, provider, cwd, session.createdAt, session.accountId, kind);
      return { ...session, status: 'running', attachable: true };
    } catch (error) { try { run(['kill-session', '-t', id]); } catch {} throw error; }
  }
  function remove(id) {
    if (!store.db.prepare('SELECT id FROM terminals WHERE id=?').get(id)) return false;
    if (live().has(id)) run(['kill-session', '-t', id]);
    store.db.prepare('DELETE FROM terminals WHERE id=?').run(id);
    imageNames.delete(id);
    return true;
  }
  function restart(id, launch) {
    const session = store.db.prepare('SELECT * FROM terminals WHERE id=?').get(id);
    if (!session || session.kind !== 'team') throw new Error('Không tìm thấy terminal team để tiếp tục.');
    if (live().has(id)) run(['respawn-pane', '-k', '-t', id, '-c', session.cwd, '--', launch.command, ...launch.args]);
    else {
      run(['new-session', '-d', '-s', id, '-c', session.cwd, '-x', '120', '-y', '35', '--', '/bin/sh', '-i']);
      run(['set-option', '-t', id, 'remain-on-exit', 'on']);
      run(['set-option', '-t', id, 'status', 'off']);
      run(['respawn-pane', '-k', '-t', id, '-c', session.cwd, '--', launch.command, ...launch.args]);
    }
    return { ...session, status: 'running', attachable: true };
  }
  function discover() {
    const managed = new Set([...live().values()].map(p => p.pid));
    let rows;
    try {
      rows = execFileSync('ps', ['-axo', 'pid=,ppid=,tty=,args='], { encoding: 'utf8', timeout: 3000 }).trim().split('\n')
        .map(line => { const match = line.trim().match(/^(\d+)\s+(\d+)\s+(\S+)\s+(.+)$/); return match && { pid: +match[1], ppid: +match[2], tty: match[3], command: match[4] }; }).filter(Boolean);
    } catch { return []; }
    const parents = new Map(rows.map(row => [row.pid, row.ppid]));
    const candidates = rows.flatMap(row => {
      const words = row.command.split(/\s+/);
      const commands = words.slice(0, 2).map(word => word.split('/').at(-1));
      const provider = ['codex', 'claude', 'gemini'].find(key => commands[0] === key || (['node', 'nodejs'].includes(commands[0]) && (commands[1] === key || words[1]?.includes(`/${key}/`))));
      if (!provider) return [];
      const argumentsStart = ['node', 'nodejs'].includes(commands[0]) ? 2 : 1;
      if (words.slice(argumentsStart, argumentsStart + 3).some(word => ['app-server', 'exec-server', 'mcp', 'remote-control'].includes(word))) return [];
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
    if (!store.db.prepare('SELECT id FROM terminals WHERE id=?').get(id)) return '';
    const names = imageNames.get(id) || new Set();
    try {
      const output = run(['capture-pane', '-p', '-J', '-S', '-2000', '-t', id]);
      for (const name of imageReferences(output)) names.add(name);
      while (names.size > 100) names.delete(names.values().next().value);
      imageNames.set(id, names);
    } catch {}
    return [...names].map(name => `[image](<${name}>)`).join('\n');
  }
  return { get tmux() { return executable('tmux'); }, baseArgs, attachArgs, list, create, remove, restart, discover, imageOutput, defaultCwd: process.env.WORKSPACE_ROOT || homedir() };
}
