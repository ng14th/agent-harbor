import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createThemeToggle } from '../apps/admin/src/app/theme.js';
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

test('approved palette choices synchronize native color scheme and browser header metadata', () => {
  const records = new Map([['theme','midnight-navy']]);
  const root = { dataset: {} }, meta = { 'color-scheme': {}, 'theme-color': {} };
  for (const node of Object.values(meta)) node.setAttribute = (key, value) => { node[key] = value; };
  const node = () => ({ dataset: {}, setAttribute(key, value) { this[key] = value; }, replaceChildren(...children) { this.children = children; }, append(child) { this.child = child; } });
  const saved = Object.fromEntries(['document','localStorage','matchMedia'].map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  Object.defineProperty(globalThis, 'matchMedia', { configurable: true, value: () => ({ matches: false }) });
  Object.defineProperty(globalThis, 'document', { configurable: true, value: { documentElement: root, createElement: node, querySelector: selector => meta[selector.match(/"([^"]+)"/)[1]] } });
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: key => records.get(key), setItem: (key, value) => records.set(key, value) } });
  try {
    const select = createThemeToggle().child;
    assert.equal(root.dataset.themePalette, 'midnight-navy');
    for (const palette of themePalettes) {
      select.value = palette.id; select.onchange();
      assert.equal(root.dataset.themePalette, palette.id);
      assert.equal(meta['color-scheme'].content, palette.id === 'light' ? 'light' : 'dark');
      assert.equal(meta['theme-color'].content, palette.header);
      assert.equal(records.get('theme'), palette.id);
    }
  } finally {
    for (const [key, descriptor] of Object.entries(saved)) if (descriptor) Object.defineProperty(globalThis, key, descriptor); else delete globalThis[key];
  }
});
