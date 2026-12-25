import { test } from 'node:test';
import assert from 'node:assert/strict';
import { accountResourcePaths, addAccountResourcePath, renderAccountResourceRows, compactResourcePath } from '../apps/admin/src/features/accounts/account-resource-paths.js';
import { setLanguage } from '../apps/admin/src/app/i18n.js';

const esc = value => String(value).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');

test('directory form payload retains exact selected paths and reads the legacy newline format', () => {
  const paths = ['/rules folder', '/skills\nfolder', '/path with trailing space '];
  assert.deepEqual(accountResourcePaths(JSON.stringify(paths)), paths);
  assert.deepEqual(accountResourcePaths('/rules\n/skills\n/rules\n'), ['/rules','/skills']);
  assert.deepEqual(accountResourcePaths([...paths,...paths]), paths);
  assert.deepEqual(accountResourcePaths(undefined), []);
});

test('adding duplicate directory is safe at the maximum, while a 33rd is rejected', () => {
  setLanguage('vi');
  const paths = Array.from({ length:32 }, (_,i)=>'/dir/'+i);
  assert.deepEqual(addAccountResourcePath(paths,paths[3]),paths);
  assert.throws(()=>addAccountResourcePath(paths,'/another'),/32/);
  assert.deepEqual(addAccountResourcePath(['/rules'],'/skills'),['/rules','/skills']);
});

test('each selected directory renders in its own escaped row and empty state is a blank field with accessible label', () => {
  setLanguage('en');
  const html = renderAccountResourceRows(['/rules/<img>','/skills & more'],esc);
  assert.equal((html.match(/account-resource-row/g)||[]).length,2);
  assert.match(html,/&lt;img&gt;/);assert.match(html,/&amp; more/);
  assert.match(html,/data-remove-account-resource="0"/);
  assert.match(html,/data-remove-account-resource="1"/);
  assert.doesNotMatch(html,/<img>/);
  assert.match(renderAccountResourceRows([],esc),/account-resource-empty/);
  assert.match(renderAccountResourceRows([],esc),/aria-label="No rules\/skills directories selected/);
  assert.doesNotMatch(renderAccountResourceRows([],esc),/>No rules/);
  setLanguage('vi');assert.match(renderAccountResourceRows([],esc),/aria-label="Chưa chọn thư mục rules\/skills/);
  assert.doesNotMatch(renderAccountResourceRows([],esc),/>Chưa chọn/);
});


test('long path preview retains tail folder name on POSIX and Windows; actual path stays untouched',()=>{
  const fits = text => Array.from(text).length <= 12;
  assert.equal(compactResourcePath('/a/short',fits),'/a/short');
  assert.equal(compactResourcePath('/Users/fixture/config/.codex',fits),'…/.codex');
  assert.equal(compactResourcePath('C:\\Users\\fixture\\.claude',fits),'…\\.claude');
  assert.equal(compactResourcePath('/long/parent/abcdefghijklmno',fits),'…efghijklmno');
  assert.equal(compactResourcePath('/long/path/folder/',fits),'…/folder/');
});
