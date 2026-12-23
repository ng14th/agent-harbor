import { clientId } from '../app/client-id.js';
import { ui } from '../app/i18n.js';

function queueIcon(name) {
  const paths = {
    queued: '<path d="M12 3 13.9 8.1 19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9L12 3ZM19 14l1 2.7 2.7 1-2.7 1L19 21l-1-2.3-2.7-1 2.7-1L19 14ZM5 2v5M2.5 4.5h5"/>',
    steer: '<path d="M4 20v-7a5 5 0 0 1 5-5h11m-5-5 5 5-5 5"/>',
    edit: '<path d="m16 3 5 5L8 21H3v-5L16 3Zm-2 2 5 5"/>',
    close: '<path d="m6 6 12 12M6 18 18 6"/>',
    attachment: '<path d="m21 11-9 9a6 6 0 0 1-8.5-8.5l10-10a4 4 0 0 1 5.7 5.7l-10 10a2 2 0 0 1-2.8-2.8L16 5"/>',
  };
  return `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths[name]}</svg>`;
}

function hasPendingWork(state) {
  return Boolean(state.active || state.needsContinuation || state.items?.length);
}

export function composerAction({ text = '', hasAttachments = false, state }) {
  if (state?.canceling) return 'canceling';
  if (text.trim() || hasAttachments || !state?.supported) return 'send';
  if (state.pausing) return 'wait';
  if ((state.paused || state.waiting) && hasPendingWork(state)) return 'resume';
  return state.processing ? 'pause' : 'send';
}

export function renderComposerAction(button, options, onControl) {
  const action = composerAction(options), label = ui(({ send: 'Gửi', pause: 'Tạm dừng', resume: 'Tiếp tục', wait: 'Đang tạm dừng…', canceling: 'Đang hủy lệnh…' })[action]);
  const shape = action === 'pause' ? '<rect x="6" y="6" width="12" height="12" rx="2"/>' : action === 'resume' ? '<path d="m9 5 11 7-11 7Z"/>' : '<path d="M12 19V5m-6 6 6-6 6 6"/>';
  button.type = ['pause', 'resume'].includes(action) ? 'button' : 'submit';
  button.dataset.action = action; button.setAttribute('aria-label', label); button.title = label;
  button.innerHTML = `<svg width="22" height="22" viewBox="0 0 24 24" fill="${action === 'pause' || action === 'resume' ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${shape}</svg>`;
  button.disabled = options.disabled || action === 'wait' || action === 'canceling';
  button.onclick = ['pause', 'resume'].includes(action) ? () => onControl(action) : null;
}

