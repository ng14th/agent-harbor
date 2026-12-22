import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { renderAccountProviderPicker } from '../src/features/accounts/account-provider-picker.js';
import { setLanguage } from '../src/app/i18n.js';

test('account provider list uses a named select and accessible logo-bearing listbox',()=>{
 setLanguage('en');
 const html=renderAccountProviderPicker({badge:id=>`<i data-logo="${id}"></i>`,names:{codex:'Codex',claude:'Claude',gemini:'Antigravity'},esc:String});
 assert.match(html,/<select name="provider" hidden/);
 assert.match(html,/aria-haspopup="listbox" aria-expanded="false"/);
 for(const id of ['codex','claude','gemini'])assert.match(html,new RegExp('data-account-provider-choice="'+id+'"[^>]*>[^]*?data-logo="'+id+'"'));
});
test('account creation has info before resources, name first, and independently scoped resource fields',()=>{
 const src=readFileSync(new URL('../src/main.js',import.meta.url),'utf8');
 const view=src.slice(src.indexOf('function addAccountDialog'),src.indexOf('const modelCatalogField'));
 assert.ok(view.indexOf('account-create-info')<view.indexOf('account-create-resources'));
 assert.ok(view.indexOf('name="name"')<view.indexOf('renderAccountProviderPicker'));
 assert.match(view,/resourceFields.hidden = shared; resourceFields.disabled = shared/);
 assert.match(view,/bindAccountProviderPicker\(form\)/);
 assert.match(view,/form.elements.provider.onchange = updateScope/);
});
