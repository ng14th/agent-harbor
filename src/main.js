import { ui, locale, usageSource, quotaLabel, createLanguageSelect, localizeMetadata, localizeError, setLanguage } from './app/i18n.js';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import '@xterm/xterm/css/xterm.css';
import './styles/style.css';
import './styles/theme.css';
import './features/terminals/terminal-workspace.css';
import './styles/mobile-navigation.css';
import codexLogo from './assets/ai/codex.svg?raw';
import claudeLogo from './assets/ai/claude.svg?raw';
import antigravityLogoUrl from './assets/ai/antigravity-color.png';
import { createThemeToggle, terminalTheme } from './app/theme.js';
import { createTeamsView } from './features/teams/teams.js';
import { bindFolderPicker } from './components/folders.js';
import { groupAccounts } from './features/accounts/account-groups.js';
import { matchesAgentName } from './components/agent-search.js';
import { canReadAccountQuota, renderAccountQuota } from './features/accounts/account-quota.js';
import { accountFamilyBusy } from '../shared/account-family.js';
import { resetImageCaches, clearImageScope, openSessionImage } from './features/workspace/images.js';
import { installerCommand } from '../shared/installer-command.js';
import { createTerminalInput, sendTerminalPrompt, handleTerminalCopy } from './features/terminals/terminal-input.js';
import { bindTerminalTouch } from './features/terminals/terminal-touch.js';
import { bindTerminalClipboard } from './features/terminals/terminal-clipboard.js';
import { createTerminalOutput } from './features/terminals/terminal-output.js';
import { createServerControls } from './features/servers/servers.js';
import { trackWorkspaceViewport } from './app/workspace-viewport.js';
import { createSessionTools } from './features/workspace/session-tools.js';
import './features/workspace/session-tools.css';
import { renderServerMonitoring } from './features/servers/server-monitoring.js';
import './features/servers/server-monitoring.css';
import './components/voice-input.css';
import './components/composer-paste.css';
import { isDocumentLink } from '../shared/document-links.js';
import { bindTerminalDocuments } from './features/terminals/terminal-documents.js';
import { createLiveSocket } from './app/live-socket.js';

const root = document.querySelector('#app');
trackWorkspaceViewport(window);
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const names = { codex: 'Codex', claude: 'Claude', gemini: 'Antigravity', shell: 'Shell' };
const marks = {
  codex: codexLogo.replace('<svg ', '<svg aria-hidden="true" '),
  claude: claudeLogo.replace('<svg ', '<svg aria-hidden="true" '),
  gemini: `<img src="${antigravityLogoUrl}" alt="" aria-hidden="true">`,
};
const icon = (name, size = 20) => `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${({ terminal: '<rect x="3" y="4" width="18" height="16" rx="3"/><path d="m7 9 3 3-3 3m6 0h4"/>', grid: '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>', settings: '<path d="m9 3-.6 2.4-2 .9-2.2-.7-2 3.4 1.7 1.7v2.6L2.2 15l2 3.4 2.2-.7 2 .9L9 21h4l.6-2.4 2-.9 2.2.7 2-3.4-1.7-1.7v-2.6l1.7-1.7-2-3.4-2.2.7-2-.9L13 3Z"/><circle cx="11" cy="12" r="3"/>', workflow: '<rect x="9" y="2" width="6" height="5" rx="1"/><rect x="2" y="17" width="6" height="5" rx="1"/><rect x="16" y="17" width="6" height="5" rx="1"/><path d="M12 7v5M5 17v-5h14v5"/>', message: '<path d="M21 11a8 8 0 0 1-8 8H7l-5 3 2-6a8 8 0 0 1-1-5V5a3 3 0 0 1 3-3h12a3 3 0 0 1 3 3Z"/><path d="M7 7h10M7 11h7"/>', chart: '<path d="M4 4v16h17M9 15v-4m5 4V7m5 8v-6"/>', users: '<circle cx="9" cy="8" r="3"/><path d="M3 21v-2a6 6 0 0 1 12 0v2M16 5a3 3 0 0 1 0 6m2 4a5 5 0 0 1 3 4v2"/>', account: '<rect x="3" y="4" width="18" height="16" rx="3"/><circle cx="9" cy="10" r="2"/><path d="M6 16a3 3 0 0 1 6 0m3-7h3m-3 4h3"/>', cpu: '<rect x="6" y="6" width="12" height="12" rx="2"/><rect x="9" y="9" width="6" height="6" rx="1"/><path d="M9 3v3m6-3v3M9 18v3m6-3v3M3 9h3m-3 6h3m12-6h3m-3 6h3"/>', server: '<rect x="3" y="3" width="18" height="7" rx="2"/><rect x="3" y="14" width="18" height="7" rx="2"/><path d="M7 6.5h.01M7 17.5h.01m5-11h5m-5 11h5"/>', plus: '<path d="M12 5v14M5 12h14"/>', logout: '<path d="M9 4H4v16h5m6-12 4 4-4 4M9 12h10"/>', refresh: '<path d="M20 7v5h-5M4 17v-5h5"/><path d="M6 7a7 7 0 0 1 12-1l2 6M4 12l2 6a7 7 0 0 0 12-1"/>', close: '<path d="m6 6 12 12M6 18 18 6"/>', shield: '<path d="m12 3 8 3v5c0 5-8 10-8 10S4 16 4 11V6l8-3Z"/><path d="m8 12 3 3 5-6"/>', search: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 4 4"/>', folder: '<path d="M3 7a2 2 0 0 1 2-2h5l2 2h7a2 2 0 0 1 2 2v10H3Z"/>' })[name] || ''}</svg>`;
let overview;
let usage = [];
let agentAccounts = [];
let archivedAccounts = [];
let showArchivedAccounts = false;
let accountQuery = '';
let accountProvider = 'all', accountFolderType = 'all';
const accountBusy = new Set();
const checkedLoginSessions = new Set();
const expandedAccountGroups = new Set();
const accountQuotaChecked = new Map();
let accountQuotaRefresh = null;
let auth;
let selectedServer = localStorage.getItem('selected-server') || '', serverEpoch = 0, switchingServer = false, serverControls;
const terminalStorageKey = () => selectedServer === 'local' ? 'selected-terminal' : 'selected-terminal:' + selectedServer;
let selected = localStorage.getItem(terminalStorageKey());
let view = 'terminals';
let filter = 'all';
let query = '';
let terminal;
let terminalTouch;
let terminalDocuments;
let terminalClipboard;
let fit;
let socket;
let observer;
let mountedId;
let terminalInput;
let refreshing = null;
let poll;
let teamsView;
let sessionTools;
let mobileSelectedRun = null;
const mobileRunQuestions = new Map();
let themeToggle = createThemeToggle(() => { if (terminal) selectSession(selected, true); });

