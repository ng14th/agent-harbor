// Canvas cells cannot open the device's text-selection menu. Mirror the visible
// buffer as transparent DOM text so browser selection survives TUI redraws.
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
    if (layer.firstChild?.nodeType === 3) layer.replaceChildren();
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
    if (!touching) return;
    touching = false; event.stopPropagation();
    window.cancelAnimationFrame(frame); frame = window.requestAnimationFrame(render);
  };
  const mouseDown = event => { if (event.button === 0) start(event); else event.stopPropagation(); };
  const mouseMove = event => { if (touching) event.stopPropagation(); };
  const mouseUp = event => { event.stopPropagation(); end(event); };
  const keepNative = event => event.stopPropagation();
  const click = event => {
    event.stopPropagation();
    if (hasSelection()) return;
    if (screen.classList.contains('xterm-cursor-pointer')) {
      for (const type of ['mousedown', 'mouseup']) screen.dispatchEvent(new window.MouseEvent(type, { clientX: event.clientX, clientY: event.clientY, button: 0 }));
    } else if (terminal.textarea.readOnly === false) terminal.focus();
  };
  const listeners = { touchstart: start, touchend: end, touchcancel: end, touchmove: keepNative, contextmenu: keepNative, mousedown: mouseDown, mousemove: mouseMove, mouseup: mouseUp, click };
  for (const [type, listener] of Object.entries(listeners)) layer.addEventListener(type, listener);
  document.addEventListener('selectionchange', render);
  document.addEventListener('mouseup', end);
  const subscriptions = [terminal.onRender(render), terminal.onScroll(render), terminal.onResize(render)];
  render();
  return { selectAll(text) {
    touching = false; layer.textContent = text;
    const range = document.createRange(), selection = document.getSelection();
    range.selectNodeContents(layer); selection.removeAllRanges(); selection.addRange(range); render();
  }, dispose() {
    for (const subscription of subscriptions) subscription.dispose();
    for (const [type, listener] of Object.entries(listeners)) layer.removeEventListener(type, listener);
    document.removeEventListener('selectionchange', render);
    document.removeEventListener('mouseup', end);
    window.cancelAnimationFrame(frame); layer.remove();
  } };
}
