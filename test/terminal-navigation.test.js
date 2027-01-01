import { managedAccountStats } from '../apps/admin/src/features/accounts/account-groups.js';
import { renderTeamTime } from '../apps/admin/src/features/teams/team-time.js';
import { createSessionPins } from '../apps/admin/src/components/session-pins.js';
import { mobileSessionTitle, rowActionsTrigger } from '../apps/admin/src/components/session-row-actions.js';
import { renderSessionFolderSummary, sessionFolderName } from '../apps/admin/src/components/session-folders.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { ui, setLanguage } from '../apps/admin/src/app/i18n.js';

const source = readFileSync(new URL('../apps/admin/src/main.js', import.meta.url), 'utf8');
const section = (start, end) => source.slice(source.indexOf(start), source.indexOf(end, source.indexOf(start)));
const row = (id, kind, provider = 'codex') => ({ id, kind, provider, name: id, cwd: '/work', status: 'running' });
function fixture(sessions, selected = null) {
  setLanguage('en');
  const nodes = new Map(), removed = [], headers = [], toolBindings = [];
  const node = selector => { if (!nodes.has(selector)) nodes.set(selector, { id: selector.slice(1), hidden: false, querySelector: () => null, querySelectorAll: () => [], addEventListener() {}, replaceChildren() { this.innerHTML = ''; } }); return nodes.get(selector); };
  const context = vm.createContext({
    ui, renderTeamTime, createSessionPins, managedAccountStats, toast() {}, rowActionsTrigger, renderSessionFolderSummary, sessionFolderName, selectedServer: 'local', overview: { sessions, providers: [], external: [], hostname: 'Host' }, selected, mountedId: selected, switchingServer: false, filter: 'all', statusFilter: 'all', query: '', changeView() {},
    terminalChat: null, agentAccounts: [], names: { codex: 'Codex', shell: 'Shell' }, esc: value => String(value), badge: () => '', icon: () => '', date: () => '',
    document: { querySelector: node, querySelectorAll: () => [] }, localStorage: { getItem: () => selected, removeItem: key => removed.push(key) }, terminalStorageKey: () => 'selected-terminal',
    sessionTools: { bind(host, session) { toolBindings.push([host, session]); } }, renderTerminalHeader: session => headers.push(session.id), createDialog() {}, updateTerminalInput() {}, renderExternal() {},
    disposeTerminal() { context.mountedId = null; },
  });
  vm.runInContext(section('const terminalSessions =', 'const marks =') + section("let statusFilter = 'all';", 'function openMobileNavigation()').replace("let statusFilter = 'all';", '') + section('function renderStats()', 'function sendTerminalInput('), context);
  return { context, node, removed, headers, toolBindings };
}

test('Terminal navigation and counters exclude team runtimes while retaining agent, shell and login sessions', () => {
  const sessions = [row('agent', 'agent'), row('shell', 'agent', 'shell'), row('login', 'login'), row('team-runtime', 'team')];
  const f = fixture(sessions, 'team-runtime');
  vm.runInContext('renderStats(); renderSessions();', f.context);
  for (const id of ['agent', 'shell', 'login']) assert.ok(f.node('#sessions').innerHTML.includes(`data-session="${id}"`));
  assert.doesNotMatch(f.node('#sessions').innerHTML, /team-runtime/);
  assert.equal(f.node('#total-count').textContent, 3); assert.equal(f.node('#nav-count').textContent, 3); assert.equal(f.node('#count-codex').textContent, 2);
  assert.equal(f.context.selected, null); assert.equal(f.context.mountedId, null); assert.deepEqual(f.removed, ['selected-terminal']);
  assert.deepEqual(f.toolBindings, [[null, null]]); assert.deepEqual(f.headers, []);
  assert.equal(f.context.overview.sessions.length, 4, 'account locks retain the complete backend session list');
});

test('only team runtimes produce the regular empty Terminal workspace and a team-name search cannot expose them', () => {
  const f = fixture([row('team-runtime', 'team')]);
  vm.runInContext('renderStats(); renderSessions();', f.context);
  assert.match(f.node('#sessions').innerHTML, /Workspace ready/); assert.equal(f.node('#total-count').textContent, 0);
  f.context.overview.sessions.push(row('agent', 'agent')); f.context.query = 'team-runtime';
  vm.runInContext('renderSessions();', f.context);
  assert.doesNotMatch(f.node('#sessions').innerHTML, /data-session=/);
});

