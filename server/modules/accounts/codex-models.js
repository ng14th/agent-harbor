import { applyApiCredential } from './api-credentials.js';
import { spawn } from 'node:child_process';
import { homedir } from 'node:os';
import { executable } from '../terminals/terminals.js';
import { codexProfile } from './codex-profile.js';
import { statSync } from 'node:fs';

export const efforts = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra'];

export function createModelCatalog(accounts) {
  const cache = new Map();
  return async account => {
    const profile = codexProfile(accounts.configPath(account));
    const catalogStat = profile.catalog ? statSync(profile.catalog) : null;
    const revision = profile.content + ':' + (catalogStat ? [catalogStat.mtimeMs, catalogStat.ctimeMs, catalogStat.size].join(':') : '');
    const saved = cache.get(account.id);
    if (saved?.revision === revision && saved.expires > Date.now()) return saved.models;
    const command = executable('codex');
    if (!command) throw new Error('Codex chưa được cài trên Mac.');
    const scope = accounts.environment(account);
    const env = { ...process.env };
    for (const key of scope.unset) delete env[key];
    Object.assign(env, scope.values);
    applyApiCredential(env);
    const models = await new Promise((resolve, reject) => {
      const child = spawn(command, [...accounts.args(account), ...(profile.catalog ? ['-c', 'model_catalog_json=' + JSON.stringify(profile.catalog)] : []), 'app-server', '--stdio'], { cwd: homedir(), env, stdio: ['pipe', 'pipe', 'pipe'] });
      let pending = '', finished = false;
      const rows = [];
      const timer = setTimeout(() => finish(new Error('Không lấy được danh sách model từ Codex. Kiểm tra tài khoản và thử lại.')), 15_000);
      function finish(error) {
        if (finished) return;
        finished = true; clearTimeout(timer); child.kill('SIGTERM');
        if (error) reject(error); else resolve(rows);
      }
      const fail = () => finish(new Error('Không lấy được danh sách model từ Codex. Kiểm tra CLI và tài khoản.'));
      const send = value => child.stdin.write(JSON.stringify(value) + '\n');
      child.stdin.on('error', fail);
      child.stderr.on('data', () => {});
      child.once('error', fail);
      child.once('close', () => { if (!finished) fail(); });
      child.stdout.on('data', chunk => {
        pending += chunk.toString();
        if (pending.length > 2 * 1024 * 1024) { fail(); return; }
        const lines = pending.split('\n'); pending = lines.pop();
        for (const line of lines) {
          let message;
          try { message = JSON.parse(line); } catch { continue; }
          if (message.id !== 1 && message.id !== 2) continue;
          if (message.error) { fail(); return; }
          if (message.id === 1) {
            send({ method: 'initialized' });
            send({ id: 2, method: 'model/list', params: { limit: 100, includeHidden: false } });
          } else {
            if (!Array.isArray(message.result?.data)) { fail(); return; }
            for (const model of message.result.data) {
              const id = model.model || model.id;
              if (typeof id !== 'string' || !/^[a-zA-Z0-9._:/-]{1,100}$/.test(id)) continue;
              rows.push({ id, name: model.displayName || id, efforts: (model.supportedReasoningEfforts || []).map(value => value.reasoningEffort).filter(value => efforts.includes(value)), defaultEffort: model.defaultReasoningEffort || null });
            }
            if (message.result.nextCursor) send({ id: 2, method: 'model/list', params: { limit: 100, cursor: message.result.nextCursor, includeHidden: false } });
            else finish(rows.length ? null : new Error('Codex chưa trả về model nào cho tài khoản này.'));
          }
        }
      });
      send({ id: 1, method: 'initialize', params: { clientInfo: { name: 'agent-harbor', version: '0.1.0' }, capabilities: { experimentalApi: true } } });
    });
    cache.set(account.id, { models, revision, expires: Date.now() + 5 * 60_000 });
    return models;
  };
}
