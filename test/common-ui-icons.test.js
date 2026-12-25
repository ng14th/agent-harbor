import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { employeeIconSprite, uiGlyph, renderUiIcon } from '../common/ui-icons.js';
import { rowActionIcon } from '../apps/admin/src/components/session-row-actions.js';
test('Admin row menu and Employee sprite use exactly the same action glyphs',()=>{
  const sprite=employeeIconSprite();
  for(const action of ['pin','unpin','pause','resume','archive','delete','more']){
    const match=sprite.match(new RegExp('<symbol id="i-'+action+'" viewBox="0 0 24 24">([\\s\\S]*?)</symbol>'));
    assert.ok(match,action);
    assert.equal(match[1],uiGlyph(action));
    assert.ok(rowActionIcon(action,16).includes(match[1]));
  }
  assert.equal(uiGlyph('trash'),uiGlyph('delete'));
  assert.notEqual(uiGlyph('media-play'),uiGlyph('resume'));
  assert.match(renderUiIcon('more',18),/fill="currentColor" stroke="none"/);
});
test('Every Employee literal icon reference is defined in the shared sprite',()=>{
  const html=readFileSync(new URL('../apps/employee/web/index.html',import.meta.url),'utf8');
  const js=readFileSync(new URL('../apps/employee/web/workspace.js',import.meta.url),'utf8');
  const names=new Set([...html.matchAll(/href="#i-([a-z0-9-]+)"/g), ...js.matchAll(/icon\('([a-z0-9-]+)'\)/g)].map(m=>m[1]));
  assert.ok(names.size >= 25, "exercise real references");
  const sprite=employeeIconSprite();
  for(const name of names) assert.ok(sprite.includes('id="i-'+name+'"'),name);
});
