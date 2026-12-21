const key = 'harborMediaOverlay';
let sequence = 0;

// Same-document history: the phone's Back gesture closes the overlay without
// replacing the workspace, reconnecting xterm, or loading a different Team.
export function bindMediaHistory(onBack, page = globalThis) {
  const history = page.history;
  if (!history?.pushState || !page.addEventListener) return null;
  const existing = history.state?.[key];
  const valid = typeof existing?.id === 'string' && [1, 2].includes(existing.depth);
  const id = valid ? existing.id : Date.now().toString(36) + ':' + ++sequence;
  let depth = valid ? existing.depth : 0, closed = false, previewBack = false;
  const getDepth = state => state?.[key]?.id === id ? state[key].depth : 0;
  const push = value => {
    try { history.pushState({ ...history.state, [key]: { id, depth: value } }, ''); depth = value; }
    catch {}
  };
  if (!depth) push(1);
  const pop = event => {
    const before = depth;
    depth = getDepth(event.state);
    if (previewBack) {
      previewBack = false;
      if (closed) {
        page.removeEventListener('popstate', pop);
        if (depth) history.go(-depth);
        return;
      }
      if (depth === 1) return; // X already closed the inner preview.
    }
    if (depth < before) onBack(depth);
  };
  page.addEventListener('popstate', pop);
  return {
    enterPreview() { if (!closed && depth === 1 && getDepth(history.state) === 1) push(2); },
    exitPreview() {
      if (!closed && !previewBack && getDepth(history.state) === 2) {
        previewBack = true;
        history.back();
      }
    },
    dispose() {
      if (closed) return;
      closed = true;
      if (previewBack) return;
      page.removeEventListener('popstate', pop);
      const steps = getDepth(history.state);
      if (steps) history.go(-steps);
    },
  };
}