test('terminal folders group by full path and preserve their expansion when searching', () => {
  const sessions = [
    { ...row('one', 'agent'), cwd: '/work/Project' },
    { ...row('two', 'agent'), cwd: '/work/Project' },
    { ...row('three', 'agent'), cwd: '/other/Project' },
  ];
  const f = fixture(sessions);
  const list = f.node('#sessions');
  vm.runInContext('renderSessions();', f.context);
  assert.equal((list.innerHTML.match(/<details class="session-folder"/g) || []).length, 2);
  assert.match(list.innerHTML, /<strong>Project<\/strong><em>\/work\/Project<\/em>.*data-session="one".*data-session="two".*<\/details>/);
  assert.match(list.innerHTML, /<strong>Project<\/strong><em>\/other\/Project<\/em>.*data-session="three"/);

  list.querySelectorAll = selector => selector === 'details[data-terminal-folder]' ? [{ open: false, dataset: { terminalFolder: JSON.stringify(['local', 'sessions', '/work/Project']) } }] : [];
  f.context.query = 'one';
  vm.runInContext('renderSessions();', f.context);
  assert.match(list.innerHTML, /<details class="session-folder"\s+open/);
  assert.doesNotMatch(list.innerHTML, /data-session="two"/);
  list.querySelectorAll = () => [];
  f.context.query = '';
  vm.runInContext('renderSessions();', f.context);
  assert.doesNotMatch(list.innerHTML.match(/<details[^>]+aria-label="\/work\/Project">/)[0], /\bopen\b/);
  assert.match(list.innerHTML.match(/<details[^>]+aria-label="\/other\/Project">/)[0], /\bopen\b/);
});

test('a regular selected terminal remains available when teams are running alongside it', () => {
  const f = fixture([row('agent', 'agent'), row('team-runtime', 'team')], 'agent');
  vm.runInContext('renderSessions();', f.context);
  assert.equal(f.context.selected, 'agent'); assert.equal(f.context.mountedId, 'agent'); assert.deepEqual(f.headers, ['agent']); assert.deepEqual(f.removed, []);
});

test('direct or restored selection cannot mount a team runtime in the Terminal tab', () => {
  const f = fixture([row('agent', 'agent'), row('team-runtime', 'team')], 'agent');
  vm.runInContext(section('function selectSession(', 'function renderExternal(') + '\nselectSession("team-runtime");', f.context);
  assert.equal(f.context.selected, 'agent'); assert.equal(f.context.mountedId, 'agent'); assert.deepEqual(f.removed, []);
});

test('terminal composer, queue and control footer only appear for a selected Terminal session', () => {
  const f = fixture([row('team-only', 'team')], 'team-only');
  const controls = ['#terminal-input', '#terminal-footer'];
  const assertHidden = hidden => controls.forEach(selector => assert.equal(f.node(selector).hidden, hidden, selector));
  vm.runInContext('renderSessions();', f.context);
  assertHidden(true);
  f.context.overview.sessions.push(row('shell', 'agent', 'shell'));
  f.context.selected = 'shell';
  vm.runInContext('renderSessions();', f.context);
  assertHidden(false);
  f.context.overview.sessions.pop();
  vm.runInContext('renderSessions();', f.context);
  assertHidden(true);
});

test('terminal creation renders session settings without an attachment picker', () => {
  const f = fixture([]);
  const dialogs = [];
  Object.assign(f.context, {
    terminalSudoFields: () => '', terminalSubagentFields: () => '',
    openDialog: (_title, markup) => dialogs.push(markup),
  });
  vm.runInContext(section('function createDialog()', "  const input = document.querySelector('#cwd');") + '}\ncreateDialog();', f.context);
  assert.equal(dialogs.length, 1);
  assert.match(dialogs[0], /name="provider"/);
  assert.match(dialogs[0], /id="folder-picker"/);
  assert.doesNotMatch(dialogs[0], /team-task-attachments|image-input/);
});

test('terminal fitting uses the full content width after hiding its scrollbar', () => {
  const frame = {}, sent = [];
  const terminal = {
    cols: 50, rows: 24, options: {},
    element: { parentElement: frame, querySelector: () => ({ offsetWidth: 360 }) },
    resize(cols, rows) { this.cols = cols; this.rows = rows; },
  };
  const context = vm.createContext({
    terminalChat: null, terminal, fit: { proposeDimensions: () => ({ cols: 50, rows: 41 }) }, view: 'terminals',
    getComputedStyle: node => node === frame ? { width: '378px' } : null,
    terminalFontSize: () => 12, WebSocket: { OPEN: 1 },
    socket: { readyState: 1, send: data => sent.push(JSON.parse(data)) },
  });
  vm.runInContext(section('function fitTerminal()', 'function selectSession(') + '\nfitTerminal();', context);
  assert.deepEqual(sent, [{ type: 'resize', cols: 52, rows: 41 }]);
  context.terminalChat = { active: true };
  vm.runInContext('fitTerminal();', context);
  assert.equal(sent.length, 1, 'the hidden terminal keeps its dimensions in Chat Beta');
});

