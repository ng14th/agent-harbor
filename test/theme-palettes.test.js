import { test } from 'node:test';
import assert from 'node:assert/strict';
import { themePalettes, themePalette, resolveThemePalette, renderThemeIcon } from '../apps/admin/src/app/theme-palettes.js';

test('five approved stable theme IDs have distinct palette icons and former navy header',()=>{
  const ids=['deep-slate','dark-graphite','vs-code-dark','midnight-navy','light'];
  assert.deepEqual(themePalettes.map(theme=>theme.id),ids);
  assert.equal(themePalette('midnight-navy').header,'#0a0e13');
  assert.equal(new Set(themePalettes.map(theme=>theme.icon)).size,5);
  for(const id of ids){
    const icon=renderThemeIcon(id);
    assert.match(icon,new RegExp('data-theme-icon="'+id+'"'));
    assert.match(icon,/aria-hidden="true"/);
  }
  assert.equal(renderThemeIcon('<script>'),renderThemeIcon('deep-slate'));
});
test('browser preferences migrate legacy dark/light, keep valid ordinary theme before preview, and retain OS default',()=>{
  assert.equal(resolveThemePalette('dark','midnight-navy',true).id,'deep-slate');
  assert.equal(resolveThemePalette('light','vs-code-dark',false).id,'light');
  assert.equal(resolveThemePalette('dark-graphite','midnight-navy',true).id,'dark-graphite');
  assert.equal(resolveThemePalette('', 'midnight-navy',true).id,'midnight-navy');
  assert.equal(resolveThemePalette('unknown','unknown',true).id,'light');
  assert.equal(resolveThemePalette(null,null,false).id,'deep-slate');
});
