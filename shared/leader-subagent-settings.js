export const defaultSubagentSettings = Object.freeze({ maxConcurrent: 3, model: null, effort: null });

export function subagentSettings(value, previous = defaultSubagentSettings) {
  if (value === undefined) return { ...defaultSubagentSettings, ...previous };
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).some(key => !['maxConcurrent', 'model', 'effort'].includes(key))) throw new Error('Cấu hình subagents không hợp lệ.');
  const next = { ...defaultSubagentSettings, ...previous, ...value };
  if (!Number.isInteger(next.maxConcurrent) || next.maxConcurrent < 1 || next.maxConcurrent > 10) throw new Error('Số subagents tối đa phải từ 1 đến 10.');
  for (const [key, limit] of [['model', 200], ['effort', 80]]) {
    if (next[key] !== null && (typeof next[key] !== 'string' || !next[key].trim() || next[key].length > limit || /[\x00-\x1f]/.test(next[key]))) throw new Error('Model hoặc effort subagents không hợp lệ.');
  }
  return next;
}

export function subagentChoices(models, settings) {
  const choices = models.filter(model => !settings.model || model.id === settings.model)
    .filter(model => !settings.effort || model.efforts.includes(settings.effort))
    .map(model => settings.effort ? { ...model, efforts: [settings.effort] } : model);
  if (!choices.length) throw new Error('Model hoặc effort không được leader hiện tại hỗ trợ. Chọn lại hoặc dùng Mặc định.');
  return choices;
}
