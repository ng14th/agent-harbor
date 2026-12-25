import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { ui, setLanguage } from '../apps/admin/src/app/i18n.js';
import { renderModelEffort, bindModelEffort } from '../apps/admin/src/components/model-effort.js';
import { agentProbeStatus } from '../apps/admin/src/features/accounts/agent-probe-ui.js';

const source = readFileSync(new URL('../apps/admin/src/main.js', import.meta.url), 'utf8');
const body = source.slice(source.indexOf('function accountBody(account)'), source.indexOf('function cloneSection('));
const editor = source.slice(source.indexOf('async function editAccountModel(id)'), source.indexOf('async function checkAccount(id)'));

test('every supported account exposes its saved model/effort and an enabled settings button', () => {
  setLanguage('vi');
  const context = vm.createContext({ ui, esc: String, overview: { sessions: [] }, accountBusy: new Set(), accountProbeResults: new Map(), selectedServer: 'local', agentProbeStatus, accountQuota: () => '', icon: () => '', accountStates: () => ({ unknown: 'Unknown' }) });
  vm.runInContext(body, context);
  for (const provider of ['codex', 'claude', 'gemini']) {
    const html = context.accountBody({ id: provider, provider, name: provider, installed: true, busy: true, path: '/profile', modelSelection: { model: 'pro', effort: 'high' } });
    assert.match(html, /Model<\/span><span class="account-model-value" title="pro">pro<\/span><\/p><p[^>]*><span class="account-model-label">Effort<\/span><span class="account-model-value" title="high">high/);
    assert.ok(html.indexOf('>/profile<') < html.indexOf('title="pro"'));
    assert.match(html, new RegExp(`data-account-models="${provider}" >Model và effort`));
  }
});

test('all account editors save the selected values and catalog revision; Antigravity explains shared settings', async () => {
  setLanguage('vi');
  for (const provider of ['codex', 'claude', 'gemini']) {
    let save, html, saved, refreshed = false;
    const model = { value: 'pro', disabled: false }, effort = { value: '', disabled: false, options: [],
      set innerHTML(value) { this.options = [...value.matchAll(/value="([^"]*)"/g)].map(match => ({ value: match[1] })); },
    };
    const nodes = { '#agent-model': model, '#agent-effort': effort, '#model-effort-status': {} };
    const context = vm.createContext({ ui, esc: String, renderModelEffort, bindModelEffort,
      agentAccounts: [{ id: provider, provider, name: provider }],
      api: async (path, options) => {
        if (options) { saved = { path, ...JSON.parse(options.body) }; return {}; }
        return { model: 'pro', effort: 'high', revision: 'current', models: [{ id: 'pro', efforts: ['low', 'high'] }] };
      },
      openDialog(_title, content, _label, callback) { html = content; save = callback; },
      document: { querySelector: () => ({ querySelector: selector => nodes[selector] }) },
      refresh: async () => { refreshed = true; }, toast() {},
    });
    vm.runInContext(editor, context); await context.editAccountModel(provider);
    effort.value = 'low'; await save();
    assert.deepEqual(saved, { path: `/accounts/${provider}/model-settings`, revision: 'current', model: 'pro', effort: 'low' });
    assert.equal(refreshed, true);
    if (provider === 'gemini') assert.match(html, /Đổi ở một nơi sẽ đồng bộ/);
  }
});


test('model and effort use the same cube and brain glyphs on account cards and editors', () => {
  const context = vm.createContext({ ui, esc: String, overview: { sessions: [] }, accountBusy: new Set(), accountProbeResults: new Map(), selectedServer: 'local', agentProbeStatus, accountQuota: () => '', icon: name => `<i>${name}</i>`, accountStates: () => ({ unknown: 'Unknown' }), expandedAccountDetails: new Set(), accountStatusLabel: () => 'Saved' });
  vm.runInContext(body, context);
  const account = {id:'codex', provider:'codex', name:'Test', installed:true, path:'/profile', modelSelection:{model:'pro', effort:'high'}};
  assert.match(context.accountBody(account), /<i>model<\/i><span class="account-model-label">Model<\/span><span class="account-model-value" title="pro">pro/);
  assert.match(context.accountBody(account), /<i>effort<\/i><span class="account-model-label">Effort<\/span><span class="account-model-value" title="high">high/);
  assert.match(context.accountMobileDetails(account), /<i>model<\/i><span class="account-model-label">Model<\/span><span class="account-model-value" title="pro">pro/);
  assert.match(context.accountMobileDetails(account), /<i>effort<\/i><span class="account-model-label">Effort<\/span><span class="account-model-value" title="high">high/);
  const html = renderModelEffort({model:'pro',effort:'high'}, {models:[{id:'pro', efforts:['high']}]}, String);
  assert.match(html, /model-effort-label[^]*m12 3 9 5v8[^]*<\/svg>Model/);
  assert.match(html, /model-effort-label[^]*M10 3a4 4[^]*<\/svg>Effort/);
});
