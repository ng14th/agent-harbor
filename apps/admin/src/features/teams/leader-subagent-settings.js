import { ui } from '../../app/i18n.js';
import { sessionConfigIcon as glyph } from '../../components/session-config-tabs.js';
import { defaultSubagentSettings, subagentSettings } from '../../../../../common/leader-subagent-settings.js';

export function renderSubagentSettings(configuration, esc, { terminal = false, defaultsOnly = false } = {}) {
  const settings = subagentSettings(configuration?.leaderSubagentSettings);
  const label = terminal ? ui('Subagents cho Terminal') : ui('Subagents cho Leader');
  const help = defaultsOnly ? ui('Lưu cấu hình mặc định; chỉ áp dụng cho phiên đang chạy đã bật hỗ trợ nếu chọn phạm vi tương ứng.') : terminal ? ui('Mặc định: tối đa 3 subagents; model và effort theo agent và nhà cung cấp. Khi tắt, terminal dùng cấu hình gốc của CLI. Cấu hình đã lưu áp dụng khi khôi phục phiên; không ngắt CLI đang chạy.') : ui('Mặc định: tối đa 3 subagents; Leader tự chọn model và effort trong các lựa chọn nhà cung cấp hỗ trợ. Cấu hình mới áp dụng cho việc tiếp theo; subagents đang chạy được hoàn tất.');
  const description = terminal ? ui('Cho phép terminal sử dụng các subagents được chỉ định.') : ui('Cho phép Leader sử dụng các subagents được chỉ định.');
  return ui`<section class="subagent-settings">${defaultsOnly ? '' : ui`<label class="agent-pick subagent-enable-card"><span class="subagent-enable-copy"><strong>${label}</strong><small>${description}</small></span><input type="checkbox" role="switch" class="session-switch" name="leaderSubagentsEnabled" ${configuration?.leaderSubagentsEnabled ? 'checked' : ''}></label>`}<div class="session-option-fields" data-subagent-options aria-disabled="${!defaultsOnly && !configuration?.leaderSubagentsEnabled}"><div class="subagent-limit-field"><label class="session-config-field-label" for="subagent-limit" title="Số subagents tối đa">${glyph('grid')}Subagents<span class="subagent-limit-info" title="Số subagents tối đa phải từ 1 đến 10.">${glyph('info',16)}</span></label><div class="subagent-stepper"><button type="button" data-subagent-step="-1" aria-label="Giảm số subagents">−</button><input id="subagent-limit" type="number" data-subagent-limit min="1" max="10" step="1" required aria-label="Số subagents tối đa" value="${settings.maxConcurrent}"><button type="button" data-subagent-step="1" aria-label="Tăng số subagents">+</button></div></div><div class="subagent-model-options"><label><span class="session-config-field-label" title="Model subagents · tùy chọn">${glyph('model')}Model</span><select data-subagent-model aria-label="Model subagents · tùy chọn"><option value="">${esc(ui('Tự động'))}</option>${settings.model ? `<option value="${esc(settings.model)}" selected>${esc(settings.model)}</option>` : ''}</select></label><label><span class="session-config-field-label" title="Effort / Thinking · tùy chọn">${glyph('effort')}Effort</span><select data-subagent-effort aria-label="Effort / Thinking · tùy chọn"><option value="">${esc(ui('Tự động'))}</option>${settings.effort ? `<option value="${esc(settings.effort)}" selected>${esc(settings.effort)}</option>` : ''}</select></label></div><div class="subagent-default-card"><button type="button" class="secondary" data-subagent-default>${glyph('settings')}Mặc định</button><p class="directory-help subagent-default-help">${glyph('info',16)}<span>${help}</span></p></div><p class="directory-help" data-subagent-catalog role="status"></p></div><p class="directory-help" data-subagent-unavailable hidden></p>${defaultsOnly ? ui`<fieldset class="leader-helper-apply"><legend>Phạm vi áp dụng</legend><div class="leader-helper-choices"><label><input type="radio" name="leaderSubagentApply" value="future" checked><span>Chỉ phiên mới</span></label><label><input type="radio" name="leaderSubagentApply" value="active"><span>Tất cả phiên đang chạy</span></label></div><p class="directory-help">Không bật subagents cho các phiên đang tắt. Công việc đang chạy không bị ngắt.</p></fieldset>` : ''}</section>`;
}

