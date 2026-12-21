export function bindTerminalSocket(ws, term, authorized, initial = [], onInput = () => {}, { readyOnAttach = false, inputAllowed = () => true } = {}) {
  let ready = readyOnAttach, closed = false, pendingBytes = 0, dataSubscription, exitSubscription;
  const pending = [];
  const send = message => { if (ws.readyState === 1) ws.send(JSON.stringify(message)); };
  const receive = raw => {
    if (closed || ws.readyState !== 1) return;
    if (!authorized()) { ws.close(4001, 'Session expired'); return; }
    try {
      const message = JSON.parse(raw.toString());
      if (!inputAllowed()) return;
      if (message.type === 'resize' && Number.isInteger(message.cols) && Number.isInteger(message.rows) && message.cols >= 10 && message.cols <= 500 && message.rows >= 3 && message.rows <= 200) term.resize(message.cols, message.rows);
      if (message.type !== 'input' || typeof message.data !== 'string' || message.data.length > 32_768) return;
      if (ready) { term.write(message.data); onInput(message.data); }
      else {
        pendingBytes += Buffer.byteLength(message.data);
        if (pendingBytes > 64 * 1024) ws.close(4002, 'Terminal pending');
        else pending.push(message.data);
      }
    } catch { ws.close(1008, 'Invalid message'); }
  };
  ws.on('message', receive);
  ws.on('error', () => ws.close());
  ws.on('close', () => {
    closed = true; pending.length = 0; pendingBytes = 0;
    dataSubscription?.dispose(); exitSubscription?.dispose();
    try { term.kill(); } catch {}
  });
  dataSubscription = term.onData(data => {
    if (closed || ws.readyState !== 1) return;
    if (readyOnAttach && !authorized()) { ws.close(4001, 'Session expired'); return; }
    if (ws.bufferedAmount > 2 * 1024 * 1024) { ws.close(4002, 'Slow connection; reconnect'); return; }
    send({ type: 'output', data });
    // tmux switches its client PTY to raw mode before its first screen output.
    if (!ready) {
      ready = true;
      if (!authorized()) { ws.close(4001, 'Session expired'); return; }
      const queued = pending.splice(0); pendingBytes = 0;
      try { for (const value of queued) if (inputAllowed()) { term.write(value); onInput(value); } }
      catch { ws.close(1011, 'Terminal unavailable'); }
    }
  });
  exitSubscription = term.onExit(() => { if (!closed) { send({ type: 'exit' }); ws.close(); } });
  for (const raw of initial) receive(raw);
  if (closed) { dataSubscription.dispose(); exitSubscription.dispose(); }
}
