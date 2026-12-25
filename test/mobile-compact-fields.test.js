import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compactMobileDialogFields } from '../apps/admin/src/components/mobile-compact-fields.js';

test('mobile field wrappers preserve input nodes and values, skip passwords/read-only, and unwrap on desktop resize', () => {
  let resize;
  const query = { matches: true, addEventListener(type, handler) { assert.equal(type, 'change'); resize = handler; } };
  const fields = [
    { type: 'text', value:'Session', readOnly:false },
    { type: 'password', value:'fixture', readOnly:false },
    { type: 'text', value:'/fixture', readOnly:true },
  ];
  let wrappers = [];
  for (const field of fields) {
    field.closest = () => wrappers.find(wrapper => wrapper.childNodes.includes(field));
    field.before = wrapper => wrappers.push(wrapper);
  }
  const form = {
    ownerDocument: { createElement() {
      const wrapper = { className:'', childNodes:[], append(node) { this.childNodes.push(node); }, replaceWith(...nodes) { assert.deepEqual(nodes,this.childNodes); wrappers=wrappers.filter(item=>item!==this); } };
      return wrapper;
    } },
    querySelectorAll(selector) { return selector === '.mobile-compact-field' ? wrappers.slice() : fields; },
  };
  const previousWindow = globalThis.window, previousDocument = globalThis.document;
  globalThis.window = { matchMedia: () => query };
  globalThis.document = { querySelector: () => form };
  try {
    compactMobileDialogFields(form);
    compactMobileDialogFields(form);
    assert.equal(wrappers.length,1);
    assert.equal(wrappers[0].childNodes[0],fields[0]);
    assert.equal(wrappers[0].childNodes[0].value,'Session');
    query.matches=false; resize();
    assert.equal(wrappers.length,0);
    query.matches=true;resize();
    assert.equal(wrappers.length,1);
    assert.equal(wrappers[0].childNodes[0],fields[0]);
  } finally {
    globalThis.window=previousWindow;globalThis.document=previousDocument;
  }
});
