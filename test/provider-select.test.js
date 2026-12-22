import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { providerSelectOptions } from '../src/components/provider-select.js';

test('provider choices preserve native option text, ordering and disabled state', () => {
  const options = [
    { value: 'all', text: 'All' },
    { value: 'shell', text: 'Shell' },
    { value: 'codex', text: 'Codex' },
    { value: 'claude', text: 'Claude · Not installed', disabled: true },
    { value: 'gemini', text: 'Antigravity' },
  ];
  assert.deepEqual(providerSelectOptions({ options }), options);
});

test('unrelated folders, models and agent names are not treated as provider types', () => {
  for (const values of [[], ['all'], ['shared', 'private'], ['gpt-6', 'claude-opus'], ['codex', 'account-123']]) {
    assert.deepEqual(providerSelectOptions({ options: values.map(value => ({ value })) }), []);
  }
});

test('account, terminal and team roots bind the generic picker and preserve the original account-create picker', () => {
  const main = readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
  const teams = readFileSync(new URL('../src/features/teams/teams.js', import.meta.url), 'utf8');
  const picker = readFileSync(new URL('../src/components/provider-select.js', import.meta.url), 'utf8');
  assert.match(main, /enhanceProviderSelects\(panel, badge\)/);
  assert.match(main, /enhanceProviderSelects\(form, badge\)/);
  assert.match(teams, /enhanceProviderSelects\(root, badge\)/);
  assert.match(picker, /select\.closest\('\.account-provider-picker'\)/);
  for (const id of ['shared-provider', 'team-agent-type', 'new-team-source-provider', 'team-source-provider', 'account-provider']) assert.ok(picker.includes('select#' + id));
});

test('provider label is explicitly redirected to the logo trigger and native select is completely hidden',()=>{
 const picker=readFileSync(new URL('../src/components/provider-select.js',import.meta.url),'utf8');
 const css=readFileSync(new URL('../src/components/provider-select.css',import.meta.url),'utf8');
 assert.match(picker,/select\.hidden = true/);
 assert.match(picker,/labels\.forEach\(label => \{ label\.htmlFor = trigger\.id; \}\)/);
 assert.match(css,/\.provider-select-native\[hidden\]\{display:none!important/);
});