export function createComposerQueue({ api, onState, onRestore, onError, initialState, controlsRoot, teamRequestControls }) {
  const edits = new Map(initialState?.edits);
  const expanded = new Map(initialState?.expanded), listId = 'prompt-queue-' + clientId();
  let mounted, state = null, networkError = false, disposed = false, generation = 0, loading = false, again = false, acting = false, controller, submission;
  let renderedRoot, renderedScope, renderedState, renderedTeamControls;
  const notify = () => onState?.(state);
  const error = value => { networkError = value.code === 'NETWORK_ERROR'; onError?.(value.message); };
  function invalidateRefresh() {
    controller?.abort(); generation++; loading = false; again = false;
  }
  function button(label, title, handler, icon) {
    const node = document.createElement('button'); node.type = 'button'; node.className = 'prompt-queue-action'; node.title = title; node.setAttribute('aria-label', title); node.disabled = acting;
    if (icon) node.innerHTML = queueIcon(icon);
    if (label) { const text = document.createElement('span'); text.textContent = label; node.append(text); }
    node.onclick = () => act(handler); return node;
  }
  function render(force = false) {
    const root = mounted?.root;
    if (!root?.isConnected) return;
    const scopeKey = mounted.endpoint + ':' + mounted.scope, signature = JSON.stringify([state, mounted.enabled, acting, edits.get(mounted.scope), expanded.get(mounted.scope)]);
    const teamControls = mounted.enabled && state?.supported && teamRequestControls?.(mounted.scope, state);
    const slot = teamControls?.isConnected ? teamControls : null;
    // Polling must not detach text under an active browser selection. A
    // replaced Team conversation nevertheless needs its own current controls.
    if (renderedRoot === root && renderedScope === scopeKey && renderedTeamControls === slot) {
      const selection = root.ownerDocument?.getSelection();
      if (!force && (signature === renderedState || !acting && selection && !selection.isCollapsed && (root.contains(selection.anchorNode) || root.contains(selection.focusNode)))) return;
    }
    const scrollTop = renderedRoot === root && renderedScope === scopeKey ? root.querySelector?.('.composer-queue-list')?.scrollTop || 0 : 0;
    renderedRoot = root; renderedScope = scopeKey; renderedState = signature;
    if (renderedTeamControls) { renderedTeamControls.replaceChildren(); renderedTeamControls.hidden = true; }
    renderedTeamControls = slot;
    if (slot) { slot.replaceChildren(); slot.hidden = true; }
    root.replaceChildren(); root.classList.add('composer-queue'); root.hidden = !mounted.enabled;
    if (controlsRoot) { controlsRoot.replaceChildren(); controlsRoot.classList.add('composer-queue'); controlsRoot.hidden = !mounted.enabled; }
    if (!mounted.enabled || !state) return;
    const { endpoint, scope } = mounted;
    const current = () => !disposed && mounted?.endpoint === endpoint && mounted?.scope === scope;
    if (!state.supported) {
      const note = document.createElement('p'); note.className = 'composer-queue-note'; note.textContent = ui('Phiên dùng runtime cũ. Tạo phiên mới hoặc đợi lượt hiện tại hoàn tất để dùng điều khiển prompt.'); root.append(note); return;
    }
    if (state.ready === false) {
      const note = document.createElement('p'); note.className = 'composer-queue-note'; note.textContent = ui('Yêu cầu được giữ trong hàng đợi. Hoàn tất đăng nhập hoặc xác nhận thư mục trong terminal để agent sẵn sàng.'); root.append(note);
    }
    const editing = edits.get(scope);
    if (state.canceling || editing || state.processing || state.pausing || state.paused && hasPendingWork(state)) {
      const bar = document.createElement('div'); bar.className = 'composer-queue-controls';
      const label = document.createElement('span'); label.className = 'composer-queue-status'; label.setAttribute('role', 'status');
      label.dataset.state = state.canceling ? 'canceling' : editing ? 'editing' : state.pausing ? 'pausing' : state.paused ? 'paused' : 'processing';
      label.textContent = ui(state.canceling ? 'Đang hủy lệnh…' : editing ? 'Đang sửa yêu cầu' : state.pausing ? 'Đang tạm dừng…' : state.paused ? 'Đã tạm dừng' : 'Đang xử lý…');
      const actions = document.createElement('div'); actions.className = 'composer-queue-current-actions';
      if (!state.canceling && editing) actions.append(button(ui('Hủy sửa'), ui('Hủy sửa'), async () => {
        if (editing.id) await api(endpoint + '/' + editing.id + '/cancel-edit', { method: 'POST', body: JSON.stringify({ revision: editing.revision }) });
        edits.delete(scope); if (current()) { await onRestore?.(null, 'cancel'); await refresh(); }
      }));
      else if (!state.canceling && state.paused && !state.pausing && (state.active || state.needsContinuation)) actions.append(button(ui('Sửa yêu cầu'), ui('Sửa yêu cầu hiện tại'), () => control('edit-current'), 'edit'));
      if (!state.canceling && !state.pausing && state.cancelSupported !== false && (state.active || state.needsContinuation || state.processing && !endpoint.startsWith('/team-runs/'))) {
        // Capture the displayed queue item, not whatever becomes active
        // between a render and the click. The server also checks expectedId.
        const expectedId = endpoint.startsWith('/team-runs/') ? state.active?.id || (state.needsContinuation ? state.last?.id : undefined) : undefined;
        const cancel = button(ui('Hủy lệnh'), ui('Hủy yêu cầu hiện tại'), () => current() ? control('cancel', expectedId) : undefined, 'close');
        cancel.className += ' is-cancel';
        if (slot) {
          cancel.disabled ||= Boolean(state.active?.finalizing);
          slot.append(cancel); slot.hidden = false;
        } else actions.append(cancel);
      }
      if (slot && state.canceling) {
        const canceling = button(ui('Đang hủy lệnh…'), ui('Đang hủy lệnh…'), () => {}, 'close');
        canceling.className += ' is-cancel'; canceling.disabled = true;
        slot.append(canceling); slot.hidden = false;
      }
      // The active Harbor progress card already shows processing. Keep
      // editing, paused/resume, legacy and no-card fallback controls intact.
      if (!slot || editing && !state.canceling) {
        bar.append(label, actions); (controlsRoot || root).append(bar);
      }
    }
    if (state.items?.length) {
      const heading = document.createElement('button'); heading.type = 'button'; heading.className = 'composer-queue-heading composer-queue-toggle';
      heading.textContent = ui('Hàng đợi yêu cầu') + ' (' + state.items.length + ')'; root.append(heading);
      heading.setAttribute('aria-expanded', String(Boolean(expanded.get(scope)))); heading.setAttribute('aria-controls', listId);
      heading.onclick = () => { expanded.set(scope, !expanded.get(scope)); render(true); };
    }
    const list = document.createElement('div'); list.className = 'composer-queue-list'; list.setAttribute('aria-label', ui('Hàng đợi yêu cầu'));
    list.id = listId;
    for (const item of (state.items || []).slice(0, expanded.get(scope) ? undefined : 1)) {
      const row = document.createElement('div'); row.className = 'composer-queue-item'; row.dataset.promptId = item.id;
      const text = document.createElement('span'); text.className = 'composer-queue-text'; text.textContent = item.text || ui('Đính kèm'); text.title = item.text;
      const actions = document.createElement('div'); actions.className = 'composer-queue-actions';
      const steer = button('Steer', ui(state.steerHelp || 'Gửi ngay để đổi hướng lượt đang chạy'), async () => {
        await api(endpoint + '/' + item.id + '/steer', { method: 'POST', body: JSON.stringify({ revision: item.revision }) });
        if (edits.get(scope)?.current) { edits.delete(scope); if (current()) await onRestore?.(null, 'cancel'); }
        if (current()) await refresh();
      }, 'steer');
      steer.className += ' queue-action-steer';
      steer.disabled ||= (!state.processing && !state.paused && !state.waiting) || state.canceling || state.pausing || state.available === false || !state.canSteer || item.editing || Boolean(item.error);
      const edit = button('', ui('Sửa yêu cầu'), async () => {
        const previous = edits.get(scope);
        if (previous?.id && previous.id !== item.id) await api(endpoint + '/' + previous.id + '/cancel-edit', { method: 'POST', body: JSON.stringify({ revision: previous.revision }) });
        const edited = await api(endpoint + '/' + item.id + '/edit', { method: 'POST', body: JSON.stringify({ revision: item.revision }) });
        edits.set(scope, { id: edited.id, revision: edited.revision }); if (current()) { await onRestore?.(edited, 'queued'); await refresh(); }
      }, 'edit');
      edit.className += ' queue-action-edit';
      const cancel = button(ui('Hủy'), ui('Xóa yêu cầu'), async () => {
        await api(endpoint + '/' + item.id + '?revision=' + item.revision, { method: 'DELETE' });
        if (edits.get(scope)?.id === item.id) { edits.delete(scope); if (current()) await onRestore?.(null, 'cancel'); }
        if (current()) await refresh();
      }, 'close');
      cancel.className += ' queue-action-remove';
      actions.append(steer, edit, cancel);
      const mark = document.createElement('span'); mark.className = 'composer-queue-mark'; mark.setAttribute('aria-hidden', 'true'); mark.innerHTML = queueIcon('queued');
      row.append(mark, text);
      if (item.attachments.length) {
        const count = document.createElement('small'); count.className = 'composer-queue-attachments'; count.innerHTML = queueIcon('attachment');
        const label = document.createElement('span'); label.textContent = String(item.attachments.length); count.append(label);
        count.setAttribute('aria-label', ui('Đính kèm') + ' (' + item.attachments.length + ')'); row.append(count);
      }
      if (item.editing) row.classList.add('is-editing');
      if (item.error) { row.classList.add('has-error'); text.title = item.error; }
      row.append(actions); list.append(row);
    }
    if (state.items?.length) { root.append(list); list.scrollTop = scrollTop; }
  }
  async function act(handler) {
    if (acting || disposed) return;
    invalidateRefresh();
    acting = true; render(); notify();
    try { await handler(); } catch (value) { error(value); }
    finally { acting = false; render(); notify(); }
  }
  async function refresh() {
    if (disposed || !mounted?.enabled) return;
    if (loading) { again = true; return; }
    loading = true;
    const current = generation, endpoint = mounted.endpoint, request = new AbortController(); controller = request;
    const timeout = setTimeout(() => request.abort(), 20_000);
    try {
      do {
        again = false;
        const result = await api(endpoint, { signal: request.signal });
        if (disposed || current !== generation) return;
        if (networkError) { networkError = false; onError?.(''); }
        state = result; render(); notify();
      } while (again);
    } catch (value) {
      if (!disposed && current === generation) {
        // Older servers still accept terminal input over the websocket. Only
        // fall back when the route itself is missing, never on auth/network errors.
        if (value.code === 'API_NOT_FOUND' && endpoint.startsWith('/sessions/')) {
          state = { supported: false, items: [] }; render(); notify();
        } else if (value.name !== 'AbortError') error(value);
      }
    }
    finally { clearTimeout(timeout); if (current === generation) loading = false; }
  }
  async function control(action, displayedId) {
    const current = generation, scope = mounted.scope;
    const expectedId = displayedId ?? (action === 'cancel' && mounted.endpoint.startsWith('/team-runs/') ? state.active?.id || (state.needsContinuation ? state.last?.id : undefined) : undefined);
    const result = await api(mounted.endpoint + '/control', { method: 'POST', body: JSON.stringify({ action, expectedId }) });
    if (disposed || current !== generation) return;
    state = result;
    if (action === 'edit-current' && result.restore) { edits.set(scope, { current: true }); await onRestore?.(result.restore, 'current'); }
    if (action === 'cancel' && edits.get(scope)?.current) { edits.delete(scope); await onRestore?.(null, 'cancel'); }
    render(); notify();
  }
  const timer = setInterval(() => { if (!acting && mounted?.root?.isConnected && !mounted.root.closest('[hidden]') && !document.hidden) refresh(); }, 1500);
  return {
    mount(root, endpoint, scope, enabled = true) {
      if (mounted?.endpoint !== endpoint) { invalidateRefresh(); state = null; submission = null; }
      mounted = { root, endpoint, scope, enabled }; render(); notify(); if (enabled && !state) refresh();
    },
    get state() { return state; },
    get supported() { return mounted?.enabled && state?.supported; },
    get checking() { return mounted?.enabled && !state; },
    get busy() { return acting; },
    control(action) { return act(() => control(action)); },
    async submit(input) {
      if (!mounted?.enabled || !state?.supported) throw new Error(ui('Điều khiển prompt chưa sẵn sàng.'));
      if (acting || state.canceling) throw new Error(ui('Điều khiển prompt chưa sẵn sàng.'));
      invalidateRefresh();
      const current = generation, scope = mounted.scope, editing = edits.get(scope), fingerprint = JSON.stringify(input);
      if (submission?.fingerprint !== fingerprint) submission = { fingerprint, id: clientId() };
      acting = true; render(); notify();
      try {
        const result = await api(mounted.endpoint, { method: 'POST', body: JSON.stringify({ ...input, id: submission.id, resume: state.paused, ...(editing?.current ? { replaceCurrent: true } : {}), ...(editing?.id ? { editingId: editing.id, revision: editing.revision } : {}) }) });
        edits.delete(scope);
        if (!disposed && current === generation) { state = result; submission = null; }
        return true;
      } finally { acting = false; render(); notify(); }
    },
    refresh,
    forget(scope) {
      edits.delete(scope);
      expanded.delete(scope);
      if (mounted?.scope === scope) { invalidateRefresh(); mounted = null; state = null; submission = null; }
    },
    captureState() { return { edits: [...edits], expanded: [...expanded] }; },
    dispose() { disposed = true; generation++; clearInterval(timer); controller?.abort(); if (renderedTeamControls) { renderedTeamControls.replaceChildren(); renderedTeamControls.hidden = true; } mounted = null; },
  };
}
