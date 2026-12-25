import { ui } from '../../app/i18n.js';
import { enhanceProviderSelects } from '../../components/provider-select.js';

const providers = ['codex','claude','gemini'];
// Account creation uses the same accessible dropdown as each other view.
export function renderAccountProviderPicker({ names, esc, icon = () => '' }) {
  return `<div class="account-provider-picker"><label id="account-provider-label" for="account-create-provider"><span class="account-field-title">${icon('robot',16)}<span>${ui('Agent')}</span></span></label><select name="provider" id="account-create-provider">${providers.map(id=>`<option value="${id}">${esc(names[id])}</option>`).join('')}</select></div>`;
}
export function bindAccountProviderPicker(form, badge) { enhanceProviderSelects(form, badge); }
