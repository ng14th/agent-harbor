import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createLiveSocket } from '../apps/admin/src/app/live-socket.js';

class Socket {
  static instances = [];
  constructor(url) { this.url = url; this.readyState = 0; this.sent = []; Socket.instances.push(this); }
  open() { this.readyState = 1; this.onopen?.(); }
  message(value) { this.onmessage?.({ data: JSON.stringify(value) }); }
  send(value) { this.sent.push(value); }
  close(code = 1006) { this.readyState = 3; this.onclose?.({ code }); }
}
function fixture(t, callbacks = {}) {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: 0 });
  const saved = new Map(['WebSocket', 'window', 'document', 'navigator'].map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  const window = new EventTarget(), document = new EventTarget(), navigator = { onLine: true };
  document.hidden = false; Socket.instances = [];
  for (const [key, value] of Object.entries({ WebSocket: Socket, window, document, navigator })) Object.defineProperty(globalThis, key, { value, configurable: true });
  const connection = createLiveSocket('wss://fixture/terminal/one', callbacks);
  t.after(() => { connection.dispose(); for (const [key, descriptor] of saved) { if (descriptor) Object.defineProperty(globalThis, key, descriptor); else delete globalThis[key]; } });
  return { connection, window, document, navigator, socket: () => Socket.instances.at(-1) };
}

test('unlock replaces a silently dead OPEN socket once, ignores stale frames and never replays input', t => {
  const frames = [], app = fixture(t, { onMessage: event => frames.push(event.data) });
  const first = app.socket(); first.open(); app.connection.send('only-once');
  const stale = first.onmessage;
  app.document.hidden = true; app.document.dispatchEvent(new Event('visibilitychange'));
  t.mock.timers.tick(120_000); assert.equal(Socket.instances.length, 1);
  app.document.hidden = false; app.document.dispatchEvent(new Event('visibilitychange'));
  app.window.dispatchEvent(new Event('focus')); app.window.dispatchEvent(new Event('pageshow'));
  t.mock.timers.tick(100); assert.equal(Socket.instances.length, 2);
  app.socket().open(); stale({ data: 'stale' }); app.socket().message({ type: 'output', data: 'fresh' });
  assert.deepEqual(first.sent, ['only-once']); assert.deepEqual(app.socket().sent, []);
  assert.deepEqual(frames, [JSON.stringify({ type: 'output', data: 'fresh' })]);
});

test('retry survives more than three failures and resumes immediately when the network comes online', t => {
  const app = fixture(t); app.socket().open();
  for (let n = 0; n < 6; n++) { app.socket().close(); t.mock.timers.tick(10_000); }
  assert.ok(Socket.instances.length >= 7);
  app.navigator.onLine = false; app.socket().close(); const count = Socket.instances.length;
  t.mock.timers.tick(120_000); assert.equal(Socket.instances.length, count);
  app.navigator.onLine = true; app.window.dispatchEvent(new Event('online')); t.mock.timers.tick(100);
  assert.equal(Socket.instances.length, count + 1);
});

test('heartbeat detects half-open and stalled handshakes without confusing idle terminals with dead links', t => {
  const frames = [], app = fixture(t, { onMessage: value => frames.push(value) }); app.socket().open();
  for (let n = 0; n < 4; n++) { t.mock.timers.tick(30_000); app.socket().message({ type: 'heartbeat' }); }
  assert.equal(Socket.instances.length, 1); assert.deepEqual(frames, []);
  for (let n = 0; n < 13; n++) t.mock.timers.tick(5000);
  assert.ok(Socket.instances.length >= 2, 'silent OPEN links must reconnect');
  const pending = app.socket(); for (let n = 0; n < 6; n++) t.mock.timers.tick(5000);
  assert.notEqual(app.socket(), pending, 'CONNECTING cannot hang indefinitely');
});

test('expired authentication and disposed session controllers never reconnect after wake events', t => {
  const app = fixture(t); app.socket().open(); app.socket().close(4001);
  app.window.dispatchEvent(new Event('online')); app.window.dispatchEvent(new Event('pageshow')); t.mock.timers.tick(120_000);
  assert.equal(Socket.instances.length, 1);
  app.connection.dispose(); app.window.dispatchEvent(new Event('focus')); app.document.dispatchEvent(new Event('visibilitychange')); t.mock.timers.tick(120_000);
  assert.equal(Socket.instances.length, 1);
});


test('focusing a healthy terminal keeps the socket and connection status stable', t => {
  const statuses = [], app = fixture(t, { onStatus: status => statuses.push(status) });
  const first = app.socket(); first.open();
  for (let n = 0; n < 3; n++) {
    app.window.dispatchEvent(new Event('focus'));
    app.window.dispatchEvent(new Event('pageshow'));
    app.document.dispatchEvent(new Event('visibilitychange'));
    t.mock.timers.tick(100);
  }
  assert.equal(app.socket(), first); assert.equal(Socket.instances.length, 1);
  assert.deepEqual(statuses, ['connecting', 'live']);
});
