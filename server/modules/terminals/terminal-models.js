import { createHash } from 'node:crypto';

const unsupported = 'CLI này chưa hỗ trợ đổi model và effort từ Chat Beta. Dùng Terminal để đổi cấu hình.';

export function createTerminalModels(store, terminals, accounts, accountModels) {
  function current(id) {
    const row = terminals.list().find(row => row.id === id && row.kind === 'agent' && row.provider !== 'shell');
    if (!row) throw Object.assign(new Error('Không tìm thấy terminal agent.'), { status: 404 });
    const account = accounts.get(row.accountId || 'mac-' + row.provider);
    if (!account || account.archivedAt) throw Object.assign(new Error('Không tìm thấy tài khoản agent.'), { status: 409 });
    const defaults = accounts.modelSelection(account), saved = store.get('terminalModel:' + id);
    const selection = saved || defaults;
    const revision = createHash('sha256').update(JSON.stringify([defaults.revision, saved || null])).digest('hex');
    const availability = row.provider === 'codex' && account.connectionMode !== 'api' ? terminals.modelAvailability?.(id) : null;
    return { row, account, model: selection.model, effort: selection.effort || null, revision,
      editable: row.provider === 'codex' && account.connectionMode !== 'api',
      available: availability?.available ?? (['running', 'hibernated'].includes(row.status) && terminals.activity(id)?.busy !== true),
      ...(availability?.unavailableReason ? { unavailableReason: availability.unavailableReason } : {}) };
  }
  async function catalog(id) {
    const state = current(id);
    const options = state.editable ? await accountModels.catalog(state.account) : { models: [], warning: unsupported };
    const latest = current(id);
    return { ...options, model: latest.model, effort: latest.effort, revision: latest.revision, editable: latest.editable, available: latest.available, ...(latest.unavailableReason ? { unavailableReason: latest.unavailableReason } : {}) };
  }
  async function update(id, input) {
    const before = current(id);
    if (!before.editable) throw Object.assign(new Error(unsupported), { status: 409 });
    if (input.revision !== before.revision) throw Object.assign(new Error('Model/effort đã thay đổi. Tải lại lựa chọn trước khi lưu.'), { status: 409 });
    if (!before.available) throw Object.assign(new Error(before.unavailableReason || 'Đợi agent hoàn tất lượt hiện tại trước khi đổi model hoặc effort.'), { status: 409 });
    if (input.model === 'default') throw new Error('Chọn một model cụ thể cho phiên này.');
    const options = await accountModels.catalog(before.account);
    const model = options.models.find(model => model.id === input.model);
    const choice = await accountModels.validate(before.account, { model: input.model, effort: input.effort || model?.defaultEffort || null });
    if (current(id).revision !== before.revision) throw Object.assign(new Error('Model/effort đã thay đổi. Tải lại lựa chọn trước khi lưu.'), { status: 409 });
    if (choice.model !== before.model || choice.effort !== before.effort) {
      await terminals.applyModelSelection(id, choice);
      current(id);
      store.set('terminalModel:' + id, choice);
    }
    return catalog(id);
  }
  return { catalog, update };
}