function toast(message) {
  const target = document.querySelector('#toast');
  target.textContent = localizeError(message);
  target.classList.add('visible');
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => target.classList.remove('visible'), 5000);
}
async function api(path, options = {}) {
  const scoped = !/^\/(auth|login|logout|setup|servers)(?:[/?]|$)/.test(path), epoch = serverEpoch;
  const controller = !options.signal && (!options.method || options.method === 'GET') ? new AbortController() : null;
  const timeout = controller ? setTimeout(() => controller.abort(), 20_000) : null;
  try {
    const response = await fetch(`/api${path}`, { ...options, signal: options.signal || controller?.signal, headers: { 'Content-Type': 'application/json', ...(scoped ? { 'X-Harbor-Server': selectedServer } : {}), ...options.headers } });
    const body = await response.json();
    if (scoped && epoch !== serverEpoch) throw new Error(ui('Đã đổi máy chủ; bỏ qua phản hồi của máy trước.'));
    if (!response.ok) {
      if (response.status === 401 && path !== '/login') { clearInterval(poll); disposeTerminal(); auth = await api('/auth'); renderAuth(); }
      throw new Error(localizeError(body.error) || ui('Không thể kết nối.'));
    }
    return localizeMetadata(body);
  } finally { clearTimeout(timeout); }
}
const date = value => value ? new Date(value).toLocaleString(locale(), { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : ui('Chưa có dữ liệu');
const number = value => Number.isFinite(value) ? new Intl.NumberFormat(locale(), { notation: 'compact', maximumFractionDigits: 1 }).format(value) : '—';
const usd = value => value == null ? '—' : new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(value);
const badge = provider => `<span class="agent-mark ${esc(provider)}">${marks[provider] || icon('terminal', 18)}</span>`;

async function changeLanguage(previous) {
  if (terminalInput?.busy || teamsView?.busy) {
    setLanguage(previous);
    document.querySelectorAll('.language-select').forEach(select => { select.value = previous; });
    toast(ui('Đợi thao tác hiện tại hoàn tất trước khi đổi ngôn ngữ.'));
    return;
  }
  const authForm = document.querySelector('#auth-form');
  if (authForm) {
    const fields = [...authForm.querySelectorAll('input')].map(input => [input.name, input.value]);
    themeToggle = createThemeToggle(() => { if (terminal) selectSession(selected, true); });
    renderAuth();
    for (const [name, value] of fields) document.querySelector('#auth-form').elements[name].value = value;
    return;
  }
  clearInterval(poll);
  disposeTerminal();
  while (refreshing) { try { await refreshing; } catch {} }
  themeToggle = createThemeToggle(() => { if (terminal) selectSession(selected, true); });
  await start({ preserveUI: true });
}

function renderAuth() {
  sessionTools?.dispose();
  terminalInput?.dispose();
  resetImageCaches();
  teamsView?.dispose();
  const setup = !auth.configured && auth.setupAllowed;
  root.innerHTML = ui`<main class="login-layout"><div class="login-story"><a class="brand" href="/">${icon('terminal', 26)}<span>agent<span class="brand-light">harbor</span><small>YOUR AGENTS. ONE HOME.</small></span></a><div class="login-heading"><span class="eyebrow">TERMINAL CONTROL CENTER</span><h1>Mọi agent.<br>Một nơi làm việc.</h1><p>Mở terminal, giao việc và quay lại bất cứ lúc nào.<br>Các phiên tiếp tục chạy trên máy chủ của bạn.</p><div class="login-providers">${['codex', 'claude', 'gemini'].map(p => `<span>${badge(p)}${names[p]}</span>`).join('')}</div></div><div class="login-foot">${icon('shield', 16)} Truy cập riêng · Chạy trên máy của bạn</div></div><div class="login-panel"><form id="auth-form"><span class="eyebrow">${setup ? ui('THIẾT LẬP LẦN ĐẦU') : ui('CHÀO MỪNG TRỞ LẠI')}</span><h2>${setup ? ui('Tạo tài khoản quản trị') : ui('Đăng nhập workspace')}</h2><p>${setup ? ui('Tài khoản này có quyền mở và điều khiển terminal trên máy chủ.') : ui('Dùng tài khoản quản trị để kết nối với Mac của bạn.')}</p>${!auth.configured && !setup ? ui('<div class="notice">Mở <strong>http://localhost:4310</strong> trên máy chủ để tạo tài khoản trước.</div>') : ''}<label>Username<input name="username" autocomplete="username" required minlength="3" maxlength="64" placeholder="Tên đăng nhập" ${!auth.configured && !setup ? 'disabled' : ''}></label><label>Mật khẩu<input name="password" type="password" autocomplete="${setup ? 'new-password' : 'current-password'}" required minlength="${setup ? 12 : 1}" maxlength="256" placeholder="${setup ? ui('Ít nhất 12 ký tự') : ui('Nhập mật khẩu')}" ${!auth.configured && !setup ? 'disabled' : ''}></label><p id="auth-error" class="error" role="alert"></p><button class="primary full" ${!auth.configured && !setup ? 'disabled' : ''}>${setup ? ui('Tạo tài khoản & mở workspace') : ui('Đăng nhập')}</button><div class="auth-note">${icon('shield', 16)} Mật khẩu được lưu dưới dạng băm scrypt.</div></form></div></main>`;
  const controls = document.createElement('div'); controls.className = 'login-preferences';
  controls.append(createLanguageSelect(changeLanguage), themeToggle); root.querySelector('.login-panel').append(controls);
  document.querySelector('#auth-form').onsubmit = async event => {
    event.preventDefault();
    const button = event.currentTarget.querySelector('button');
    button.disabled = true;
    try {
      const fields = Object.fromEntries(new FormData(event.currentTarget));
      await api(setup ? '/setup' : '/login', { method: 'POST', body: JSON.stringify(fields) });
      auth = await api('/auth');
      await start();
    } catch (error) { document.querySelector('#auth-error').textContent = localizeError(error.message); }
    finally { button.disabled = false; }
  };
}

function renderShell(preserveUI = false) {
  sessionTools?.dispose();
  sessionTools = createSessionTools({ api, serverId: selectedServer });
  const inputState = preserveUI ? terminalInput?.captureState() : undefined;
  const teamState = preserveUI ? teamsView?.captureState() : undefined;
  terminalInput?.dispose();
  teamsView?.dispose();
  root.innerHTML = ui`<div class="workspace"><aside class="sidebar"><a class="brand" href="/">${icon('terminal', 25)}<span>agent<span class="brand-light">harbor</span><small>TERMINAL WORKSPACE</small></span></a><span class="nav-caption">WORKSPACE</span><nav><button data-view="terminals">${icon('terminal')}<span>Terminals</span><span id="nav-count" class="nav-count"></span></button><button data-view="host">${icon('cpu')}<span>Máy chủ</span></button></nav><div class="sidebar-divider"></div><span class="nav-caption">AGENTS</span><div class="provider-nav">${Object.entries(names).map(([id, name]) => `<button data-filter="${id}">${badge(id)}<span>${name}</span><span id="count-${id}" class="provider-count">0</span></button>`).join('')}</div><div class="sidebar-bottom"><div class="host-mini">${icon('server')}<div><strong id="host-name">Mac</strong><span id="host-status">Đã kết nối</span></div><span class="online-dot"></span></div><button id="logout" class="user-button"><span class="avatar">${esc(auth.username?.slice(0, 1).toUpperCase())}</span><span>${esc(auth.username)}<small>Quản trị viên</small></span>${icon('logout', 17)}</button></div></aside><main class="main"><header class="topbar"><div><span class="breadcrumb">Workspace</span><span class="slash">/</span><strong id="page-breadcrumb">Terminals</strong></div><div class="topbar-right"><span class="connection-tag"><span class="online-dot"></span>Mac connected</span><span class="domain">terminal.lab14.io.vn</span></div></header><div class="page-content"><div class="page-title"><div><span class="eyebrow">YOUR LOCAL AGENT WORKSPACE</span><h1 id="page-title">Terminal agents<span class="title-dot">.</span></h1><p id="page-description">Tạo phiên, theo dõi công việc và tiếp tục từ nơi bạn đã dừng.</p></div><button id="create" class="primary">${icon('plus', 18)}Tạo terminal</button></div><section id="stats" class="stats"></section><div id="terminals-view"><div class="section-toolbar"><button id="toggle-terminal-sessions" class="secondary" aria-expanded="false" aria-controls="sessions">${icon('grid', 17)}Phiên</button><div class="tabs"><button data-status="all" class="active">Tất cả phiên <span id="total-count">0</span></button><button data-status="running">Đang chạy</button><button data-status="hibernated">Ngủ đông</button><button data-status="stopped">Đã dừng</button></div></div><div class="terminal-layout"><section class="session-panel"><div class="panel-heading"><span>PHIÊN LÀM VIỆC</span><div class="session-heading-actions"><button id="create-terminal" class="icon-button" aria-label="Tạo terminal" title="Tạo terminal">${icon('plus', 18)}</button><button id="refresh" class="icon-button" aria-label="Làm mới">${icon('refresh', 16)}</button></div></div><div class="search">${icon('search', 17)}<input id="search" aria-label="Tìm terminal" placeholder="Tìm terminal…"></div><div id="sessions" class="session-list"></div><div class="session-footer">${icon('shield', 14)} Terminal/Shell: ngủ đông sau 15 phút nhàn rỗi, xóa phiên sau 24 giờ. Team giữ nguyên.</div></section><section class="terminal-panel"><div id="terminal-heading"></div><div id="terminal-placeholder"></div><div id="terminal" aria-label="Nội dung terminal"></div><div id="terminal-input"></div><div id="terminal-footer" class="terminal-footer"></div></section><aside id="terminal-session-tools" class="session-tools" hidden></aside></div><section id="external" class="external-section"></section></div><section id="usage-view" hidden></section><section id="host-view" hidden></section></div></main></div><dialog id="modal"></dialog>`;
  document.querySelector('.topbar-right').prepend(createLanguageSelect(changeLanguage), themeToggle);
  document.querySelectorAll('.provider-count').forEach(count => { count.hidden = true; });
  document.querySelector('.topbar>div:first-child').insertAdjacentHTML('afterbegin', '<span class="topbar-brand">agent<span>harbor</span></span>');
  document.querySelector('[data-view="host"]').insertAdjacentHTML('beforebegin', ui`<button data-view="accounts">${icon('account')}<span>Tài khoản agents</span></button>`);
  document.querySelector('#usage-view').insertAdjacentHTML('beforebegin', '<section id="accounts-view" hidden></section>');
  document.querySelector('[data-view="terminals"]').insertAdjacentHTML('afterend', `<button data-view="teams">${icon('users')}<span>Agent Teams</span></button>`);
  document.querySelector('#accounts-view').insertAdjacentHTML('afterend', '<section id="teams-view" hidden></section>');
  teamsView = createTeamsView({ initialState: teamState, serverId: selectedServer, api, esc, icon, badge, openDialog, toast, refreshWorkspace: refresh, defaultCwd: () => overview.defaultCwd, openSession: async id => {
    await refresh();
    if (!overview.sessions.some(session => session.id === id)) { toast(ui('Terminal đã bị xóa. Hội thoại và kết quả vẫn được lưu tại đây.')); return; }
    changeView('terminals'); selectSession(id);
  } });
  serverControls = createServerControls({ api, esc, openDialog, selected: selectedServer, onSelect: switchServer, onError: toast });
  terminalInput = createTerminalInput(document.querySelector('#terminal-input'), {
    initialState: inputState,
    api,
    send: sendTerminalInput,
    sendPrompt: (text, { streamed = false } = {}) => {
      const targetSocket = socket, targetId = mountedId;
      const session = overview?.sessions.find(row => row.id === targetId);
      const account = agentAccounts.find(row => row.id === session?.accountId);
      return sendTerminalPrompt(text, {
        streamed,
        codex: session?.provider === 'codex' && session.kind === 'agent' && account?.connectionMode !== 'api',
        bracketed: terminal?.modes.bracketedPasteMode || session?.kind === 'agent' && account?.connectionMode === 'api',
        send: data => {
          if (socket !== targetSocket || mountedId !== targetId || selected !== targetId || targetSocket?.readyState !== WebSocket.OPEN) return false;
          targetSocket.send(JSON.stringify({ type: 'input', data })); return true;
        },
      });
    },
    bracketed: () => { const session = overview?.sessions.find(row => row.id === selected); return terminal?.modes.bracketedPasteMode || session?.kind === 'agent' && agentAccounts.find(account => account.id === session.accountId)?.connectionMode === 'api'; },
    applicationCursor: () => terminal?.modes.applicationCursorKeysMode,
    onDirect: (enabled, focus) => { if (terminal) { terminal.textarea.readOnly = !enabled; terminal.options.cursorBlink = enabled; if (enabled && focus) terminal.focus(); } },
  });
  document.querySelector('#terminal').addEventListener('paste', event => { if (terminalInput.pasteImages(event)) { event.stopImmediatePropagation(); return; } if (!terminalInput.direct) { terminalInput.pasteText(event); event.preventDefault(); event.stopImmediatePropagation(); } }, true);
  document.querySelectorAll('[data-view]').forEach(button => {
    button.setAttribute('aria-label', { terminals: 'Terminals', teams: 'Agent Teams', accounts: ui('Tài khoản agents'), host: ui('Máy chủ') }[button.dataset.view]);
    button.dataset.tooltip = button.getAttribute('aria-label');
    button.onclick = () => changeView(button.dataset.view);
  });
  document.querySelectorAll('[data-filter]').forEach(button => {
    button.setAttribute('aria-label', ui`Lọc ${names[button.dataset.filter]}`);
    button.dataset.tooltip = names[button.dataset.filter];
    button.onclick = () => { filter = button.dataset.filter; changeView('terminals'); renderSessions(); };
  });
  document.querySelector('.brand').setAttribute('aria-label', 'Agent Harbor');
  document.querySelectorAll('[data-status]').forEach(button => button.onclick = () => {
    statusFilter = button.dataset.status;
    document.querySelectorAll('[data-status]').forEach(item => item.classList.toggle('active', item === button));
    renderSessions();
  });
  document.querySelector('#toggle-terminal-sessions').onclick = event => {
    const open = document.querySelector('.terminal-layout').classList.toggle('sessions-open');
    event.currentTarget.setAttribute('aria-expanded', String(open));
  };
  document.querySelector('#search').oninput = event => { query = event.target.value.toLowerCase(); renderSessions(); };
  document.querySelector('#create-terminal').onclick = createDialog;
  document.querySelector('#create').onclick = () => view === 'teams' ? teamsView.create() : view === 'accounts' ? addAccountDialog() : createDialog();
  document.querySelector('#refresh').onclick = () => { filter = 'all'; refresh().catch(error => toast(error.message)); };
  document.querySelector('#logout').onclick = async () => { try { await api('/logout', { method: 'POST' }); clearInterval(poll); disposeTerminal(); auth = await api('/auth'); renderAuth(); } catch (error) { toast(error.message); } };
  document.querySelector('#logout').setAttribute('aria-label', ui('Đăng xuất'));
  const mobileLogout = document.createElement('button');
  mobileLogout.className = 'icon-button mobile-logout';
  mobileLogout.setAttribute('aria-label', ui('Đăng xuất'));
  mobileLogout.innerHTML = icon('logout', 17);
  mobileLogout.onclick = document.querySelector('#logout').onclick;
  document.querySelector('.topbar-right').append(mobileLogout);
  const mobileMenu = document.createElement('button');
  mobileMenu.type = 'button'; mobileMenu.id = 'mobile-menu-toggle'; mobileMenu.className = 'icon-button';
  mobileMenu.setAttribute('aria-label', ui('Mở menu ứng dụng')); mobileMenu.setAttribute('aria-expanded', 'false'); mobileMenu.setAttribute('aria-controls', 'mobile-nav');
  mobileMenu.innerHTML = '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h16"/></svg>';
  document.querySelector('.topbar-right').append(mobileMenu);
  root.insertAdjacentHTML('beforeend', ui`<div id="mobile-nav-backdrop" hidden></div><aside id="mobile-nav" aria-label="Menu ứng dụng" hidden><div class="mobile-nav-heading"><strong>Agent Harbor</strong><button type="button" id="mobile-nav-close" class="icon-button" aria-label="Đóng menu">${icon('close', 20)}</button></div><nav id="mobile-nav-apps" aria-label="Ứng dụng"></nav><section class="mobile-nav-history"><h2>Phiên làm việc</h2><div id="mobile-nav-sessions"></div></section><button type="button" id="mobile-nav-logout">${icon('logout', 17)}Đăng xuất</button></aside>`);
  mobileMenu.onclick = openMobileNavigation;
  document.querySelector('#mobile-nav-close').onclick = closeMobileNavigation;
  document.querySelector('#mobile-nav-backdrop').onclick = closeMobileNavigation;
  document.querySelector('#mobile-nav-logout').onclick = () => { closeMobileNavigation(); document.querySelector('#logout').click(); };
  root.onkeydown = event => { if (event.key === 'Escape' && !document.querySelector('#mobile-nav')?.hidden) closeMobileNavigation(); };
  changeView(view);
}
let statusFilter = 'all';
function openMobileNavigation() {
  renderMobileNavigation();
  document.querySelector('#mobile-nav').hidden = false;
  document.querySelector('#mobile-nav-backdrop').hidden = false;
  document.querySelector('#mobile-menu-toggle').setAttribute('aria-expanded', 'true');
  document.querySelector('#mobile-nav-close').focus();
}
function closeMobileNavigation() {
  document.querySelector('#mobile-nav').hidden = true;
  document.querySelector('#mobile-nav-backdrop').hidden = true;
  document.querySelector('#mobile-menu-toggle').setAttribute('aria-expanded', 'false');
}
function renderMobileNavigation() {
  const apps = document.querySelector('#mobile-nav-apps');
  if (!apps) return;
  apps.innerHTML = [['terminals', 'Terminals', 'terminal'], ['teams', 'Agent Teams', 'users'], ['accounts', ui('Tài khoản agents'), 'account'], ['host', ui('Máy chủ'), 'cpu']]
    .map(([key, label, glyph]) => `<button type="button" data-mobile-view="${key}" ${view === key ? 'aria-current="page"' : ''}>${icon(glyph, 19)}<span>${label}</span></button>`).join('');
  apps.querySelectorAll('[data-mobile-view]').forEach(button => { button.onclick = () => { changeView(button.dataset.mobileView); closeMobileNavigation(); }; });
  const terminalRows = (overview?.sessions || []).filter(session => session.kind !== 'team');
  const teamRows = teamsView?.listRuns() || [];
  document.querySelector('#mobile-nav-sessions').innerHTML = ui`<div class="mobile-nav-section-heading"><h3>Terminals</h3><button type="button" data-mobile-create-terminal aria-label="Tạo terminal">${icon('plus', 18)}</button></div>${terminalRows.map(session => `<button type="button" data-mobile-terminal="${esc(session.id)}" class="mobile-nav-session ${selected === session.id && view === 'terminals' ? 'active' : ''}">${badge(session.provider)}<span><strong>${esc(session.name)}</strong><small>${session.status === 'running' ? ui('Đang chạy') : session.status === 'hibernated' ? ui('Ngủ đông') : ui('Đã dừng')}</small></span></button>`).join('') || ui('<p>Chưa có phiên terminal.</p>')}<div class="mobile-nav-section-heading"><h3>Agent Teams</h3><button type="button" data-mobile-create-team aria-label="Tạo phiên team">${icon('plus', 18)}</button></div>${teamRows.map(run => `<div class="mobile-nav-run"><button type="button" data-mobile-run="${esc(run.sessionId)}" aria-expanded="${mobileSelectedRun === run.sessionId}">${icon('users', 17)}<span><strong>${esc(run.name)}</strong><small>${esc(run.teamName)}</small></span><span aria-hidden="true">${mobileSelectedRun === run.sessionId ? '⌄' : '›'}</span></button>${mobileSelectedRun === run.sessionId ? `<div class="mobile-nav-questions">${(mobileRunQuestions.get(run.sessionId) || []).map(question => `<button type="button" data-mobile-question="${question.index}" data-mobile-run-id="${esc(run.sessionId)}">${esc(question.text)}</button>`).join('') || ui('<p>Chưa có câu hỏi trong phiên.</p>')}</div>` : ''}</div>`).join('') || ui('<p>Chưa có phiên team.</p>')}`;
  document.querySelector('[data-mobile-create-terminal]').onclick = () => { closeMobileNavigation(); changeView('terminals'); createDialog(); };
  document.querySelector('[data-mobile-create-team]').onclick = () => { closeMobileNavigation(); changeView('teams'); teamsView.create(); };
  document.querySelectorAll('[data-mobile-terminal]').forEach(button => { button.onclick = () => { changeView('terminals'); selectSession(button.dataset.mobileTerminal); closeMobileNavigation(); }; });
  document.querySelectorAll('[data-mobile-run]').forEach(button => { button.onclick = async () => {
    const id = button.dataset.mobileRun;
    if (mobileSelectedRun === id) { mobileSelectedRun = null; renderMobileNavigation(); return; }
    mobileSelectedRun = id; renderMobileNavigation(); changeView('teams');
    const run = await teamsView.openRun(id);
    if (!run) { mobileSelectedRun = null; renderMobileNavigation(); return; }
    if (mobileSelectedRun !== id) return;
    const questions = (run.messages || []).flatMap((message, index) => message.kind === 'task' ? [{ index, text: message.text }] : []);
    if (!questions.length && run.prompt) questions.push({ index: -1, text: run.prompt });
    mobileRunQuestions.set(id, questions); renderMobileNavigation();
  }; });
  document.querySelectorAll('[data-mobile-question]').forEach(button => { button.onclick = async () => {
    const id = button.dataset.mobileRunId;
    await teamsView.openRun(id, Number(button.dataset.mobileQuestion));
    closeMobileNavigation();
  }; });
}
function changeView(next) {
  if (!selectedServer) return;
  if (next !== 'terminals') terminalInput?.stopVoice();
  view = next;
  document.querySelector('.workspace').classList.toggle('terminal-workspace', view === 'terminals');
  const copy = { terminals: ['Terminals', 'Terminal agents', ui('Tạo phiên, theo dõi công việc và tiếp tục từ nơi bạn đã dừng.')], teams: ['Agent Teams', 'Agent Teams', ui('Chọn folder agent, giao nhiệm vụ và theo dõi trưởng nhóm điều phối.')], accounts: [ui('Tài khoản agents'), ui('Tài khoản agents'), ui('Thêm tài khoản, quản lý đăng nhập và chọn tài khoản cho từng terminal.')], usage: [ui('Usage & giới hạn'), ui('Usage & giới hạn'), ui('Quota tài khoản và chi phí API, với nguồn dữ liệu rõ ràng.')], host: [ui('Máy chủ'), 'Mac workspace', ui('Kết nối, tiến trình và cách truy cập workspace của bạn.')] }[view];
  for (const key of ['terminals', 'teams', 'accounts', 'usage', 'host']) document.querySelector(`#${key}-view`).hidden = key !== view;
  teamsView?.setVisible(view === 'teams');
  document.querySelector('.main').dataset.view = view;
  document.querySelectorAll('[data-view]').forEach(button => button.classList.toggle('active', button.dataset.view === view));
  document.querySelector('#page-breadcrumb').textContent = copy[0];
  document.querySelector('#page-title').innerHTML = `${copy[1]}<span class="title-dot">.</span>`;
  document.querySelector('#page-description').textContent = copy[2];
  document.querySelector('#create').hidden = view === 'terminals' || view === 'teams';
  document.querySelector('#create').innerHTML = `${icon('plus', 18)}${view === 'teams' ? ui('Tạo phiên team') : view === 'accounts' ? ui('Thêm tài khoản') : ui('Tạo terminal')}`;
  if (view === 'terminals') setTimeout(() => fitTerminal(), 0);
  if (view === 'accounts') refreshAccountQuotas();
  renderMobileNavigation();
}
function renderStats() {
  const active = overview.sessions.filter(s => s.status === 'running').length;
  const installed = overview.providers.filter(p => p.id !== 'shell' && p.installed).length;
  document.querySelector('#stats').innerHTML = [
    [ui('Phiên đang chạy'), active, ui`${overview.sessions.length} phiên được quản lý`, 'terminal', 'mint'],
    [ui('Agents khả dụng'), `${installed}<span class="stat-denominator">/ 3</span>`, 'Codex · Claude · Antigravity', 'grid', 'blue'],
    [ui('Tiến trình bên ngoài'), overview.external.length, ui('Được phát hiện trên máy chủ'), 'server', 'amber'],
    [ui('Lưu phiên'), ui('<span class="stat-text">Đang bật</span>'), ui('tmux · độc lập với trình duyệt'), 'shield', 'mint'],
  ].map(([label, value, subtitle, glyph, color]) => `<article class="stat-card"><div class="stat-top"><span>${label}</span><span class="stat-icon ${color}">${icon(glyph, 18)}</span></div><strong class="stat-number">${value}</strong><small>${subtitle}</small></article>`).join('');
  document.querySelector('#nav-count').textContent = active;
  document.querySelector('#total-count').textContent = overview.sessions.length;
  document.querySelector('#host-name').textContent = overview.hostname;
  document.querySelector('.domain').textContent = overview.accessUrl?.replace(/^https?:\/\//, '') || '';
  for (const id of Object.keys(names)) {
    const count = overview.sessions.filter(s => s.provider === id && s.status === 'running').length;
    const badge = document.querySelector(`#count-${id}`);
    badge.textContent = count;
    badge.hidden = count === 0;
  }
}
function renderSessions() {
  const list = overview.sessions.filter(s => (filter === 'all' || s.provider === filter) && (statusFilter === 'all' || s.status === statusFilter) && `${s.name} ${s.cwd} ${s.provider}`.toLowerCase().includes(query));
  document.querySelectorAll('[data-filter]').forEach(button => button.classList.toggle('selected', button.dataset.filter === filter));
  document.querySelector('#sessions').innerHTML = list.length ? list.map(s => `<button class="session-card ${selected === s.id ? 'selected' : ''}" data-session="${s.id}"><div class="session-card-top">${badge(s.provider)}<span class="session-name">${esc(s.name)}</span><span class="state-dot ${s.status}"></span></div><div class="session-path">${icon('folder', 13)}<span title="${esc(s.cwd)}">${esc(s.cwd)}</span></div><div class="session-meta"><span>${names[s.provider]}</span><span>${s.status === 'running' ? ui('Đang chạy') : s.status === 'hibernated' ? ui('Ngủ đông') : ui('Đã dừng')}<span class="meta-separator">·</span>${date(s.createdAt)}</span></div></button>`).join('') : ui`<div class="empty-list">${icon('terminal', 28)}<strong>${overview.sessions.length ? ui('Không có phiên phù hợp') : ui('Workspace sẵn sàng')}</strong><p>${overview.sessions.length ? ui('Thử đổi bộ lọc hoặc từ khóa.') : ui('Tạo terminal đầu tiên để bắt đầu.')}</p><button id="empty-create" class="text-button">${icon('plus', 15)}Tạo terminal</button></div>`;
  document.querySelectorAll('[data-session]').forEach(button => button.onclick = () => selectSession(button.dataset.session));
  document.querySelector('#empty-create')?.addEventListener('click', createDialog);
  const selectedSession = overview.sessions.find(s => s.id === selected);
  const toolsRoot = document.querySelector('#terminal-session-tools');
  toolsRoot.hidden = !selectedSession;
  sessionTools.bind(toolsRoot, selectedSession);
  if (selectedSession) { renderTerminalHeader(selectedSession); }
  else {
    if (mountedId) disposeTerminal();
    document.querySelector('#terminal-heading').innerHTML = ui`<div class="terminal-heading"><span class="terminal-label">${icon('terminal', 17)} TERMINAL</span><span class="subtle">Chưa chọn phiên</span></div>`;
    document.querySelector('#terminal-placeholder').hidden = false;
    document.querySelector('#terminal-placeholder').innerHTML = ui`<div class="terminal-empty"><div class="empty-terminal-icon">${icon('terminal', 38)}</div><span class="eyebrow">READY WHEN YOU ARE</span><h2>Một không gian cho mọi agent.</h2><p>Tạo terminal Codex, Claude hoặc Antigravity.<br>Mọi phiên đều ở đây khi bạn quay lại.</p><button id="terminal-create" class="secondary">${icon('plus', 17)}Tạo terminal đầu tiên</button><div class="empty-command"><span>$</span> your next great idea starts here<span class="cursor"></span></div></div>`;
    document.querySelector('#terminal-create').onclick = createDialog;
    document.querySelector('#terminal-footer').innerHTML = '';
  }
  updateTerminalInput();
  renderExternal();
}
function sendTerminalInput(data) {
  if (data === '\x03' && terminal?.hasSelection()) { terminalClipboard?.copy(); return true; }
  if (socket?.readyState !== WebSocket.OPEN || mountedId !== selected) return false;
  socket.send(JSON.stringify({ type: 'input', data }));
  if (data === '\x03') terminalInput?.cancelDraft();
  return true;
}
async function copyTerminalSelection(text = terminal?.getSelection()) {
  const source = terminal;
  if (!text) return;
  try { await navigator.clipboard.writeText(text); toast(ui('Đã sao chép vào clipboard của thiết bị này.')); }
  catch {
    if (terminal !== source) return;
    openDialog(ui('Sao chép chữ terminal'), ui('<p class="dialog-description">Giữ trên chữ trong ô bên dưới để chọn và sao chép bằng menu của thiết bị.</p><textarea id="terminal-copy-text" aria-label="Chữ terminal đã chọn" rows="10" readonly spellcheck="false"></textarea>'), ui('Đóng'), () => {});
    const input = document.querySelector('#terminal-copy-text');
    input.value = text; input.focus(); input.select();
  }
}
function renderTerminalHeader(session) {
  document.querySelector('#terminal-heading').innerHTML = ui`<div class="terminal-heading"><span class="terminal-title">${badge(session.provider)}<strong>${esc(session.name)}</strong><span id="socket-state" class="socket-state">${socket?.readyState === WebSocket.OPEN ? ui('Đã kết nối') : session.status === 'hibernated' ? ui('Ngủ đông') : session.status === 'stopped' ? ui('Đã dừng') : ui('Đang kết nối…')}</span></span><div class="terminal-actions">${session.status === 'hibernated' ? `<button id="resume-terminal" class="secondary">${ui('Tiếp tục phiên')}</button>` : ''}<button id="reconnect" class="icon-button" aria-label="Kết nối lại" title="Kết nối lại">${icon('refresh', 16)}</button><button id="stop" class="danger-text">${session.status === 'running' ? ui('Dừng phiên') : ui('Xóa phiên')}</button></div></div><div class="terminal-directory">${icon('folder', 13)}${esc(session.cwd)}<span>${names[session.provider]}</span></div>`;
  document.querySelector('#resume-terminal')?.addEventListener('click', async event => {
    event.currentTarget.disabled = true;
    try {
      await api(`/sessions/${session.id}/resume`, { method: 'POST' }); terminalInput?.resetStream(session.id); await refresh();
      if (selected === session.id && (!socket || mountedId !== session.id)) selectSession(session.id, true);
    }
    catch (error) { toast(error.message); renderTerminalHeader(session); }
  });
  if (session.status === 'hibernated') document.querySelector('#terminal-heading').insertAdjacentHTML('beforeend', ui('<div class="auth-terminal-notice">Đã ngủ đông để giảm RAM. Bấm Tiếp tục phiên để mở lại. Shell chỉ khôi phục thư mục, không giữ biến trong bộ nhớ. Phiên bị xóa sau 24 giờ không hoạt động.</div>'));
  document.querySelector('#reconnect').onclick = () => selectSession(session.id, true);
  const account = agentAccounts.find(row => row.id === session.accountId);
  if (account) document.querySelector('.terminal-directory span').textContent = `${names[session.provider]} · ${account.name}`;
  if (['login', 'logout', 'check'].includes(session.kind)) document.querySelector('#terminal-heading').insertAdjacentHTML('beforeend', ui`<div class="auth-terminal-notice">Làm theo hướng dẫn CLI: mở URL đăng nhập trên thiết bị của bạn và nhập mã khi được yêu cầu. Kiểm tra lại trạng thái trong Tài khoản agents.</div>`);
  if (session.kind === 'install') document.querySelector('#terminal-heading').insertAdjacentHTML('beforeend', ui('<div class="auth-terminal-notice">Đang chạy lệnh cài CLI trong folder hồ sơ. Xem kết quả bên dưới; Dừng phiên để hủy cài đặt.</div>'));
  if (session.kind === 'team') document.querySelector('#terminal-heading').insertAdjacentHTML('beforeend', ui('<div class="auth-terminal-notice">Phiên team tự điều phối. Xem hội thoại và kết quả trong tab Agent Teams.</div>'));
  document.querySelector('#stop').onclick = () => stopDialog(session);
  document.querySelector('#terminal-footer').innerHTML = ui`<span><span class="online-dot"></span> ${esc(session.command || names[session.provider])}</span><div><span class="terminal-touch-hint">Giữ rồi kéo để chọn chữ</span><button id="terminal-copy" ${terminal?.hasSelection() ? '' : 'disabled'}>Sao chép</button>${session.provider !== 'shell' && session.kind !== 'team' && account?.connectionMode !== 'api' ? ui`<button id="usage-command">Sao chép lệnh usage</button>` : ''}<button id="interrupt">Ctrl + C</button><span id="terminal-size"></span></div>`;
  document.querySelector('#terminal-copy').onclick = () => terminalClipboard?.copy();
  document.querySelector('#interrupt').onclick = () => sendTerminalInput('\x03');
  document.querySelector('#usage-command')?.addEventListener('click', async () => { try { await navigator.clipboard.writeText(overview.providers.find(p => p.id === session.provider).usageCommand); toast(ui('Đã sao chép lệnh. Dán vào agent khi agent đang chờ nhập.')); } catch { toast(ui('Lệnh: ') + overview.providers.find(p => p.id === session.provider).usageCommand); } });
}
function updateTerminalInput() {
  const session = overview?.sessions.find(row => row.id === selected);
  terminalInput?.update(session?.id || null, socket?.readyState === WebSocket.OPEN && mountedId === selected, Boolean(session?.attachable), session?.provider !== 'shell' && session?.kind === 'agent');
}
function disposeTerminal() {
  socket?.dispose(); socket = null;
  observer?.disconnect();
  terminalTouch?.dispose(); terminalTouch = null;
  terminalDocuments?.dispose(); terminalDocuments = null;
  terminalClipboard?.dispose(); terminalClipboard = null;
  terminal?.dispose();
  terminal = null; fit = null; mountedId = null; updateTerminalInput();
}
function fitTerminal() {
  if (!fit || !terminal || view !== 'terminals') return;
  try {
    terminal.options.fontSize = window.matchMedia('(max-width:720px)').matches ? 12 : 14;
    fit.fit();
    if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ type: 'resize', cols: terminal.cols, rows: terminal.rows }));
    const size = document.querySelector('#terminal-size');
    if (size) size.textContent = ui`${terminal.cols} × ${terminal.rows}`;
  } catch {}
}
function selectSession(id, force = false) {
  selected = id;
  document.querySelector('.terminal-layout').classList.remove('sessions-open');
  document.querySelector('#toggle-terminal-sessions').setAttribute('aria-expanded', 'false');
  localStorage.setItem(terminalStorageKey(), id);
  renderSessions();
  if (mountedId === id && !force) return;
  disposeTerminal();
  const session = overview.sessions.find(s => s.id === id);
  if (!session) return;
  mountedId = id;
  document.querySelector('#terminal-placeholder').hidden = true;
  const light = document.documentElement.dataset.theme === 'light';
  let output = createTerminalOutput(light);
  terminal = new Terminal({ cursorBlink: terminalInput.direct, fontSize: window.matchMedia('(max-width:720px)').matches ? 12 : 14, fontFamily: '"SFMono-Regular", Menlo, Consolas, monospace', scrollback: 10_000, minimumContrastRatio: light ? 7 : 4.5, theme: terminalTheme(), linkHandler: {
    allowNonHttpProtocols: true,
    activate(event, source) {
      event.preventDefault();
      if (/\.(png|jpe?g|webp|gif)(?:[?#].*)?$/i.test(source)) openSessionImage(api, id, source).catch(error => toast(error.message));
      else if (isDocumentLink(source)) sessionTools.showDocument(session, source);
      else if (/^https?:\/\//i.test(source)) window.open(source, '_blank', 'noopener,noreferrer');
    },
  } });
  fit = new FitAddon();
  terminal.loadAddon(fit);
  terminal.open(document.querySelector('#terminal'));
  terminalDocuments = bindTerminalDocuments(terminal, source => sessionTools.showDocument(session, source),
    session.provider === 'codex' ? label => api(`/session-tools/${session.id}/document-link?label=${encodeURIComponent(label)}`).then(result => result.source) : null);
  terminalTouch = bindTerminalTouch(terminal, { openDocumentAt: event => terminalDocuments?.openAt(event) });
  terminalClipboard = bindTerminalClipboard(terminal, {
    copy: copyTerminalSelection,
    copied: () => toast(ui('Đã sao chép vào clipboard của thiết bị này.')),
    active: () => view === 'terminals' && mountedId === selected && !document.querySelector('dialog[open]'),
  });
  terminal.onSelectionChange(() => {
    const button = document.querySelector('#terminal-copy');
    if (button) button.disabled = !terminal.hasSelection();
  });
  // Keep terminal protocol replies enabled while directing keyboard input to the composer.
  terminal.textarea.readOnly = !terminalInput.direct;
  terminal.attachCustomKeyEventHandler(event => {
    if (handleTerminalCopy(event, terminal, text => terminalClipboard.copy(text))) return false;
    if (terminalInput.direct) return true;
    terminalInput.handleKeyEvent(event);
    return false;
  });
  if (!session.attachable) {
    if (session.status === 'hibernated') {
      const target = terminal;
      api(`/sessions/${id}/history`).then(result => { if (terminal === target) { target.write(result.output.replace(/\r?\n/g, '\r\n')); fitTerminal(); } }).catch(error => toast(error.message));
    } else terminal.writeln(ui('\r\nPhiên này đã dừng và không còn terminal để mở lại.'));
    updateTerminalInput();
    return;
  }
  socket = createLiveSocket(`${location.protocol === 'https:' ? 'wss:' : 'ws:'}//${location.host}/terminal/${id}${selectedServer === 'local' ? '' : '?serverId=' + encodeURIComponent(selectedServer)}`, {
    onOpen() { output = createTerminalOutput(light); fitTerminal(); updateTerminalInput(); refresh().catch(() => {}); },
    onStatus(status) { updateTerminalInput(); const state = document.querySelector('#socket-state'); if (state) state.textContent = status === 'live' ? ui('Đã kết nối') : ui('Đang kết nối…'); },
    onMessage(_event, message) {
      if (!message) return;
      if (message.type === 'lifecycle') { socket?.dispose(); socket = null; updateTerminalInput(); refresh().catch(() => {}); return; }
      if (message.type === 'output') terminal?.write(output(message.data));
      if (message.type === 'exit') { terminal?.writeln(ui('\r\n[Kết nối terminal đã kết thúc]')); refresh().catch(() => {}); }
    },
    onClose(event) {
      updateTerminalInput();
      if (document.querySelector('#socket-state')) document.querySelector('#socket-state').textContent = ui('Mất kết nối');
      if (event.code === 4001) { api('/auth').then(data => { if (!data.authenticated) { clearInterval(poll); disposeTerminal(); auth = data; renderAuth(); } }); return; }
      refresh().catch(() => {});
    },
  });
  terminal.onData(data => { if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ type: 'input', data })); });
  observer = new ResizeObserver(() => fitTerminal());
  observer.observe(document.querySelector('#terminal'));
  setTimeout(fitTerminal, 50);
}
function renderExternal() {
  document.querySelector('#external').innerHTML = ui`<div class="external-heading"><h3>${icon('server', 17)}Tiến trình ngoài workspace <span class="count-chip">${overview.external.length}</span></h3><span>Chỉ xem thông tin</span></div>${overview.external.length ? `<div class="external-list">${overview.external.map(row => ui`<div class="external-row">${badge(row.provider)}<strong>${names[row.provider]}</strong><code>PID ${row.pid}</code><span>TTY ${esc(row.tty)}</span><span class="subtle">Không thể gắn trực tiếp</span></div>`).join('')}</div>` : ui('<p class="external-empty">Chưa phát hiện tiến trình agent nào bên ngoài workspace.</p>')}<p class="external-note">Phiên mở trực tiếp trong SSH hoặc ứng dụng khác chưa được quản lý ở đây. Tạo phiên mới trong workspace để mở lại qua web.</p>`;
}

function accountGroups() { return groupAccounts([...agentAccounts, ...archivedAccounts]); }
function usageCard(data, extra = '') {
  const p = overview.providers.find(p => p.id === data.provider);
  const manual = data.manual;
  return ui`<article class="usage-card"><div class="usage-card-heading">${badge(data.provider)}<h2>${p.name}</h2><span class="installed">${p.installed ? ui('Đã cài') : ui('Chưa cài')}</span></div><p class="usage-account-name">${esc(data.accountName)}</p><h4>QUOTA GÓI ĐĂNG KÝ</h4>${data.windows.length ? data.windows.map(w => ui`<div class="quota-line"><span>${esc(quotaLabel(w.label))}${w.expired ? ui(' · Đã qua kỳ reset') : ''}</span><strong>${w.remainingPercent}% <small>còn lại</small></strong></div><div class="progress ${w.expired ? 'stale' : ''}"><span style="width:${w.remainingPercent}%"></span></div><p class="metric-note">Reset ${date(w.resetAt)}</p>`).join('') : ui('<div class="unknown-metric">—<span>Chưa có dữ liệu tự động</span></div>')}<p class="source-label">${data.source ? `${esc(usageSource(data.source))} · ${date(data.observedAt)}` : data.provider === 'codex' ? ui('Bấm Làm mới quota để đọc trực tiếp từ Codex; không cần log phiên.') : ui`Xem trong agent bằng ${esc(p.usageCommand)}`}</p>${data.quotaError ? `<p class="error" role="status">${esc(data.quotaError)}${data.source ? ui(' Đang hiển thị số liệu ghi nhận trước đó.') : ''}</p>` : ''}${manual?.remainingPercent != null ? ui`<div class="manual-quota"><span>Quota nhập tay</span><strong>${manual.remainingPercent}% còn lại</strong><small>Reset ${date(manual.resetAt)} · Cập nhật ${date(manual.observedAt)}</small></div>` : ''}<div class="usage-divider"></div><h4>CHI PHÍ API · NHẬP TAY</h4><div class="cost-row"><strong>${usd(manual?.apiCostUsd)}</strong><span>/ ${usd(manual?.apiBudgetUsd)} ngân sách</span></div>${manual?.apiBudgetUsd > 0 && manual?.apiCostUsd != null ? ui`<div class="progress cost"><span style="width:${Math.min(100, manual.apiCostUsd / manual.apiBudgetUsd * 100)}%"></span></div><p class="metric-note">Còn ${usd(Math.max(0, manual.apiBudgetUsd - manual.apiCostUsd))}</p>` : ui('<p class="metric-note">Nhập chi phí từ dashboard của nhà cung cấp.</p>')}<div class="token-summary">${data.accountTokens?.lifetimeTokens != null ? ui`<span>Tokens tài khoản · Codex API</span><strong>${number(data.accountTokens.lifetimeTokens)}</strong><small>${date(data.observedAt)}</small>` : data.tokens ? data.provider === 'codex' ? ui`<span>Tokens · phiên ghi nhận mới nhất</span><strong>${number(data.tokens.total_tokens)}</strong><small>${date(data.tokens.observedAt)}</small>` : ui`<span>Tokens · cache Claude</span><strong>${number(Object.values(data.tokens.models || {}).reduce((n, m) => n + (m.inputTokens || 0) + (m.outputTokens || 0) + (m.cacheReadInputTokens || 0) + (m.cacheCreationInputTokens || 0), 0))}</strong><small>${esc(data.tokens.observedAt)} · có thể cũ</small>` : ui('<span>Token thống kê</span><strong>—</strong><small>Chưa có nguồn dữ liệu</small>')}</div>${data.provider === 'codex' ? ui`<button type="button" class="secondary full" data-view-profile-usage="${data.accountId}">Làm mới quota</button>` : ''}<button type="button" class="secondary full" data-edit-usage="${data.accountId}">Cập nhật quota / chi phí</button><button type="button" class="text-button full" data-manage-accounts>Quản lý đăng nhập / tài khoản</button><button type="button" class="text-button full" data-copy="${esc(p.usageCommand)}">Sao chép ${esc(p.usageCommand)}</button>${extra}</article>`;
}
function renderUsage() {
  const groups = accountGroups().filter(group => group.active);
  document.querySelector('#usage-view').innerHTML = ui`<div class="notice usage-notice">${icon('chart', 20)}<div><strong>Usage theo agent gốc</strong><p>Bấm Làm mới quota để đọc trực tiếp từ Codex. Nhiều clone có thể dùng chung quota của tài khoản đăng nhập; không cộng dồn phần trăm quota.</p></div></div><div class="usage-grid">${groups.map(group => {
    const data = usage.find(row => row.accountId === group.root.id) || { provider: group.root.provider, accountId: group.root.id, accountName: group.root.name, windows: [], tokens: null, manual: null };
    return usageCard(data, ui`<button type="button" class="text-button full" data-account-check="${group.root.id}">Kiểm tra agent gốc</button>${cloneSection(group)}`);
  }).join('')}</div><p class="usage-footnote">Chi phí API và ngân sách do bạn báo cáo. Quota Codex đọc trực tiếp khi bạn mở usage hoặc làm mới; log phiên là nguồn dự phòng. Từng số liệu có nguồn và thời điểm ghi nhận riêng.</p>`;
  bindUsageActions(); bindAccountActions();
}
function bindUsageActions() {
  document.querySelectorAll('[data-manage-accounts]').forEach(button => { button.onclick = () => { document.querySelector('#modal')?.close(); changeView('accounts'); }; });
  document.querySelectorAll('[data-edit-usage]').forEach(button => { button.onclick = () => { document.querySelector('#modal')?.close(); usageDialog(button.dataset.editUsage).catch(error => toast(error.message)); }; });
  document.querySelectorAll('[data-copy]').forEach(button => { button.onclick = async () => { try { await navigator.clipboard.writeText(button.dataset.copy); toast(ui('Đã sao chép ') + button.dataset.copy); } catch { toast(button.dataset.copy); } }; });
}
function renderHost() {
  document.querySelector('#host-view').innerHTML = ui`<div class="host-card"><div class="host-visual">${icon('server', 64)}<span class="connection-tag"><span class="online-dot"></span>Đã kết nối</span></div><div><span class="eyebrow">LOCAL EXECUTION · REMOTE ACCESS</span><h2>${esc(overview.hostname)}</h2><p>Agent chạy trên máy chủ đang chọn bằng CLI hoặc API trực tiếp, với tài khoản và thư mục của máy đó.</p><dl><dt>Hệ điều hành</dt><dd>${esc(overview.platform)}</dd><dt>Thư mục mặc định</dt><dd><code>${esc(overview.defaultCwd)}</code></dd><dt>Giữ phiên</dt><dd>tmux · không phụ thuộc trình duyệt hay SSH</dd><dt>Truy cập dự kiến</dt><dd>${esc(overview.accessUrl)} · ${overview.vpnOnly ? 'Cloudflare One Client / WARP' : ui('Truy cập cục bộ')}</dd><dt>Đăng nhập web</dt><dd>${esc(auth.username)} · Phiên đăng nhập 12 giờ</dd></dl></div></div>${renderServerMonitoring(overview.monitoring, esc)}<div class="host-notes"><article>${icon('shield', 24)}<h3>Phiên tiếp tục chạy</h3><p>Đóng tab, ngắt SSH hoặc khởi động lại web server sẽ không dừng agent trong tmux.</p></article><article>${icon('server', 24)}<h3>Máy chủ cần hoạt động</h3><p>Máy ngủ sẽ tạm ngừng truy cập và tác vụ. Tắt hoặc khởi động lại máy chủ sẽ mất tiến trình đang chạy.</p></article><article>${icon('terminal', 24)}<h3>CLI giữ quyền mặc định</h3><p>Web không bật chế độ bỏ qua phê duyệt của Codex, Claude hay Antigravity. Agent vẫn có thể hỏi bạn xác nhận trong terminal.</p></article></div>`;
}
const accountStates = () => ({ 'logged-in': ui('Đã lưu đăng nhập'), 'logged-out': ui('Chưa đăng nhập'), unknown: ui('Chưa xác định'), unchecked: ui('Chưa kiểm tra') });
function accountLogoutButton(account) {
  if (account.archivedAt) return '';
  const busy = accountFamilyBusy(account, [...agentAccounts, ...archivedAccounts], overview.sessions, accountBusy);
  return ui`<button type="button" class="icon-button account-logout" data-account-logout="${account.id}" aria-label="Đăng xuất ${esc(account.name)}" title="${busy ? ui('Dừng các phiên của agent và clone trước khi đăng xuất') : ui('Đăng xuất')}" ${busy || !account.installed ? 'disabled' : ''}>${icon('logout', 18)}</button>`;
}
function accountQuota(account) {
  const data = usage.find(row => row.accountId === account.id);
  return ui`<div class="account-inline-quota" data-account-quota="${esc(account.id)}" aria-label="Quota tài khoản" ${data?.quotaError ? `title="${esc(data.quotaError)}"` : ''}>${renderAccountQuota(data, account.provider, esc, date)}</div>`;
}
const accountQuotaIdentity = account => JSON.stringify([account.status, account.checkedAt, account.email, account.authMode, account.connectionMode]);
function refreshAccountQuotas() {
  if (view !== 'accounts' || switchingServer || accountQuotaRefresh) return;
  const visible = new Set([...document.querySelectorAll('#accounts-view [data-account-quota]')].filter(panel => !panel.closest('details') || panel.closest('details').open).map(panel => panel.dataset.accountQuota));
  const queue = [...agentAccounts, ...archivedAccounts].filter(account => visible.has(account.id) && canReadAccountQuota(account, overview.sessions, accountBusy) && (accountQuotaChecked.get(account.id)?.identity !== accountQuotaIdentity(account) || Date.now() - accountQuotaChecked.get(account.id).at >= 60_000));
  if (!queue.length) return;
  const state = { epoch: serverEpoch }; accountQuotaRefresh = state;
  const read = async () => {
    while (queue.length && state.epoch === serverEpoch && view === 'accounts' && !switchingServer) {
      const account = queue.shift(), identity = accountQuotaIdentity(account);
      accountQuotaChecked.set(account.id, { at: Date.now(), identity });
      try {
        const data = await api(`/accounts/${encodeURIComponent(account.id)}/usage`);
        if (state.epoch !== serverEpoch) return;
        const current = [...agentAccounts, ...archivedAccounts].find(row => row.id === account.id);
        if (!current || !canReadAccountQuota(current, overview.sessions, accountBusy) || accountQuotaIdentity(current) !== identity) continue;
        usage = [...usage.filter(row => row.accountId !== account.id), data];
        document.querySelectorAll('[data-account-quota]').forEach(panel => {
          if (panel.dataset.accountQuota !== account.id) return;
          panel.innerHTML = renderAccountQuota(data, account.provider, esc, date);
          if (data.quotaError) panel.title = data.quotaError; else panel.removeAttribute('title');
        });
      } catch {}
    }
  };
  void Promise.all([read(), read()]).finally(() => { if (accountQuotaRefresh === state) accountQuotaRefresh = null; });
}
function accountBody(account) {
  if (account.archivedAt) return ui`<div class="account-info"><p class="account-status">Đã gỡ hồ sơ · ${date(account.archivedAt)}</p><p class="directory-help">${esc(account.path)}</p></div>${accountQuota(account)}<div class="account-controls"><button type="button" class="secondary" data-account-restore="${account.id}">Khôi phục hồ sơ</button></div>`;
  const running = overview.sessions.filter(session => session.accountId === account.id && session.kind !== 'team' && session.status === 'running');
  const busy = accountBusy.has(account.id) || account.busy;
  return ui`<div class="account-info"><p class="account-status ${account.status === 'logged-in' ? 'signed-in' : ''}">${account.needsApiSetup ? ui('Thiếu token API') : account.authMode === 'api-key' && account.apiKeyConfigured ? account.keyVerified ? ui('API Key đã xác minh') : ui('Đã lưu API Key · chưa xác minh') : accountStates()[account.status] || accountStates().unknown}</p>${account.authMode === 'api-key' ? `<p class="account-identity">${account.connectionMode === 'api' ? ui('API trực tiếp · ') + esc(account.model) : ui('CLI dùng API Key')}</p>` : ''}${account.email || account.loginMethod ? `<p class="account-identity">${esc(account.email || '')}${account.loginMethod ? ` · ${esc(account.loginMethod)}` : ''}</p>` : ''}<p class="directory-help">${esc(account.path)}</p><p class="metric-note">${account.checkedAt ? ui`Kiểm tra ${date(account.checkedAt)}` : ui('Bấm kiểm tra để đọc trạng thái từ CLI.')}</p>${running.length ? ui`<p class="account-running">${running.length} phiên đang hoạt động.</p><button type="button" class="text-button" data-account-session="${running[0].id}">Mở phiên đang hoạt động</button>` : ''}${!account.installed ? ui('<p class="metric-note">CLI chưa được cài trên máy chủ.</p>') : ''}</div>${accountQuota(account)}<div class="account-controls"><button type="button" class="secondary" data-account-check="${account.id}" ${accountBusy.has(account.id) || !account.installed ? 'disabled' : ''}>Kiểm tra</button>${!account.system && !account.archivedAt && account.authMode === 'cli' && ['claude', 'codex'].includes(account.provider) ? ui`<button type="button" class="secondary" data-account-json="${account.id}" ${busy ? 'disabled' : ''}>Nhập cấu hình</button>` : ''}${!account.system ? ui`<button type="button" class="secondary" data-account-resources="${account.id}" ${busy ? 'disabled' : ''}>Skills và thư mục chung</button>` : ''}${account.authMode === 'api-key' ? ui`<button type="button" class="secondary" data-account-connection="${account.id}" ${busy ? 'disabled' : ''}>Cấu hình key</button>` : ''}${!account.system && account.authMode === 'cli' && (account.needsApiSetup || !account.installed) ? ui`<button type="button" class="primary" data-account-install="${account.id}" ${busy ? 'disabled' : ''}>${account.installed ? ui('Cài lại CLI') : ui('Cài CLI')}</button>` : ''}${!account.needsApiSetup && account.status !== 'logged-in' && account.authMode !== 'api-key' ? ui`<button type="button" class="primary" data-account-login="${account.id}" ${busy || !account.installed ? 'disabled' : ''}>Đăng nhập</button>` : ''}${account.status !== 'logged-in' && !account.needsApiSetup && !account.system && account.authMode !== 'api-key' ? ui`<button type="button" class="secondary" data-account-command="${account.id}">Lệnh login terminal</button>` : ''}</div>`;
}
function cloneSection(group) {
  if (!group.clones.length) return '<p class="directory-help clone-count">0 agent clone</p>';
  return `<details class="account-clones" data-account-clones="${group.root.id}" ${expandedAccountGroups.has(group.root.id) ? 'open' : ''}><summary>${group.clones.length} agents clone · ${esc([...new Set(group.clones.map(account => account.cloneTeam?.name || ui('Bản sao độc lập')))].join(' · '))}</summary>${group.clones.map(account => `<section class="account-clone"><p class="clone-team">${esc(account.cloneTeam?.name || ui('Bản sao độc lập'))}</p><p class="directory-help">${esc(account.path)}</p></section>`).join('')}</details>`;
}
function renderAccounts() {
  const active = groupAccounts(agentAccounts), archived = groupAccounts(archivedAccounts);
  const searching = Boolean(accountQuery.trim()) || accountProvider !== 'all' || accountFolderType !== 'all';
  const displayed = (showArchivedAccounts ? archived : active).filter(group => (accountProvider === 'all' || group.root.provider === accountProvider) && (accountFolderType === 'all' || (group.root.system ? 'shared' : 'private') === accountFolderType)).flatMap(group => {
    if (matchesAgentName(group.root.name, accountQuery)) return [group];
    const clones = group.clones.filter(account => matchesAgentName(account.name, accountQuery));
    return clones.length ? [{ ...group, clones }] : [];
  });
  const panel = document.querySelector('#accounts-view');
  if (!panel.querySelector('#account-search')) panel.innerHTML = ui`<div class="notice usage-notice">${icon('shield', 20)}<div><strong>Quản lý theo agent gốc</strong><p>Các hồ sơ đang dùng được nhóm theo agent gốc. Hồ sơ đã gỡ chỉ hiển thị trong mục Đã gỡ.</p></div></div><div class="section-toolbar"><div class="tabs"></div><div class="search agent-account-search">${icon('search', 17)}<input id="account-search" type="search" aria-label="Tìm tên agent trong tài khoản" placeholder="Tìm tên agent…" value="${esc(accountQuery)}"></div></div><div class="account-filters"><label>Nhóm agent<select id="account-provider"><option value="all">Tất cả nhóm</option><option value="codex">Codex</option><option value="claude">Claude</option><option value="gemini">Antigravity</option></select></label><label>Loại thư mục<select id="account-folder-type"><option value="all">Tất cả loại</option><option value="shared">Dùng chung</option><option value="private">Folder riêng</option></select></label></div><div class="account-grid"></div>`;
  panel.querySelector('.tabs').innerHTML = ui`<button data-account-tab="active" class="${showArchivedAccounts ? '' : 'active'}">Đang quản lý <span>${active.length}</span></button><button data-account-tab="archived" class="${showArchivedAccounts ? 'active' : ''}">Đã gỡ <span>${archived.length}</span></button>`;
  panel.querySelector('.account-grid').innerHTML = `${displayed.length ? displayed.map(group => `<article class="account-card" data-root-account="${group.root.id}"><div class="account-heading">${badge(group.root.provider)}<div><h2>${esc(group.root.name)}</h2><span>${names[group.root.provider]} · ${group.root.system ? ui('Dùng chung trên máy chủ') : group.root.sourceAccountId ? 'Agent clone' : ui('Agent gốc')}</span></div>${accountLogoutButton(group.root)}</div>${accountBody(group.root)}${cloneSection(group)}</article>`).join('') : `<p class="team-empty" role="status">${searching ? ui('Không tìm thấy agent phù hợp.') : ui('Chưa có agent gốc trong danh sách này.')}</p>`}`;
  const providerFilter = panel.querySelector('#account-provider'), folderFilter = panel.querySelector('#account-folder-type');
  providerFilter.value = accountProvider; folderFilter.value = accountFolderType;
  providerFilter.onchange = () => { accountProvider = providerFilter.value; renderAccounts(); };
  folderFilter.onchange = () => { accountFolderType = folderFilter.value; renderAccounts(); };
  const input = document.querySelector('#account-search');
  input.oninput = () => {
    accountQuery = input.value;
    if (accountQuery.trim()) for (const group of showArchivedAccounts ? archived : active) {
      if (!matchesAgentName(group.root.name, accountQuery) && group.clones.some(account => matchesAgentName(account.name, accountQuery))) expandedAccountGroups.add(group.root.id);
    }
    renderAccounts();
  };
  bindAccountActions(); refreshAccountQuotas();
}
function bindAccountActions() {
  document.querySelectorAll('[data-account-clones]').forEach(details => {
    details.querySelector('summary').onclick = event => {
      event.preventDefault(); details.open = !details.open;
      if (details.open) expandedAccountGroups.add(details.dataset.accountClones); else expandedAccountGroups.delete(details.dataset.accountClones);
      refreshAccountQuotas();
    };
  });
  document.querySelectorAll('[data-view-profile-usage]').forEach(button => { button.onclick = async () => {
    const label = button.textContent; button.disabled = true; button.textContent = ui('Đang đọc usage…');
    try { await viewProfileUsage(button.dataset.viewProfileUsage); }
    catch (error) { toast(error.message); }
    finally { if (button.isConnected) { button.disabled = false; button.textContent = label; } }
  }; });
  document.querySelectorAll('[data-account-tab]').forEach(button => { button.onclick = () => { showArchivedAccounts = button.dataset.accountTab === 'archived'; renderAccounts(); }; });
  document.querySelectorAll('[data-account-restore]').forEach(button => { button.onclick = async () => {
    button.disabled = true;
    try { await api(`/accounts/${button.dataset.accountRestore}/restore`, { method: 'POST' }); showArchivedAccounts = false; await refresh(); toast(ui('Đã khôi phục hồ sơ. Đăng nhập để dùng lại.')); }
    catch (error) { toast(error.message); if (button.isConnected) button.disabled = false; }
  }; });
  document.querySelectorAll('[data-account-check]').forEach(button => { button.onclick = () => checkAccount(button.dataset.accountCheck); });
  document.querySelectorAll('[data-account-json]').forEach(button => { button.onclick = () => importAccountJson(button.dataset.accountJson); });
  document.querySelectorAll('[data-account-resources]').forEach(button => { button.onclick = () => editAccountResources(button.dataset.accountResources); });
  document.querySelectorAll('[data-account-connection]').forEach(button => { button.onclick = () => editAccountConnection(button.dataset.accountConnection); });
  document.querySelectorAll('[data-account-install]').forEach(button => { button.onclick = () => addAccountDialog(agentAccounts.find(account => account.id === button.dataset.accountInstall)); });
  document.querySelectorAll('[data-account-login]').forEach(button => { button.onclick = () => loginAccount(button.dataset.accountLogin); });
  document.querySelectorAll('[data-account-logout]').forEach(button => { button.onclick = () => logoutAccountDialog(button.dataset.accountLogout); });
  document.querySelectorAll('[data-account-session]').forEach(button => { button.onclick = () => { changeView('terminals'); selectSession(button.dataset.accountSession); }; });
  document.querySelectorAll('[data-account-command]').forEach(button => { button.onclick = () => showLoginCommand(button.dataset.accountCommand).catch(error => toast(error.message)); });
}
async function checkAccount(id) {
  if (accountBusy.has(id)) return;
  accountBusy.add(id); renderAccounts();
  try {
    const checked = await api(`/accounts/${id}/check`, { method: 'POST' });
    agentAccounts = agentAccounts.map(account => account.id === id ? { ...account, ...checked } : account);
    archivedAccounts = archivedAccounts.map(account => account.id === id ? { ...account, ...checked } : account);
    toast(checked.authMode === 'api-key' ? checked.keyVerified ? ui('Nhà cung cấp đã xác minh API Key.') : ui('Chưa xác minh được API Key. Kiểm tra key, quyền và kết nối.') : checked.status === 'logged-in' ? ui('CLI đã lưu đăng nhập cho tài khoản này.') : checked.status === 'logged-out' ? ui('Tài khoản chưa đăng nhập.') : ui('Chưa xác định được trạng thái. Kiểm tra trong CLI.'));
  } catch (error) { toast(error.message); }
  finally { accountBusy.delete(id); renderAccounts(); renderUsage(); }
}
async function openAccountSession(id, action) {
  const result = await api(`/accounts/${id}/${action}`, { method: 'POST', body: JSON.stringify({ confirmed: action === 'logout' }) });
  await refresh();
  if (result.session) { changeView('terminals'); selectSession(result.session.id); }
  toast(result.removed ? ui('Đã đăng xuất và gỡ hồ sơ. Có thể khôi phục trong mục Đã gỡ.') : result.instruction || ui('Đã chạy lệnh đăng xuất của CLI.'));
}
async function loginAccount(id) {
  const account = agentAccounts.find(row => row.id === id);
  if (!account || accountBusy.has(id)) return;
  if (account.system) {
    openDialog(ui`Đăng nhập ${names[account.provider]} trên máy chủ`, ui('<p class="dialog-description">Đây là đăng nhập mặc định dùng chung với các CLI và ứng dụng ngoài web trên máy chủ. Nếu muốn giữ tài khoản hiện tại, hãy thêm một tài khoản riêng.</p>'), ui('Mở đăng nhập'), () => openAccountSession(id, 'login'));
    return;
  }
  accountBusy.add(id); renderAccounts();
  try { await openAccountSession(id, 'login'); }
  catch (error) { toast(error.message); }
  finally { accountBusy.delete(id); renderAccounts(); }
}
function logoutAccountDialog(id) {
  const account = agentAccounts.find(row => row.id === id);
  if (!account) return;
  if (accountFamilyBusy(account, [...agentAccounts, ...archivedAccounts], overview.sessions, accountBusy)) { toast(ui('Dừng các phiên của agent và clone trước khi đăng xuất.')); return; }
  openDialog(ui`Đăng xuất · ${esc(account.name)}`, `<p class="dialog-description">${account.system ? ui('Thao tác này thay đổi đăng nhập mặc định của CLI trên máy chủ; mục mặc định vẫn được giữ trong danh sách. ') : ui('Đăng xuất thành công sẽ gỡ hồ sơ và các bản clone khỏi danh sách đang quản lý và mọi team. File và lịch sử được giữ; đường dẫn hồ sơ được giải phóng. Khôi phục ở mục Đã gỡ sẽ dùng folder quản lý riêng. ')}${account.authMode === 'api-key' ? ui('API Key của hồ sơ này sẽ được xóa; file của các bản clone được giữ trong mục Đã gỡ.') : ui('CLI sẽ xóa thông tin đăng nhập đã lưu của hồ sơ này.')}</p>`, account.system ? ui('Đăng xuất') : ui('Đăng xuất & gỡ hồ sơ'), () => openAccountSession(id, 'logout'));
}
const accountSharedFolders = {
  codex: ['sharedCodexPath', '.codex'],
  claude: ['sharedClaudePath', '.claude'],
  gemini: ['sharedGeminiPath', '.gemini'],
};
const antigravityInstaller = 'curl -fsSL https://antigravity.google/cli/install.sh | bash';
function accountResourceFields(provider, resources = {}) {
  return ui`<label for="account-skill-paths">Thư mục skills</label><div class="directory-input account-skill-input"><textarea name="skillsPaths" id="account-skill-paths" rows="1" spellcheck="false">${esc((resources.skillsPaths || []).join('\n'))}</textarea><input id="account-skill-source" type="hidden"><button type="button" class="secondary" id="pick-account-skill">${icon('folder', 16)}Thêm thư mục</button></div><section id="account-skill-picker" class="folder-picker" hidden></section><p class="directory-help">Mỗi dòng là một thư mục có SKILL.md hoặc một thư mục chứa nhiều skill.</p>${Object.entries(accountSharedFolders).map(([agent, [field, label]]) => ui`<fieldset class="account-profile-fields" data-shared-account-provider="${agent}" ${agent === provider ? '' : 'hidden disabled'}><label for="account-${field}">Thư mục dùng chung ${label}</label><div class="directory-input"><input id="account-${field}" name="${field}" value="${esc(resources[field] || '')}" maxlength="4096" spellcheck="false"><button type="button" class="secondary" id="pick-account-${field}">${icon('folder', 16)}Chọn thư mục</button></div><section id="account-${field}-picker" class="folder-picker" hidden></section></fieldset>`).join('')}<p class="directory-help">CLI dùng tài nguyên của thư mục tương ứng với agent đã chọn. Thông tin đăng nhập vẫn thuộc hồ sơ riêng.</p>`;
}
function bindAccountResourcePickers() {
  for (const [field] of Object.values(accountSharedFolders)) bindFolderPicker({
    api, input: document.getElementById('account-' + field), button: document.getElementById('pick-account-' + field), picker: document.getElementById('account-' + field + '-picker'),
  });
  const paths = document.querySelector('#account-skill-paths');
  bindFolderPicker({ api, input: document.querySelector('#account-skill-source'), button: document.querySelector('#pick-account-skill'), picker: document.querySelector('#account-skill-picker'), onSelect: path => {
    paths.value = [...new Set([...paths.value.split('\n').map(value => value.trim()).filter(Boolean), path])].join('\n');
  } });
}
function accountResourceInput(fields, provider, previous) {
  const [field] = accountSharedFolders[provider];
  return {
    ...previous,
    skillsPaths: (fields.skillsPaths || '').split('\n').map(path => path.trim()).filter(Boolean),
    [field]: (fields[field] || '').trim(),
  };
}
function editAccountResources(id) {
  const account = agentAccounts.find(row => row.id === id);
  if (!account) return;
  openDialog(ui('Skills và thư mục chung') + ' · ' + esc(account.name), accountResourceFields(account.provider, account.resources), ui('Lưu tài nguyên'), async fields => {
    await api(`/accounts/${encodeURIComponent(id)}/resources`, { method: 'PUT', body: JSON.stringify(accountResourceInput(fields, account.provider, account.resources)) });
    await refresh(); toast(ui('Đã lưu tài nguyên cho hồ sơ riêng.'));
  });
  bindAccountResourcePickers();
}
function addAccountDialog(existing = null) {
  if (!existing?.id) existing = null;
  openDialog(ui('Thêm tài khoản agent'), ui`<p class="dialog-description">Chọn hồ sơ cá nhân hoặc dùng chung với CLI trên máy chủ.</p><label>Agent<select name="provider">${['codex', 'claude', 'gemini'].map(provider => `<option value="${provider}">${names[provider]}</option>`).join('')}</select></label><label>Loại hồ sơ<select name="scope"><option value="personal">Cá nhân · folder riêng</option><option value="shared">Dùng chung · folder gốc trên máy chủ</option></select></label><fieldset id="personal-account-fields" class="account-profile-fields"><label>Tên tài khoản<input name="name" maxlength="80" placeholder="Ví dụ: Codex cá nhân / Công việc" required></label><label for="account-path">Folder hồ sơ cá nhân</label><div class="directory-input"><input id="account-path" name="path" readonly placeholder="Chọn hoặc tạo folder hồ sơ"><button type="button" class="secondary" id="browse-account-path" aria-expanded="false" aria-controls="account-path-picker">${icon('folder', 16)}Chọn folder</button></div><section id="account-path-picker" class="folder-picker" aria-label="Chọn folder hồ sơ tài khoản" hidden></section><p class="directory-help">Chọn folder đã có hoặc tạo folder mới. Nếu folder đã thuộc tài khoản cùng agent, tài khoản đó được dùng lại. File khác được giữ nguyên.</p><section class="account-resource-section" aria-labelledby="account-resources-heading"><h3 id="account-resources-heading">${ui('Skills và thư mục chung')}</h3>${accountResourceFields(existing?.provider || 'codex', existing?.resources)}</section></fieldset><div id="shared-account-fields" hidden><label>Folder gốc trên máy chủ<input id="shared-account-path" readonly></label><p class="directory-help">Dùng mục Mặc định trên máy chủ của agent đã chọn. Đăng nhập hoặc đăng xuất tại đây áp dụng cho CLI đang dùng folder gốc này.</p></div>`, ui('Tạo hồ sơ & lấy lệnh login'), async fields => {
    if (fields.scope === 'shared') {
      const checked = await api(`/accounts/mac-${fields.provider}/check`, { method: 'POST' });
      showArchivedAccounts = false;
      await refresh(); changeView('accounts');
      if (checked.status === 'logged-out') return () => loginAccount(checked.id);
      toast(checked.status === 'logged-in' ? ui`Đang dùng ${names[fields.provider]} đã đăng nhập trong folder gốc trên máy chủ.` : ui('Đã chọn hồ sơ dùng chung. Chưa xác định được trạng thái đăng nhập từ CLI.'));
      return;
    }
    if (!fields.path) throw new Error(ui('Chọn hoặc tạo folder cho hồ sơ cá nhân.'));
    if (fields.connectionChoice === 'json' && !fields.profileJson && !fields.configToml && !fields.modelCatalogPath) throw new Error(ui('Nhập nội dung file cấu hình.'));
    if (fields.connectionChoice === 'install') installerCommand(fields.provider, fields.path, fields.installCommand);
    const [sharedField] = accountSharedFolders[fields.provider];
    const previousResources = fields.provider === existing?.provider && fields.path === existing.path ? existing.resources : undefined;
    const resources = accountResourceInput(fields, fields.provider, previousResources);
    const hasResources = resources.skillsPaths.length || resources[sharedField] || previousResources;
    const account = await api('/accounts', { method: 'POST', body: JSON.stringify({ name: fields.name, provider: fields.provider, path: fields.path, connectionMode: 'cli', authMode: 'cli', ...(hasResources ? { resources } : {}), ...(fields.connectionChoice === 'install' ? { installProfile: true } : {}), ...(fields.connectionChoice === 'json' ? { ...(fields.profileJson ? { profileJson: fields.profileJson } : {}), ...(fields.configToml ? { configToml: fields.configToml } : {}), ...(fields.modelCatalogPath ? { modelCatalogPath: fields.modelCatalogPath } : {}) } : {}) }) });
    const installation = fields.connectionChoice === 'install' ? await api(`/accounts/${encodeURIComponent(account.id)}/install`, { method: 'POST', body: JSON.stringify({ command: fields.installCommand }) }) : null;
    showArchivedAccounts = false;
    await refresh(); changeView('accounts');
    if (installation) return () => { changeView('terminals'); selectSession(installation.id); toast(ui('Đã bắt đầu cài CLI. Theo dõi kết quả trong terminal.')); };
    if (fields.connectionChoice === 'json') return () => toast(ui('Đã lưu cấu hình vào hồ sơ riêng. Tạo terminal để sử dụng.'));
    return () => showLoginCommand(account.id);
  });
  const form = document.querySelector('#dialog-form');
  const mode = document.createElement('div'); mode.className = 'agent-connection-fields';
  mode.innerHTML = ui('<label>Cách kết nối<select name="connectionChoice"><option value="cli">CLI · đăng nhập tài khoản</option><option value="json">CLI · nhập file cấu hình</option><option value="install">CLI · cài bằng lệnh</option></select></label><div id="cli-install-fields" hidden><label>Lệnh cài CLI<textarea name="installCommand" rows="7" maxlength="32000" spellcheck="false" autocomplete="off" placeholder="Dán lệnh curl ... | ... bash vào đây"></textarea></label><p class="directory-help">Chạy lệnh trực tiếp trong folder hồ sơ trên máy chủ. Kết quả hiển thị trong terminal cài đặt.</p></div>');
  mode.insertAdjacentHTML('beforeend', ui('<div id="profile-json-fields" hidden><label id="profile-toml-label" hidden>Nội dung .codex/config.toml<textarea name="configToml" rows="10" maxlength="49152" spellcheck="false" autocomplete="off" placeholder="Dán cấu hình TOML, model_provider và model_providers vào đây"></textarea></label><label id="profile-json-label">JSON cấu hình<textarea name="profileJson" rows="10" maxlength="49152" spellcheck="false" autocomplete="off" placeholder="Dán nội dung JSON vào đây"></textarea></label><p class="directory-help">Cấu hình chỉ lưu trong hồ sơ riêng, không gửi lại token về trình duyệt. Codex: nhập nội dung cấu hình hoặc đường dẫn codex-models.json; để trống để giữ nguyên.</p></div>'));
  mode.querySelector('#profile-toml-label').insertAdjacentHTML('afterend', '<div id="profile-catalog-field">' + modelCatalogField + '</div>');
  form.elements.provider.closest('label').after(mode);
  const updateScope = () => {
    const jsonOption = form.elements.connectionChoice.querySelector('[value="json"]');
    jsonOption.disabled = form.elements.provider.value === 'gemini';
    if (jsonOption.disabled && form.elements.connectionChoice.value === 'json') form.elements.connectionChoice.value = 'cli';
    const choice = form.elements.connectionChoice.value, installMode = choice === 'install', jsonMode = choice === 'json';
    document.querySelector('#cli-install-fields').hidden = !installMode;
    if (installMode && form.elements.provider.value === 'gemini' && !form.elements.installCommand.value.trim()) form.elements.installCommand.value = antigravityInstaller;
    if (form.elements.provider.value !== 'gemini' && form.elements.installCommand.value === antigravityInstaller) form.elements.installCommand.value = '';
    form.elements.installCommand.disabled = !installMode; form.elements.installCommand.required = installMode;
    document.querySelector('#profile-json-fields').hidden = !jsonMode;
    form.elements.profileJson.disabled = !jsonMode; form.elements.profileJson.required = jsonMode && form.elements.provider.value === 'claude';
    const codexMode = jsonMode && form.elements.provider.value === 'codex';
    document.querySelector('#profile-toml-label').hidden = !codexMode;
    form.elements.configToml.disabled = !codexMode;
    document.querySelector('#profile-catalog-field').hidden = !codexMode;
    form.elements.modelCatalogPath.disabled = !codexMode;
    document.querySelector('#profile-json-label').firstChild.textContent = form.elements.provider.value === 'claude' ? ui('Nội dung .claude/settings.json') : ui('Nội dung .codex/auth.json');
    if (installMode || jsonMode) form.elements.scope.value = 'personal';
    form.elements.scope.disabled = installMode || jsonMode;
    const shared = form.elements.scope.value === 'shared';
    document.querySelector('#personal-account-fields .directory-help').textContent = jsonMode ? ui('Chọn folder hồ sơ riêng (ví dụ .claude hoặc .codex riêng). Claude lưu settings.json; Codex lưu config.toml và/hoặc auth.json trực tiếp trong folder này.') : installMode ? ui('Chọn folder mới hoặc hồ sơ đã có. App chạy lệnh cài tại folder này và mở terminal theo dõi kết quả.') : ui('Chọn folder đã có hoặc tạo folder mới. Nếu folder đã thuộc tài khoản cùng agent, tài khoản đó được dùng lại. File khác được giữ nguyên.');
    const personalFields = document.querySelector('#personal-account-fields');
    personalFields.hidden = shared;
    personalFields.disabled = shared;
    for (const fieldset of personalFields.querySelectorAll('[data-shared-account-provider]')) {
      const selected = fieldset.dataset.sharedAccountProvider === form.elements.provider.value;
      fieldset.hidden = !selected;
      fieldset.disabled = !selected;
    }
    document.querySelector('#shared-account-fields').hidden = !shared;
    document.querySelector('#shared-account-path').value = agentAccounts.find(account => account.id === `mac-${form.elements.provider.value}`)?.path || '';
    document.querySelector('#submit-dialog').textContent = jsonMode ? ui('Lưu hồ sơ cấu hình') : installMode ? ui('Cài CLI ngay') : shared ? ui('Dùng hồ sơ gốc trên máy chủ') : ui('Tạo hồ sơ & lấy lệnh login');
  };
  if (existing) {
    form.elements.provider.value = existing.provider; form.elements.scope.value = 'personal';
    form.elements.name.value = existing.name; form.elements.path.value = existing.path;
    form.elements.connectionChoice.value = 'install';
  }
  form.elements.connectionChoice.onchange = updateScope;
  form.elements.scope.onchange = updateScope;
  form.elements.provider.onchange = updateScope;
  updateScope();
  bindModelCatalogPicker();
  bindAccountResourcePickers();
  bindFolderPicker({ api, esc, icon, input: document.querySelector('#account-path'), button: document.querySelector('#browse-account-path'), picker: document.querySelector('#account-path-picker'), allowCreate: true });
}
const modelCatalogField = ui`<label for="model-catalog-path">Đường dẫn codex-models.json</label><div class="directory-input"><input id="model-catalog-path" name="modelCatalogPath" maxlength="4096" spellcheck="false" placeholder="/Users/.../codex-models.json"><button type="button" class="secondary" id="browse-model-catalog">${icon('folder', 16)}Chọn file</button></div><section id="model-catalog-picker" class="folder-picker" hidden></section><p class="directory-help">File trên máy chủ, tối đa 2 MiB. App sao chép vào folder hồ sơ riêng và cập nhật config.toml; để trống để giữ nguyên.</p>`;
function bindModelCatalogPicker() {
  const input = document.querySelector('#model-catalog-path');
  if (input) bindFolderPicker({ api, input, button: document.querySelector('#browse-model-catalog'), picker: document.querySelector('#model-catalog-picker'), endpoint: '/accounts/model-catalog/select' });
}
function importAccountJson(id) {
  const account = agentAccounts.find(row => row.id === id); if (!account) return;
  const codex = account.provider === 'codex';
  const files = codex ? 'config.toml / auth.json' : 'settings.json';
  openDialog(ui('Nhập cấu hình · ') + esc(account.name), ui`<p class="dialog-description">Lưu vào ${esc(account.path)}. Để trống file nào sẽ giữ nguyên file đó. Token hiện có không được gửi lại trình duyệt.</p>${codex ? modelCatalogField + ui('<label>Nội dung config.toml<textarea name="configToml" rows="10" maxlength="49152" spellcheck="false" autocomplete="off" placeholder="Dán TOML vào đây"></textarea></label>') : ''}<label>Nội dung ${codex ? 'auth.json' : 'settings.json'}<textarea name="profileJson" rows="10" maxlength="49152" ${codex ? '' : 'required'} spellcheck="false" autocomplete="off" placeholder="Dán JSON vào đây"></textarea></label>`, ui('Lưu cấu hình'), async fields => {
    if (!fields.profileJson && !fields.configToml && !fields.modelCatalogPath) throw new Error(ui('Nhập nội dung cấu hình hoặc đường dẫn danh sách model.'));
    await api(`/accounts/${encodeURIComponent(id)}/profile-json`, { method: 'PUT', body: JSON.stringify({ ...(fields.profileJson ? { profileJson: fields.profileJson } : {}), ...(fields.configToml ? { configToml: fields.configToml } : {}), ...(fields.modelCatalogPath ? { modelCatalogPath: fields.modelCatalogPath } : {}) }) });
    await refresh(); toast(ui('Đã lưu ') + files + ui(' vào hồ sơ riêng.'));
  });
  bindModelCatalogPicker();
}
function editAccountConnection(id) {
  const account = agentAccounts.find(row => row.id === id) || archivedAccounts.find(row => row.id === id); if (!account) return;
  openDialog(ui`Kết nối · ${esc(account.name)}`, ui`<p class="dialog-description">${account.connectionMode === 'api' ? ui('API trực tiếp') : ui('CLI dùng API Key')} · ${esc(names[account.provider])}. Key cũ không được gửi về trình duyệt. Các bản clone có key riêng; cập nhật hồ sơ này không đổi key của clone.</p><label>API Key mới<input type="password" name="apiKey" autocomplete="off" maxlength="8192" placeholder="Để trống để giữ key hiện tại"></label>${account.provider === 'codex' && account.connectionMode === 'cli' ? modelCatalogField : ''}${account.connectionMode === 'api' ? `<label>Model API<input name="model" value="${esc(account.model)}" maxlength="100" required></label>` : ''}`, ui('Lưu kết nối'), async fields => {
    if (!fields.apiKey) delete fields.apiKey;
    await api(`/accounts/${id}/connection`, { method: 'PUT', body: JSON.stringify(fields) }); await refresh();
  });
  bindModelCatalogPicker();
}
async function showLoginCommand(id) {
  const result = await api(`/accounts/${encodeURIComponent(id)}/login-command`);
  let command = result.command;
  openDialog(ui('Đăng nhập trong terminal'), ui`<p class="dialog-description">Sao chép lệnh hoặc mở terminal của Agent Harbor để hoàn tất đăng nhập ${esc(names[result.provider])}. Lệnh dùng hồ sơ riêng tại ${esc(result.path)}.</p><label>Hệ điều hành<select id="account-login-platform"><option value="macos">macOS</option><option value="linux">Linux</option><option value="windows">Windows (PowerShell)</option></select></label><textarea id="account-login-command" aria-label="Lệnh đăng nhập" rows="8" readonly spellcheck="false"></textarea><div class="account-login-actions"><button type="button" id="copy-login-command" class="secondary">Sao chép lệnh</button><button type="button" id="run-login-command" class="secondary">Mở terminal & đăng nhập</button></div><p class="directory-help">Nút mở terminal chạy trên máy chủ; hệ điều hành ở trên chỉ áp dụng cho lệnh sao chép. Đăng nhập xong, bấm Kiểm tra đăng nhập để cập nhật trạng thái trên web.</p>`, ui('Kiểm tra đăng nhập'), async () => {
    const checked = await api(`/accounts/${encodeURIComponent(id)}/check`, { method: 'POST' });
    await refresh();
    if (checked.status !== 'logged-in') throw new Error(ui('CLI chưa xác nhận đăng nhập. Hoàn tất lệnh trong terminal rồi kiểm tra lại.'));
    toast(ui('Đã xác nhận đăng nhập hồ sơ riêng.'));
  });
  const platform = document.querySelector('#account-login-platform');
  const output = document.querySelector('#account-login-command');
  const copy = document.querySelector('#copy-login-command');
  platform.value = result.platform;
  output.value = command;
  platform.onchange = async () => {
    const selected = platform.value;
    command = ''; output.value = ''; copy.disabled = true;
    try {
      const updated = await api(`/accounts/${encodeURIComponent(id)}/login-command?platform=${selected}`);
      if (platform.value !== selected) return;
      command = updated.command; output.value = command; copy.disabled = false;
    } catch (error) { if (platform.value === selected) toast(error.message); }
  };
  document.querySelector('#copy-login-command').onclick = async () => {
    try { await navigator.clipboard.writeText(command); toast(ui('Đã sao chép lệnh đăng nhập.')); }
    catch { document.querySelector('#account-login-command').select(); toast(ui('Đã chọn đoạn lệnh để bạn sao chép.')); }
  };
  const run = document.querySelector('#run-login-command');
  run.onclick = async () => {
    run.disabled = true;
    try { await openAccountSession(id, 'login'); document.querySelector('#modal').close(); }
    catch (error) { document.querySelector('#dialog-error').textContent = localizeError(error.message); }
    finally { run.disabled = false; }
  };
}
function openDialog(title, body, submitText, submit) {
  const dialog = document.querySelector('#modal');
  dialog.innerHTML = ui`<form id="dialog-form"><div class="dialog-heading"><h2>${title}</h2><button type="button" class="icon-button" id="close-dialog" aria-label="Đóng">${icon('close')}</button></div>${body}<p class="error" id="dialog-error" role="alert"></p><div class="dialog-actions"><button type="button" class="secondary" id="cancel-dialog">Hủy</button><button class="primary" id="submit-dialog">${submitText}</button></div></form>`;
  const close = () => dialog.close();
  document.querySelector('#close-dialog').onclick = close;
  document.querySelector('#cancel-dialog').onclick = close;
  document.querySelector('#dialog-form').onsubmit = async event => {
    event.preventDefault();
    const button = document.querySelector('#submit-dialog');
    button.disabled = true;
    try { const after = await submit(Object.fromEntries(new FormData(event.currentTarget))); close(); if (typeof after === 'function') await after(); }
    catch (error) { const errorField = document.querySelector('#dialog-error'); if (dialog.open && errorField) errorField.textContent = localizeError(error.message); else toast(error.message); }
    finally { button.disabled = false; }
  };
  document.querySelectorAll('.language-select').forEach(select => { select.disabled = true; });
  dialog.onclose = () => document.querySelectorAll('.language-select').forEach(select => { select.disabled = false; });
  dialog.showModal();
}
function createDialog() {
  openDialog(ui('Tạo terminal mới'), ui`<p class="dialog-description">Agent chạy trên máy chủ và tiếp tục làm việc khi bạn đóng web.</p><label>Agent<select name="provider">${overview.providers.map(p => `<option value="${p.id}" ${p.installed ? '' : 'disabled'}>${p.name}${p.installed ? '' : ui(' · Chưa cài')}</option>`).join('')}</select></label><label>Tên phiên<input name="name" placeholder="Ví dụ: Backend · sửa API" maxlength="80" required></label><label for="cwd">Thư mục làm việc</label><div class="directory-input"><input id="cwd" name="cwd" value="${esc(overview.defaultCwd)}" aria-describedby="cwd-help" required><button type="button" id="browse-directory" class="secondary" aria-expanded="false" aria-controls="folder-picker">${icon('folder', 16)}Chọn thư mục</button></div><p id="cwd-help" class="directory-help">Chọn thư mục trên máy chủ hoặc nhập đường dẫn tuyệt đối.</p><section id="folder-picker" class="folder-picker" aria-label="Chọn thư mục trên máy chủ" hidden></section>`, ui('Tạo & mở terminal'), async fields => {
    const session = await api('/sessions', { method: 'POST', body: JSON.stringify(fields) });
    await refresh(); changeView('terminals'); filter = 'all'; statusFilter = 'all'; query = ''; document.querySelector('#search').value = ''; document.querySelectorAll('[data-status]').forEach(b => b.classList.toggle('active', b.dataset.status === 'all')); selectSession(session.id); toast(ui('Đã tạo terminal ') + session.name);
  });
  const input = document.querySelector('#cwd');
  const agentSelect = document.querySelector('#dialog-form [name="provider"]');
  const accountField = document.createElement('label');
  accountField.innerHTML = ui('Tài khoản<select name="accountId" aria-label="Tài khoản agent"></select><small>Chọn agent gốc để tạo terminal; agent clone được dùng trong team.</small>');
  agentSelect.closest('label').after(accountField);
  function updateAccountOptions() {
    const select = accountField.querySelector('select');
    accountField.hidden = agentSelect.value === 'shell';
    select.disabled = accountField.hidden;
    select.innerHTML = agentAccounts.filter(account => account.provider === agentSelect.value && !account.sourceAccountId && (!account.rootAccountId || account.rootAccountId === account.id)).map(account => `<option value="${account.id}">${esc(account.name)}</option>`).join('');
  }
  agentSelect.onchange = updateAccountOptions;
  updateAccountOptions();
  bindFolderPicker({ api, esc, icon, input,
    button: document.querySelector('#browse-directory'),
    picker: document.querySelector('#folder-picker'),
  });
}
function stopDialog(session) {
  openDialog(session.status === 'running' ? ui('Dừng terminal?') : ui('Xóa phiên đã dừng?'), `<p class="dialog-description">${session.status === 'running' ? ui('Agent và lệnh đang chạy trong phiên sẽ bị dừng. Đóng hộp thoại này nếu bạn chỉ muốn rời terminal.') : ui('Xóa phiên khỏi danh sách quản lý.')}</p><div class="stop-session">${badge(session.provider)}<strong>${esc(session.name)}</strong></div>`, session.status === 'running' ? ui('Dừng phiên') : ui('Xóa phiên'), async () => {
    const result = await api(`/sessions/${session.id}`, { method: 'DELETE' });
    for (const scope of result.imageScopeIds || [session.imageScopeId || session.id]) clearImageScope(scope);
    if (selected === session.id) { disposeTerminal(); selected = null; localStorage.removeItem(terminalStorageKey()); }
    await refresh(); toast(ui('Đã xóa phiên.'));
  });
}
async function viewProfileUsage(accountId) {
  const data = await api(`/accounts/${encodeURIComponent(accountId)}/usage`);
  usage = [...usage.filter(row => row.accountId !== accountId), data];
  const account = [...agentAccounts, ...archivedAccounts].find(row => row.id === accountId);
  openDialog(`Usage · ${esc(data.accountName)}`, ui`<p class="dialog-description">${esc(account?.cloneTeam?.name || ui('Agent gốc'))} · ${accountStates()[account?.status] || ui('Chưa kiểm tra')}. Số liệu riêng của hồ sơ này.</p>${usageCard(data)}<button type="button" id="check-usage-profile" class="secondary">Kiểm tra agent</button>`, ui('Đóng'), async () => {});
  bindUsageActions(); bindAccountActions();
  document.querySelector('#check-usage-profile').onclick = async event => {
    const button = event.currentTarget; button.disabled = true;
    try { await checkAccount(accountId); await viewProfileUsage(accountId); }
    catch (error) { toast(error.message); }
    finally { if (button.isConnected) button.disabled = false; }
  };
}
async function usageDialog(accountId) {
  let accountUsage = usage.find(data => data.accountId === accountId);
  if (!accountUsage) {
    accountUsage = await api(`/accounts/${encodeURIComponent(accountId)}/usage`);
    usage.push(accountUsage);
  }
  const provider = accountUsage.provider;
  const manual = accountUsage.manual || {};
  const localReset = manual.resetAt ? new Date(new Date(manual.resetAt).getTime() - new Date(manual.resetAt).getTimezoneOffset() * 60_000).toISOString().slice(0, 16) : '';
  openDialog(`Usage · ${names[provider]} · ${accountUsage.accountName}`, ui`<p class="dialog-description">Nhập từ dashboard hoặc lệnh usage của nhà cung cấp. Để trống nếu chưa biết; số liệu được ghi nhãn “Nhập tay”.</p><div class="form-grid"><label>Quota còn lại (%)<input name="remainingPercent" type="number" min="0" max="100" step="0.1" value="${manual.remainingPercent ?? ''}"></label><label>Reset quota<input name="resetAt" type="datetime-local" value="${localReset}"></label><label>Chi phí API (USD)<input name="apiCostUsd" type="number" min="0" step="0.01" value="${manual.apiCostUsd ?? ''}"></label><label>Ngân sách API (USD)<input name="apiBudgetUsd" type="number" min="0" step="0.01" value="${manual.apiBudgetUsd ?? ''}"></label></div>`, ui('Lưu số liệu'), async fields => {
    const body = Object.fromEntries(Object.entries(fields).map(([key, value]) => [key, value === '' ? null : key === 'resetAt' ? new Date(value).toISOString() : Number(value)]));
    await api(`/usage/${provider}`, { method: 'PUT', body: JSON.stringify({ ...body, accountId }) });
    usage = await api('/usage'); renderUsage(); toast(ui('Đã cập nhật số liệu nhập tay.'));
  });
}
async function refresh() {
  if (!selectedServer) return;
  // A mutation must fetch fresh state after any poll already in progress.
  while (refreshing) await refreshing;
  refreshing = (async () => {
    const previousSessions = overview?.sessions || [];
    [overview, usage, agentAccounts, archivedAccounts] = await Promise.all([api('/overview'), api('/usage'), api('/accounts'), api('/accounts/archived')]);
    for (const session of previousSessions) if (session.status === 'running' && !overview.sessions.some(current => current.id === session.id && (['running', 'hibernated'].includes(current.status) || current.statusKnown === false))) clearImageScope(session.imageScopeId || session.id);
    const changedTerminal = mountedId && overview.sessions.find(row => row.id === selected)?.kind === 'agent' && previousSessions.find(row => row.id === selected)?.status !== overview.sessions.find(row => row.id === selected)?.status;
    renderStats(); renderSessions(); renderUsage(); renderHost(); renderAccounts();
    if (changedTerminal && overview.sessions.some(row => row.id === selected)) { terminalInput?.resetStream(selected); selectSession(selected, true); }
    await teamsView.refresh(agentAccounts, usage);
    renderMobileNavigation();
    document.querySelector('#host-status').textContent = ui('Đã kết nối');
    document.querySelector('.connection-tag').innerHTML = '<span class="online-dot"></span>' + esc(overview.hostname);
    const login = view === 'terminals' && overview.sessions.find(session => session.id === selected && session.kind === 'login' && session.status === 'stopped' && session.statusKnown !== false);
    if (login?.accountId && !checkedLoginSessions.has(login.id)) {
      checkedLoginSessions.add(login.id);
      try {
        const checked = await api(`/accounts/${encodeURIComponent(login.accountId)}/check`, { method: 'POST' });
        if (checked.status === 'logged-in' && view === 'terminals' && selected === login.id) {
          agentAccounts = agentAccounts.map(account => account.id === checked.id ? checked : account);
          renderAccounts(); changeView('accounts'); toast(ui('CLI đã lưu đăng nhập cho tài khoản này.'));
        }
      } catch { checkedLoginSessions.delete(login.id); }
    }
  })();
  try { await refreshing; }
  finally { refreshing = null; }
}
async function switchServer(id) {
  if (switchingServer) { const selector = document.querySelector('#active-server'); if (selector) selector.value = selectedServer; return; }
  if (id === selectedServer) return;
  resetImageCaches();
  switchingServer = true; clearInterval(poll); sessionTools?.dispose(); teamsView?.dispose(); disposeTerminal(); serverEpoch++; accountQuotaChecked.clear(); accountQuotaRefresh = null;
  mobileSelectedRun = null; mobileRunQuestions.clear(); closeMobileNavigation();
  selectedServer = id; localStorage.setItem('selected-server', id); selected = localStorage.getItem(terminalStorageKey());
  root.querySelector('#modal')?.close();
  const content = document.querySelector('.page-content'); if (content) content.inert = true;
  document.querySelectorAll('[data-view],[data-filter],.server-controls select,.server-controls button').forEach(button => { button.disabled = true; });
  try { while (refreshing) { try { await refreshing; } catch {} } await start(); }
  finally { switchingServer = false; document.querySelectorAll('.server-controls select,.server-controls button,.language-select').forEach(button => { button.disabled = false; }); }
}
async function start({ preserveUI = false } = {}) {
  clearInterval(poll);
  renderShell(preserveUI);
  document.querySelector('.page-content').inert = true;
  document.querySelector('.topbar').insertAdjacentHTML('afterend', ui('<p class="server-loading" role="status">Đang kết nối máy chủ đã chọn…</p>'));
  document.querySelectorAll('.server-controls select,.server-controls button,.language-select').forEach(button => { button.disabled = true; });
  try {
    const profiles = await serverControls.refresh();
    if (!profiles.some(profile => profile.id === selectedServer)) {
      selectedServer = ''; localStorage.removeItem('selected-server'); selected = null;
      overview = null; usage = []; agentAccounts = []; archivedAccounts = [];
      teamsView?.dispose(); disposeTerminal();
      document.querySelector('.workspace').classList.remove('terminal-workspace');
      document.querySelector('.page-content').inert = false;
      document.querySelector('.page-content').innerHTML = ui('<div class="server-connection-error"><h2>Thêm máy chủ để bắt đầu</h2><p>Chọn máy đang chạy Agent Harbor hoặc thêm một máy khác qua SSH.</p><button type="button" class="primary" id="setup-servers">Thêm máy chủ</button></div>');
      document.querySelector('#setup-servers').onclick = () => serverControls.manage().catch(error => toast(error.message));
      document.querySelectorAll('[data-view],[data-filter],#mobile-menu-toggle').forEach(button => { button.disabled = true; });
      document.querySelector('#host-name').textContent = ui('Chưa chọn máy chủ');
      document.querySelector('#host-status').textContent = ui('Chưa kết nối');
      document.querySelector('.connection-tag').textContent = ui('Chưa chọn máy chủ');
      document.querySelector('.domain').textContent = location.host;
      document.querySelector('.server-controls').remove();
      serverControls = createServerControls({ api, esc, openDialog, selected: '', onSelect: switchServer, onError: toast });
      await serverControls.refresh();
      return;
    }
    await refresh();
    document.querySelector('.page-content').inert = false;
    if (selected && overview.sessions.some(s => s.id === selected)) selectSession(selected);
    clearInterval(poll);
    poll = setInterval(() => refresh().catch(() => {
      const status = document.querySelector('#host-status'); if (status) status.textContent = ui('Mất kết nối');
      const tag = document.querySelector('.connection-tag'); if (tag) tag.textContent = ui('Đang kết nối lại…');
    }), 10_000);
  } catch (error) {
    if (!auth.authenticated) return;
    const content = document.querySelector('.page-content'); if (!content) return;
    content.inert = false; content.innerHTML = ui`<div class="server-connection-error" role="alert"><h2>Chưa kết nối được máy chủ đã chọn</h2><p>${esc(error.message)}</p><p>Chọn lại máy bằng thanh Máy chủ phía trên. Ứng dụng không tự chuyển thao tác về máy hiện tại.</p><button type="button" class="secondary" id="retry-server">Thử kết nối lại</button></div>`;
    document.querySelectorAll('[data-view],[data-filter]').forEach(button => { button.disabled = true; });
    document.querySelector('#retry-server').onclick = () => start();
  } finally { document.querySelector('.server-loading')?.remove(); if (!switchingServer) document.querySelectorAll('.server-controls select,.server-controls button,.language-select').forEach(button => { button.disabled = false; }); }
}

try {
  auth = await api('/auth');
  if (auth.authenticated) await start(); else renderAuth();
} catch (error) { root.innerHTML = ui`<div class="boot error">${esc(error.message)}<br>Hãy tải lại trang để kết nối lại.</div>`; }
