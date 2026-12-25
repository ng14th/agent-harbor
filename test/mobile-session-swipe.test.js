import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bindMobileSessionSwipe } from '../apps/admin/src/components/mobile-session-swipe.js';

function fixture() {
  const target = new EventTarget();
  let opens = 0, enabled = true;
  const stop = bindMobileSessionSwipe(target, { canOpen: () => enabled, open: () => opens++ });
  function send(type, points = [], options = {}) {
    const point = ([clientX, clientY], identifier) => ({ clientX, clientY, identifier });
    const event = new Event(type, { cancelable: options.cancelable ?? true });
    Object.defineProperties(event, {
      touches: { value: type === 'touchend' ? [] : points.map(point) },
      changedTouches: { value: points.map(point) },
      timeStamp: { value: options.at ?? 0 },
    });
    target.dispatchEvent(event);
    return event;
  }
  return { send, stop, count: () => opens, disable: () => { enabled = false; } };
}
test('edge swipe opens once and reserves only the horizontal movement', () => {
  const f = fixture();
  assert.equal(f.send('touchstart', [[24,200]]).defaultPrevented, false);
  assert.equal(f.send('touchmove', [[31,201]]).defaultPrevented, false);
  assert.equal(f.send('touchmove', [[45,202]]).defaultPrevented, true);
  assert.equal(f.send('touchend', [[105,208]], { at:300 }).defaultPrevented, true);
  assert.equal(f.count(),1);
  f.send('touchend', [[106,208]]);
  assert.equal(f.count(),1);
});
test('vertical, interior, short, multi-touch, timed out and cancelled gestures do not open', () => {
  for (const { start, movement, end, options } of [
    {start:[24,200],movement:[[29,235]],end:[110,244]},
    {start:[110,200],movement:[[160,201]],end:[240,202]},
    {start:[3,200],movement:[[43,201]],end:[120,202]},
    {start:[24,200],movement:[[58,201]],end:[74,206]},
    {start:[24,200],movement:[[58,201],[72,221]],end:[120,206]},
    {start:[24,200],movement:[[58,201]],end:[120,206], options:{ at:800 }},
  ]) {
    const f = fixture();
    f.send('touchstart',[start]);
    f.send('touchmove',movement,options);
    f.send('touchend',[end],options);
    assert.equal(f.count(),0);
  }
});
test('cancel, disable or dispose clears an in-flight swipe', () => {
  for (const cancel of [f=>f.send('touchcancel'),f=>f.disable(),f=>f.stop()]) {
    const f = fixture();
    f.send('touchstart',[[25,150]]);
    f.send('touchmove',[[59,150]]);
    cancel(f);
    f.send('touchend',[[120,150]]);
    assert.equal(f.count(),0);
  }
});

test('works further inside the edge and with non-cancelable horizontal moves', () => {
  const f = fixture();
  f.send('touchstart', [[62,200]]);
  assert.equal(f.send('touchmove', [[89,201]], { cancelable:false }).defaultPrevented, false);
  f.send('touchend', [[144,204]]);
  assert.equal(f.count(),1);
});
