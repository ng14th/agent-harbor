// Reconnect the transport only. Never queue/replay terminal input after a drop.
export function createLiveSocket(url, { onOpen = () => {}, onMessage = () => {}, onClose = () => {}, onStatus = () => {} } = {}) {
  const page = globalThis.window || globalThis, document = globalThis.document;
  let current, retry, wakeTimer, stopped = false, expired = false, attempts = 0, lastFrame = Date.now();
  const available = () => !document?.hidden && globalThis.navigator?.onLine !== false;
  function drop() {
    if (!current) return;
    const previous = current; current = null;
    previous.onopen = previous.onmessage = previous.onclose = previous.onerror = null;
    try { previous.close(); } catch {}
  }
  function schedule() {
    clearTimeout(retry);
    if (stopped || expired || !available()) return;
    retry = setTimeout(connect, Math.min(10_000, 1000 * 2 ** Math.min(attempts++, 4)));
  }
  function connect() {
    clearTimeout(retry);
    if (stopped || expired || !available()) return;
    drop(); onStatus('connecting'); lastFrame = Date.now();
    let socket;
    try { socket = new WebSocket(url); }
    catch { onStatus('reconnecting'); schedule(); return; }
    current = socket;
    socket.onopen = () => {
      if (stopped || current !== socket) return;
      attempts = 0; lastFrame = Date.now(); onStatus('live'); onOpen();
    };
    socket.onmessage = event => {
      if (stopped || current !== socket) return;
      lastFrame = Date.now();
      let message; try { message = JSON.parse(event.data); } catch { return; }
      if (message?.type !== 'heartbeat') onMessage(event, message);
    };
    socket.onclose = event => {
      if (stopped || current !== socket) return;
      current = null; expired = event?.code === 4001;
      onStatus('reconnecting'); onClose(event); schedule();
    };
    socket.onerror = () => {
      if (stopped || current !== socket) return;
      drop(); onStatus('reconnecting'); schedule();
    };
  }
  function resume() {
    clearTimeout(wakeTimer);
    if (stopped || expired || !available()) return;
    if (current?.readyState === 1 && Date.now() - lastFrame < 45_000) return;
    // visibility/pageshow/focus commonly arrive together when unlocking a phone.
    wakeTimer = setTimeout(() => { if (!stopped && available()) { attempts = 0; connect(); } }, 100);
  }
  const check = setInterval(() => {
    if (stopped || expired || !available() || !current) return;
    const timeout = current.readyState === 0 ? 15_000 : 45_000;
    if (Date.now() - lastFrame > timeout) { drop(); onStatus('reconnecting'); schedule(); }
  }, 5000);
  document?.addEventListener('visibilitychange', resume);
  for (const event of ['online', 'pageshow', 'focus']) page.addEventListener?.(event, resume);
  connect();
  return {
    get readyState() { return current?.readyState ?? 3; },
    send(data) { if (current?.readyState === 1) current.send(data); },
    dispose() {
      stopped = true; clearTimeout(retry); clearTimeout(wakeTimer); clearInterval(check); drop();
      document?.removeEventListener('visibilitychange', resume);
      for (const event of ['online', 'pageshow', 'focus']) page.removeEventListener?.(event, resume);
    },
  };
}
