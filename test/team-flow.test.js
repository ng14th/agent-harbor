import { test } from 'node:test';
import assert from 'node:assert/strict';
import { flowState, flowLinks, renderTeamFlow, mountFlowEdges } from '../apps/admin/src/features/teams/team-flow.js';
import { watchTeamRun } from '../apps/admin/src/features/teams/team-live.js';
import { setTimeout as delay } from 'node:timers/promises';
import { setLanguage } from '../apps/admin/src/app/i18n.js';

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
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  const saved = new Map(['WebSocket', 'location', 'window', 'document'].map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  const window = new EventTarget(), document = new EventTarget(); document.hidden = false;
  for (const [key, value] of Object.entries({ WebSocket: FakeSocket, location: { href: 'https://terminal.example/' }, window, document })) Object.defineProperty(globalThis, key, { value, configurable: true });
  FakeSocket.instances = []; let stop;
  try {
    const pending = [], received = [];
    stop = watchTeamRun('tm-resume', (_path, options) => new Promise(resolve => pending.push({ resolve, signal: options.signal })), run => received.push(run.revision), () => {});
    FakeSocket.instances[0].open(); assert.equal(pending.length, 1);
    document.hidden = true; document.dispatchEvent(new Event('visibilitychange'));
    now += 45_000;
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

test('worker consultations route to the leader and have a visible consultation label', () => {
  const data = { ...run, activity: { agentId: 'leader' }, messages: [...run.messages, { kind: 'consultation_request', agentId: 'worker', target: 'leader', text: 'Need guidance before a risky migration' }] };
  assert.deepEqual(flowState(data).traffic, { from: 'worker', to: 'leader', kind: 'consultation_request' });
  assert.ok(renderTeamFlow(data, [data], { node: 'agent:leader', message: 2 }, esc).includes('Tham khảo leader'));
});

test('session harness wraps the runner, shows real acceptance counts and has its own inspector', () => {
  const data = { ...run, harness: { version: 1, currentRequestId: 'request', requests: [{ id: 'request', rounds: 2, tasks: [{ status: 'accepted' }, { status: 'reported' }] }] } };
  const html = renderTeamFlow(data, [data], { node: 'system:harness' }, esc);
  assert.match(html, /class="flow-harness-scope"/); assert.match(html, /data-flow-node="system:harness"/);
  assert.match(html, /1\/2 nhiệm vụ đã nghiệm thu/); assert.match(html, /2\/12 lượt phân công/);
  assert.match(html, /Bên trong Team Runner, bao quanh vòng điều phối của phiên/);
  assert.match(html, /Trưởng nhóm quyết định; harness kiểm soát trạng thái/);
  const legacy = renderTeamFlow(run, [run], {}, esc);
  assert.doesNotMatch(legacy, /data-flow-node="system:harness"/);
});

test('assignments and replies traverse the harness in opposite directions and idle removes active edges', () => {
  const data = { ...run, harness: { version: 1 } };
  const active = value => flowLinks(value).filter(link => link.active).map(({ from, to }) => `${from}->${to}`).sort();
  assert.deepEqual(active(data), ['agent:leader->system:harness', 'system:harness->system:runner', 'system:runner->agent:worker']);
  const reply = { ...data, activity: { agentId: 'leader' }, messages: [...run.messages, { kind: 'reply', agentId: 'worker', target: 'leader', text: 'Findings' }] };
  assert.deepEqual(active(reply), ['agent:worker->system:runner', 'system:harness->agent:leader', 'system:runner->system:harness']);
  assert.deepEqual(active({ ...reply, status: 'idle' }), []);
  assert.ok(flowLinks(run).every(link => ![link.from, link.to].includes('system:harness')));
});

test('SVG draws the internal harness connection in desktop and mobile layouts', t => {
  const originals = new Map(['ResizeObserver', 'requestAnimationFrame', 'cancelAnimationFrame', 'getComputedStyle'].map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  t.after(() => { for (const [key, descriptor] of originals) { if (descriptor) Object.defineProperty(globalThis, key, descriptor); else delete globalThis[key]; } });
  const box = (left, top) => ({ left, top, width: 200, height: 160, right: left + 200, bottom: top + 160 });
  for (const vertical of [false, true]) {
    const positions = vertical ? { 'agent:leader': box(0, 0), 'system:harness': box(0, 220), 'system:runner': box(0, 440), 'agent:worker': box(0, 660) } : { 'agent:leader': box(0, 200), 'system:harness': box(300, 0), 'system:runner': box(300, 220), 'agent:worker': box(600, 200) };
    const svg = { setAttribute() {}, getBoundingClientRect: () => ({ ...box(0, 0), width: 800, height: 880 }) }, map = { querySelector: () => svg, getBoundingClientRect: () => svg.getBoundingClientRect(), querySelectorAll: () => Object.entries(positions).map(([id, value]) => ({ dataset: { flowNode: id }, getBoundingClientRect: () => value })) };
    let closed = false;
    Object.assign(globalThis, { ResizeObserver: class { observe() {} disconnect() { closed = true; } }, requestAnimationFrame: callback => { callback(); return 1; }, cancelAnimationFrame() {}, getComputedStyle: () => ({ getPropertyValue: () => vertical ? 'vertical' : 'horizontal' }) });
    const cleanup = mountFlowEdges({ querySelector: selector => selector === '.team-flow-map' ? map : svg }, { ...run, harness: { version: 1 } });
    assert.equal((svg.innerHTML.match(/class="flow-edge active"/g) || []).length, 3);
    assert.ok(svg.innerHTML.includes(vertical ? 'M 100 386 L 100 434' : 'M 400 166 L 400 214'));
    cleanup(); assert.equal(closed, true);
  }
});

test('connectors use the SVG origin, uniform arrowheads and orthogonal routes after node resizing', t => {
  const originals = new Map(['ResizeObserver', 'requestAnimationFrame', 'cancelAnimationFrame', 'getComputedStyle'].map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  t.after(() => { for (const [key, descriptor] of originals) { if (descriptor) Object.defineProperty(globalThis, key, descriptor); else delete globalThis[key]; } });
  const box = (left, top, width = 200, height = 160) => ({ left, top, width, height, right: left + width, bottom: top + height });
  const rects = { 'agent:leader': box(40, 200), 'system:harness': box(340, 60), 'system:runner': box(340, 300), 'agent:worker': box(640, 220) };
  const attributes = {}, observed = [];
  const svg = { getBoundingClientRect: () => box(30, 50, 850, 600), setAttribute(key, value) { attributes[key] = value; } };
  const nodes = Object.entries(rects).map(([id, rect]) => ({ dataset: { flowNode: id }, getBoundingClientRect: () => rect }));
  const map = { querySelector: () => svg, querySelectorAll: () => nodes, getBoundingClientRect: () => box(20, 40, 870, 620) };
  let resize;
  Object.assign(globalThis, { ResizeObserver: class { constructor(callback) { resize = callback; } observe(node) { observed.push(node); } disconnect() {} }, requestAnimationFrame: callback => { callback(); return 1; }, cancelAnimationFrame() {}, getComputedStyle: () => ({ getPropertyValue: () => 'horizontal' }) });
  const cleanup = mountFlowEdges({ querySelector: () => map }, { ...run, harness: { version: 1 } });
  assert.equal(attributes.viewBox, '0 0 850 600');
  assert.equal(attributes.preserveAspectRatio, 'none');
  assert.match(svg.innerHTML, /markerUnits="userSpaceOnUse"/);
  assert.doesNotMatch(svg.innerHTML, / d="[^"]* C /);
  assert.ok(svg.innerHTML.includes('M 216 230 L 260 230 L 260 90 L 304 90'));
  assert.ok(svg.innerHTML.includes('M 410 176 L 410 244'));
  assert.ok(nodes.every(node => observed.includes(node)));
  rects['system:harness'].height = 180; rects['system:harness'].bottom += 20; resize();
  assert.ok(svg.innerHTML.includes('M 410 196 L 410 244'));
  cleanup();
});

test('mobile worker branches use a side rail instead of crossing intervening worker cards', t => {
  const originals = new Map(['ResizeObserver', 'requestAnimationFrame', 'cancelAnimationFrame', 'getComputedStyle'].map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  t.after(() => { for (const [key, descriptor] of originals) { if (descriptor) Object.defineProperty(globalThis, key, descriptor); else delete globalThis[key]; } });
  const box = top => ({ left: 24, top, width: 240, height: 160, right: 264, bottom: top + 160 });
  const positions = { 'agent:leader': box(0), 'system:harness': box(220), 'system:runner': box(440), 'agent:worker': box(660), 'agent:second': box(880) };
  const svg = { setAttribute() {}, getBoundingClientRect: () => ({ left: 0, top: 0, width: 288, height: 1060 }) };
  const nodes = Object.entries(positions).map(([id, value]) => ({ dataset: { flowNode: id }, getBoundingClientRect: () => value }));
  const map = { querySelector: () => svg, querySelectorAll: () => nodes, getBoundingClientRect: () => svg.getBoundingClientRect() };
  Object.assign(globalThis, { ResizeObserver: class { observe() {} disconnect() {} }, requestAnimationFrame: callback => { callback(); return 1; }, cancelAnimationFrame() {}, getComputedStyle: () => ({ getPropertyValue: () => 'vertical' }) });
  const cleanup = mountFlowEdges({ querySelector: () => map }, { ...run, harness: { version: 1 }, members: [...run.members, { id: 'second' }] });
  assert.ok(svg.innerHTML.includes('M 144 606 L 144 620 L 4 620 L 4 960 L 18 960'));
  const paths = [...svg.innerHTML.matchAll(/<path class="flow-edge ([^"]*)"/g)].map(match => match[1]);
  assert.equal(paths[0], ''); assert.equal(paths.at(-1), 'active');
  cleanup();
  const reply = { ...run, harness: { version: 1 }, members: [...run.members, { id: 'second' }], activity: { agentId: 'leader' }, messages: [...run.messages, { kind: 'reply', agentId: 'second', target: 'leader', text: 'Done' }] };
  const stopReply = mountFlowEdges({ querySelector: () => map }, reply);
  assert.ok(svg.innerHTML.includes('M 18 960 L 4 960 L 4 620 L 144 620 L 144 606'));
  stopReply();
});


test('direct Leader result is user-addressed and distinguished from accepted Worker results in Flow', () => {
  setLanguage('en');
  const state = { ...run, status:'idle', messages:[...run.messages, { kind:'leader_result',agentId:'leader',text:'Direct file check' }] };
  const html = renderTeamFlow(state,[state],{ node:'system:runner',message:2 },esc);
  assert.match(html,/Codex Leader → You[^]*?Leader result · No Worker acceptance[^]*?Direct file check/);
  setLanguage('vi');
});

test('flow session picker uses the shared dropdown with a localized title, session icons and safe exact session values', () => {
  const other = { ...run, sessionId: 'other<&', name: 'Another <session>' };
  for (const language of ['vi', 'en']) {
    setLanguage(language);
    const label = language === 'vi' ? 'Phiên team' : 'Team session';
    const html = renderTeamFlow(run, [run, other], {}, esc);
    assert.ok(html.includes('<span class="flow-session-title">'+label+'</span>'));
    assert.ok(html.includes('data-option-icon="session" aria-label="'+label+'"'));
    assert.match(html, /value="tm-fixture" selected>Fixture team/);
    assert.match(html, /value="other&lt;&amp;"\s*>Another &lt;session&gt;/);
    const empty = renderTeamFlow({...run, preview:true}, [], {}, esc);
    assert.match(empty, /id="flow-run-selector"[^>]*disabled>/);
  }
  setLanguage('vi');
});
