import { ui } from '../app/i18n.js';

/** Render a native, keyboard-accessible radio group. An assigned leader is
 * always Full Access; disabled radios must not change the saved permission. */
export function renderAgentAccessChoices({ mode, name = 'accessMode', agentId, locked = false, label = ui('Quyền thực thi') }, esc) {
  const labels = { default: ui('Mặc định'), 'full-access': 'Full Access', 'ask-leader': 'Ask Leader' };
  const selected = locked ? 'full-access' : Object.hasOwn(labels, mode) ? mode : 'default';
  return `<div class="agent-access-choices" role="radiogroup" aria-label="${esc(label)}" aria-disabled="${locked}">${Object.entries(labels).map(([value, caption]) => `<label><input type="radio" name="${esc(name)}" value="${value}" ${agentId != null ? `data-agent-access="${esc(agentId)}"` : ''} ${selected === value ? 'checked' : ''} ${locked ? 'disabled' : ''}><span>${esc(caption)}</span></label>`).join('')}</div>`;
}