export function bindSubagentSettings(root, { api, esc, catalogPath }) {
  const enabled = root.querySelector('[name="leaderSubagentsEnabled"]'), panel = root.querySelector('[data-subagent-options]');
  const limit = root.querySelector('[data-subagent-limit]'), model = root.querySelector('[data-subagent-model]'), effort = root.querySelector('[data-subagent-effort]');
  const status = root.querySelector('[data-subagent-catalog]');
  const isEnabled = () => !enabled || enabled.checked;
  const steppers = [...root.querySelectorAll('[data-subagent-step]')];
  let models = [], request = 0, loaded = false, loading = false;
  const automatic = () => `<option value="">${esc(ui('Tự động'))}</option>`;
  function fill(select, choices, selected) {
    const available = [...choices];
    if (selected && !available.some(choice => choice.id === selected)) available.push({ id: selected, name: selected });
    select.innerHTML = automatic() + available.map(choice => `<option value="${esc(choice.id)}">${esc(choice.name || choice.id)}</option>`).join('');
    select.value = selected;
  }
  function fillEfforts(selected) {
    const available = model.value ? models.filter(choice => choice.id === model.value) : models;
    const choices = new Map();
    for (const choice of available) for (const value of choice.efforts || []) choices.set(value, { id: value, name: choice.effortNames?.[value] || value });
    fill(effort, [...choices.values()], selected);
  }
  function sync() {
    panel.setAttribute('aria-disabled', String(!isEnabled()));
    for (const control of panel.querySelectorAll('input, select, button')) control.disabled = !isEnabled();
    model.disabled ||= loading; effort.disabled ||= loading;
    const count = Number(limit.value);
    for (const step of steppers) step.disabled ||= Number(step.dataset.subagentStep) < 0 ? count <= Number(limit.min) : count >= Number(limit.max);
  }
  async function load() {
    const path = catalogPath(model.value || null);
    if (!path) { models = []; return; }
    const sequence = ++request;
    loading = true; status.textContent = ui('Đang đọc model và effort được hỗ trợ…'); sync();
    try {
      const result = await api(path);
      if (sequence !== request || !root.isConnected) return;
      models = result.models || []; loaded = true;
      fill(model, models, model.value); fillEfforts(effort.value);
      status.textContent = result.warning ? ui(result.warning) : '';
    } catch (error) {
      if (sequence === request && root.isConnected) status.textContent = error.message;
    } finally {
      if (sequence === request) { loading = false; sync(); }
    }
  }
  for (const step of steppers) step.onclick = () => {
    const count = limit.value === '' ? defaultSubagentSettings.maxConcurrent : Number(limit.value);
    limit.value = String(Math.min(Number(limit.max), Math.max(Number(limit.min), count + Number(step.dataset.subagentStep))));
    sync(); limit.dispatchEvent(new Event('input', { bubbles: true }));
  };
  limit.oninput = sync;
  if (enabled) enabled.onchange = () => { sync(); if (isEnabled() && !loaded && !loading) void load(); };
  model.onchange = () => {
    // A new model may advertise a different set of thinking levels.
    fillEfforts('');
    if (!model.value || models.find(choice => choice.id === model.value)?.needsEffortLookup) void load();
  };
  root.querySelector('[data-subagent-default]').onclick = () => {
    limit.value = String(defaultSubagentSettings.maxConcurrent); model.value = ''; fillEfforts(''); sync();
    void load();
  };
  sync();
  if (isEnabled()) void load();
  return {
    value: () => subagentSettings({ maxConcurrent: Number(limit.value), model: model.value || null, effort: effort.value || null }),
    refreshLeader(defaults) {
      request++; loaded = false; loading = false; models = [];
      const settings = subagentSettings(defaults); limit.value = String(settings.maxConcurrent);
      fill(model, [], settings.model || ''); fillEfforts(settings.effort || ''); status.textContent = ''; sync();
      if (isEnabled()) void load();
    },
    setSupported(supported, warning = '') {
      if (enabled) { if (!supported) enabled.checked = false; enabled.disabled = !supported; }
      const note = root.querySelector('[data-subagent-unavailable]');
      note.hidden = !warning; note.textContent = ui(warning); sync();
    },
  };
}
