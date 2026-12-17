import { test } from 'node:test';
import assert from 'node:assert/strict';
import { flowState, renderTeamFlow } from '../src/features/teams/team-flow.js';
import { watchTeamRun } from '../src/features/teams/team-live.js';
import { setTimeout as delay } from 'node:timers/promises';
import { setLanguage } from '../src/app/i18n.js';

setLanguage('vi');

const esc = value => String(value).replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
const run = {
  sessionId: 'tm-fixture', name: 'Fixture team', leaderId: 'leader', status: 'running', activity: { agentId: 'worker' },
  members: [{ id: 'leader', name: 'Codex Leader', provider: 'codex' }, { id: 'worker', name: 'Codex Worker', provider: 'codex' }],
  agentSessions: [{ id: 'leader', sessionId: 'thread-a', pid: 101, command: 'codex app-server --stdio', transport: 'JSON-RPC stdio', status: 'ready' }, { id: 'worker', sessionId: 'thread-b', pid: 102, command: 'codex app-server --stdio', transport: 'JSON-RPC stdio', status: 'running' }],
  messages: [{ kind: 'task', agentId: 'user', text: 'Build feature' }, { kind: 'assignment', agentId: 'leader', target: 'worker', text: 'Implement API' }],
};

test('flow routes actual assignment and reply through the runner and stops highlighting on idle', () => {
  assert.deepEqual(flowState(run).traffic, { from: 'leader', to: 'worker', kind: 'assignment' });
  const reply = { kind: 'reply', agentId: 'worker', target: 'leader', text: 'Done' };
  const review = { ...run, activity: { agentId: 'leader' }, messages: [...run.messages, reply] };
  assert.deepEqual(flowState(review).traffic, { from: 'worker', to: 'leader', kind: 'reply' });
  assert.equal(flowState({ ...review, status: 'idle' }).activeId, null);
  assert.equal(flowState({ ...review, status: 'idle' }).traffic, null);
  const nextTask = { ...review, messages: [...review.messages, { kind: 'task', agentId: 'user', text: 'Next task' }] };
  assert.deepEqual(flowState(nextTask).traffic, { from: 'user', to: 'leader', kind: 'task' });
  assert.equal(flowState({ ...run, activity: null, agentSessions: [] }).activeId, undefined);
});

test('flow displays observed commands, native IDs and exact selected exchange with escaped text', () => {
  const data = { ...run, messages: [...run.messages, { kind: 'reply', agentId: 'worker', target: 'leader', text: '<script>unsafe</script> & result' }] };
  const html = renderTeamFlow(data, [data], { node: 'agent:worker', message: 2 }, esc);
  for (const value of ['codex app-server --stdio', 'PID 102', 'thread-b', 'Codex Worker → Codex Leader', '&lt;script&gt;unsafe&lt;/script&gt; &amp; result']) assert.ok(html.includes(value));
  assert.ok(!html.includes('<script>'));
  const legacy = renderTeamFlow({ ...run, agentSessions: [] }, [run], { node: 'agent:worker' }, esc);
  assert.ok(legacy.includes('Chưa ghi nhận lệnh khởi chạy')); assert.ok(!legacy.includes('PID 102'));
  const preview = renderTeamFlow({ preview: true, members: run.members, messages: [] }, [], {}, esc);
  assert.ok(preview.includes('Chưa phân vai')); assert.ok(preview.includes('disabled'));
});

