import { ui } from '../../app/i18n.js';
import { enableDialogLightDismiss } from '../../../../../common/dialog-light-dismiss.js';

const chevron = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="m9 5 7 7-7 7"/></svg>';
const effortLabels = { none: 'Tắt', minimal: 'Tối thiểu', low: 'Thấp', medium: 'Vừa', high: 'Cao', xhigh: 'Rất cao', max: 'Tối đa', auto: 'Tự động' };

export function createTerminalModelPicker({ row, api, onBusy, onError }) {
  const root = document.createElement('div'); root.className = 'terminal-model-picker'; root.hidden = true;
  root.innerHTML = '<button type="button" class="terminal-model-trigger" aria-haspopup="dialog" aria-expanded="false"><span data-model-label></span><span data-effort-label></span>' + chevron + '</button>';
  row.insertBefore(root, row.querySelector('.voice-input-control'));
  const trigger = root.querySelector('button'), modelLabel = root.querySelector('[data-model-label]'), effortLabel = root.querySelector('[data-effort-label]');
  const dialog = document.createElement('dialog'); dialog.className = 'terminal-model-dialog'; dialog.setAttribute('aria-label', ui('Model và effort'));
  dialog.innerHTML = '<div class="terminal-model-handle" aria-hidden="true"></div><div class="terminal-model-quick"><button type="button" class="terminal-model-details"><span></span>' + chevron + '</button><div class="terminal-effort-track"><input type="range" min="0" step="1" aria-label="' + ui('Mức suy luận') + '"><div class="terminal-effort-ticks" aria-hidden="true"></div></div><output class="terminal-effort-caption"></output></div>' +
    '<div class="terminal-model-settings" hidden><h2>' + ui('Cấu hình') + '</h2><div class="terminal-model-fields"><label><span>' + ui('Mô hình') + '</span><select aria-label="Model"></select></label><label><span>' + ui('Mức suy luận') + '</span><select aria-label="Effort"></select></label></div><button type="button" class="terminal-model-done">' + ui('Hoàn thành') + '</button></div><p class="terminal-model-note" role="status" aria-live="polite"></p>';
  (row.closest('#terminals-view') || row).append(dialog);
  enableDialogLightDismiss(dialog);
  const quick = dialog.querySelector('.terminal-model-quick'), settings = dialog.querySelector('.terminal-model-settings'), details = dialog.querySelector('.terminal-model-details');
  const slider = dialog.querySelector('input'), ticks = dialog.querySelector('.terminal-effort-ticks'), caption = dialog.querySelector('output'), note = dialog.querySelector('.terminal-model-note');
  const [model, effort] = dialog.querySelectorAll('select');
  let id, enabled = false, blocked = true, state, generation = 0, request = 0, saving = false, disposed = false, loading = false, failure = '';
  const choices = () => (state?.models || []).filter(choice => choice.id !== 'default');
  const selected = () => choices().find(choice => choice.id === state?.model);
  const levels = () => selected()?.efforts || [];
  const levelName = level => level ? ui(effortLabels[level] || selected()?.effortNames?.[level] || level) : ui('Mặc định');
  const modelName = () => selected()?.name || (state?.model === 'default' ? ui('Mặc định') : state?.model) || (loading ? ui('Đang tải…') : 'Model');
  function option(select, value, label, disabled = false) {
    const node = document.createElement('option'); node.value = value; node.textContent = label; node.disabled = disabled; select.append(node);
  }
  function preview() {
    const level = levels()[Number(slider.value)];
    details.querySelector('span').textContent = modelName() + ' · ' + levelName(level);
    slider.setAttribute('aria-valuetext', levelName(level));
    caption.textContent = levelName(level);
    slider.style.setProperty('--effort-progress', (levels().length > 1 ? Number(slider.value) / (levels().length - 1) * 100 : 0) + '%');
  }
  function disable() {
    const disabled = !state?.editable || state.available === false || blocked || saving;
    model.disabled = disabled || !choices().length;
    effort.disabled = disabled || !levels().length;
    slider.disabled = disabled || levels().length < 2;
    dialog.setAttribute('aria-busy', String(saving || loading));
    note.textContent = failure || (saving ? ui('Đang lưu…') : state?.available === false && state.unavailableReason ? ui(state.unavailableReason) : blocked && state?.editable ? ui('Đợi agent hoàn tất lượt hiện tại trước khi đổi model hoặc effort.') : ui(state?.warning || ''));
    note.classList.toggle('error', Boolean(failure));
  }
  function render() {
    modelLabel.textContent = modelName(); effortLabel.textContent = state ? levelName(state.effort) : '';
    trigger.title = modelName() + (state ? ' · ' + levelName(state.effort) : '');
    trigger.setAttribute('aria-label', ui('Model và effort') + ': ' + trigger.title);
    model.replaceChildren(); effort.replaceChildren(); ticks.replaceChildren();
    if (!choices().some(choice => choice.id === state?.model)) option(model, state?.model || '', modelName(), true);
    for (const choice of choices()) option(model, choice.id, choice.name || choice.id);
    model.value = state?.model || '';
    option(effort, '', ui('Mặc định'));
    for (const level of levels()) {
      option(effort, level, levelName(level));
      const tick = document.createElement('span'); ticks.append(tick);
    }
    if (state?.effort && !levels().includes(state.effort)) option(effort, state.effort, levelName(state.effort), true);
    effort.value = state?.effort || '';
    slider.max = String(Math.max(0, levels().length - 1));
    slider.value = String(Math.max(0, levels().indexOf(state?.effort || selected()?.defaultEffort)));
    preview(); disable();
  }
  async function load(preserveFailure = false) {
    const epoch = generation, current = id, version = ++request;
    loading = true; if (!preserveFailure) failure = ''; render();
    try {
      const value = await api('/sessions/' + encodeURIComponent(current) + '/models');
      if (disposed || epoch !== generation || version !== request) return;
      state = value;
    } catch (error) {
      if (!disposed && epoch === generation && version === request && !preserveFailure) { failure = error.message; onError(error.message); }
    } finally {
      if (!disposed && epoch === generation && version === request) { loading = false; render(); }
    }
  }
  async function save(selection) {
    if (saving || !state?.editable || state.available === false || blocked) return;
    if (selection.model === state.model && selection.effort === state.effort) return;
    const epoch = generation, current = id;
    request++; loading = false; saving = true; failure = ''; disable(); onBusy(true);
    try {
      const value = await api('/sessions/' + encodeURIComponent(current) + '/model-settings', { method: 'PUT', body: JSON.stringify({ ...selection, revision: state.revision }) });
      if (disposed || epoch !== generation) return;
      state = value; onError('');
    } catch (error) {
      if (!disposed && epoch === generation) { failure = error.message; onError(error.message); if (error.status === 409) await load(true); }
    } finally {
      if (!disposed && epoch === generation) { saving = false; render(); onBusy(false); }
    }
  }
  function position() {
    if (!dialog.open || dialog.dataset.view !== 'quick') return;
    const rect = trigger.getBoundingClientRect(), viewport = window.visualViewport;
    const left = viewport?.offsetLeft || 0, top = viewport?.offsetTop || 0, width = viewport?.width || window.innerWidth;
    dialog.style.left = Math.max(left + 12, Math.min(rect.right - dialog.offsetWidth, left + width - dialog.offsetWidth - 12)) + 'px';
    dialog.style.top = Math.max(top + 12, rect.top - dialog.offsetHeight - 10) + 'px';
  }
  function show(view) {
    dialog.dataset.view = view; quick.hidden = view !== 'quick'; settings.hidden = view === 'quick';
    dialog.style.left = ''; dialog.style.top = '';
    if (!dialog.open) dialog.showModal();
    trigger.setAttribute('aria-expanded', 'true'); position();
    if (view === 'settings') (model.disabled ? dialog.querySelector('.terminal-model-done') : model).focus({ preventScroll: true });
  }
  trigger.onclick = () => { show(levels().length ? 'quick' : 'settings'); if (!saving && !loading) void load().then(position); };
  details.onclick = () => show('settings');
  dialog.querySelector('.terminal-model-done').onclick = () => dialog.close();
  dialog.onclose = () => { trigger.setAttribute('aria-expanded', 'false'); if (!root.hidden && !disposed) trigger.focus({ preventScroll: true }); };
  slider.oninput = preview;
  slider.onchange = () => { void save({ model: state.model, effort: levels()[Number(slider.value)] }); };
  model.onchange = () => {
    const choice = choices().find(choice => choice.id === model.value);
    void save({ model: model.value, effort: choice?.defaultEffort || (choice?.efforts?.includes(state.effort) ? state.effort : null) });
  };
  effort.onchange = () => { void save({ model: state.model, effort: effort.value || null }); };
  window.addEventListener('resize', position); window.visualViewport?.addEventListener('resize', position);
  render();
  return {
    update(nextId, context) {
      const changed = nextId !== id, opening = context.enabled && !enabled;
      enabled = context.enabled; blocked = context.busy || !context.available;
      root.hidden = !enabled || !nextId || Boolean(context.busy);
      if (changed || root.hidden) { if (dialog.open) dialog.close(); }
      if (changed) { generation++; request++; id = nextId; state = null; saving = false; loading = false; failure = ''; onBusy(false); render(); }
      else disable();
      if (id && enabled && (changed || opening)) void load();
    },
    dispose() {
      disposed = true; generation++; request++;
      window.removeEventListener('resize', position); window.visualViewport?.removeEventListener('resize', position);
      if (dialog.open) dialog.close();
      dialog.remove(); root.remove();
    },
  };
}
