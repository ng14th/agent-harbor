export function bindSessionListResize(workspace, handle, storageKey) {
  const controller = new AbortController();
  const options = { signal: controller.signal };
  const defaultWidth = () => Math.round(Math.max(240, Math.min(340, workspace.clientWidth * .21)));
  let preferredWidth = null, width = 240, drag = null;
  try { const saved = Number(localStorage.getItem(storageKey)); if (Number.isFinite(saved) && saved > 0) preferredWidth = saved; } catch {}
  const update = (next, persist = false) => {
    const max = Math.max(180, Math.min(520, workspace.clientWidth - 280));
    width = Math.round(Math.max(180, Math.min(max, next)));
    workspace.style.setProperty('--session-list-width', width + 'px');
    handle.setAttribute('aria-valuemin', '180');
    handle.setAttribute('aria-valuemax', String(max));
    handle.setAttribute('aria-valuenow', String(width));
    if (persist) {
      preferredWidth = width;
      try { localStorage.setItem(storageKey, String(width)); } catch {}
    }
  };
  const finish = event => {
    if (!drag || event.pointerId !== drag.id) return;
    drag = null; workspace.classList.remove('resizing-sessions');
    update(width, true);
  };
  handle.addEventListener('pointerdown', event => {
    if (event.button !== 0) return;
    event.preventDefault(); handle.focus();
    drag = { id: event.pointerId, x: event.clientX, width };
    handle.setPointerCapture(event.pointerId);
    workspace.classList.add('resizing-sessions');
  }, options);
  handle.addEventListener('pointermove', event => {
    if (drag?.id === event.pointerId) update(drag.width + event.clientX - drag.x);
  }, options);
  for (const name of ['pointerup', 'pointercancel', 'lostpointercapture']) handle.addEventListener(name, finish, options);
  handle.addEventListener('keydown', event => {
    const next = { ArrowLeft: width - 20, ArrowRight: width + 20, Home: 180, End: 520 }[event.key];
    if (next === undefined) return;
    event.preventDefault(); update(next, true);
  }, options);
  handle.addEventListener('dblclick', () => update(defaultWidth(), true), options);
  const observer = new ResizeObserver(() => { if (workspace.clientWidth > 0) update(drag ? width : preferredWidth ?? defaultWidth()); });
  observer.observe(workspace);
  if (workspace.clientWidth > 0) update(drag ? width : preferredWidth ?? defaultWidth());
  return () => { controller.abort(); observer.disconnect(); workspace.classList.remove('resizing-sessions'); };
}
