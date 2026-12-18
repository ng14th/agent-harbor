import { ui } from '../../app/i18n.js';
import { defaultSubagentSettings, subagentSettings } from '../../../shared/leader-subagent-settings.js';

export function renderSubagentSettings(configuration, esc, { terminal = false } = {}) {
  const settings = subagentSettings(configuration?.leaderSubagentSettings);
  const label = terminal ? ui('Cấu hình subagents cho terminal agent') : ui('Khởi tạo subagents cho Leader');
  const help = terminal ? ui('Mặc định: tối đa 3 subagents; model và effort theo agent và nhà cung cấp. Khi tắt, terminal dùng cấu hình gốc của CLI. Cấu hình đã lưu áp dụng khi khôi phục phiên; không ngắt CLI đang chạy.') : ui('Mặc định: tối đa 3 subagents; Leader tự chọn model và effort trong các lựa chọn nhà cung cấp hỗ trợ. Cấu hình mới áp dụng cho việc tiếp theo; subagents đang chạy được hoàn tất.');
  return ui`<section class="subagent-settings"><label class="agent-pick"><input type="checkbox" role="switch" class="session-switch" name="leaderSubagentsEnabled" ${configuration?.leaderSubagentsEnabled ? 'checked' : ''}>${label}</label><div class="session-option-fields" data-subagent-options aria-disabled="${!configuration?.leaderSubagentsEnabled}"><label>Số subagents tối đa<input type="number" data-subagent-limit min="1" max="10" step="1" required value="${settings.maxConcurrent}"></label><div class="subagent-model-options"><label>Model subagents · tùy chọn<select data-subagent-model><option value="">${esc(ui('Tự động · Leader và nhà cung cấp'))}</option>${settings.model ? `<option value="${esc(settings.model)}" selected>${esc(settings.model)}</option>` : ''}</select></label><label>Effort / Thinking · tùy chọn<select data-subagent-effort><option value="">${esc(ui('Tự động · Leader và nhà cung cấp'))}</option>${settings.effort ? `<option value="${esc(settings.effort)}" selected>${esc(settings.effort)}</option>` : ''}</select></label></div><button type="button" class="secondary" data-subagent-default>Mặc định</button><p class="directory-help">${help}</p><p class="directory-help" data-subagent-catalog role="status"></p></div><p class="directory-help" data-subagent-unavailable hidden></p></section>`;
}

export function bindSubagentSettings(root, { api, esc, catalogPath }) {
  const enabled = root.querySelector('[name="leaderSubagentsEnabled"]'), panel = root.querySelector('[data-subagent-options]');
  const limit = root.querySelector('[data-subagent-limit]'), model = root.querySelector('[data-subagent-model]'), effort = root.querySelector('[data-subagent-effort]');
  const status = root.querySelector('[data-subagent-catalog]');
  let models = [], request = 0, loaded = false, loading = false;
  const automatic = () => `<option value="">${esc(ui('Tự động · Leader và nhà cung cấp'))}</option>`;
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
    panel.setAttribute('aria-disabled', String(!enabled.checked));
    for (const control of panel.querySelectorAll('input, select, button')) control.disabled = !enabled.checked;
    model.disabled ||= loading; effort.disabled ||= loading;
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
  enabled.onchange = () => { sync(); if (enabled.checked && !loaded && !loading) void load(); };
  model.onchange = () => {
    // A new model may advertise a different set of thinking levels.
    fillEfforts('');
    if (!model.value || models.find(choice => choice.id === model.value)?.needsEffortLookup) void load();
  };
  root.querySelector('[data-subagent-default]').onclick = () => {
    limit.value = String(defaultSubagentSettings.maxConcurrent); model.value = ''; fillEfforts('');
    void load();
  };
  sync();
  if (enabled.checked) void load();
  return {
    value: () => subagentSettings({ maxConcurrent: Number(limit.value), model: model.value || null, effort: effort.value || null }),
    refreshLeader() {
      request++; loaded = false; loading = false; models = [];
      fill(model, [], ''); fillEfforts(''); status.textContent = ''; sync();
      if (enabled.checked) void load();
    },
    setSupported(supported, warning = '') {
      if (!supported) enabled.checked = false;
      enabled.disabled = !supported;
      const note = root.querySelector('[data-subagent-unavailable]');
      note.hidden = !warning; note.textContent = ui(warning); sync();
    },
  };
}
