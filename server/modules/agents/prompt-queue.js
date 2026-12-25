import { attachmentCount } from '../../../common/attachment-limits.js';
import { randomUUID } from 'node:crypto';

const failure = (message, status = 409) => Object.assign(new Error(message), { status });
const fresh = () => ({ revision: 0, paused: false, active: null, last: null, items: [], recent: [] });

export function promptEntry(input, limit = 32000) {
  if (!input || typeof input.text !== 'string' || typeof input.prompt !== 'string' || !input.prompt.trim() || input.prompt.length > limit || input.text.length > limit || /[\x00-\x08\x0b-\x1f\x7f]/.test(input.prompt)) throw failure('Nội dung yêu cầu không hợp lệ hoặc quá dài.', 400);
  if (!Array.isArray(input.attachments || []) || (input.attachments || []).length > attachmentCount) throw failure('Mỗi lượt hỗ trợ tối đa 10 đính kèm.', 400);
  const attachments = (input.attachments || []).map(item => {
    if (!item || !/^harbor-(image|file|folder):[a-f\d-]{36}$/.test(item.source) || typeof item.name !== 'string' || item.name.length > 120 || typeof item.path !== 'string' || item.path.length > 4096) throw failure('Đính kèm không hợp lệ.', 400);
    return { source: item.source, name: item.name, path: item.path };
  });
  const id = input.id || randomUUID();
  if (!/^[a-f\d-]{36}$/.test(id)) throw failure('Mã yêu cầu không hợp lệ.', 400);
  return { id, text: input.text, prompt: input.prompt, attachments, createdAt: new Date().toISOString(), revision: 1 };
}

