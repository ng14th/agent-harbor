import { readdir, stat, open, readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { homedir } from 'node:os';
import { createCodexUsageReader } from './codex-usage.js';
import { createAntigravityUsageReader } from './antigravity-usage.js';

async function recentLogs(root) {
  const found = [];
  async function visit(dir, depth) {
    if (found.length >= 24 || depth > 4) return;
    let entries;
    try { entries = await readdir(dir, { withFileTypes: true }); } catch { return; }
    entries.sort((a, b) => b.name.localeCompare(a.name));
    for (const entry of entries) {
      if (found.length >= 24) break;
      const path = join(dir, entry.name);
      if (entry.isDirectory()) await visit(path, depth + 1);
      else if (entry.isFile() && entry.name.endsWith('.jsonl')) found.push(path);
    }
  }
  await visit(root, 0);
  return found;
}

async function tail(path) {
  const file = await open(path, 'r');
  try {
    const { size } = await file.stat();
    const start = Math.max(0, size - 2 * 1024 * 1024);
    const buffer = Buffer.alloc(size - start);
    await file.read(buffer, 0, buffer.length, start);
    return buffer.toString('utf8').split('\n').slice(start ? 1 : 0);
  } finally { await file.close(); }
}

async function readLegacyLogs(files) {
  let latest = null;
  let tokens = null;
  for (const path of files) {
    let lines;
    try { lines = await tail(path); } catch { continue; }
    for (const line of lines) {
      let event;
      try { event = JSON.parse(line); } catch { continue; }
      if (event?.payload?.type !== 'token_count') continue;
      const at = Date.parse(event.timestamp);
      if (!Number.isFinite(at)) continue;
      const rate = event.payload.rate_limits;
      if (rate && (!latest || at >= latest.at)) latest = { at, rate };
      const total = event.payload.info?.total_token_usage;
      if (total && (!tokens || at >= tokens.at)) tokens = { at, total };
    }
  }
  return { latest, tokens };
}

export async function codexUsage(home, codexHome = join(home, '.codex'), since = 0, scanUsage) {
  const files = await recentLogs(resolve(codexHome, 'sessions'));
  const sample = (files.length ? await scanUsage?.(files) : null) ?? await readLegacyLogs(files);
  const latest = sample.latest?.at >= since ? sample.latest : null;
  const tokens = sample.tokens?.at >= since ? sample.tokens : null;
  const windows = ['primary', 'secondary'].flatMap(key => {
    const data = latest?.rate[key];
    if (!data || !Number.isFinite(data.used_percent)) return [];
    const resetAt = data.resets_at ? new Date(data.resets_at * 1000).toISOString() : null;
    return [{ label: data.window_minutes === 300 ? '5 giờ' : data.window_minutes === 10080 ? '7 ngày' : `${data.window_minutes} phút`, remainingPercent: Math.max(0, Math.min(100, 100 - data.used_percent)), resetAt, expired: resetAt ? Date.parse(resetAt) <= Date.now() : false }];
  });
  return {
    source: windows.length ? 'Log Codex CLI trên Mac' : null,
    observedAt: latest ? new Date(latest.at).toISOString() : null,
    windows,
    tokens: tokens ? { ...tokens.total, observedAt: new Date(tokens.at).toISOString(), scope: 'Phiên Codex có bản ghi token mới nhất' } : null,
  };
}

export function createUsage(store, home = homedir(), accounts, scanUsage) {
  const cache = new Map(), scans = new Map();
  const live = new Map(), pending = new Map(), failures = new Map();
  const readLive = accounts && { codex: createCodexUsageReader(accounts), gemini: createAntigravityUsageReader(accounts) };
  return async function usage(accountId = null, force = false) {
    const profiles = accounts ? accountId ? [accounts.get(accountId)].filter(Boolean) : accounts.list() : ['codex', 'claude', 'gemini'].map(provider => ({ id: `mac-${provider}`, name: 'Mặc định trên Mac', provider, system: true }));
    const result = [];
    for (const account of profiles) {
      const since = store.get(`usageSince:${account.id}`) || 0;
      let quotaError = failures.get(account.id)?.since === since ? failures.get(account.id).message : null;
      if (force && readLive?.[account.provider]) {
        try {
          if (!pending.has(account.id)) pending.set(account.id, readLive[account.provider](account).finally(() => pending.delete(account.id)));
          const data = await pending.get(account.id);
          live.set(account.id, { since, data });
          failures.delete(account.id); quotaError = null;
        } catch (error) { quotaError = error.message; failures.set(account.id, { since, message: quotaError }); }
      }
      let cached = cache.get(account.id);
      if (force || !cached || cached.since !== since || Date.now() - cached.at > 30_000) {
        let data = { windows: [], tokens: null, source: null, observedAt: null };
        let cacheable = true;
        if (account.provider === 'codex') {
          const path = accounts?.configPath(account), key = JSON.stringify([account.id, path, since]);
          try {
            if (!scans.has(key)) scans.set(key, codexUsage(home, path, since, scanUsage).finally(() => scans.delete(key)));
            data = await scans.get(key);
          } catch {
            cacheable = false;
            if (cached?.since === since) data = cached.data;
            quotaError ||= 'Chưa đọc được nhật ký Codex. Vui lòng thử lại.';
          }
        }
        if (account.provider === 'claude') {
          try {
            const path = join(accounts ? accounts.configPath(account) : join(home, '.claude'), 'stats-cache.json');
            const stats = JSON.parse(await readFile(path, 'utf8'));
            if ((await stat(path)).mtimeMs >= since) data.tokens = { models: stats.modelUsage, observedAt: stats.lastComputedDate, scope: 'Cache thống kê Claude CLI; có thể chưa cập nhật' };
          } catch {}
        }
        cached = { at: Date.now(), since, data };
        if (cacheable) cache.set(account.id, cached);
      }
      const current = live.get(account.id);
      result.push({ provider: account.provider, accountId: account.id, accountName: account.name, ...(account.provider === 'gemini' ? { model: accounts?.modelSelection(account).model } : {}), ...cached.data, ...(current?.since === since ? current.data : {}), quotaError, manual: store.get(account.system ? `usage:${account.provider}` : `usage:account:${account.id}`) });
    }
    return result;
  };
}

export function validateManualUsage(body) {
  const result = {};
  for (const key of ['remainingPercent', 'apiCostUsd', 'apiBudgetUsd']) {
    const value = body[key];
    if (value != null && (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || (key === 'remainingPercent' && value > 100))) throw new Error('Usage phải là số không âm; quota còn lại từ 0 đến 100%.');
    result[key] = value ?? null;
  }
  if (body.resetAt && (typeof body.resetAt !== 'string' || !Number.isFinite(Date.parse(body.resetAt)))) throw new Error('Thời gian reset không hợp lệ.');
  result.resetAt = body.resetAt ? new Date(body.resetAt).toISOString() : null;
  return { ...result, source: 'Nhập tay', observedAt: new Date().toISOString() };
}
