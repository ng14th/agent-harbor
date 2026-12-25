import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { providerSelectOptions, isSingleSelect } from '../apps/admin/src/components/provider-select.js';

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

test('ordinary native selects across the application share the menu but multi-select/expanded controls opt out', () => {
  const main = readFileSync(new URL('../apps/admin/src/main.js', import.meta.url), 'utf8');
  const teams = readFileSync(new URL('../apps/admin/src/features/teams/teams.js', import.meta.url), 'utf8');
  const picker = readFileSync(new URL('../apps/admin/src/components/provider-select.js', import.meta.url), 'utf8');
  assert.match(main, /observeSelects\(document, badge\)/);
  assert.match(main, /enhanceProviderSelects\(panel, badge\)/);
  assert.match(main, /enhanceProviderSelects\(form, badge\)/);
  assert.match(teams, /enhanceProviderSelects\(root, badge\)/);
  const select={multiple:false,size:0,hasAttribute:()=>false};
  assert.equal(isSingleSelect(select),true);
  assert.equal(isSingleSelect({...select,multiple:true}),false);
  assert.equal(isSingleSelect({...select,size:4}),false);
  assert.equal(isSingleSelect({...select,hasAttribute:()=>true}),false);
  for (const id of ['shared-provider','team-agent-type','new-team-source-provider','team-source-provider','account-provider']) assert.ok(picker.includes('select#'+id));
});
test('native select stays in place for FormData, validation, programmatic selection and reset',()=>{
 const picker=readFileSync(new URL('../apps/admin/src/components/provider-select.js',import.meta.url),'utf8');
 const css=readFileSync(new URL('../apps/admin/src/components/provider-select.css',import.meta.url),'utf8');
 assert.match(picker,/select\.after\(wrapper\)/);
 assert.match(picker,/labels\.forEach\(label => \{ label\.htmlFor = trigger\.id; \}\)/);
 assert.match(css,/\.provider-select-native\{display:none!important/);
 assert.doesNotMatch(picker,/select\.hidden\s*=\s*true/);
 assert.match(picker,/select\.addEventListener\('invalid', invalid\)/);
 assert.match(picker,/['"]value['"], ['"]selectedIndex['"]/);
 assert.match(picker,/form\?\.addEventListener\('reset',reset\)/);
 assert.match(picker,/list\.showPopover\(\)/);
});