// The web service and the independent team runner share this transactional inbox.
export function createPromptQueue(store, scope) {
  const key = 'prompt-queue:' + scope;
  store.db.exec('PRAGMA busy_timeout=3000');
  const read = () => store.get(key) || fresh();
  function change(update) {
    store.db.exec('BEGIN IMMEDIATE');
    try {
      const state = read(), result = update(state);
      state.revision++; store.set(key, state); store.db.exec('COMMIT');
      return result === undefined ? state : result;
    } catch (error) { store.db.exec('ROLLBACK'); throw error; }
  }
  function find(state, id, revision) {
    const item = state.items.find(item => item.id === id);
    if (!item) throw failure('Yêu cầu đã được nhận hoặc không còn trong hàng đợi.');
    if (revision !== undefined && item.revision !== revision) throw failure('Yêu cầu đã thay đổi. Tải lại hàng đợi.');
    return item;
  }
  function append(input,{resume=false,replaceCurrent=false,limit,continuationOf,direct=false}={}) {
    const entry=promptEntry(input,limit);
    if(continuationOf)entry.continuationOf=continuationOf;
    return change(state=>{
      if(state.active?.id===entry.id||state.items.some(item=>item.id===entry.id)||state.recent.includes(entry.id))return;
      if(direct&&!resume&&!replaceCurrent&&!state.paused&&!state.cancelRequest&&!state.active&&!state.items.length){
        // Reserve the active slot atomically. This request is not in FIFO items.
        state.active={...entry,directDispatch:true,directPending:true};state.waiting=false;state.needsContinuation=false;return;
      }
      if(state.items.length>=32)throw failure('Hàng đợi đã có 32 yêu cầu.');
      if(replaceCurrent&&(!state.paused||state.active))throw failure('Tạm dừng lượt hiện tại trước khi áp dụng chỉnh sửa.');
      state.waiting=Boolean(state.cancelRequest);
      if(replaceCurrent)state.items.unshift(entry);else state.items.push(entry);
      if(resume&&!state.cancelRequest){state.paused=false;state.needsContinuation=false;}
    });
  }
  return {
    read,
    add(input, options) { return append(input,options); },
    addTeamPrompt(input, options) { return append(input,options); },
    edit(id, revision) { return change(state => { const item = find(state, id, revision); item.editing = true; item.revision++; return item; }); },
    replace(id, revision, input, { resume = false, limit } = {}) {
      const replacement = promptEntry({ ...input, id }, limit);
      return change(state => {
        const item = find(state, id, revision);
        if (!item.editing) throw failure('Mở yêu cầu để chỉnh sửa trước khi lưu.');
        state.waiting = Boolean(state.cancelRequest);
        Object.assign(item, replacement, { createdAt: item.createdAt, revision: item.revision + 1, editing: false, error: null });
        delete item.continuationOf;
        if (resume && !state.cancelRequest) { state.paused = false; state.needsContinuation = false; }
      });
    },
    remove(id, revision) { return change(state => { const item = find(state, id, revision); state.items = state.items.filter(row => row.id !== id); return item; }); },
    cancelEdit(id, revision) { return change(state => { const item = find(state, id, revision); item.editing = false; item.error = null; item.revision++; }); },
    take() {
      const current = read();
      if (current.paused || current.waiting || current.cancelRequest || current.active || !current.items.some(item => !item.editing && !item.error)) return null;
      return change(state => {
        if (state.paused || state.waiting || state.cancelRequest || state.active) return null;
        const item = state.items.find(item => !item.editing && !item.error);
        if (!item) return null;
        state.items = state.items.filter(row => row.id !== item.id);
        state.active = { ...item, startedAt: Date.now() }; return state.active;
      });
    },
    takeTeam() {
      const current=read();
      if(!current.active?.directPending)return this.take();
      if(current.paused||current.waiting||current.cancelRequest)return null;
      return change(state=>{
        if(state.paused||state.waiting||state.cancelRequest||!state.active?.directPending)return null;
        delete state.active.directPending;state.active.startedAt=Date.now();return state.active;
      });
    },
    recoverTeamDirect(id) {
      return change(state=>{
        if(state.active?.id===id&&state.active.directDispatch&&!state.active.directPending&&!state.cancelRequest){
          state.active.directPending=true;delete state.active.startedAt;
        }
      });
    },
    takeSteer(id, revision) { return change(state => {
      if (state.cancelRequest||state.paused) throw failure('Tiếp tục phiên trước khi steer.');
      const item = find(state, id, revision);
      if (item.editing || item.error) throw failure('Lưu chỉnh sửa trước khi steer.');
      state.items = state.items.filter(row => row.id !== id);
      state.active = { ...item, startedAt: Date.now(), steered: true }; return state.active;
    }); },
    delivered(item) { return change(state => { state.last = item; state.recent = [...state.recent.filter(id => id !== item.id), item.id].slice(-64); }); },
    finish(id) { return change(state => { if (state.active?.id === id) state.active = null; }); },
    fail(id, error) { return change(state => {
      if (state.active?.id !== id) return;
      state.items.unshift({ ...state.active, error: error.message, revision: state.active.revision + 1 }); state.active = null;
    }); },
    pause(needsContinuation = false) { return change(state => { if(state.cancelRequest)return; state.needsContinuation = needsContinuation || (state.paused && state.needsContinuation) || false; state.paused = true; state.waiting = false; }); },
    resume() { return change(state => { if(state.cancelRequest)return; state.paused = false; state.needsContinuation = false; state.waiting = false; }); },
    wait() { return change(state => { if(state.cancelRequest)return; if(state.active?.directPending){const item={...state.active};delete item.directPending;delete item.directDispatch;state.items.unshift(item);} state.active = null; state.paused = false; state.needsContinuation = false; state.waiting = true; }); },
    resumeWith(id, revision) { return change(state => {
      if (state.cancelRequest||(!state.paused && !state.waiting) || state.active) throw failure('Tạm dừng lượt hiện tại trước khi steer.');
      const item = find(state, id, revision);
      if (item.editing || item.error) throw failure('Lưu chỉnh sửa trước khi steer.');
      state.items = [item, ...state.items.filter(row => row.id !== id)];
      state.paused = false; state.needsContinuation = false; state.waiting = false;
    }); },
    cancelCurrent() { return change(state => { state.active = null; state.last = null; state.needsContinuation = false; state.paused = true; state.waiting = false; }); },
    // Team cancel is an ID-specific request, not a pause. Keep ownership of
    // the current item until its runner has actually stopped that turn.
    requestTeamCancel(expectedId, requestId) { return change(state => {
      if(state.cancelRequest)return;
      const active=state.active, target=active||state.paused&&state.needsContinuation&&state.last;
      if(!target||active?.finalizing||!expectedId||target.id!==expectedId)return;
      if(active?.directPending){state.active=null;state.recent=[...state.recent.filter(id=>id!==target.id),target.id].slice(-64);state.paused=false;state.needsContinuation=false;state.waiting=true;return;}
      state.cancelRequest={itemId:target.id,requestId:active?(target.continuationOf||target.id):(requestId||target.continuationOf||target.id),at:new Date().toISOString()};
      state.paused=false;state.needsContinuation=false;state.waiting=true;
    }); },
    sealTeamTurn(id) { return change(state => {
      if(state.cancelRequest?.itemId===id)return false;
      if(state.active?.id!==id)return false;
      state.active.finalizing=true;return true;
    }); },
    acknowledgeTeamCancel(id) { return change(state => {
      if(state.cancelRequest?.itemId!==id)return;
      if(state.active?.id===id)state.active=null;
      delete state.cancelRequest;state.last=null;state.paused=false;state.needsContinuation=false;state.waiting=true;
    }); },
    clear() { store.set(key, null); },
  };
}
