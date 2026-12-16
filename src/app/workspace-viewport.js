export function trackWorkspaceViewport(window) {
  const viewport = window.visualViewport;
  function update() {
    // Keep pinch zoom independent of keyboard-driven layout changes.
    if (viewport && viewport.scale !== 1) return;
    const root = window.document.documentElement, height = viewport?.height || window.innerHeight;
    const style = root.style;
    style.setProperty('--workspace-height', `${height}px`);
    style.setProperty('--workspace-top', `${viewport?.offsetTop || 0}px`);
    root.toggleAttribute('data-compact-workspace', height <= 560);
  }
  viewport?.addEventListener('resize', update);
  viewport?.addEventListener('scroll', update);
  window.addEventListener('resize', update);
  update();
}
