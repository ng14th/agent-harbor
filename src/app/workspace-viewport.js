function revealDialogField(window, top, height) {
  const field = window.document.activeElement;
  const dialog = field?.closest?.('dialog[open]');
  if (!dialog || !field.matches('input, textarea, select, [contenteditable="true"]')) return;
  const bottom = top + height;
  for (let panel = field.parentElement; panel; panel = panel.parentElement) {
    if (panel.scrollHeight > panel.clientHeight && /auto|scroll/.test(window.getComputedStyle(panel).overflowY)) {
      const bounds = panel.getBoundingClientRect(), input = field.getBoundingClientRect();
      const visibleTop = Math.max(bounds.top, top) + 8, visibleBottom = Math.min(bounds.bottom, bottom) - 8;
      if (visibleBottom > visibleTop) {
        if (input.top < visibleTop || input.height > visibleBottom - visibleTop) panel.scrollTop += input.top - visibleTop;
        else if (input.bottom > visibleBottom) panel.scrollTop += input.bottom - visibleBottom;
      }
    }
    if (panel === dialog) break;
  }
}

export function trackWorkspaceViewport(window) {
  const viewport = window.visualViewport;
  let pending = false;
  function update() {
    // Keep pinch zoom independent of keyboard-driven layout changes.
    if (viewport && viewport.scale !== 1) return;
    const root = window.document.documentElement, height = viewport?.height || window.innerHeight;
    const top = viewport?.offsetTop || 0, style = root.style;
    const keyboard = Math.max(root.clientHeight || 0, window.innerHeight) - height > 96;
    style.setProperty('--workspace-height', `${height}px`);
    style.setProperty('--workspace-top', `${top}px`);
    root.toggleAttribute('data-compact-workspace', height <= 560);
    root.toggleAttribute('data-keyboard-workspace', keyboard);
    if (keyboard && !pending && window.requestAnimationFrame) {
      pending = true;
      window.requestAnimationFrame(() => {
        pending = false;
        const visibleHeight = viewport?.height || window.innerHeight;
        if (viewport?.scale === 1 && Math.max(root.clientHeight || 0, window.innerHeight) - visibleHeight > 96) {
          revealDialogField(window, viewport.offsetTop || 0, visibleHeight);
        }
      });
    }
  }
  viewport?.addEventListener('resize', update);
  viewport?.addEventListener('scroll', update);
  window.addEventListener('resize', update);
  window.document.addEventListener?.('focusin', update);
  update();
}
