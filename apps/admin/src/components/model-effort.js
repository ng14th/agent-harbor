import { ui } from '../app/i18n.js';
import { sessionConfigIcon } from './session-config-tabs.js';

function choicesFor(selection, catalog) {
  const models = catalog.models || [];
  return models.some(model => model.id === selection.model) ? models : [{ id: selection.model, name: selection.model + ui(' · đang cấu hình'), efforts: selection.effort ? [selection.effort] : [] }, ...models];
}
export function renderModelEffort(selection, catalog, esc) {
  const models = catalog.models || [], choices = choicesFor(selection, catalog);
  const model = catalog.custom ? `<input name="model" id="agent-model" value="${esc(selection.model)}" maxlength="100" required>` : `<select name="model" id="agent-model" ${models.length ? '' : 'disabled'}>${choices.map(model => `<option value="${esc(model.id)}" ${model.id === selection.model ? 'selected' : ''}>${esc(ui(model.name || model.id))}</option>`).join('')}</select>`;
  return ui`<div class="form-grid"><label><span class="model-effort-label">${sessionConfigIcon('model',15)}Model</span>${model}</label><label><span class="model-effort-label">${sessionConfigIcon('effort',15)}Effort</span><select name="effort" id="agent-effort" ${models.length || catalog.efforts?.length ? '' : 'disabled'}></select></label></div><p id="model-effort-status" class="directory-help" role="status">${esc(ui(catalog.warning || ''))}</p>`;
}
export function bindModelEffort(root, { selection, catalog, esc, api, modelsPath }) {
  const model = root.querySelector('#agent-model'), effort = root.querySelector('#agent-effort'), status = root.querySelector('#model-effort-status');
  let choices = choicesFor(selection, catalog), request = 0, pending = false, failure = '';
  function fill(value) {
    const selected = choices.find(choice => choice.id === model.value);
    const levels = catalog.custom ? catalog.efforts || [] : selected?.efforts || [];
    effort.innerHTML = ui('<option value="">Mặc định</option>') + levels.map(level => `<option value="${esc(level)}">${esc(selected?.effortNames?.[level] || level)}</option>`).join('');
    if (selection.effort && !levels.includes(selection.effort) && model.value === selection.model) effort.insertAdjacentHTML('beforeend', `<option value="${esc(selection.effort)}">${esc(selection.effort + ui(' · đang cấu hình'))}</option>`);
    effort.value = [...effort.options].some(option => option.value === value) ? value : '';
  }
  async function changed(value) {
    const sequence = ++request;
    pending = false; failure = ''; status.textContent = ''; fill(value);
    effort.disabled = model.disabled || !(catalog.models?.length || catalog.efforts?.length);
    if (!choices.find(choice => choice.id === model.value)?.needsEffortLookup) return;
    pending = true; effort.disabled = true; status.textContent = ui('Đang đọc model và effort được hỗ trợ…');
    try {
      const path = modelsPath + (modelsPath.includes('?') ? '&' : '?') + 'model=' + encodeURIComponent(model.value);
      const result = await api(path);
      if (sequence !== request || model.isConnected === false) return;
      choices = [...result.models, ...choices.filter(choice => !result.models.some(row => row.id === choice.id))];
      fill(value); effort.disabled = false; status.textContent = '';
    } catch (error) {
      if (sequence === request && model.isConnected !== false) { failure = error.message; status.textContent = failure; }
    } finally { if (sequence === request) pending = false; }
  }
  fill(selection.effort || '');
  model.onchange = () => changed('');
  if (model.value !== 'default' && choices.find(choice => choice.id === model.value)?.needsEffortLookup) void changed(selection.effort || '');
  return {
    value() {
      if (pending) throw new Error(ui('Đợi tải model và effort xong trước khi lưu.'));
      if (failure) throw new Error(failure);
      return { model: model.disabled ? selection.model : model.value, effort: effort.disabled ? selection.effort : effort.value || null };
    },
  };
}
