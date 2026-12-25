import { ui } from '../../app/i18n.js';

const validModel = value => typeof value === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,99}$/.test(value);
const selectionOf = row => ({ model: row.dataset.initialModel || 'default', effort: row.dataset.initialEffort || null });

// Unchanged defaults use the legacy request shape, even if the model catalog
// is unavailable. Explicit overrides require provider catalog validation.
export function sessionModelOverride(row) {
  const model = row.querySelector('[data-session-member-model]');
  const effort = row.querySelector('[data-session-member-effort]');
  if (!model || !effort) return {};
  const initial = selectionOf(row), value = model.value.trim(), level = effort.value || null;
  if (value === initial.model && level === initial.effort) return {};
  if (!validModel(value) || row.dataset.modelState !== 'ready' || !row.dataset.modelRevision
    || row.dataset.modelRequiresExplicitEffort === 'true' && !level
    || row.dataset.modelConnection === 'api' && (value === 'default' || level)
    || (!model.matches('input') && ![...model.options].some(option => option.value === value && !option.disabled))
    || ![...effort.options].some(option => option.value === (level || '') && !option.disabled)) return null;
  return { model: value, effort: level, modelRevision: row.dataset.modelRevision };
}

// Only selected agents are loaded and at most two catalog reads run together.
// Tab switches do not recreate inputs or reset draft selections.
export function bindSessionMemberModels(form, { api, modelsPath }) {
  const rows = [...(form.querySelectorAll?.('[data-session-member]') || [])].filter(row => row.querySelector('[data-session-member-model]'));
  const controls = new Map(), queue = [];
  let active = 0;
  const isConnected = () => form.isConnected !== false;
  const dispatch = () => { if (isConnected()) form.dispatchEvent(new Event('input', { bubbles: true })); };
  const makeOption = (value, text, disabled = false) => {
    const option = new Option(text, value); option.disabled = disabled; return option;
  };
  for (const row of rows) {
    const checkbox = row.querySelector('[name="sessionAgent"]'), effort = row.querySelector('[data-session-member-effort]'), status = row.querySelector('[data-session-model-status]');
    let model = row.querySelector('[data-session-member-model]'), catalog = {}, choices = [], sequence = 0, started = false, ready = false, loading = false, error = '';
    const initial = selectionOf(row);
    const selected = () => choices.find(choice => choice.id === model.value);
    const joined = () => checkbox.checked;
    const path = () => modelsPath(checkbox.value);
    const state = value => { row.dataset.modelState = value; dispatch(); };
    function syncDisabled() {
      model.disabled = !joined() || !ready || !row.dataset.modelRevision;
      effort.disabled = model.disabled || loading || Boolean(error) || (!catalog.custom && !selected());
    }
    function fillEfforts(value) {
      const choice = selected(), levels = catalog.custom ? catalog.efforts || [] : choice?.efforts || [];
      effort.replaceChildren(makeOption('', ui(catalog.requiresExplicitEffort ? 'Chọn effort' : 'Mặc định'), catalog.requiresExplicitEffort === true), ...levels.map(level => makeOption(level, ui(choice?.effortNames?.[level] || level))));
      if (initial.effort && model.value === initial.model && !levels.includes(initial.effort))
        effort.append(makeOption(initial.effort, initial.effort + ui(' · đang cấu hình'), true));
      effort.value = [...effort.options].some(option => option.value === value) ? value : '';
    }
    async function changeModel(keep = '') {
      const ticket = ++sequence;
      error = ''; loading = false; status.textContent = '';
      if (!catalog.custom && !selected() && model.value === initial.model) {
        fillEfforts(initial.effort || ''); syncDisabled(); state('default'); return;
      }
      fillEfforts(keep); syncDisabled(); state('ready');
      if (catalog.custom || !selected()?.needsEffortLookup) return;
      loading = true; syncDisabled(); state('loading'); status.textContent = ui('Đang đọc model và effort được hỗ trợ…');
      const selectedModel = model.value;
      try {
        const url = path(), result = await api(url + (url.includes('?') ? '&' : '?') + 'model=' + encodeURIComponent(selectedModel));
        if (ticket !== sequence || !isConnected()) return;
        if (row.dataset.savedSessionMember === 'true' && result.modelRevision !== row.dataset.modelRevision) throw new Error(ui('Model/effort của thành viên đã thay đổi. Mở lại cấu hình phiên.'));
        const updated = (result.models || []).map(choice => choice.id === selectedModel ? { ...choice, needsEffortLookup: false } : choice);
        if (!updated.some(choice => choice.id === selectedModel)) throw new Error(ui('Chưa đọc được effort cho model này.'));
        choices = [...updated, ...choices.filter(choice => !updated.some(item => item.id === choice.id))];
        fillEfforts(keep); status.textContent = '';
      } catch (failure) {
        if (ticket !== sequence || !isConnected()) return;
        error = failure.message; status.textContent = error;
      } finally {
        if (ticket === sequence && isConnected()) { loading = false; syncDisabled(); state(error ? 'error' : 'ready'); }
      }
    }
    function bindEvents() {
      if (catalog.custom) { model.addEventListener('input', dispatch); model.addEventListener('change', dispatch); }
      else model.addEventListener('change', () => { void changeModel(catalog.requiresExplicitEffort ? effort.value : ''); });
      effort.addEventListener('change', dispatch);
    }
    async function load() {
      if (!isConnected()) return;
      loading = true; status.textContent = ui('Đang đọc model và effort được hỗ trợ…'); syncDisabled();
      try {
        catalog = await api(path());
        if (!isConnected()) return;
        if (row.dataset.savedSessionMember === 'true' && catalog.modelRevision !== row.dataset.modelRevision) throw new Error(ui('Model/effort của thành viên đã thay đổi. Mở lại cấu hình phiên.'));
        row.dataset.modelRequiresExplicitEffort = String(catalog.requiresExplicitEffort === true);
        choices = catalog.models || [];
        if (catalog.custom) {
          const input = document.createElement('input');
          input.type = 'text'; input.maxLength = 100; input.dataset.sessionMemberModel = ''; input.value = initial.model;
          input.setAttribute('aria-label', ui('Model')); input.spellcheck = false;
          model.replaceWith(input); model = input;
        } else {
          const found = choices.some(choice => choice.id === initial.model);
          model.replaceChildren(...(!found ? [makeOption(initial.model, initial.model + ui(' · đang cấu hình'))] : []),
            ...choices.map(choice => makeOption(choice.id, ui(choice.name || choice.id))));
          model.value = initial.model;
        }
        ready = Boolean(catalog.custom || choices.length);
        bindEvents();
        loading = false; status.textContent = ui(catalog.warning || '');
        fillEfforts(initial.effort || ''); syncDisabled(); state(ready ? 'ready' : 'error');
        if (ready && selected()?.needsEffortLookup) void changeModel(initial.effort || '');
      } catch (failure) {
        if (!isConnected()) return;
        loading = false; ready = false; error = failure.message; status.textContent = error; syncDisabled(); state('error');
      }
    }
    controls.set(row, {
      sync() {
        syncDisabled();
        if (!started && joined() && row.dataset.modelRevision && !row.closest('.session-config-section')?.hidden) {
          started = true; queue.push(load);
        }
      },
    });
  }
  function update() {
    if (!isConnected()) return;
    controls.forEach(control => control.sync());
    while (active < 2 && queue.length) {
      const load = queue.shift(); active++;
      Promise.resolve(load()).finally(() => { active--; update(); });
    }
  }
  const panel = rows[0]?.closest('.session-config-section');
  if (panel && typeof MutationObserver !== 'undefined') {
    const observer = new MutationObserver(update);
    observer.observe(panel, { attributes: true, attributeFilter: ['hidden'] });
    form.closest('dialog')?.addEventListener('close', () => observer.disconnect(), { once: true });
  }
  update();
  return { update };
}
