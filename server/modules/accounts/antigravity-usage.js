import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const run = promisify(execFile);
const unavailable = () => new Error('Không đọc được quota Antigravity. Kiểm tra đăng nhập, kết nối và phiên bản CLI hỗ trợ usage --json.');

export function createAntigravityUsageReader(accounts, timeoutMs = 12_000) {
  return async account => {
    if (account.connectionMode === 'api' || account.authMode === 'api-key') throw new Error('Quota Antigravity chỉ có cho tài khoản đăng nhập CLI, không áp dụng API key.');
    const command = accounts.cliCommand(account);
    if (!command) throw new Error('Antigravity CLI chưa được cài trên máy chủ.');
    const scope = accounts.environment(account), env = { ...process.env };
    for (const key of scope.unset) delete env[key];
    Object.assign(env, scope.values);
    let result;
    try {
      const { stdout } = await run(command, ['usage', '--json'], { cwd: accounts.configPath(account), env, timeout: timeoutMs, maxBuffer: 2 * 1024 * 1024 });
      result = JSON.parse(stdout);
    } catch { throw unavailable(); }
    if (result?.status !== 'SUCCESS' || result.command?.name !== 'usage' || !Array.isArray(result.command.data?.groups)) throw unavailable();
    const windows = result.command.data.groups.flatMap(group => (Array.isArray(group?.buckets) ? group.buckets : []).flatMap(bucket => {
      const label = bucket?.window === '5h' ? '5 giờ' : bucket?.window === 'weekly' ? '7 ngày' : null;
      if (!label || !Number.isFinite(bucket.remaining_fraction)) return [];
      const resetMs = typeof bucket.reset_time === 'string' ? Date.parse(bucket.reset_time) : NaN;
      const resetAt = Number.isFinite(resetMs) ? new Date(resetMs).toISOString() : null;
      return [{ group: typeof group.name === 'string' ? group.name : '', label, remainingPercent: Math.max(0, Math.min(100, Math.round(bucket.remaining_fraction * 1000) / 10)), resetAt, expired: resetAt ? resetMs <= Date.now() : false }];
    }));
    if (!windows.length) throw unavailable();
    return { windows, source: 'Quota trực tiếp từ Antigravity CLI', observedAt: new Date().toISOString(), tokens: null };
  };
}
