export function trackWorkspaceViewport(window) {
  const viewport = window.visualViewport;
  function update() {
    // Keep pinch zoom independent of keyboard-driven layout changes.
    if (viewport && viewport.scale !== 1) return;
    const style = window.document.documentElement.style;
    style.setProperty('--workspace-height', `${viewport?.height || window.innerHeight}px`);
    style.setProperty('--workspace-top', `${viewport?.offsetTop || 0}px`);
  }
  viewport?.addEventListener('resize', update);
  viewport?.addEventListener('scroll', update);
  window.addEventListener('resize', update);
  update();
}
