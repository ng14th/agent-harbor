// Start just inside the screen edge so iOS can still own its system Back gesture.
const edgeMin = 12, edgeMax = 68, intent = 12, distance = 64, duration = 720;
const controls = 'input,textarea,select,[contenteditable]:not([contenteditable="false"]),[role="slider"],[data-no-session-swipe]';

export function bindMobileSessionSwipe(target, { canOpen, open }) {
  const controller = new AbortController(), { signal } = controller;
  let gesture = null;
  const touch = list => list[0];
  const delta = (point, start) => ({ x: point.clientX - start.x, y: Math.abs(point.clientY - start.y) });
  const outOfTime = event => event.timeStamp - gesture.at > duration;
  const start = event => {
    gesture = null;
    if (event.touches.length !== 1 || !canOpen() || event.target.closest?.(controls)) return;
    const point = touch(event.touches);
    if (point.clientX < edgeMin || point.clientX > edgeMax) return;
    gesture = { id: point.identifier, x: point.clientX, y: point.clientY, at: event.timeStamp, horizontal: false };
  };
  const move = event => {
    if (!gesture) return;
    const point = touch(event.touches);
    if (event.touches.length !== 1 || point.identifier !== gesture.id || outOfTime(event) || !canOpen()) { gesture = null; return; }
    const { x, y } = delta(point, gesture);
    if (!gesture.horizontal) {
      if (y >= intent && y >= x * 0.8 || x <= -intent) { gesture = null; return; }
      if (x < intent || x < y * 1.4) return;
      gesture.horizontal = true;
    }
    if (event.cancelable) event.preventDefault();
  };
  const end = event => {
    if (!gesture) return;
    const start = gesture, expired = outOfTime(event);
    gesture = null;
    if (expired || event.touches.length || event.changedTouches.length !== 1 || !canOpen()) return;
    const point = touch(event.changedTouches);
    const { x, y } = delta(point, start);
    if (point.identifier !== start.id || x < distance || x < y * 1.5) return;
    if (event.cancelable) event.preventDefault();
    open();
  };
  target.addEventListener('touchstart', start, { capture: true, passive: true, signal });
  target.addEventListener('touchmove', move, { capture: true, passive: false, signal });
  target.addEventListener('touchend', end, { capture: true, passive: false, signal });
  target.addEventListener('touchcancel', () => { gesture = null; }, { capture: true, passive: true, signal });
  return () => controller.abort();
}
