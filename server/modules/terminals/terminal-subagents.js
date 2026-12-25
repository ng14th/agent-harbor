import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { createModelCatalog } from '../accounts/codex-models.js';
import { codexProfile, codexSelection } from '../accounts/codex-profile.js';
import { inspectAgentModelOptions } from '../agents/agent-sessions.js';
import { subagentSettings, subagentChoices } from '../../../common/leader-subagent-settings.js';

export function nativeSubagentsSupported(account) {
  return Boolean(account && account.connectionMode !== 'api' && ['codex', 'claude'].includes(account.provider));
}

export function terminalSubagentLaunch(provider, enabled, value) {
  const settings = subagentSettings(value);
  if (!enabled) return { args: [], env: {} };
  if (provider === 'codex') {
    const entries = { 'agents.enabled': true, 'agents.max_concurrent_threads_per_session': settings.maxConcurrent,
      ...(settings.model ? { 'agents.default_subagent_model': settings.model } : {}),
      ...(settings.effort ? { 'agents.default_subagent_reasoning_effort': settings.effort } : {}) };
    return { args: Object.entries(entries).flatMap(([key, value]) => ['-c', key + '=' + JSON.stringify(value)]), env: {} };
  }
  if (provider !== 'claude') throw new Error('CLI này chưa hỗ trợ cấu hình subagents trong terminal. Dùng phiên team để chọn model, effort và giới hạn.');
  const prompt = `Delegate independent tasks to harbor-helper subagents when useful, with at most ${settings.maxConcurrent} running concurrently. Provide each helper its task, necessary context and acceptance criteria. Wait for results and verify them before accepting the work. Avoid overlapping file edits. ${settings.model ? 'Use the configured subagent model.' : 'Choose an appropriate supported subagent model for the task.'} ${settings.effort ? 'Use the configured helper effort.' : 'Use the leader/provider default effort.'}`;
  const helper = { description: 'Parallel helper for independent implementation, research and verification tasks.', prompt: 'Complete only the assigned task, report evidence and actual checks, and return results to the parent. Do not spawn nested agents.', ...(settings.model ? { model: settings.model } : {}), ...(settings.effort ? { effort: settings.effort } : {}) };
  return { args: ['--agents', JSON.stringify({ 'harbor-helper': helper }), '--append-system-prompt', prompt], env: {
    CLAUDE_CODE_MAX_CONCURRENT_SUBAGENTS: String(settings.maxConcurrent),
    ...(settings.model ? { CLAUDE_CODE_SUBAGENT_MODEL: settings.model, CLAUDE_CODE_SUBAGENT_MODEL_FORCE: '1' } : {}),
    ...(settings.effort ? { CLAUDE_CODE_SUBAGENT_EFFORT: settings.effort } : {}),
  } };
}

export function createTerminalSubagentOptions(accounts, cwd) {
  const codexCatalog = createModelCatalog(accounts), cache = new Map();
  return async (accountId, selectedModel) => {
    const account = accounts.get(accountId);
    if (!account || account.archivedAt) throw new Error('Không tìm thấy tài khoản agent.');
    const supported = nativeSubagentsSupported(account);
    if (!supported) return { supported, models: [], warning: 'CLI này chưa hỗ trợ cấu hình subagents trong terminal. Dùng phiên team để chọn model, effort và giới hạn.' };
    const profile = accounts.configPath(account);
    const file = join(profile, account.provider === 'codex' ? 'config.toml' : 'settings.json');
    const info = statSync(file, { throwIfNoEntry: false });
    const key = JSON.stringify([account.id, profile, info?.mtimeMs, info?.size, selectedModel]);
    const previous = cache.get(key);
    if (previous && Date.now() - previous.at < 300_000) return previous.result;
    let selection = { model: 'default', effort: null };
    if (account.provider === 'codex') selection = codexSelection(codexProfile(profile));
    else { try { selection.model = JSON.parse(readFileSync(join(profile, 'settings.json'), 'utf8')).model || 'default'; } catch {} }
    let models, warning;
    try {
      models = account.provider === 'codex' ? await codexCatalog(account) : await inspectAgentModelOptions({ ...account, ...selection, command: accounts.cliCommand(account), scope: accounts.environment(account) }, cwd, selectedModel);
    } catch { warning = 'Không tải được danh sách model/effort. Có thể dùng Mặc định hoặc cấu hình hiện tại của leader.'; }
    if (!models?.length) models = [{ id: selection.model, name: selection.model, efforts: selection.effort ? [selection.effort] : [] }];
    const result = { supported, provider: account.provider, models, ...(warning ? { warning } : {}) };
    if (!warning) cache.set(key, { at: Date.now(), result });
    return result;
  };
}

export async function validateTerminalSubagents(input, options) {
  if (typeof input.enabled !== 'boolean') throw new Error('Tùy chọn subagents không hợp lệ.');
  const settings = subagentSettings(input.settings);
  if (input.enabled) {
    if (!options.supported) throw new Error(options.warning);
    subagentChoices(options.models, settings);
  }
  return settings;
}
