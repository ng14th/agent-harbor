import { createSessionPins } from '../apps/admin/src/components/session-pins.js';
import { mobileSessionTitle, rowActionsTrigger } from '../apps/admin/src/components/session-row-actions.js';
import { renderTeamTime } from '../apps/admin/src/features/teams/team-time.js';
import { renderSessionFolderSummary, sessionFolderName } from '../apps/admin/src/components/session-folders.js';
import { renderSubagentSettings } from '../apps/admin/src/features/teams/leader-subagent-settings.js';
import * as sessionMembers from '../apps/admin/src/features/teams/team-session-members.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { teamSessionTitle } from '../common/team-session-title.js';
import { renderTeamPauseNotice } from '../apps/admin/src/components/session-pause-notice.js';
import { sessionEndConfirmation } from '../apps/admin/src/components/session-end-confirmation.js';
import { resumeSessionWithPassword } from '../apps/admin/src/components/session-resume.js';
import { renderAgentMarkdownImport } from '../apps/admin/src/features/teams/agent-markdown-import.js';
import { agentMarkdownMaxBytes } from '../common/agent-markdown.js';
import { ui, getLanguage, setLanguage } from '../apps/admin/src/app/i18n.js';

const testPins = () => createSessionPins('test', 'team', {
  getItem: () => '[]',
  setItem() {},
  removeItem() {},
});
const source = readFileSync(new URL('../apps/admin/src/features/teams/teams.js', import.meta.url), 'utf8');
const section = (start, end) => source.slice(source.indexOf(start), source.indexOf(end, source.indexOf(start)));
const esc = value => String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');

test('switching from scrolled team settings reveals the session panel from its top', () => {
  const panels = { scrollTop: 240 }, sections = ['settings', 'sessions'].map(name => ({ id: 'team-panel-' + name }));
  const overview = { id: 'request-overview', hidden: false }, detail = { id: 'request-detail', hidden: true };
  const buttons = ['settings', 'sessions'].map(name => ({ dataset: { teamTab: name }, attributes: {}, setAttribute(key, value) { this.attributes[key] = value; } }));
  const collapseSessions = { attributes: {}, setAttribute(key, value) { this.attributes[key] = value; } }, expandSessions = { hidden: true };
  const classes = new Map();
  const context = vm.createContext({
    panels, currentTab: 'settings', currentRun: null, desktopTabs: { matches: true }, desktopSessionsCollapsed: true,
    collapseSessions, expandSessions, sessionPanel: { classList: { toggle: (key, active) => classes.set(key, active) } },
    layout: { querySelectorAll: selector => selector === '.team-panels > [role="tabpanel"]' ? sections : [...sections, overview, detail] }, root: { querySelector: () => null, querySelectorAll: () => buttons },
    voice: { stop() {} }, sessionTools: { close() {} }, closeSessionMenu() {}, closeInfo() {},
  });
  vm.runInContext(section('  function syncDesktopSessions()', '  function setDesktopSessionsCollapsed(') + section('  function selectTab(', '  const tabs =') + '\nselectTab("sessions");', context);
  assert.equal(panels.scrollTop, 0);
  assert.equal(sections[0].hidden, true); assert.equal(sections[1].hidden, false);
  assert.equal(buttons[1].tabIndex, 0);
  assert.equal(buttons[1].attributes['aria-selected'], 'true');
  assert.equal(classes.get('desktop-sessions-collapsed'), true);
  assert.equal(collapseSessions.attributes['aria-expanded'], 'false'); assert.equal(expandSessions.hidden, false);
  assert.equal(overview.hidden, false); assert.equal(detail.hidden, true, 'nested progress tab state must survive switching Team views');
  vm.runInContext('selectTab("settings");', context);
  assert.equal(expandSessions.hidden, true);
  vm.runInContext('selectTab("sessions");', context);
  assert.equal(expandSessions.hidden, false);
  assert.equal(overview.hidden, false); assert.equal(detail.hidden, true);
});

