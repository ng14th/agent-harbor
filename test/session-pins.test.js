import assert from 'node:assert/strict';
import test from 'node:test';
import { rowActionLabel } from '../apps/admin/src/components/session-row-actions.js';
import { setLanguage, ui } from '../apps/admin/src/app/i18n.js';
import { createSessionPins } from '../apps/admin/src/components/session-pins.js';

test('compact action labels are bilingual and do not change confirmation copy', () => {
  const pairs = [['Ghim', 'Pin'], ['Bỏ ghim', 'Unpin'], ['Thông tin', 'Details'], ['Tạm dừng', 'Pause'], ['Tiếp tục', 'Resume'], ['Lưu trữ', 'Archive'], ['Bỏ lưu trữ', 'Restore'], ['Xóa', 'Delete'], ['Ghim thư mục', 'Pin folder']];
  try {
    setLanguage('vi');
    for (const [vi] of pairs) assert.equal(rowActionLabel(vi), vi);
    setLanguage('en');
    for (const [vi, en] of pairs) assert.equal(rowActionLabel(vi), en);
    assert.equal(ui('Xóa phiên'), 'Delete session');
  } finally { setLanguage('en'); }
});

function storage() {
  const data = new Map();
  return {
    getItem: key => data.get(key),
    setItem: (key, value) => data.set(key, value),
    removeItem: key => data.delete(key),
  };
}

test('pins are sticky per host and workspace, and session and folder keys are independent', () => {
  const store = storage(), pins = createSessionPins('host-a', 'terminal', store);
  pins.toggle('folder', '/repo');
  pins.toggle('session', 'run');
  const reloaded = createSessionPins('host-a', 'terminal', store);
  assert.equal(reloaded.has('folder', '/repo'), true);
  assert.equal(reloaded.has('session', 'run'), true);
  assert.equal(reloaded.has('session', '/repo'), false);
  assert.equal(createSessionPins('host-b', 'terminal', store).has('folder', '/repo'), false);
  assert.equal(createSessionPins('host-a', 'team', store).has('folder', '/repo'), false);
});

test('sorting keeps each block in its original order and unpin returns to natural order', () => {
  const pins = createSessionPins('host-a', 'team', storage());
  const rows = ['a', 'b', 'c', 'd', 'e'];
  pins.toggle('session', 'd');
  pins.toggle('session', 'b');
  assert.deepEqual(pins.order(rows, 'session', id => id), ['b', 'd', 'a', 'c', 'e']);
  assert.deepEqual(rows, ['a', 'b', 'c', 'd', 'e']);
  pins.toggle('session', 'd');
  assert.deepEqual(pins.order(rows, 'session', id => id), ['b', 'a', 'c', 'd', 'e']);
});

test('pin and unpin actions redraw without changing other rows', () => {
  const pins = createSessionPins('host-a', 'team', storage());
  let update = 0;
  const redraw = () => update++;
  assert.equal(pins.action('folder', '/repo', redraw).id, 'pin');
  pins.action('folder', '/repo', redraw).run();
  assert.match(pins.marker('folder', '/repo'), /session-pin-mark/);
  assert.equal(pins.action('folder', '/repo', redraw).id, 'unpin');
  pins.action('folder', '/repo', redraw).run();
  assert.equal(update, 2);
  assert.equal(pins.marker('folder', '/repo'), '');
});
