// Canvas cells cannot open the device's text-selection menu. Mirror the visible
// buffer as transparent DOM text so the browser owns touch selection and Copy.
export function bindTerminalNativeSelection(terminal) {
  const document = terminal.element.ownerDocument, window = document.defaultView;
  const screen = terminal.element.querySelector('.xterm-screen');
  const layer = document.createElement('div');
  layer.className = 'terminal-native-text';
  layer.setAttribute('aria-hidden', 'true');
  screen.append(layer);
  let touching = false, frame;
  const hasSelection = () => {
    const selection = document.getSelection();
    return selection && !selection.isCollapsed && (layer.contains(selection.anchorNode) || layer.contains(selection.focusNode));
  };
  function render() {
    const selecting = Boolean(hasSelection());
    layer.classList.toggle('is-selecting', selecting);
    if (touching || selecting) return;
    const { fontFamily, fontSize, fontWeight } = terminal.options;
    const height = screen.getBoundingClientRect().height / terminal.rows;
    layer.style.fontFamily = fontFamily;
    layer.style.fontSize = `${fontSize}px`;
    layer.style.fontWeight = fontWeight;
    layer.style.lineHeight = `${height}px`;
    layer.style.setProperty('--native-background', terminal.options.theme.background || '#000');
    layer.style.setProperty('--native-foreground', terminal.options.theme.foreground || '#fff');
    const buffer = terminal.buffer.active;
    for (let row = 0; row < terminal.rows; row++) {
      let line = layer.children[row];
      if (!line) { line = document.createElement('div'); layer.append(line); }
      const text = buffer.getLine(buffer.viewportY + row)?.translateToString(true) || '\u00a0';
      if (line.textContent !== text) line.textContent = text;
      line.style.height = `${height}px`;
    }
    while (layer.children.length > terminal.rows) layer.lastChild.remove();
  }
  const start = event => { touching = true; terminal.clearSelection(); event.stopPropagation(); };
  const end = event => {
    touching = false; event.stopPropagation();
    window.cancelAnimationFrame(frame); frame = window.requestAnimationFrame(render);
  };
  const keepNative = event => event.stopPropagation();
  const click = event => {
    event.stopPropagation();
    if (hasSelection()) return;
    if (screen.classList.contains('xterm-cursor-pointer')) {
      for (const type of ['mousedown', 'mouseup']) screen.dispatchEvent(new window.MouseEvent(type, { clientX: event.clientX, clientY: event.clientY, button: 0 }));
    } else if (terminal.textarea.readOnly === false) terminal.focus();
  };
  const listeners = { touchstart: start, touchend: end, touchcancel: end, touchmove: keepNative, contextmenu: keepNative, mousedown: keepNative, mouseup: keepNative, click };
  for (const [type, listener] of Object.entries(listeners)) layer.addEventListener(type, listener);
  document.addEventListener('selectionchange', render);
  const subscriptions = [terminal.onRender(render), terminal.onScroll(render), terminal.onResize(render)];
  render();
  return { dispose() {
    for (const subscription of subscriptions) subscription.dispose();
    for (const [type, listener] of Object.entries(listeners)) layer.removeEventListener(type, listener);
    document.removeEventListener('selectionchange', render);
    window.cancelAnimationFrame(frame); layer.remove();
  } };
}
