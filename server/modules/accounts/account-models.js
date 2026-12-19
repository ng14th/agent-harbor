import { createModelCatalog } from './codex-models.js';
import { inspectAgentModelOptions } from '../agents/agent-sessions.js';
import { providerEfforts } from '../agents/provider-runs.js';

export function createAccountModels(accounts, cwd) {
  const codexCatalog = createModelCatalog(accounts);
  const source = account => {
    if (!account || account.archivedAt) throw Object.assign(new Error('Không tìm thấy tài khoản đang hoạt động.'), { status: 409 });
    return accounts.modelAccount(account);
  };
  async function catalog(account, selectedModel) {
    account = source(account);
    const selection = accounts.modelSelection(account);
    if (account.connectionMode === 'api') return { ...selection, provider: account.provider, models: [], custom: true, efforts: [] };
    let models;
    if (account.provider === 'codex') models = await codexCatalog(account);
    else {
      try {
        models = await inspectAgentModelOptions({ ...account, model: 'default', command: accounts.cliCommand(account), args: accounts.args(account), scope: accounts.environment(account) }, cwd, selectedModel === 'default' ? undefined : selectedModel);
        if (!models.length) throw new Error('CLI chưa trả về model nào.');
      } catch (error) {
        if (account.provider !== 'claude') throw error;
        return { ...selection, provider: account.provider, models: [], custom: true, efforts: providerEfforts.claude, warning: 'Không đọc được catalog CLI. Có thể nhập model hoặc alias được tài khoản hỗ trợ.' };
      }
    }
    const current = models.find(model => account.provider === 'gemini' ? !model.needsEffortLookup : model.id === 'default');
    const defaults = { id: 'default', name: 'Mặc định CLI', efforts: current?.efforts || [], effortNames: current?.effortNames, needsEffortLookup: account.provider === 'gemini' };
    return { ...selection, provider: account.provider, models: [defaults, ...models.filter(model => model.id !== 'default')] };
  }
  async function validate(account, input) {
    account = source(account);
    const model = typeof input.model === 'string' ? input.model.trim() : '';
    const effort = input.effort == null || input.effort === '' ? null : input.effort;
    if (!/^[a-zA-Z0-9._:/-]{1,100}$/.test(model) || effort !== null && (typeof effort !== 'string' || !/^[a-zA-Z0-9._-]{1,80}$/.test(effort))) throw new Error('Model hoặc effort không hợp lệ.');
    if (account.connectionMode === 'api') {
      if (model === 'default' || effort) throw new Error('API trực tiếp cần tên model cụ thể; effort dùng mặc định của model.');
      return { model, effort };
    }
    if (model === 'default' && !effort) return { model, effort };
    const options = await catalog(account, model);
    const selected = options.models.find(row => row.id === model);
    if (options.custom ? effort && !options.efforts.includes(effort) : !selected || effort && !selected.efforts.includes(effort)) throw new Error('Model hoặc effort không được tài khoản này hỗ trợ.');
    return { model, effort };
  }
  async function update(account, input) {
    account = source(account);
    const before = accounts.modelSelection(account);
    if (input.revision !== before.revision) throw Object.assign(new Error('Model/effort đã thay đổi. Mở lại phần cấu hình để tải lựa chọn mới.'), { status: 409 });
    if (input.model === before.model && (input.effort ?? null) === before.effort) return before;
    const next = await validate(account, input);
    return accounts.setModelSelection(account, next, before.revision);
  }
  return { catalog, validate, update };
}
