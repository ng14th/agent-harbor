import { bindTerminalNativeSelection } from './terminal-native-selection.js';

// Selection stays in the browser; only wheel scrolling is forwarded to tmux.
export function bindTerminalTouch(terminal, { openDocumentAt } = {}) {
  const element = terminal.element;
  const document = element.ownerDocument;
  const screen = element.querySelector('.xterm-screen');
  const nativeSelection = document.defaultView ? bindTerminalNativeSelection(terminal) : null;
  const nativeTarget = event => Boolean(event.target?.closest?.('.terminal-native-text'));
  const hasNativeSelection = () => {
    const selection = document.getSelection?.();
    return selection && !selection.isCollapsed && screen.contains(selection.anchorNode);
  };
  let gesture, mouseAnchor, holdTimer, ignoreClickUntil = 0;
  function cellAt(x, y) {
    const rect = element.querySelector('.xterm-screen').getBoundingClientRect();
    const buffer = terminal.buffer.active;
    const row = Math.min(buffer.length - 1, buffer.viewportY + Math.max(0, Math.min(terminal.rows - 1, Math.floor((y - rect.top) * terminal.rows / rect.height))));
    let column = Math.max(0, Math.min(terminal.cols - 1, Math.floor((x - rect.left) * terminal.cols / rect.width)));
    const line = buffer.getLine(row);
    // Wide glyphs occupy two cells. Include the whole glyph at either endpoint.
    if (line?.getCell(column)?.getWidth() === 0 && column > 0) column--;
    return { index: row * terminal.cols + column, width: line?.getCell(column)?.getWidth() || 1 };
  }
  function selectTo(x, y, anchor = gesture.anchor) {
    const cell = cellAt(x, y);
    const start = Math.min(cell.index, anchor.index);
    const end = Math.max(cell.index + cell.width, anchor.index + anchor.width);
    terminal.select(start % terminal.cols, Math.floor(start / terminal.cols), end - start);
  }
  function select() {
    clearTimeout(holdTimer);
    if (!gesture || gesture.scrolling) return;
    gesture.selecting = true;
    gesture.anchor = cellAt(gesture.x, gesture.y);
    selectTo(gesture.x, gesture.y);
  }
  const start = event => {
    clearTimeout(holdTimer);
    const touch = event.touches[0];
    gesture = event.touches.length === 1 ? { id: touch.identifier, x: touch.clientX, y: touch.clientY, scrolling: false, native: nativeTarget(event) } : null;
    // Touch has no hover. Ask xterm to identify native links before caption
    // fallback runs; a non-bubbling move never reaches TUI mouse reporting.
    if (gesture && typeof MouseEvent !== 'undefined') screen.dispatchEvent(new MouseEvent('mousemove', { clientX: touch.clientX, clientY: touch.clientY }));
    if (gesture && !gesture.native) holdTimer = setTimeout(select, 450);
  };
  const move = event => {
    if (!gesture || event.touches.length !== 1) { clearTimeout(holdTimer); gesture = null; return; }
    const touch = event.touches[0];
    if (touch.identifier !== gesture.id) return;
    if (gesture.native && (gesture.selecting || hasNativeSelection())) return;
    if (gesture.selecting) {
      event.preventDefault(); event.stopPropagation();
      selectTo(touch.clientX, touch.clientY);
      return;
    }
    const delta = gesture.y - touch.clientY;
    if (!gesture.scrolling && Math.max(Math.abs(delta), Math.abs(touch.clientX - gesture.x)) < 8) return;
    clearTimeout(holdTimer);
    if (!gesture.scrolling && Math.abs(touch.clientX - gesture.x) > Math.abs(delta)) { gesture = null; return; }
    gesture.scrolling = true;
    event.preventDefault(); if (!gesture.native) event.stopPropagation();
    // Accumulate small movements to avoid dropping fractional rows.
    const lineHeight = element.querySelector('.xterm-screen').getBoundingClientRect().height / terminal.rows;
    const lines = Math.trunc(delta / lineHeight);
    if (!lines) return;
    if (terminal.modes.mouseTrackingMode !== 'none' || terminal.buffer.active.type === 'alternate') {
      element.dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, clientX: touch.clientX, clientY: touch.clientY, deltaY: lines, deltaMode: 1 }));
    } else terminal.scrollLines(lines);
    gesture.y -= lines * lineHeight;
  };
  const end = event => {
    clearTimeout(holdTimer);
    if (gesture?.native && (gesture.selecting || hasNativeSelection())) {
      ignoreClickUntil = Date.now() + 500;
      gesture = null; return;
    }
    if (gesture && !gesture.selecting && !gesture.scrolling && event.type !== 'touchcancel' && !screen.classList.contains('xterm-cursor-pointer') && openDocumentAt?.({ clientX: gesture.x, clientY: gesture.y })) {
      event.preventDefault(); if (!gesture.native) event.stopPropagation();
      ignoreClickUntil = Date.now() + 500;
    }
    if (gesture?.selecting || gesture?.scrolling) {
      event.preventDefault(); if (!gesture.native) event.stopPropagation();
      ignoreClickUntil = Date.now() + 500;
    }
    if (gesture?.selecting && event.type !== 'touchcancel') terminal.focus();
    gesture = null;
  };
  const contextMenu = event => {
    if (nativeTarget(event)) { if (gesture) gesture.selecting = true; return; }
    if (!gesture) return;
    event.preventDefault(); event.stopPropagation();
    if (!gesture.selecting) select();
  };
  const click = event => {
    if (nativeTarget(event) && hasNativeSelection()) return;
    if (Date.now() < ignoreClickUntil) { event.preventDefault(); event.stopImmediatePropagation(); }
    else if (!event.shiftKey && !terminal.hasSelection?.() && !screen.classList.contains('xterm-cursor-pointer') && openDocumentAt?.(event)) { event.preventDefault(); event.stopImmediatePropagation(); }
  };
  const mouseDown = event => {
    if (nativeTarget(event)) return;
    if (event.button !== 0) return;
    if (gesture || Date.now() < ignoreClickUntil) { event.preventDefault(); event.stopImmediatePropagation(); return; }
    if (terminal.modes.mouseTrackingMode === 'none' || linkMouse(event)) return;
    event.preventDefault(); event.stopImmediatePropagation();
    mouseAnchor = { ...cellAt(event.clientX, event.clientY), x: event.clientX, y: event.clientY, shift: event.shiftKey, dragged: false };
    terminal.clearSelection(); terminal.focus();
  };
  function linkMouse(event) {
    return event.button === 0 && !event.shiftKey && screen.classList.contains('xterm-cursor-pointer');
  }
  const keepLinkLocal = event => {
    if (nativeTarget(event)) return;
    if (!linkMouse(event)) return;
    // Linkifier listens on the screen too: let it activate the link, then stop
    // the button event before the terminal's mouse-reporting handler sees it.
    event.preventDefault(); event.stopPropagation();
  };
  const mouseMove = event => {
    if (!mouseAnchor) return;
    if (!(event.buttons & 1)) { mouseAnchor = null; return; }
    event.preventDefault(); event.stopImmediatePropagation();
    if (!mouseAnchor.dragged && Math.max(Math.abs(event.clientX - mouseAnchor.x), Math.abs(event.clientY - mouseAnchor.y)) < 8) return;
    mouseAnchor.dragged = true;
    selectTo(event.clientX, event.clientY, mouseAnchor);
    ignoreClickUntil = Date.now() + 500;
  };
  const mouseUp = event => {
    if (!mouseAnchor) return;
    event.preventDefault(); event.stopImmediatePropagation();
    if (!mouseAnchor.dragged && !mouseAnchor.shift && openDocumentAt?.(event)) ignoreClickUntil = Date.now() + 500;
    mouseAnchor = null; terminal.focus();
  };
  element.addEventListener('touchstart', start, { passive: true, capture: true });
  element.addEventListener('touchmove', move, { passive: false, capture: true });
  element.addEventListener('touchend', end, { passive: false, capture: true });
  element.addEventListener('touchcancel', end, { passive: false, capture: true });
  element.addEventListener('contextmenu', contextMenu, true);
  element.addEventListener('click', click, true);
  element.addEventListener('mousedown', mouseDown, true);
  screen.addEventListener('mousedown', keepLinkLocal);
  screen.addEventListener('mouseup', keepLinkLocal);
  document.addEventListener('mousemove', mouseMove, true);
  document.addEventListener('mouseup', mouseUp, true);
  return { selectAll() {
    terminal.selectAll();
    if (nativeSelection) { const text = terminal.getSelection(); terminal.clearSelection(); nativeSelection.selectAll(text); }
  }, dispose() {
    nativeSelection?.dispose();
    clearTimeout(holdTimer); gesture = null;
    element.removeEventListener('touchstart', start, true);
    element.removeEventListener('touchmove', move, true);
    element.removeEventListener('touchend', end, true);
    element.removeEventListener('touchcancel', end, true);
    element.removeEventListener('contextmenu', contextMenu, true);
    element.removeEventListener('click', click, true);
    element.removeEventListener('mousedown', mouseDown, true);
    screen.removeEventListener('mousedown', keepLinkLocal);
    screen.removeEventListener('mouseup', keepLinkLocal);
    document.removeEventListener('mousemove', mouseMove, true);
    document.removeEventListener('mouseup', mouseUp, true);
  } };
}