test('Team keeps Agents and Tools and adds a mobile title action trigger', () => {
  for (const language of ['en', 'vi']) for (const status of ['running', 'idle', 'paused', 'stopped', 'hibernated']) {
    setLanguage(language);
    const run = { sessionId: 'team', name: 'Review <repo>', cwd: '/work/Project & docs', status, configurationLocked: ['running', 'paused'].includes(status), pending: true, pauseRequested: true, hasTerminal: status !== 'stopped', canContinue: true, leaderId: 'one', members: [{ id: 'one', name: 'Default on Mac', provider: 'codex' }, { id: 'two', name: 'Tên tự đặt', provider: 'claude' }] };
    const context = vm.createContext({ ui, esc, mobileSessionTitle, renderTeamPauseNotice, run, actionsOpen: false, icon: name => `<svg data-icon="${name}"></svg>`, badge: provider => `<span data-provider="${provider}"></span>`, providerNames: { codex: 'Codex', claude: 'Claude' }, resumable: ['stopped', 'hibernated'].includes(status), states: { running: 'Running', paused: 'Paused', stopped: 'Stopped' }, busy: ['running', 'paused'].includes(status) });
    const declarations = source.match(/^  const states = .*$/m)[0];
    const html = vm.runInContext(declarations + '\n' + section('    const agentList = ui`', '    const markup = ui`') + '\nheader', context);
    if (['paused', 'stopped', 'hibernated'].includes(status)) {
      assert.match(html, /<\/header><div class="session-pause-notice" role="status">/);
    } else assert.doesNotMatch(html, /session-pause-notice/);
    if (status === 'idle') assert.ok(html.includes(ui('Chờ lệnh')));
    if (status === 'stopped') assert.match(html, new RegExp(`data-state="stopped" role="status">${ui('Tạm dừng')}</span>`));
    if (status === 'hibernated') assert.match(html, new RegExp(`data-state="hibernated" role="status">${ui('Tạm dừng')}</span>`));
    assert.match(html, /<h2 class="team-header-title"[^>]*><svg data-icon="message"><\/svg><span class="session-title-static">Review &lt;repo&gt;<\/span><button[^>]*data-row-menu-key="team-title:team"[^>]*>[\s\S]*session-title-chevron[\s\S]*<\/button><\/h2>/);
    assert.match(html, /<button[^>]*id="team-info-trigger"[^>]*aria-controls="team-info-options"[^>]*><svg data-icon="robot"/);
    assert.match(html, /id="team-header-agents-trigger".*aria-expanded="false"/);
    assert.match(html, /id="team-header-agent-list"[^>]* hidden>/);
    assert.match(html, /data-provider="codex"/); assert.match(html, /data-provider="claude"/); assert.match(html, /Tên tự đặt/);
    assert.match(html, /<button[^>]*class="team-header-member-info"[^>]*aria-haspopup="dialog"[^>]*>[\s\S]*?<\/small><\/span><\/button><div class="terminal-usage team-member-usage"><button[^>]*class="icon-button team-member-usage-trigger"[^>]*aria-haspopup="dialog"/);
    assert.doesNotMatch(html, /team-header-member-trigger|team-header-member-usage/);
    assert.doesNotMatch(html, /team-header-folder|\/work\/Project/, 'the session folder is not shown in the header');
    assert.match(html, /class="chat-run-state composer-queue-status"/);
    for (const id of ['team-header-agents-trigger', 'chat-show-flow']) {
      const button = html.match(new RegExp(`<button[^>]*id="${id}"[^>]*>`))[0];
      assert.match(button, /class="secondary team-action/);
    }
    const options = html.slice(html.indexOf('<div id="team-info-options"'), html.indexOf('<aside class="session-tools team-session-tools"'));
    for (const id of ['team-header-agents-trigger', 'chat-show-flow']) assert.ok(options.includes(`id="${id}"`));
    assert.doesNotMatch(options, /team-edit-session|chat-end-session|chat-delete-session/);
    const mainActions = html.slice(html.indexOf('<div class="team-header-actions">'));
    assert.match(mainActions, /role="status"/);
    assert.match(mainActions, /team-session-tools/);
    assert.doesNotMatch(mainActions, /team-actions-menu|team-edit-session|chat-delete-session/);
    assert.doesNotMatch(source, /\bactionsTrigger\b/, 'render must not bind the removed header action trigger');
    assert.doesNotMatch(html, /<p title=/, 'the member names are no longer permanently exposed as a subtitle');
  }
});

test('agent roster toggles only on click and dismisses outside or with Escape', () => {
  const panel = { hidden: true }, trigger = { attributes: {}, setAttribute(key, value) { this.attributes[key] = value; }, focus() { this.focused = true; } };
  const popover = { contains: node => node === trigger || node === panel };
  const info = { attributes: {}, setAttribute(key, value) { this.attributes[key] = value; }, focus() { this.focused = true; } };
  const menu = { dataset: {}, contains: node => node === info || popover.contains(node) };
  const nodes = { '#team-header-agent-list': panel, '#team-header-agents-trigger': trigger, '.team-header-agents': popover, '#team-info-trigger': info, '.team-header-more': menu, '#team-actions-menu': { querySelector: () => ({}) }, '.team-session-tools details': {} };
  const root = { querySelector: selector => nodes[selector] };
  const context = vm.createContext({ root, detail: root, document: { activeElement: null }, agentsOpen: false, infoOpen: false, availableAccounts: [], run: { members: [], sessionId: 'team' }, closeRowActions() {}, memberUsage: { close() {}, setOpen() {}, contains: () => false, bind() {} }, tabSidebar: { contains: () => true, classList: { contains: () => false } }, closeSessionMenu() {} });
  vm.runInContext(section('  function setAgentsOpen(', '  function openSessionMenu(') + section('    const agentPopover =', '    toolsMenu.querySelector(') + section('  const dismissSessionMenu =', "  document.addEventListener('pointerdown', dismissSessionMenu)"), context);
  info.onclick(); assert.equal(menu.dataset.open, 'true'); assert.equal(info.attributes['aria-expanded'], 'true');
  assert.equal(popover.onpointerenter, undefined); assert.equal(popover.onpointerleave, undefined);
  assert.equal(panel.hidden, true);
  trigger.onclick(); assert.equal(panel.hidden, false); assert.equal(trigger.attributes['aria-expanded'], 'true');
  trigger.onclick(); assert.equal(panel.hidden, true); assert.equal(trigger.attributes['aria-expanded'], 'false');
  trigger.onclick(); assert.equal(panel.hidden, false);
  vm.runInContext('dismissSessionMenu({ target: {} })', context); assert.equal(panel.hidden, true);
  assert.equal(menu.dataset.open, 'false');
  info.onclick(); trigger.onclick(); vm.runInContext("escapeSessionMenu({ key: 'Escape' })", context);
  assert.equal(panel.hidden, true); assert.equal(trigger.focused, true);
  assert.equal(menu.dataset.open, 'true', 'Escape closes the agent submenu first');
  vm.runInContext("escapeSessionMenu({ key: 'Escape' })", context);
  assert.equal(menu.dataset.open, 'false'); assert.equal(info.focused, true);
  trigger.onclick(); trigger.onclick(); assert.equal(panel.hidden, true);
  trigger.onclick();
  context.memberUsage.opened = true; context.memberUsage.contains = () => true;
  popover.onfocusout({ relatedTarget: {} }); assert.equal(panel.hidden, false);
  vm.runInContext('dismissSessionMenu({ target: {} })', context); assert.equal(panel.hidden, false, 'popup controls remain clickable outside the scrolling roster');
  vm.runInContext("escapeSessionMenu({ key: 'Escape', defaultPrevented: true })", context); assert.equal(panel.hidden, false, 'Escape consumed by usage does not close the roster too');
  context.memberUsage.opened = false; context.memberUsage.contains = () => false;
  trigger.onclick(); popover.onfocusout({ relatedTarget: {} }); assert.equal(panel.hidden, true);
});

test('row actions include pin and the existing entries and target the clicked Team, not the selected conversation', async () => {
  let actions;
  const operated = [];
  const context = vm.createContext({
    allRuns: [{ sessionId: 'other', status: 'paused', canContinue: true }, { sessionId: 'selected', status: 'running', canContinue: true }],
    toast() {}, pins: testPins(), redrawPins() {},
    editSession: row => operated.push(row.sessionId),
    deleteRun: id => operated.push(id),
    archiveRun: () => {},
    toggleRunPause: () => {},
    openRowActions: (_, rows) => { actions = rows; },
  });
  vm.runInContext(section('  function openSessionRowActions(', '  function deleteRun(') + "\nopenSessionRowActions({}, 'other');", context);
  assert.deepEqual(Array.from(actions, action => action.id), ['pin','info','resume','archive','delete']);
  await actions[1].run(); await actions[4].run();
  assert.deepEqual(operated, ['other','other']);
});

test('Pause session stops temporarily and saved sessions resume without clearing local state', async () => {
  setLanguage('en');
  for (const resumable of [false, true]) {
    let confirm, refreshed = false;
    const button = {}, calls = [], run = { sessionId: 'team/original' };
    const context = vm.createContext({
      ui, run, resumable, resumeSessionWithPassword, esc: String, detail: { querySelector: () => button },
      openDialog: (_title, body, _submit, action) => { assert.match(body, /History is kept/); confirm = action; },
      api: async (path, options) => { calls.push([path, options.method]); },
      refreshWorkspace: async () => { refreshed = true; }, toast() {},
    });
    await vm.runInContext(section("  async function toggleRunPause(", "  function openSessionRowActions(") + "\ntoggleRunPause(run, resumable);", context);
    if (!resumable) { assert.deepEqual(calls, []); await confirm(); }
    assert.deepEqual(calls, [[`/team-runs/team%2Foriginal/${resumable ? 'resume' : 'stop'}`, 'POST']]);
    assert.equal(refreshed, true);
  }
});

test('Team resume never solicits a per-session sudo password, even with an expired legacy response', async () => {
  for (const code of ['SUDO_SERVER_AUTH_REQUIRED', 'SUDO_PASSWORD_REQUIRED']) {
    const calls = [], messages = [], run = { sessionId: 'team/paused' };
    const context = vm.createContext({ ui, run, resumeSessionWithPassword, esc: String,
      openDialog() { assert.fail('Resume should not open any password dialog.'); },
      api: async(path,options)=>{calls.push([path,options]);throw Object.assign(new Error('Configure sudo at server settings'),{status:409,code});},
      refreshWorkspace: async()=>assert.fail('A rejected resume must not refresh as successful.'),
      toast: message=>messages.push(message),
    });
    await vm.runInContext(section('  async function toggleRunPause(', '  function openSessionRowActions(') + '\ntoggleRunPause(run, true);',context);
    assert.equal(calls.length,1);
    assert.equal(calls[0][0],'/team-runs/team%2Fpaused/resume');
    assert.equal(calls[0][1].method,'POST');
    assert.equal(Object.hasOwn(calls[0][1],'body'),false);
    assert.deepEqual(messages,['Configure sudo at server settings']);
  }
});

test('desktop session list searches current names and opens one session without question submenus', () => {
  setLanguage('vi');
  const run = { sessionId: 'one', name: 'rrr <title>', teamId: 'alpha', cwd: '/work/Project & docs', firstQuestion: 'ggg <question>', status: 'hibernated', members: [] };
  const list = { querySelectorAll: () => [] }, search = { value: 'rrr' }, button = { dataset: { teamRun: 'one' } }, remove = { dataset: { teamRowActions: 'one' } }, opened = [], deleted = [];
  const context = vm.createContext({
    pins: testPins(), createSessionPins: testPins, toast() {}, redrawPins() {}, ui, esc, teamSessionTitle, renderTeamTime, renderSessionFolderSummary, sessionFolderName, collapsedRunGroups: new Set(), icon: name => `<svg data-icon="${name}"></svg>`, rowActionsTrigger, openSessionRowActions: (_button, id) => deleted.push(id), allRuns: [run, { ...run, sessionId: 'two', teamId: 'beta' }], teamFolders: [{ id: 'alpha', name: 'Team <Alpha>' }, { id: 'beta', name: 'Beta' }, { id: 'empty', name: 'Empty' }], selectedTeamId: 'alpha', activeRun: 'one', states: { hibernated: 'Tạm dừng' },
    matchesAgentName: (name, query) => name.includes(query), openRun: id => opened.push(id), create() {},
    root: { querySelector: selector => selector === '#team-session-search' ? search : selector === '#team-run-list' ? list : null, querySelectorAll: selector => selector === '[data-team-run]' ? [button] : selector === '[data-team-row-actions]' ? [remove] : [] },
  });
  vm.runInContext(section('  function listRunGroups(', '  async function refresh(') + '\nrenderRunList();', context);
  assert.equal((list.innerHTML.match(/data-team-run=/g) || []).length, 1);
  assert.match(list.innerHTML, /rrr &lt;title&gt;/); assert.match(list.innerHTML, /Tạm dừng/);
  assert.doesNotMatch(list.innerHTML, /team-session-group|data-icon="team"|Team &lt;Alpha&gt;|data-team-run="two"/);
  assert.match(list.innerHTML, /session-folder"[^>]*aria-label="\/work\/Project &amp; docs"><summary title="\/work\/Project &amp; docs"><svg data-icon="folder"><\/svg><span class="session-folder-label"><strong>Project &amp; docs<\/strong><em>\/work\/Project &amp; docs<\/em><\/span><button[^>]*data-folder-pin="[^"]*"[^>]*>.*?<\/button><\/summary><div class="session-folder-runs">.*data-team-run="one"/);
  assert.doesNotMatch(list.innerHTML, /team-question|ggg &lt;question&gt;/);
  button.onclick(); button.onclick(); assert.deepEqual(opened, ['one', 'one']);
  assert.match(list.innerHTML, /data-team-row-actions="one"[^>]*aria-haspopup="true"[^>]*><svg/);
  assert.match(list.innerHTML, /class="team-run-row" data-session-state="hibernated">[\s\S]*data-team-run="one"[\s\S]*data-team-row-actions="one"/);
  assert.match(list.innerHTML, /class="agent-mark workspace-team-mark"><svg data-icon="message"/);
  assert.doesNotMatch(list.innerHTML, /data-icon="trash"/);
  assert.doesNotMatch(list.innerHTML, /<button[^>]*data-team-run[^>]*>(?:(?!<\/button>)[\s\S])*<button/);
  remove.onclick(); assert.deepEqual(deleted, ['one']); assert.deepEqual(opened, ['one', 'one']);
  context.selectedTeamId = 'beta';
  vm.runInContext('renderRunList();', context);
  assert.match(list.innerHTML, /data-team-run="two"/);
  assert.doesNotMatch(list.innerHTML, /data-team-run="one"/);
  context.selectedTeamId = 'empty'; search.value = '';
  vm.runInContext('renderRunList();', context);
  assert.match(list.innerHTML, /Chưa có phiên team/);
  assert.doesNotMatch(list.innerHTML, /data-team-run=/);
  context.selectedTeamId = 'alpha'; search.value = 'no match';
  vm.runInContext('renderRunList();', context);
  assert.match(list.innerHTML, /Không tìm thấy phiên phù hợp/);

});

test('mobile session list opens the saved conversation directly and closes navigation', async () => {
  setLanguage('vi');
  const main = readFileSync(new URL('../apps/admin/src/main.js', import.meta.url), 'utf8');
  const navigation = main.slice(main.indexOf('function renderMobileNavigation()'), main.indexOf('function changeView('));
  const run = { sessionId: 'one', name: 'rrr <title>', firstQuestion: 'ggg <question>', status: 'hibernated', stateLabel: 'Tạm dừng' };
  const list = { id: 'mobile-nav-sessions', querySelector: () => ({ querySelectorAll: () => [] }), querySelectorAll: () => [] }, apps = { querySelectorAll: () => [] }, button = { dataset: { mobileRun: 'one' } }, remove = { dataset: { mobileTeamActions: 'one' } }, opened = [], deleted = [];
  let closed = 0;
  const context = vm.createContext({
    pins: testPins(), createSessionPins: testPins, toast() {}, redrawPins() {}, ui, esc, teamSessionTitle, renderTeamTime, renderSessionFolderSummary, sessionFolderName, collapsedRunGroups: new Set(), icon: name => `<svg data-icon="${name}"></svg>`, badge: () => '', rowActionsTrigger, selectedServer: 'local', view: 'teams', filter: 'all', names: { codex: 'Codex', shell: 'Shell' }, agentAccounts: [], overview: { sessions: [{ id: 'paused-terminal', kind: 'agent', name: 'Paused terminal', cwd: '/home/Project', status: 'running', paused: true }, { id: 'sleeping-terminal', kind: 'agent', name: 'Sleeping terminal', cwd: '/home/Project', status: 'hibernated', paused: true }, { id: 'stopped-terminal', kind: 'agent', name: 'Stopped terminal', cwd: 'C:\\work\\Project', status: 'stopped', paused: true }] }, selected: null, mobileSelectedRun: 'one',
    teamsView: { listRunGroups: () => [{ id: 'alpha', name: 'Team <Alpha>', folders: [{ path: '/work/Project & docs', name: 'Project & docs', runs: [run] }] }, { id: 'empty', name: 'Empty team', folders: [] }], openRun: async id => opened.push(id), openSessionRowActions: (_button, id, after) => { deleted.push(id); after(); } },
    changeView: value => assert.equal(value, 'teams'), closeMobileNavigation: () => closed++,
    document: {
      querySelector: selector => selector === '#mobile-nav-apps' ? apps : selector === '#mobile-nav-sessions' ? list : {},
      querySelectorAll: selector => selector === '[data-mobile-run]' ? [button] : selector === '[data-mobile-team-actions]' ? [remove] : [],
    },
  });
  vm.runInContext(main.slice(main.indexOf('const terminalSessions ='), main.indexOf('const marks =')) + main.slice(main.indexOf("let statusFilter = 'all';"), main.indexOf('function openMobileNavigation(')) + navigation + '\nrenderMobileNavigation();', context);
  assert.equal((list.innerHTML.match(/data-mobile-run=/g) || []).length, 1);
  assert.match(list.innerHTML, /data-mobile-terminal="paused-terminal" data-session-state="paused"/);
  assert.match(list.innerHTML, /data-mobile-terminal="sleeping-terminal" data-session-state="hibernated"/);
  assert.match(list.innerHTML, /data-mobile-terminal="stopped-terminal" data-session-state="stopped"/);
  assert.match(list.innerHTML, /<strong>Project<\/strong><em>\/home\/Project<\/em><\/span><button[^>]*data-folder-pin="[^"]*"[^>]*>.*?<\/button><\/summary><div class="session-folder-runs">(?:(?!<\/details>).)*data-mobile-terminal="paused-terminal"(?:(?!<\/details>).)*data-mobile-terminal="sleeping-terminal"/);
  assert.match(list.innerHTML, /<strong>Project<\/strong><em>C:\\work\\Project<\/em>/);
  assert.match(list.innerHTML, /rrr &lt;title&gt;/); assert.match(list.innerHTML, /Tạm dừng/);
  assert.match(list.innerHTML, /mobile-team-group[^>]*aria-label="Team &lt;Alpha&gt;".*mobile-team-sessions.*data-mobile-run="one"/);
  assert.match(list.innerHTML, /session-folder"[^>]*aria-label="\/work\/Project &amp; docs"><summary title="\/work\/Project &amp; docs"><svg data-icon="folder"><\/svg><span class="session-folder-label"><strong>Project &amp; docs<\/strong><em>\/work\/Project &amp; docs<\/em><\/span><button[^>]*data-folder-pin="[^"]*"[^>]*>.*?<\/button><\/summary><div class="session-folder-runs">.*data-mobile-run="one"/);
  assert.match(list.innerHTML, /Empty team/);
  assert.doesNotMatch(list.innerHTML, /mobile-question|mobile-nav-questions|ggg &lt;question&gt;/);
  await button.onclick(); assert.deepEqual(opened, ['one']); assert.equal(closed, 1);
  assert.match(list.innerHTML, /data-mobile-team-actions="one"[^>]*aria-haspopup="true"[^>]*><svg/);
  assert.match(list.innerHTML, /class="mobile-nav-run" data-session-state="hibernated">[\s\S]*data-mobile-run="one"[\s\S]*data-mobile-team-actions="one"/);
  assert.match(list.innerHTML, /<summary><svg data-icon="team"/);
  assert.match(list.innerHTML, /data-mobile-run="one"[^>]*><svg data-icon="message"/);
  assert.doesNotMatch(list.innerHTML, /data-icon="trash"/);
  remove.onclick(); assert.deepEqual(deleted, ['one']); assert.equal(closed, 2); assert.deepEqual(opened, ['one']);
  context.selected = 'paused-terminal';
  for (const view of ['terminals', 'accounts', 'host', 'teams', 'terminals']) {
    context.view = view;
    vm.runInContext('renderMobileNavigation();', context);
    const terminalButton = list.innerHTML.match(/<button[^>]*data-mobile-terminal="paused-terminal"[^>]*>/)[0];
    const teamButton = list.innerHTML.match(/<button[^>]*data-mobile-run="one"[^>]*>/)[0];
    assert.equal(/class="mobile-nav-session active"/.test(terminalButton), view === 'terminals');
    assert.equal(/class="mobile-nav-session active"/.test(teamButton), view === 'teams');
    assert.ok(teamButton.includes(`aria-current="${view === 'teams'}"`));
    assert.equal(context.mobileSelectedRun, 'one');
  }
});

test('delete confirms, forgets the selected session and prevents late responses from restoring its history', async () => {
  setLanguage('en');
  const id = 'team/original', run = { sessionId: id, firstQuestion: '<first>\r\nHàng hai' };
  let confirm, canSubmit, refreshed = false, stopped = false;
  const calls = [], cleared = [], forgotten = [], previewKeys = [], button = {};
  const detail = { querySelector: () => detail.innerHTML ? button : null };
  const context = vm.createContext({
    ui, esc, icon: () => '', create() {}, teamSessionTitle, sessionEndConfirmation, allRuns: [run], runs: [run], activeRun: id, currentRun: run, runVersion: 'old', serverId: 'local', deletedRuns: new Set(),
    drafts: new Map([[id, 'Draft']]), reading: new Map([[id, {}]]), editBackups: new Map([[id, {}]]), sending: new Set([id]), progressReplies: new Map([[id, {}]]),
    openDialog: (_title, body, _submit, action, options) => {
      assert.match(body, /cannot be resumed/); assert.match(body, /&lt;first&gt;/);
      assert.match(body, /To confirm, type "&lt;first&gt;\nHàng hai" in the box below\./);
      assert.match(body, /<label class="sr-only" for="session-end-confirmation">/);
      assert.match(body, /<textarea[^>]*name="sessionConfirmation"[^>]*required/);
      assert.equal(options.destructive, true);
      confirm = fields => options.canSubmit(fields) ? action(fields) : undefined;
      canSubmit = options.canSubmit;
    },
    api: async (path, options) => { calls.push([path, options.method]); return { imageScopeIds: ['run-id', id, 'runtime'] }; },
    promptQueue: { forget: scope => forgotten.push(scope) }, clearImageScope: scope => cleared.push(scope),
    localStorage: { removeItem: key => previewKeys.push(key) }, voice: { stop() {} }, closeInfo() {}, memberUsage: { close() {} }, sessionTools: { close() {} },
    stopLive: () => { stopped = true; }, watchedRun: id, stopEdges: null, root: { querySelector: () => detail },
    refreshWorkspace: async () => { refreshed = true; }, toast() {},
  });
  context.replyDrafts = new Map([[id, { author: 'user', excerpt: 'old' }]]);
  context.mediaReplies = new Map([[id, [{ name: 'old' }]]]);
  vm.runInContext(section('  function deleteRun(', '  function renderRunList(') + '\ndeleteRun("team/original");', context);
  for (const sessionConfirmation of ['', '<first>', '<First>\nHàng hai', '<first>\nHàng hai ']) {
    assert.equal(canSubmit({ sessionConfirmation }), false);
    await confirm({ sessionConfirmation });
  }
  assert.deepEqual(calls, []);
  await confirm({ sessionConfirmation: '<first>\nHàng hai' });
  assert.deepEqual(calls, [['/team-runs/team%2Foriginal', 'DELETE']]);
  assert.deepEqual(cleared, ['run-id', id, 'runtime']); assert.deepEqual(forgotten, [id]);
  assert.equal(previewKeys.length, 3); assert.equal(stopped, true); assert.equal(refreshed, true);
  assert.equal(context.drafts.size, 0); assert.equal(context.reading.size, 0); assert.equal(context.editBackups.size, 0);
  assert.equal(context.progressReplies.size, 0); assert.equal(context.mediaReplies.size, 0);
  assert.equal(context.activeRun, null); assert.equal(context.currentRun, null); assert.equal(context.allRuns.length, 0);
  assert.equal(context.replyDrafts.size, 0);
  vm.runInContext(section('  function renderRun(', '  function deleteRun(') + '\nrenderRun({ sessionId: "team/original" });', context);
  assert.equal(context.currentRun, null, 'a late watcher reply cannot restore the deleted session');
});

test('session groups use team identity, include empty teams and legacy runs, and search team names or first questions', () => {
  const context = vm.createContext({
    pins: testPins(), ui, teamSessionTitle, sessionFolderName, collapsedRunGroups: new Set(), matchesAgentName: (name, query) => name.toLowerCase().includes(query.toLowerCase()), states: { idle: 'Ready' },
    teamFolders: [{ id: 'alpha', name: 'Shared name' }, { id: 'beta', name: 'Shared name' }, { id: 'legacy', name: 'Legacy' }, { id: 'empty', name: 'Empty' }],
    allRuns: [{ sessionId: 'one', teamId: 'alpha', firstQuestion: 'First Alpha', status: 'idle' }, { sessionId: 'two', teamId: 'beta', firstQuestion: 'First Beta' }, { sessionId: 'old', firstQuestion: 'Old request' }, { sessionId: 'gone', teamId: 'removed', firstQuestion: 'Hidden' }],
  });
  vm.runInContext(section('  function listRunGroups(', '  function renderRunList('), context);
  const groups = vm.runInContext('listRunGroups()', context);
  assert.deepEqual(JSON.parse(JSON.stringify(groups.map(group => [group.id, group.folders.flatMap(folder => folder.runs.map(run => run.sessionId))]))), [['alpha', ['one']], ['beta', ['two']], ['legacy', ['old']], ['empty', []]]);
  assert.equal(groups[0].folders[0].runs[0].stateLabel, 'Ready');
  assert.equal(vm.runInContext('listRunGroups("First Beta")[0].id', context), 'beta');
  assert.equal(vm.runInContext('listRunGroups("Shared name").length', context), 2);
  assert.equal(vm.runInContext('listRunGroups("Empty")[0].folders.length', context), 0);
  assert.equal(vm.runInContext('listRunGroups("Hidden").length', context), 0);
});

test('folders group by full working path within each team and remain searchable', () => {
  const context = vm.createContext({
    pins: testPins(), ui, teamSessionTitle, sessionFolderName, collapsedRunGroups: new Set(), matchesAgentName: (name, query) => name.toLowerCase().includes(query.toLowerCase()), states: { idle: 'Ready' },
    teamFolders: [{ id: 'alpha', name: 'Alpha' }, { id: 'beta', name: 'Beta' }],
    allRuns: [
      { sessionId: 'one', teamId: 'alpha', cwd: '/work/Project', firstQuestion: 'First request', status: 'idle' },
      { sessionId: 'two', teamId: 'alpha', cwd: '/work/Project', firstQuestion: 'Follow-up session', status: 'idle' },
      { sessionId: 'three', teamId: 'alpha', cwd: '/other/Project', firstQuestion: 'Other project' },
      { sessionId: 'root', teamId: 'alpha', cwd: '/', firstQuestion: 'Root request' },
      { sessionId: 'missing', teamId: 'alpha', firstQuestion: 'Legacy request' },
      { sessionId: 'four', teamId: 'beta', cwd: '/work/Project', firstQuestion: 'Beta request' },
    ],
  });
  vm.runInContext(section('  function listRunGroups(', '  function renderRunList('), context);
  const groups = JSON.parse(vm.runInContext('JSON.stringify(listRunGroups())', context));
  assert.deepEqual(groups[0].folders.map(folder => [folder.path, folder.name, folder.runs.map(run => run.sessionId)]), [
    ['/work/Project', 'Project', ['one', 'two']], ['/other/Project', 'Project', ['three']], ['/', '/', ['root']], ['', ui('Chưa xác định'), ['missing']],
  ]);
  assert.deepEqual(groups[1].folders[0].runs.map(run => run.sessionId), ['four']);
  const byFolder = JSON.parse(vm.runInContext('JSON.stringify(listRunGroups("/work/Project"))', context));
  assert.deepEqual(byFolder.map(team => team.folders.flatMap(folder => folder.runs.map(run => run.sessionId))), [['one', 'two'], ['four']]);
  const byQuestion = JSON.parse(vm.runInContext('JSON.stringify(listRunGroups("Follow-up"))', context));
  assert.equal(byQuestion.length, 1); assert.equal(byQuestion[0].folders.length, 1);
  assert.deepEqual(byQuestion[0].folders[0].runs.map(run => run.sessionId), ['two']);
  assert.equal(vm.runInContext('listRunGroups("Alpha")[0].folders.length', context), 4);
});

test('desktop and mobile group toggles retain independent team and folder expansion across refreshes', () => {
  const collapsedRunGroups = new Set();
  const teamKey = JSON.stringify(['alpha']), folderKey = JSON.stringify(['alpha', '/work/Project']);
  const desktop = [{ dataset: { teamRunGroup: teamKey }, open: true, isConnected: true }, { dataset: { teamRunGroup: folderKey }, open: true, isConnected: true }];
  const mobile = [{ dataset: { mobileTeamGroup: folderKey }, open: false }];
  const context = vm.createContext({
    pins: testPins(), ui, teamSessionTitle, sessionFolderName, collapsedRunGroups, matchesAgentName: (name, query) => name.includes(query), states: {},
    teamFolders: [{ id: 'alpha', name: 'Alpha' }, { id: 'beta', name: 'Beta' }],
    allRuns: [{ sessionId: 'one', teamId: 'alpha', cwd: '/work/Project', firstQuestion: 'First request' }, { sessionId: 'two', teamId: 'beta', cwd: '/work/Project', firstQuestion: 'Other request' }],
    root: { querySelectorAll: selector => { assert.equal(selector, 'details[data-team-run-group]'); return desktop; } },
    document: { querySelectorAll: selector => { assert.equal(selector, 'details[data-mobile-team-group]'); return mobile; } },
  });
  vm.runInContext(section('  function listRunGroups(', '  function renderRunList('), context);
  const groups = () => JSON.parse(vm.runInContext('JSON.stringify(listRunGroups())', context));
  vm.runInContext("const query = '';" + section("    root.querySelectorAll('details[data-team-run-group]')", "    root.querySelectorAll('[data-team-run]')"), context);
  assert.equal(groups()[0].collapsed, false); assert.equal(groups()[0].folders[0].collapsed, false);
  desktop[1].open = false; desktop[1].ontoggle();
  desktop[0].open = false; desktop[0].ontoggle();
  assert.equal(groups()[0].collapsed, true); assert.equal(groups()[0].folders[0].collapsed, true);
  desktop[0].open = true; desktop[0].ontoggle();
  assert.equal(groups()[0].collapsed, false); assert.equal(groups()[0].folders[0].collapsed, true);
  assert.equal(groups()[1].folders[0].collapsed, false, 'the same path in another team stays independent');
  const main = readFileSync(new URL('../apps/admin/src/main.js', import.meta.url), 'utf8');
  const start = main.indexOf("  document.querySelectorAll('details[data-mobile-team-group]')");
  const end = main.indexOf("  document.querySelectorAll('[data-mobile-terminal]')", start);
  context.teamsView = { setRunGroupExpanded: context.setRunGroupExpanded };
  vm.runInContext(main.slice(start, end), context);
  mobile[0].open = true; mobile[0].ontoggle();
  assert.equal(groups()[0].folders[0].collapsed, false);
  mobile[0].open = false; mobile[0].ontoggle();
  context.allRuns.push({ sessionId: 'new', teamId: 'alpha', cwd: '/work/Project', firstQuestion: 'New request' });
  assert.equal(groups()[0].folders[0].collapsed, true);
  assert.equal(groups()[0].folders[0].runs.length, 2, 'refreshing session data preserves the collapsed folder');
  assert.equal(vm.runInContext('listRunGroups("First request")[0].folders[0].collapsed', context), true);
});

function runSelectionContext() {
  const storage = new Map(), opened = [], loaded = [];
  const selector = { value: 'alpha' }, button = {}, search = { value: 'old search' };
  const detail = { innerHTML: 'old conversation', querySelector: () => detail.innerHTML.includes('team-create-first-session') ? button : null };
  const context = vm.createContext({
    allRuns: [{ sessionId: 'one', teamId: 'alpha' }, { sessionId: 'two', teamId: 'beta' }, { sessionId: 'three', teamId: 'gamma' }, { sessionId: 'old' }],
    teamFolders: [{ id: 'alpha' }, { id: 'beta' }, { id: 'gamma' }, { id: 'legacy' }], selectedTeamId: 'alpha', deletedRuns: new Set(), openingRun: 0,
    root: { querySelector: id => id === '#team-session-search' ? search : id === '#team-run-detail' ? detail : selector }, ui, icon: () => '', create() {}, runVersion: 'old', renderRunList() {}, localStorage: { setItem: (key, value) => storage.set(key, value) }, teamStorageKey: 'selected-team:remote',
    skillsDirty: true, selectedSkills: ['/old-team/skills'], sharedDirty: new Set(['codex']), libraryVersion: 'old', voice: { stop() {} },
    activeRun: 'one', currentRun: {}, updateLive() {}, usageRequest: 0, usageLoading: true, usageErrors: new Map(), library: { agents: ['old-agent'] }, renderUsage() {}, renderSharedProvider() {}, renderSharedSkills() {}, renderLibrary() {}, usagePanel: { hidden: true },
    refresh: async () => { loaded.push(context.selectedTeamId); }, toast: message => assert.fail(message),
    selectTab: tab => assert.equal(tab, 'sessions'), showRun: async id => { opened.push([id, context.selectedTeamId, selector.value, loaded.at(-1)]); return { sessionId: id }; },
  });
  vm.runInContext(section("  root.querySelector('#team-selector').onchange =", "  root.querySelector('#new-team-folder')") + section('  async function openRun(', '  function updateLive(') + section('  function renderEmptyRun(', '  function listRunGroups('), context);
  return { context, storage, selector, opened, loaded, detail, search };
}

test('opening any session changes and persists its owning team before displaying the conversation', async () => {
  const { context, storage, selector, opened, loaded, detail, search } = runSelectionContext();
  const run = await vm.runInContext('openRun("two")', context);
  assert.equal(search.value, ''); assert.doesNotMatch(detail.innerHTML, /old conversation|team-followup-form/); assert.match(detail.innerHTML, /id="team-create-first-session"/);
  assert.equal(run.sessionId, 'two'); assert.equal(selector.value, 'beta'); assert.equal(storage.get('selected-team:remote'), 'beta');
  assert.deepEqual(opened, [['two', 'beta', 'beta', 'beta']]); assert.deepEqual(loaded, ['beta']);
  assert.equal(context.skillsDirty, false); assert.equal(context.selectedSkills.length, 0);
  await vm.runInContext('openRun("two")', context); assert.deepEqual(loaded, ['beta'], 'same-team navigation keeps existing agent configuration loaded');
  await vm.runInContext('openRun("old")', context); assert.equal(selector.value, 'legacy');
  await vm.runInContext('openRun("unknown")', context); assert.equal(opened.length, 3);
});

test('rapid session picks cannot restore an earlier team after a later selection finishes', async () => {
  const { context, selector, opened } = runSelectionContext(), pending = new Map();
  context.refresh = () => new Promise(resolve => pending.set(context.selectedTeamId, resolve));
  const first = vm.runInContext('openRun("two")', context), second = vm.runInContext('openRun("three")', context);
  pending.get('gamma')(); await second;
  pending.get('beta')(); await first;
  assert.equal(selector.value, 'gamma'); assert.equal(context.selectedTeamId, 'gamma');
  assert.equal(opened.length, 1); assert.equal(opened[0][0], 'three');
});

test('manually changing the team cancels an outstanding cross-team session selection', async () => {
  const { context, selector, opened } = runSelectionContext(), pending = new Map();
  context.refresh = () => new Promise(resolve => pending.set(context.selectedTeamId, resolve));
  const selecting = vm.runInContext('openRun("two")', context);
  selector.value = 'alpha'; const manual = selector.onchange({ target: selector });
  pending.get('alpha')(); await manual;
  pending.get('beta')(); await selecting;
  assert.equal(selector.value, 'alpha'); assert.deepEqual(opened, []);
});

test('Team configuration never displays per-session Full access or a sudo password', () => {
  setLanguage('en');
  for (const sudoAuthorized of [false, true]) {
    let body;
    const leader = {}, nodes = { '#team-session-leader': leader };
    const context = vm.createContext({
      ...sessionMembers, ui, getLanguage, TextEncoder, agentMarkdownMaxBytes,
      renderAgentMarkdownImport: (_icon, options) => renderAgentMarkdownImport(() => '', options),
      bindAgentMarkdownImport: () => ({ busy: false }), esc, renderSubagentSettings,
      bindSubagentSettings: () => ({}), icon: () => '', badge: provider => `<span data-provider="${provider}"></span>`,
      library: { agents: [{ id: 'leader', name: 'Leader', provider: 'codex' }, { id: 'worker', name: 'Worker', provider: 'gemini' }] },
      providerNames: { codex: 'Codex', gemini: 'Antigravity' },
      taskImages: null, createImageInput: () => ({ bind() {} }),
      openDialog: (_title, markup) => { body = markup; }, bindFolderPicker() {}, api() {},
      document: { querySelector: selector => nodes[selector] || { querySelector: () => ({}), addEventListener() {} }, querySelectorAll: () => [] },
    });
    vm.runInContext(section('  function sessionDialog(', '  return { get busy()') + `\nsessionDialog({ name: 'Saved team', cwd: '/project', agentIds: ['leader', 'worker'], leaderId: 'leader', fullServerAccess: true, sudoAuthorized: ${sudoAuthorized}, coordinationPrompt: 'Coordinate' }, 'saved-session');`, context);
    assert.doesNotMatch(body, /name="sudoPassword"|name="fullServerAccess"|team-sudo-settings/);
    assert.match(body, /data-provider="codex"/); assert.match(body, /data-provider="gemini"/);
    assert.ok(body.indexOf('<h3>Session details</h3>') < body.indexOf('name="coordinationPrompt"'));
    assert.ok(body.indexOf('name="coordinationPrompt"') < body.indexOf('<h3>Task</h3>'));
  }
});

test('empty Team uses the Terminal welcome layout and the create action, without a composer', () => {
  setLanguage('en');
  let creates = 0;
  const button = {};
  const detail = { querySelector: () => detail.innerHTML ? button : null };
  const context = vm.createContext({ ui, icon: () => '', root: { querySelector: () => detail }, create: () => creates++ });
  vm.runInContext(section('  function renderEmptyRun(', '  function listRunGroups(') + '\nrenderEmptyRun();', context);
  assert.match(detail.innerHTML, /class="terminal-empty"/);
  assert.match(detail.innerHTML, /One workspace for the whole team/);
  assert.match(detail.innerHTML, /id="team-create-first-session"/);
  assert.doesNotMatch(detail.innerHTML, /textarea|team-followup-form|terminal-input/);
  button.onclick();
  assert.equal(creates, 1);
});

test('running configuration exposes task and subagent sections and submits only changed tasks', async () => {
  setLanguage('vi');
  let dialog, fileOptions;
  const calls = [], previews = [];
  const photo = { name: 'task image.png', source: 'harbor-image:11111111-2222-4333-8444-123456789abc', mime: 'image/png', size: 90 };
  const note = { name: 'task note.txt', source: 'harbor-file:aaaabbbb-2222-4333-8444-123456789abc', mime: 'text/plain', size: 15 };
  const settings = { maxConcurrent: 5, model: 'selected', effort: 'high' };
  const context = vm.createContext({ icon: () => '', ...sessionMembers, ui, getLanguage, TextEncoder, agentMarkdownMaxBytes, renderAgentMarkdownImport: (_icon, options) => renderAgentMarkdownImport(() => '', options), bindAgentMarkdownImport: () => ({ busy: false }), esc, renderSubagentSettings, bindSubagentSettings: () => ({ value: () => settings }), openDialog: (title, body, button, submit) => { dialog = { title, body, button, submit }; },
    taskImages: null, sessionTools: { showMedia: (...args) => previews.push(args) }, photo, note, createImageInput: (_api, _scope, _change, options) => { fileOptions = options; return { bind() {}, setSending() {}, stage: () => [], snapshot: () => [] }; }, document: { querySelector: () => ({ querySelector: () => ({}), addEventListener() {} }) },
    api: async (path, options) => { calls.push({ path, body: JSON.parse(options.body) }); return {}; }, refreshWorkspace: async () => {}, toast() {},
  });
  vm.runInContext(section('  function sessionDialog(', '  return { get busy()') + `\nsessionDialog({ configurationLocked: true, taskPrompt: 'Existing task', taskRevision: 'task-one', taskAttachments: [photo, note, { name: 'private', source: '/secret/path' }], leaderSubagentsEnabled: true, leaderSubagentsRevision: 'revision-one', revision: 'config-one', coordinationPrompt: 'Prior rule' }, 'team/session');`, context);
  assert.match(dialog.body, /name="leaderSubagentsEnabled" checked/);
  assert.ok(dialog.body.indexOf('<h3>Thông tin phiên</h3>') < dialog.body.indexOf('<h3>Nhiệm vụ</h3>'));
  assert.match(dialog.body, /name="coordinationPrompt"[^>]*required/);
  assert.match(dialog.body, /Rule điều phối chung/);
  assert.match(dialog.body, /data-agent-md-device/);
  assert.match(dialog.body, /data-agent-md-host/);
  assert.match(dialog.body, /<h3>Nhiệm vụ<\/h3>.*name="taskPrompt".*>Existing task<\/textarea>/);
  assert.doesNotMatch(dialog.body, /name="name"|name="cwd"|name="sudoPassword"|name="leaderId"/);
  await dialog.submit({ leaderSubagentsEnabled: 'on' });
  await dialog.submit({});
  assert.deepEqual(calls, [true, false].map(enabled => ({ path: '/team-runs/team%2Fsession/leader-subagents', body: { enabled, settings, revision: 'revision-one' } })));
  await dialog.submit({ leaderSubagentsEnabled: 'on', taskPrompt: 'Updated task' });
  assert.deepEqual(calls.at(-1).body, { enabled: true, settings, revision: 'revision-one', taskPrompt: 'Updated task', taskRevision: 'task-one' });
  await dialog.submit({ leaderSubagentsEnabled: 'on', coordinationPrompt: '# New rule\n' });
  assert.deepEqual(calls.at(-1).body, { enabled: true, settings, revision: 'revision-one', coordinationPrompt: '# New rule\n', memberRevision: 'config-one' });
  assert.deepEqual(Array.from(fileOptions.getSavedItems()), [photo, note]);
  fileOptions.onOpenSaved(photo, {});
  assert.equal(previews[0][0].id, 'team/session');
  assert.equal(previews[0][1], photo.source);
  assert.equal(previews[0][0].canMediaReply, false);
  fileOptions.onRemoveSaved(photo);
  await dialog.submit({ leaderSubagentsEnabled: 'on', taskPrompt: 'Existing task' });
  assert.deepEqual(calls.at(-1).body, { enabled: true, settings, revision: 'revision-one', taskPrompt: 'Existing task', taskRevision: 'task-one', taskAttachmentSources: [note.source] });
  fileOptions.onRemoveSaved(note);
  await dialog.submit({ leaderSubagentsEnabled: 'on', taskPrompt: 'Existing task' });
  assert.deepEqual(calls.at(-1).body.taskAttachmentSources, []);
  assert.ok(!Object.hasOwn(calls.at(-1).body, 'mediaAttachments'));

});

test('locked Team roster saves selected runtime policies without sending removed agents', async () => {
  setLanguage('vi');
  const createRow = (id, timeoutSeconds, mode) => {
    const checkbox = Object.assign(new EventTarget(), { value: id, checked: true });
    const timeout = { value: String(timeoutSeconds) }, access = Object.assign(new EventTarget(), { value: mode, dataset: { workerAccess: mode } });
    return { checkbox, querySelector: selector => ({ '[name="sessionAgent"]': checkbox, '[data-session-member-timeout]': timeout, '[data-session-member-access]': access })[selector] || null };
  };
  const rows = [createRow('lead', 120, 'full-access'), createRow('worker', 90, 'ask-leader'), createRow('remove', 60, 'default')];
  const queryMembers = selector => selector.includes(':checked') ? rows.filter(row => row.checkbox.checked).map(row => row.checkbox) : selector === '[data-session-member]' ? rows : [];
  const form = { querySelector: () => ({}), querySelectorAll: queryMembers };
  const calls = [];
  let dialog;
  const context = vm.createContext({ icon: () => '', ...sessionMembers, ui, getLanguage, TextEncoder, agentMarkdownMaxBytes, renderAgentMarkdownImport: (_icon, options) => renderAgentMarkdownImport(() => '', options), bindAgentMarkdownImport: () => ({ busy: false }), esc, icon: () => '', badge: () => '', providerNames: {}, library: { agents: [] }, renderSubagentSettings, bindSubagentSettings: () => ({ value: () => ({}) }), taskImages: null, createImageInput: () => ({ bind() {}, setSending() {}, stage: () => [], snapshot: () => [] }), document: { querySelector: selector => selector === '#dialog-form' ? form : { addEventListener() {} }, querySelectorAll: queryMembers }, openDialog: (_title, body, _button, submit, options) => { dialog = { body, submit, options }; }, api: async (path, request) => { calls.push([path, JSON.parse(request.body)]); return {}; }, refreshWorkspace: async () => {}, toast() {} });
  vm.runInContext(section('  function sessionDialog(', '  return { get busy()') + `\nsessionDialog({ configurationLocked: true, name: 'test', cwd: '/project', leaderId: 'lead', agentIds: ['lead','worker','remove'], members: [{ id:'lead', name:'Lead', timeoutSeconds:120 }, { id:'worker', name:'Worker', timeoutSeconds:90 }, { id:'remove', name:'Remove', timeoutSeconds:60 }], memberRevision: 'test', revision:'member-r1', taskPrompt:'Task', taskRevision:'task-r1', leaderSubagentsRevision:'sub-r1' }, 'running-team');`, context);
  assert.match(dialog.body, /<h3>Nhiệm vụ<\/h3>[\s\S]*?<h3>Thành viên<\/h3>[\s\S]*?data-session-member-timeout[\s\S]*?<h3>Subagents<\/h3>/);
  assert.equal(dialog.options.canSubmit({}, form), true);
  rows[2].checkbox.checked = false;
  assert.equal(dialog.options.canSubmit({}, form), true);
  await dialog.submit({});
  assert.equal(calls[0][0], '/team-runs/running-team/leader-subagents');
  assert.equal(calls[0][1].memberRevision, 'member-r1');
  assert.deepEqual(calls[0][1].agentIds, ['lead', 'worker']);
  assert.deepEqual(calls[0][1].memberSettings, { lead: { timeoutSeconds: 120, accessMode: 'full-access' }, worker: { timeoutSeconds: 90, accessMode: 'ask-leader' } });
});

test('new Team setup opens idle without a mission or staged attachments, with coordination rule in session details', async () => {
  setLanguage('vi');
  let dialog, binding, onClose, disposed = false;
  const calls = [], drafts = [{ source: 'draft:local', name: 'screen.png', dataUrl: 'data:image/png;base64,fixture' }, { source: 'draft:file', file: true, name: 'notes.txt', dataUrl: 'data:text/plain;base64,notes' }];
  const attachments = { blocked: false, snapshot: () => drafts, stage(items) { assert.equal(items, drafts); return ['staged-image', 'staged-file']; }, setSending() {}, bind: (...args) => { binding = args; }, dispose: () => { disposed = true; }, prepare() { assert.fail('new-team drafts must not upload to another active session'); } };
  const makeRow = (value, seconds) => {
    const checkbox = Object.assign(new EventTarget(), { value, checked: true });
    const timeout = { value: String(seconds) }, access = Object.assign(new EventTarget(), { value: 'default', dataset: { workerAccess: 'default' } });
    return { checkbox, querySelector: selector => ({ '[name="sessionAgent"]': checkbox, '[data-session-member-timeout]': timeout, '[data-session-member-access]': access })[selector] || null };
  };
  const rows = [makeRow('one', 120), makeRow('two', 300)];
  const queryMembers = selector => selector.includes(':checked') ? rows.filter(row => row.checkbox.checked).map(row => row.checkbox) : selector === '[data-session-member]' ? rows : [];
  const leader = { value: 'one' }, dialogForm = { querySelector: () => ({}), querySelectorAll: queryMembers }, nodes = {
    '#modal': { addEventListener: (_name, handler) => { onClose = handler; } },
    '#dialog-form': dialogForm, '#team-session-leader': leader,
  };
  const context = vm.createContext({
    ...sessionMembers, ui, getLanguage, TextEncoder, agentMarkdownMaxBytes, renderAgentMarkdownImport: (_icon, options) => renderAgentMarkdownImport(() => '', options), bindAgentMarkdownImport: () => ({ busy: false }), esc, taskImages: null, createImageInput: () => attachments, renderSubagentSettings, bindSubagentSettings: () => ({ value: () => ({}) }),
    icon: () => '', badge: () => '', library: { agents: [{ id: 'one', name: 'Leader' }, { id: 'two', name: 'Worker' }] }, selected: new Set(), selectedTeamId: 'team', providerNames: {}, defaultCwd: () => '/project',
    document: { querySelector: selector => nodes[selector] || {}, querySelectorAll: queryMembers },
    openDialog: (_title, body, _button, submit, { canSubmit, canSelectTab }) => { dialog = { body, submit, canSubmit, canSelectTab }; }, bindFolderPicker() {},
    api: async (path, options) => { calls.push({ path, body: JSON.parse(options.body) }); return { session: { id: 'new-session' } }; },
    voice: { stop() {} }, activeRun: 'existing-session', runVersion: '', selectTab() {}, refreshWorkspace: async () => {}, toast() {},
  });
  vm.runInContext(section('  function sessionDialog(', '  return { get busy()') + '\nsessionDialog();', context);
  assert.doesNotMatch(dialog.body, /team-task-composer|team-task-attachments|name="prompt"|name="sudoPassword"|name="fullServerAccess"/);
  assert.ok(dialog.body.indexOf('name="coordinationPrompt"') < dialog.body.indexOf('<h3>Thành viên</h3>'));
  assert.equal(binding, undefined); assert.equal(calls.length, 0);
  const fields = { name: 'Task', cwd: '/project', coordinationPrompt: 'Coordinate', leaderId: 'one' };
  const memberForm = { querySelectorAll: queryMembers };
  assert.equal(dialog.canSelectTab(0, {}), true);
  assert.equal(dialog.canSelectTab(1, { ...fields, name: '  ' }), false);
  assert.equal(dialog.canSelectTab(1, { ...fields, cwd: '' }), false);
  assert.equal(dialog.canSelectTab(1, fields), true);
  assert.equal(dialog.canSubmit({ ...fields, coordinationPrompt: '  ' }, memberForm), false);
  assert.equal(dialog.canSubmit(fields, { querySelectorAll: selector => selector.includes(':checked') ? [rows[0].checkbox] : [rows[0]] }), false);
  assert.equal(dialog.canSubmit(fields, memberForm), true); assert.equal(calls.length, 0);
  await dialog.submit(fields);
  assert.equal(calls[0].path, '/team-runs'); assert.equal(Object.hasOwn(calls[0].body, 'prompt'), false);
  assert.equal(Object.hasOwn(calls[0].body, 'mediaAttachments'), false);
  assert.equal(Object.hasOwn(calls[0].body, 'fullServerAccess'), false);
  assert.equal(Object.hasOwn(calls[0].body, 'sudoPassword'), false);
  assert.deepEqual(calls[0].body.memberSettings, { one: { timeoutSeconds: 120, accessMode: 'full-access' }, two: { timeoutSeconds: 300, accessMode: 'default' } });
  assert.equal(context.activeRun, 'new-session'); assert.equal(onClose, undefined); assert.equal(disposed, false);
});

test('Team setup starts with session details and embeds common coordination before the other tabs', () => {
  const setup = section('    openDialog(configuration ?', '      const agentIds =');
  assert.match(setup, /Thông tin phiên[\s\S]*?\$\{coordinationField\}[\s\S]*?<\/section>\$\{taskField\}[\s\S]*?Thành viên/);
  assert.doesNotMatch(setup, /name="coordinationPrompt"/);
  const task = section('    const coordinationField =', '    let subagents;');
  assert.match(task, /name="coordinationPrompt"/);
  assert.doesNotMatch(task.slice(task.indexOf('const taskField')), /\$\{coordinationField\}/);
});

test('opening a session from the flow keeps the flow tab active', async () => {
  const { context, opened } = runSelectionContext();
  const tabs = []; context.selectTab = tab => tabs.push(tab);
  await vm.runInContext('openRun("two", "flow")', context);
  assert.deepEqual(tabs, ['flow']);
  assert.equal(opened[0][0], 'two');
});

test('desktop Team sidebar keeps archive immediately before create and no manual list refresh', () => {
  const header = source.match(/<div class="chat-sidebar-heading">([\s\S]*?)<div class="search team-session-search">/)[1];
  const ids = [...header.matchAll(/id="(team-[^"]+)"/g)].map(match => match[1]);
  assert.deepEqual(ids, ['team-collapse-sessions', 'team-desktop-archives', 'team-desktop-create']);
  assert.doesNotMatch(source, /team-refresh-sessions|team-secondary-session-actions/);
  assert.match(source, /#team-desktop-archives'\)\.onclick = \(\) => openArchived\(\)/);
  assert.match(source, /#team-mobile-archives'\)\.onclick = \(\) => openArchived\(\)/);
  assert.match(source, /id="team-refresh-usage"/);
  assert.match(source, /session-footer team-session-footer/);
});

test('Leader agent defaults render editable helper settings with no enable switch', () => {
  const body=renderSubagentSettings({leaderSubagentSettings:{maxConcurrent:6,model:'fixture',effort:'high'}},esc,{defaultsOnly:true});
  assert.doesNotMatch(body,/name="leaderSubagentsEnabled"/);
  assert.match(body,/data-subagent-options aria-disabled="false"/);
  assert.match(body,/value="6"/);
  assert.match(body,/value="fixture" selected/);
  assert.match(body,/value="high" selected/);
});