test('hibernated team flow keeps native thread IDs without claiming live processes', () => {
  const asleep = { ...run, status: 'hibernated', runnerPid: 103 };
  const html = renderTeamFlow(asleep, [asleep], { node: 'agent:worker' }, esc);
  assert.match(html, /Tạm dừng/); assert.match(html, /thread-b/);
  assert.doesNotMatch(html, /PID 10[123]/); assert.doesNotMatch(html, /class="flow-node working/);
});

class FakeSocket {
  static instances = [];
  constructor(url) { this.url = url; this.readyState = 0; FakeSocket.instances.push(this); }
  open() { this.readyState = 1; this.onopen?.(); }
  changed() { this.onmessage?.({ data: JSON.stringify({ type: 'team-changed' }) }); }
  close() { this.readyState = 3; this.onclose?.(); }
}

test('live watcher refreshes from WebSocket events, coalesces overlapping reads and ignores disposed results', async () => {
  const savedSocket = globalThis.WebSocket, savedLocation = globalThis.location;
  globalThis.WebSocket = FakeSocket; globalThis.location = { href: 'https://terminal.example:8443/' }; FakeSocket.instances = [];
  let stop;
  try {
    const pending = [], received = [], states = [];
    stop = watchTeamRun('tm-fixture', path => { assert.equal(path, '/team-runs/tm-fixture'); return new Promise(resolve => pending.push(resolve)); }, value => received.push(value), value => states.push(value));
    const socket = FakeSocket.instances[0]; assert.equal(socket.url.protocol, 'wss:'); socket.open();
    assert.equal(pending.length, 1); socket.changed(); socket.changed();
    assert.equal(pending.length, 1);
    pending[0]({ revision: 1 }); await delay(0);
    assert.equal(pending.length, 2); assert.equal(received.length, 1);
    stop(); pending[1]({ revision: 2 }); await delay(0);
    assert.equal(received.length, 1); assert.equal(socket.readyState, 3); assert.ok(states.includes('live'));
  } finally { stop?.(); globalThis.WebSocket = savedSocket; if (savedLocation === undefined) delete globalThis.location; else globalThis.location = savedLocation; }
});

test('live watcher reports stale data on failure and resumes with a new connection', async () => {
  const savedSocket = globalThis.WebSocket, savedLocation = globalThis.location;
  globalThis.WebSocket = FakeSocket; globalThis.location = { href: 'http://localhost:4310/' }; FakeSocket.instances = [];
  let stop;
  try {
    let fails = true; const states = [], received = [];
    stop = watchTeamRun('tm-fixture', async () => { if (fails) throw new Error('Network down'); return { revision: 2 }; }, value => received.push(value), value => states.push(value));
    const first = FakeSocket.instances[0]; assert.equal(first.url.protocol, 'ws:'); first.open(); await delay(0);
    assert.ok(states.includes('stale')); first.close();
    assert.equal(states.at(-1), 'reconnecting'); fails = false;
    await delay(2100); assert.equal(FakeSocket.instances.length, 2);
    FakeSocket.instances[1].open(); await delay(0);
    assert.ok(received.length); assert.equal(states.at(-1), 'live');
  } finally { stop?.(); globalThis.WebSocket = savedSocket; if (savedLocation === undefined) delete globalThis.location; else globalThis.location = savedLocation; }
});

test('waking a team abandons a suspended fetch and reconciles fresh state without replaying the old response', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const saved = new Map(['WebSocket', 'location', 'window', 'document'].map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  const window = new EventTarget(), document = new EventTarget(); document.hidden = false;
  for (const [key, value] of Object.entries({ WebSocket: FakeSocket, location: { href: 'https://terminal.example/' }, window, document })) Object.defineProperty(globalThis, key, { value, configurable: true });
  FakeSocket.instances = []; let stop;
  try {
    const pending = [], received = [];
    stop = watchTeamRun('tm-resume', (_path, options) => new Promise(resolve => pending.push({ resolve, signal: options.signal })), run => received.push(run.revision), () => {});
    FakeSocket.instances[0].open(); assert.equal(pending.length, 1);
    document.hidden = true; document.dispatchEvent(new Event('visibilitychange'));
    document.hidden = false; document.dispatchEvent(new Event('visibilitychange')); window.dispatchEvent(new Event('pageshow'));
    t.mock.timers.tick(100); FakeSocket.instances[1].open();
    assert.equal(pending.length, 2); assert.equal(pending[0].signal.aborted, true);
    pending[1].resolve({ revision: 2 }); await delay(0);
    pending[0].resolve({ revision: 1 }); await delay(0);
    assert.deepEqual(received, [2]);
  } finally { stop?.(); for (const [key, descriptor] of saved) { if (descriptor) Object.defineProperty(globalThis, key, descriptor); else delete globalThis[key]; } }
});

test('worker privileged requests route back to the leader and have a visible label', () => {
  const data = { ...run, activity: { agentId: 'leader' }, messages: [...run.messages, { kind: 'privileged_request', agentId: 'worker', target: 'leader', text: 'Run privileged prerequisite' }] };
  assert.deepEqual(flowState(data).traffic, { from: 'worker', to: 'leader', kind: 'privileged_request' });
  assert.ok(renderTeamFlow(data, [data], { node: 'agent:leader', message: 2 }, esc).includes('Nhờ trưởng nhóm thực thi'));
});
