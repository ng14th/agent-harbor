import { agentTimeoutSeconds, defaultAgentTimeoutSeconds, maxAgentTimeoutSeconds } from '../common/team-member-settings.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { ui, setLanguage } from '../apps/admin/src/app/i18n.js';
import { renderModelEffort, bindModelEffort } from '../apps/admin/src/components/model-effort.js';
import { renderAgentMarkdownImport, bindAgentMarkdownImport } from '../apps/admin/src/features/teams/agent-markdown-import.js';
import { renderAgentAccessChoices } from '../apps/admin/src/components/agent-access.js';

const source = readFileSync(new URL('../apps/admin/src/features/teams/teams.js', import.meta.url), 'utf8');
const editor = source.slice(source.indexOf('  async function editAgent(id)'), source.indexOf('  async function showRun(id)'));
const catalog = current => ({ models: ['pro', 'fast'].map(id => ({ id, name: id, efforts: id === current && id === 'pro' ? ['low', 'high'] : [], needsEffortLookup: id !== current })) });
function fixture(api, { model = 'pro', provider = 'codex', effort = 'high', sharedProfile = false } = {}) {
  setLanguage('vi');
  const agent = { id: 'agent', provider, model, effort, sharedProfile, profilePath: '/host/original', name: 'Agent', instructions: 'Role', path: '/host/agent', revision: 'one', accountId: 'private-antigravity' };
  const modelInput = { value: model, isConnected: true, disabled: false };
  const effortInput = { value: '', options: [], disabled: false,
    set innerHTML(value) { this.options = [...value.matchAll(/<option value="([^"]*)"/g)].map(match => ({ value: match[1] })); },
    insertAdjacentHTML(_position, value) { this.options.push({ value: value.match(/value="([^"]*)"/)[1] }); },
  };
  const nodes = { '#agent-model': modelInput, '#agent-effort': effortInput, '#agent-instructions': {}, '#model-effort-status': {} };
  nodes['#dialog-form'] = { querySelector: selector => nodes[selector] };
  let save, html = '';
  const context = vm.createContext({ selectedTeamId: 'team', library: { agents: [agent] }, root: { isConnected: true },
    api, ui, agentTimeoutSeconds, defaultAgentTimeoutSeconds, maxAgentTimeoutSeconds, renderModelEffort, bindModelEffort, icon: () => '', esc: String, scoped: path => path + '?teamId=team', renderAgentAccessChoices, renderAgentMarkdownImport, bindAgentMarkdownImport,
    document: { querySelector: selector => nodes[selector] }, openDialog(_title, markup, _label, callback) { save = callback; html = markup; modelInput.disabled = /id="agent-model" disabled/.test(markup); effortInput.disabled = /id="agent-effort" disabled/.test(markup); },
    refreshWorkspace: async () => {}, toast() {},
  });
  vm.runInContext(editor, context);
  return { modelInput, effortInput, get html() { return html; }, open: () => context.editAgent('agent'), save: fields => save(fields) };
}

test('Antigravity keeps model and effort selectable and explains account synchronization', async () => {
  let saved;
  const f = fixture(async (_path, options) => {
    if (options) { saved = JSON.parse(options.body); return {}; }
    return catalog('pro');
  }, { provider: 'gemini', sharedProfile: true });
  await f.open();
  assert.equal(f.modelInput.disabled, false); assert.equal(f.effortInput.disabled, false);
  assert.match(f.html, /hai nơi luôn đồng bộ/); assert.match(f.html, /hồ sơ gốc/); assert.match(f.html, /Mỗi hồ sơ chỉ thuộc một team/);
  assert.match(f.html, /\/host\/original/);
  assert.match(f.html, /agent-info-dialog-content agent-info-details/);
  assert.match(f.html, /agent-info-dialog-content agent-info-document/);
  assert.match(f.html, /data-agent-md-device/); assert.match(f.html, /data-agent-md-host/);
  assert.equal((f.html.match(/class="agent-info-card"/g)||[]).length,4);
  assert.match(f.html,/name="timeoutSeconds"[^>]*value="1800"/);
  await f.save({ instructions: 'Updated role', timeoutSeconds: '240' });
  assert.equal(saved.timeoutSeconds,240);
  assert.equal(saved.model, 'pro'); assert.equal(saved.effort, 'high'); assert.equal(saved.instructions, 'Updated role');
});

test('model selection reloads efforts specific to the newly selected Antigravity model', async () => {
  const f = fixture(async path => path.includes('&model=fast') ? { models: [{ id: 'fast', efforts: ['medium'] }, { id: 'pro', efforts: [], needsEffortLookup: true }] } : catalog('pro'), { provider: 'gemini' });
  await f.open();
  assert.equal(f.modelInput.disabled, false);
  assert.deepEqual(f.effortInput.options.map(row => row.value), ['', 'low', 'high']);
  f.modelInput.value = 'fast'; await f.modelInput.onchange();
  assert.deepEqual(f.effortInput.options.map(row => row.value), ['', 'medium']); assert.equal(f.effortInput.value, '');
});

test('Claude team editor renders a dropdown and resets effort when choosing a model without effort support', async () => {
  let saved;
  const f = fixture(async (_path, options) => {
    if (options) { saved = JSON.parse(options.body); return {}; }
    return { models: [{ id: 'sonnet', name: 'Sonnet', efforts: ['low', 'high'] }, { id: 'haiku', name: 'Haiku', efforts: [] }] };
  }, { provider: 'claude', model: 'sonnet', effort: 'high' });
  await f.open();
  assert.match(f.html, /<select name="model" id="agent-model"/); assert.doesNotMatch(f.html, /<input name="model"/);
  assert.match(f.html, />Sonnet<\/option>/); assert.match(f.html, />Haiku<\/option>/);
  assert.equal(f.modelInput.disabled, false);
  f.modelInput.value = 'haiku'; await f.modelInput.onchange();
  assert.deepEqual(f.effortInput.options.map(row => row.value), ['']);
  await f.save({ instructions: 'Claude role' });
  assert.equal(saved.model, 'haiku'); assert.equal(saved.effort, null);
});

test('catalog failures preserve existing selections while allowing role-only edits', async () => {
  let saved;
  const f = fixture(async (_path, options) => {
    if (options) { saved = JSON.parse(options.body); return {}; }
    throw new Error('CLI unavailable');
  });
  await f.open();
  assert.equal(f.modelInput.disabled, true); assert.equal(f.effortInput.disabled, true);
  await f.save({ instructions: 'Changed role' });
  assert.equal(saved.model, 'pro'); assert.equal(saved.effort, 'high');
});


test('team creation lists original accounts only and disables Antigravity profiles held by another team', () => {
  setLanguage('vi'); let markup;
  const nodes = new Map();
  const context = vm.createContext({ ui, esc: String, icon: () => '', badge: () => '', toast() {}, bindFolderPicker() {}, api() {}, defaultCwd: () => '/project',
    teamFolders: [{ id: 'owner', name: 'Existing team', sharedAccountIds: ['original'] }],
    availableAccounts: [
      { id: 'original', rootAccountId: 'original', provider: 'gemini', name: 'Original', path: '/original' },
      { id: 'codex', provider: 'codex', name: 'Codex', path: '/codex' },
      { id: 'claude', rootAccountId: 'claude', provider: 'claude', name: 'Claude', path: '/claude' },
      { id: 'codex-clone', sourceAccountId: 'codex', provider: 'codex', name: 'Other team Codex', path: '/other/codex/auth' },
      { id: 'claude-clone', cloneTeam: { id: 'other' }, provider: 'claude', name: 'Other team Claude', path: '/other/claude/auth' },
      { id: 'legacy-clone', rootAccountId: 'claude', provider: 'claude', name: 'Legacy clone', path: '/legacy/auth' },
      { id: 'gemini-clone', sourceAccountId: 'original', provider: 'gemini', name: 'Old Gemini clone', path: '/old/auth' },
    ],
    openDialog(_title, html) { markup = html; },
    document: { querySelector(selector) { if (!nodes.has(selector)) nodes.set(selector, { value: '' }); return nodes.get(selector); }, querySelectorAll: () => [] },
  });
  const methods = source.slice(source.indexOf('  function antigravityOwner('), source.indexOf('  function addTeamMembers('));
  vm.runInContext(methods + '\ncreateTeamFolder();', context);
  assert.match(markup, /value="original" disabled/); assert.match(markup, /Đang thuộc team Existing team/);
  assert.match(markup, /Cảnh báo: Antigravity/); assert.doesNotMatch(markup, /value="codex" disabled/);
  assert.match(markup, /value="claude"/);
  for (const id of ['codex-clone', 'claude-clone', 'legacy-clone', 'gemini-clone']) assert.ok(!markup.includes(`value="${id}"`), `${id} must not be offered as a source account`);
});
