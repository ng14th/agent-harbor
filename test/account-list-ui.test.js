import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { ui, setLanguage } from '../apps/admin/src/app/i18n.js';
import { groupAccounts } from '../apps/admin/src/features/accounts/account-groups.js';

const source = readFileSync(new URL('../apps/admin/src/main.js', import.meta.url), 'utf8');
const render = source.slice(source.indexOf('function renderAccounts()'), source.indexOf('function bindAccountActions()'));

function fixture(accounts) {
  setLanguage('vi');
  const nodes = new Map(); let mounted = false, add;
  const node = selector => {
    if (!nodes.has(selector)) nodes.set(selector, { value: '', addEventListener: (_event, callback) => { if (selector === '[data-add-account]') add = callback; } });
    return nodes.get(selector);
  };
  const panel = {
    markup: '', set innerHTML(value) { this.markup = value; mounted = true; },
    querySelector: selector => selector === '#account-search' && !mounted ? null : node(selector),
  };
  const create = () => {};
  const context = vm.createContext({
    ui, groupAccounts, agentAccounts: accounts, accountQuery: '', accountProvider: 'all', accountFolderType: 'all',
    expandedAccountGroups: new Set(), names: { codex: 'Codex', claude: 'Claude', gemini: 'Antigravity' },
    matchesAgentName: (name, query) => name.toLowerCase().includes(query.toLowerCase()),
    icon: () => '', badge: () => '', esc: String, accountStatusLabel: () => 'Đã kết nối',
    accountLogoutButton: () => '', accountBody: () => '', accountMobileDetails: () => '', cloneSection: () => '',
    document: { querySelector: selector => selector === '#accounts-view' ? panel : node(selector) },
    enhanceProviderSelects() {}, bindAccountActions() {}, refreshAccountQuotas() {}, addAccountDialog: create,
  });
  vm.runInContext(render, context);
  return { context, panel, node, render: () => vm.runInContext('renderAccounts()', context), add: () => add, create };
}

test('three connected accounts keep the add-account tile below the list without removed-account tabs', () => {
  const f = fixture(['codex', 'claude', 'gemini'].map(provider => ({ id: provider, name: provider, provider, status: 'logged-in' })));
  f.render();
  assert.doesNotMatch(f.panel.markup, /data-account-tab|account-status-tabs|Đã gỡ|Đang quản lý/);
  const grid = f.node('.account-grid').innerHTML;
  assert.equal((grid.match(/data-root-account=/g) || []).length, 3);
  assert.ok(grid.indexOf('data-add-account') > grid.lastIndexOf('</article>'));
  assert.equal(f.add(), f.create);
  const css = readFileSync(new URL('../apps/admin/src/features/accounts/account-cards.css', import.meta.url), 'utf8');
  for (const rule of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) if (rule[1].includes('.account-add-card')) assert.doesNotMatch(rule[2], /display\s*:\s*none/);
});

test('account creation stays available with no accounts or no matching search results', () => {
  for (const accounts of [[], [{ id: 'codex', name: 'Codex', provider: 'codex' }]]) {
    const f = fixture(accounts); f.context.accountQuery = 'no match'; f.render();
    assert.match(f.node('.account-grid').innerHTML, /data-add-account/);
    assert.equal(f.add(), f.create);
  }
});
