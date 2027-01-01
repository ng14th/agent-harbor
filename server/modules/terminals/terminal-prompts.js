import { createPromptQueue, promptEntry } from '../agents/prompt-queue.js';
import { beginQuestionReview, endQuestionReview } from '../workspace/question-reviews.js';

export function createTerminalPrompts(store, terminals, accounts) {
  const tracked = new Set(store.settings.terminalPromptIds());
  const working = new Map();
  const pausing = new Map();
  const closing = new Set();
  const configuring = new Set();
  function session(id) {
    if (closing.has(id)) throw Object.assign(new Error('Đang xoá phiên.'), { status: 409 });
    const row = terminals.list().find(row => row.id === id);
    if (!row || row.kind !== 'agent' || row.provider === 'shell') throw Object.assign(new Error('Không tìm thấy terminal agent.'), { status: 404 });
    return row;
  }
  function snapshot(row) {
    const queue = createPromptQueue(store, row.id), state = queue.read(), activity = terminals.activity(row.id);
    const supported = Boolean(activity) && (row.provider !== 'gemini' || activity.controlSupported === true);
    const ready = supported && (activity.ready ?? (row.provider === 'codex' || Boolean(activity.sessionId) && typeof activity.busy === 'boolean'));
    return { ...state, recent: undefined, supported, ready, draftStreaming: true, configuring: configuring.has(row.id), pausing: pausing.has(row.id), processing: !state.paused && Boolean(state.active || activity?.busy === true), canSteer: ready && accounts.get(row.accountId)?.connectionMode !== 'api', available: row.status === 'running' && !configuring.has(row.id) };
  }
  async function deliver(row, item, steer = false) {
    if (closing.has(row.id)) return;
    const queue = createPromptQueue(store, row.id);
    try {
      if (!steer) terminals.markBusy?.(row.id, true);
      await beginQuestionReview(store, { key: row.id, cwd: row.cwd }, item);
      if (closing.has(row.id)) { if (!steer) terminals.markBusy?.(row.id, false); return; }
      await terminals.submitPrompt(row, item.prompt, steer); queue.delivered(item);
    }
    catch (error) { await endQuestionReview(store, { key: row.id, cwd: row.cwd }, item.id, 'failed'); queue.fail(item.id, error); if (!steer) terminals.markBusy(row.id, false); }
  }
  async function drain(id, supplied) {
    if (closing.has(id) || configuring.has(id)) return;
    if (working.has(id)) return working.get(id);
    const task = (async () => {
      let row;
      try { row = supplied || session(id); } catch { tracked.delete(id); return; }
      if (row.status !== 'running') return;
      const queue = createPromptQueue(store, id), state = queue.read(), activity = terminals.activity(id);
      if (state.active && activity?.busy === false && activity.updatedAt > state.active.startedAt) { await endQuestionReview(store, { key: row.id, cwd: row.cwd }, state.active.id); queue.finish(state.active.id); }
      if (activity?.busy === true || !snapshot(row).ready) return;
      const item = queue.take();
      if (item) await deliver(row, item);
    })().finally(() => working.delete(id));
    working.set(id, task); return task;
  }
  const timer = setInterval(() => {
    const waiting = [...tracked].filter(id => { const state = createPromptQueue(store, id).read(); return state.active || !state.paused && state.items.some(item => !item.editing && !item.error); });
    if (!waiting.length) return;
    const sessions = new Map(terminals.list().map(row => [row.id, row]));
    for (const id of waiting) { const row = sessions.get(id); if (row?.kind === 'agent') drain(id, row).catch(() => {}); else tracked.delete(id); }
  }, 750);
  timer.unref();
  return {
    isConfiguring: id => configuring.has(id),
    async configure(id, operation) {
      if (configuring.has(id) || closing.has(id) || pausing.has(id)) throw Object.assign(new Error('Phiên đang được cập nhật. Thử lại sau.'), { status: 409 });
      configuring.add(id);
      try {
        await working.get(id);
        const row = session(id), state = createPromptQueue(store, id).read();
        if (state.active || terminals.activity(id)?.busy === true || !state.paused && state.items.some(item => !item.editing && !item.error)) throw Object.assign(new Error('Đợi agent hoàn tất lượt hiện tại trước khi đổi model hoặc effort.'), { status: 409 });
        return await operation(row);
      } finally { configuring.delete(id); }
    },
    get(id) { const row = session(id); tracked.add(id); return snapshot(row); },
    async add(id, input) {
      const row = session(id), state = snapshot(row);
      if (input.resume && pausing.has(id)) throw Object.assign(new Error('Đang tạm dừng. Đợi lượt xử lý dừng rồi tiếp tục.'), { status: 409 });
      if (!state.available || !state.supported) throw Object.assign(new Error('Tạo terminal agent mới để dùng điều khiển prompt.'), { status: 409 });
      const queue = createPromptQueue(store, id); tracked.add(id);
      if (input.streamedCharacters !== undefined && (!Number.isInteger(input.streamedCharacters) || input.streamedCharacters < 0 || input.streamedCharacters > 32000)) throw Object.assign(new Error('Nội dung đồng bộ terminal không hợp lệ.'), { status: 400 });
      if (input.streamedCharacters) {
        promptEntry(input);
        await working.get(id);
        session(id);
        const saved = queue.read(), received = saved.active?.id === input.id || saved.items.some(item => item.id === input.id) || saved.recent.includes(input.id);
        // Clear the live input on the server before it pastes the queued request.
        // Retrying an accepted request must not erase another terminal input.
        if (!received) terminals.clearDraft(id, input.streamedCharacters);
      }
      if (input.editingId) queue.replace(input.editingId, input.revision, input, { resume: input.resume === true });
      else queue.add(input, { resume: input.resume === true, replaceCurrent: input.replaceCurrent === true });
      await drain(id, row); return snapshot(row);
    },
    edit(id, itemId, revision) { session(id); return createPromptQueue(store, id).edit(itemId, revision); },
    remove(id, itemId, revision) { session(id); return createPromptQueue(store, id).remove(itemId, revision); },
    cancelEdit(id, itemId, revision) { session(id); return createPromptQueue(store, id).cancelEdit(itemId, revision); },
    async steer(id, itemId, revision) {
      const row = session(id);
      if (configuring.has(id)) throw Object.assign(new Error('Đợi cập nhật model và effort xong trước khi gửi yêu cầu.'), { status: 409 });
      if (pausing.has(id)) throw Object.assign(new Error('Đang tạm dừng. Đợi lượt xử lý dừng rồi tiếp tục.'), { status: 409 });
      if (!snapshot(row).canSteer) throw Object.assign(new Error('Phiên này chưa hỗ trợ steer trực tiếp.'), { status: 409 });
      await working.get(id);
      session(id);
      const queue = createPromptQueue(store, id);
      if (queue.read().paused) {
        queue.resumeWith(itemId, revision); tracked.add(id);
        await drain(id, row); return snapshot(row);
      }
      const busy = terminals.activity(id)?.busy === true, item = queue.takeSteer(itemId, revision);
      const task = deliver(row, item, busy).finally(() => working.delete(id)); working.set(id, task); await task;
      return snapshot(row);
    },
    async pause(id, edit = false, cancel = false) {
      if (configuring.has(id)) throw Object.assign(new Error('Đợi cập nhật model và effort xong.'), { status: 409 });
      if (pausing.has(id)) throw Object.assign(new Error('Đang tạm dừng. Đợi lượt xử lý dừng rồi tiếp tục.'), { status: 409 });
      const row = session(id), queue = createPromptQueue(store, id); queue.pause(Boolean(queue.read().active || terminals.activity(id)?.busy === true));
      let finish;
      pausing.set(id, new Promise(resolve => { finish = resolve; }));
      try {
        await working.get(id);
        session(id);
        const state = queue.read(), restore = state.active || state.last;
        await terminals.interruptPrompt(row);
        if (state.active) await endQuestionReview(store, { key: row.id, cwd: row.cwd }, state.active.id, cancel ? 'cancelled' : 'paused');
        if (state.active) queue.finish(state.active.id);
        if (cancel) queue.cancelCurrent();
        pausing.delete(id);
        return { ...snapshot(row), ...(edit ? { restore } : {}) };
      } finally { pausing.delete(id); finish(); }
    },
    async resume(id) {
      if (configuring.has(id)) throw Object.assign(new Error('Đợi cập nhật model và effort xong.'), { status: 409 });
      if (pausing.has(id)) throw Object.assign(new Error('Đang tạm dừng. Đợi lượt xử lý dừng rồi tiếp tục.'), { status: 409 });
      const row = session(id), queue = createPromptQueue(store, id), state = queue.read();
      if (!state.paused) return snapshot(row);
      queue.resume();
      if (state.needsContinuation && !state.items.some(item => !item.editing && !item.error)) queue.add({ text: 'Tiếp tục từ chỗ đã dừng.', prompt: 'Continue from where you stopped. Keep the work already completed and finish the current task.', attachments: [] });
      tracked.add(id); await drain(id, row); return snapshot(row);
    },
    async archiveSession(id, archive) {
      if (configuring.has(id)) throw Object.assign(new Error('Đợi cập nhật model và effort xong.'), { status: 409 });
      if (closing.has(id)) throw Object.assign(new Error('Phiên đang được cập nhật. Thử lại sau.'), { status: 409 });
      closing.add(id);
      try {
        await working.get(id);
        await pausing.get(id);
        const result = await archive();
        // Never dequeue something simply because the archived terminal is restored.
        const queue = createPromptQueue(store, id);
        if (store.get('prompt-queue:' + id)) queue.wait();
        tracked.delete(id);
        return result;
      } finally { closing.delete(id); }
    },
    async removeSession(id, remove) {
      if (configuring.has(id)) throw Object.assign(new Error('Đợi cập nhật model và effort xong.'), { status: 409 });
      closing.add(id);
      try {
        await working.get(id);
        await pausing.get(id);
        const removed = remove();
        if (removed) { tracked.delete(id); createPromptQueue(store, id).clear(); }
        return removed;
      } finally { closing.delete(id); }
    },
    input(id, data) {
      if (closing.has(id) || !tracked.has(id) || !['\x1b', '\x03'].includes(data)) return;
      const queue = createPromptQueue(store, id), state = queue.read();
      if (state.active || terminals.activity(id)?.busy === true) queue.pause(true);
    },
    async close() { clearInterval(timer); await Promise.allSettled(working.values()); },
  };
}
