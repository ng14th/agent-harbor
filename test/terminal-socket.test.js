import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { bindTerminalSocket } from '../server/modules/terminals/terminal-socket.js';

function fixture({ initial = [], bufferedOutput = false } = {}) {
  const ws = new EventEmitter(), writes = [], sizes = [], sent = [], activity = [];
  let data, exit, killed = 0, disposed = 0, allowed = true;
  Object.assign(ws, { readyState: 1, bufferedAmount: 0,
    send: raw => sent.push(JSON.parse(raw)),
    close(code) { this.code = code; this.readyState = 3; this.emit('close'); },
  });
  const term = {
    write: value => writes.push(value), resize: (...size) => sizes.push(size), kill: () => killed++,
    onData(fn) { data = fn; if (bufferedOutput) fn('screen'); return { dispose: () => disposed++ }; },
    onExit(fn) { exit = fn; return { dispose: () => disposed++ }; },
  };
  bindTerminalSocket(ws, term, () => allowed, initial.map(message => JSON.stringify(message)), value => activity.push(value));
  return { ws, writes, sizes, sent, activity, input: message => ws.emit('message', JSON.stringify(message)), output: value => data(value), exit: () => exit(), revoke: () => { allowed = false; }, killed: () => killed, disposed: () => disposed };
}

test('terminal waits for tmux screen before writing first input, then writes exactly once', () => {
  const f = fixture({ initial: [{ type: 'input', data: 'paste' }] });
  f.input({ type: 'input', data: '\r' });
  f.input({ type: 'resize', cols: 80, rows: 24 });
  assert.deepEqual(f.writes, []);
  assert.deepEqual(f.activity, []);
  assert.deepEqual(f.sizes, [[80, 24]]);
  f.output('screen'); f.output('more');
  f.input({ type: 'input', data: 'next' });
  assert.deepEqual(f.writes, ['paste', '\r', 'next']);
  assert.deepEqual(f.activity, f.writes);
  assert.deepEqual(f.sent, [{ type: 'output', data: 'screen' }, { type: 'output', data: 'more' }]);
});

test('terminal supports buffered native output during subscription and pending initial input', () => {
  const f = fixture({ bufferedOutput: true, initial: [{ type: 'input', data: 'first' }] });
  assert.deepEqual(f.writes, ['first']);
  f.exit();
  assert.equal(f.killed(), 1);
  assert.equal(f.disposed(), 2);
});

test('closed or expired terminal discards pending input instead of replaying it', () => {
  for (const expire of [false, true]) {
    const f = fixture();
    f.input({ type: 'input', data: 'pending' });
    if (expire) f.revoke(); else f.ws.close();
    f.output('screen');
    f.input({ type: 'input', data: 'late' });
    assert.deepEqual(f.writes, []);
    assert.deepEqual(f.activity, []);
    assert.equal(f.killed(), 1);
    assert.equal(f.disposed(), 2);
    if (expire) assert.equal(f.ws.code, 4001);
  }
});

test('pending terminal input has a bounded byte queue', () => {
  const f = fixture();
  f.input({ type: 'input', data: 'a'.repeat(32768) });
  f.input({ type: 'input', data: 'é'.repeat(20000) });
  assert.equal(f.ws.code, 4002);
  f.output('screen');
  assert.deepEqual(f.writes, []);
});
