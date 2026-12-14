import { applyApiCredential } from './api-credentials.js';
import { spawn } from 'node:child_process';
import { homedir } from 'node:os';
import { executable } from '../terminals/terminals.js';

export function createCodexUsageReader(accounts, timeoutMs = 12_000) {
  return async account => {
    const command = executable('codex');
    if (!command) throw new Error('Codex chưa được cài trên Mac.');
    const scope = accounts.environment(account), env = { ...process.env };
    for (const key of scope.unset) delete env[key];
    Object.assign(env, scope.values);
    applyApiCredential(env);
    const result = await new Promise((resolve, reject) => {
      const child = spawn(command, [...accounts.args(account), 'app-server', '--stdio'], { cwd: homedir(), env, stdio: ['pipe', 'pipe', 'pipe'] });
      let pending = '', finished = false, limits, activity;
      const timer = setTimeout(() => finish(limits ? null : new Error('Codex chưa trả quota. Kiểm tra kết nối và thử lại.')), timeoutMs);
      function finish(error) {
        if (finished) return;
        finished = true; clearTimeout(timer); child.kill('SIGTERM');
        if (error) reject(error); else resolve({ limits, activity });
      }
      const fail = () => finish(new Error('Không đọc được quota trực tiếp từ Codex. Kiểm tra đăng nhập và kết nối.'));
      const send = message => child.stdin.write(JSON.stringify(message) + '\n');
      child.stderr.on('data', () => {});
      child.stdin.on('error', fail); child.once('error', fail);
      child.once('close', () => { if (!finished) finish(limits ? null : new Error('Codex kết thúc trước khi trả quota.')); });
      child.stdout.on('data', chunk => {
        pending += chunk.toString();
        if (pending.length > 2 * 1024 * 1024) { fail(); return; }
        const lines = pending.split('\n'); pending = lines.pop();
        for (const line of lines) {
          let message; try { message = JSON.parse(line); } catch { continue; }
          if (message.id === 1) {
            if (message.error) { fail(); return; }
            send({ method: 'initialized' });
            send({ id: 2, method: 'account/rateLimits/read', params: {} });
            send({ id: 3, method: 'account/usage/read', params: {} });
          }
          if (message.id === 2) {
            if (message.error) { fail(); return; }
            limits = message.result;
          }
          if (message.id === 3) activity = message.error ? null : message.result;
          if (limits && activity !== undefined) { finish(); return; }
        }
      });
      send({ id: 1, method: 'initialize', params: { clientInfo: { name: 'agent-harbor-usage', version: '0.1.0' }, capabilities: { experimentalApi: true } } });
    });
    const rate = result.limits?.rateLimits || result.limits?.rateLimitsByLimitId?.codex;
    const windows = ['primary', 'secondary'].flatMap(key => {
      const data = rate?.[key];
      if (!data || !Number.isFinite(data.usedPercent)) return [];
      const resetMs = Number(data.resetsAt) * 1000;
      const resetAt = data.resetsAt != null && Number.isFinite(resetMs) && Math.abs(resetMs) <= 8.64e15 ? new Date(resetMs).toISOString() : null;
      return [{ label: data.windowDurationMins === 300 ? '5 giờ' : data.windowDurationMins === 10080 ? '7 ngày' : `${data.windowDurationMins} phút`, remainingPercent: Math.max(0, Math.min(100, 100 - data.usedPercent)), resetAt, expired: resetAt ? Date.parse(resetAt) <= Date.now() : false }];
    });
    if (!windows.length) throw new Error('Tài khoản này chưa trả quota ChatGPT qua Codex. API key không có quota gói ChatGPT.');
    const summary = result.activity?.summary;
    const accountTokens = Number.isFinite(summary?.lifetimeTokens) && summary.lifetimeTokens >= 0 ? { lifetimeTokens: summary.lifetimeTokens, scope: 'Tổng token tài khoản theo Codex API' } : null;
    return { windows, source: 'Quota trực tiếp từ Codex API', observedAt: new Date().toISOString(), accountTokens };
  };
}