test('Chat Beta follows the selected agent and clears its conversation when the session disappears', () => {
  const f = fixture([row('agent', 'agent')], 'agent'), selected = [];
  f.context.terminalChat = { setSession: session => selected.push(session?.id || null) };
  vm.runInContext('renderSessions();', f.context);
  f.context.overview.sessions = [];
  vm.runInContext('renderSessions();', f.context);
  assert.deepEqual(selected, ['agent', null]);
});

test('provider tabs choose only their own sessions and an empty tab detaches the previous browser terminal', () => {
  const f = fixture([row('shell', 'agent', 'shell'), row('claude', 'agent', 'claude'), row('codex', 'agent', 'codex')], 'shell');
  const picked = [];
  f.context.selectSession = id => { picked.push(id); vm.runInContext('renderSessions();', f.context); };
  vm.runInContext('showTerminalProvider("claude");', f.context);
  assert.deepEqual(picked, ['claude']);
  assert.deepEqual(f.headers, ['claude']);
  assert.match(f.node('#sessions').innerHTML, /data-session="claude"/);
  assert.doesNotMatch(f.node('#sessions').innerHTML, /data-session="shell"|data-session="codex"/);
  assert.equal(f.node('#total-count').textContent, 1);
  vm.runInContext('showTerminalProvider("gemini");', f.context);
  assert.equal(f.node('#terminal-input').hidden, true);
  assert.equal(f.context.selected, null);
  assert.equal(f.context.mountedId, null);
  assert.deepEqual(picked, ['claude']);
  vm.runInContext('showTerminalProvider("all");', f.context);
  assert.deepEqual(picked, ['claude', 'shell']);
  assert.equal(f.node('#total-count').textContent, 3);
});

test('Terminal row shows the selected agent account name with provider fallback', () => {
  const f = fixture([{ ...row('work','agent'), accountId:'codex-profile' }, row('shell','agent','shell')]);
  f.context.agentAccounts = [{ id:'codex-profile',name:'My & agent' }];
  f.context.esc = value => String(value).replaceAll('&','&amp;');
  vm.runInContext('renderSessions();', f.context);
  assert.match(f.node('#sessions').innerHTML,/title="My &amp; agent">My &amp; agent/);
  assert.match(f.node('#sessions').innerHTML,/title="Shell">Shell/);
});


test('session header opens row actions only at mobile width and for its own session', () => {
  const called = [];
  const trigger = {};
  const heading = { querySelector: selector => { assert.equal(selector, '[data-mobile-title-actions]'); return trigger; } };
  const context = vm.createContext({
    ui, mobileSessionTitle, esc: value => String(value).replace(/</g, '&lt;'),
    badge: () => '', document: { querySelector: () => heading },
    window: { matchMedia: query => { assert.equal(query, '(max-width:720px)'); return { matches: context.mobile }; } },
    openTerminalRowActions: (anchor, id, _beforeAction, options) => called.push([anchor, id, options.shellDetails]),
    mobile: false,
  });
  vm.runInContext(section('function renderTerminalHeader(', '  sessionTools.bind(heading.querySelector') + '}\nrenderTerminalHeader({ id: "agent-2", name: "Agent <QA>" });', context);
  assert.match(heading.innerHTML, /class="session-title-static"/);
  assert.match(heading.innerHTML, /data-row-menu-key="terminal-title:agent-2" data-mobile-title-actions aria-haspopup="true" aria-expanded="false"/);
  trigger.onclick({ currentTarget: trigger });
  assert.deepEqual(called, []);
  context.mobile = true;
  trigger.onclick({ currentTarget: trigger });
  assert.deepEqual(called, [[trigger, 'agent-2', true]]);
});

test('one paused terminal filter includes paused, hibernated and stopped but not actively running sessions',()=>{
 const f=fixture([row('working','agent'),{...row('paused','agent'),paused:true},{...row('asleep','agent'),status:'hibernated'},{...row('stopped','agent'),status:'stopped'}]);
 f.context.statusFilter='paused';vm.runInContext('renderSessions();',f.context);
 for(const id of ['paused','asleep','stopped'])assert.ok(f.node('#sessions').innerHTML.includes('data-session="'+id+'"'));
 assert.doesNotMatch(f.node('#sessions').innerHTML,/data-session="working"/);
 f.context.statusFilter='running';vm.runInContext('renderSessions();',f.context);
 assert.match(f.node('#sessions').innerHTML,/data-session="working"/);
 assert.doesNotMatch(f.node('#sessions').innerHTML,/data-session="paused"/);
 assert.match(source,/data-status="paused"/);
 assert.doesNotMatch(source,/data-status="(?:hibernated|stopped)"/);
});
