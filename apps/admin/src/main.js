import { accountResourcePaths, renderAccountResourceRows, bindAccountResourceRows, bindAccountResourcePathPreview } from './features/accounts/account-resource-paths.js';
import { compactMobileDialogFields } from './components/mobile-compact-fields.js';
import { readSetupResponse, setupProgressMediaType, createSetupProgress } from './components/setup-progress.js';
import './components/setup-progress.css';
import './components/mobile-compact-fields.css';
import { enhanceProviderSelects, observeSelects } from './components/provider-select.js';
import './components/provider-select.css';
import { renderAccountProviderPicker, bindAccountProviderPicker } from './features/accounts/account-provider-picker.js';
import { createWorkspaceActivity } from './components/workspace-activity.js';
import './components/workspace-activity.css';
import { renderModelEffort, bindModelEffort } from './components/model-effort.js';
import { bindSessionConfigTabs, sessionConfigIcon } from './components/session-config-tabs.js';
import { terminalSubagentFields, bindTerminalSubagents, terminalSudoFields, bindTerminalSudo, editTerminalSession } from './features/terminals/terminal-subagents.js';
import { teamSessionTitle } from '../../../common/team-session-title.js';
import { renderTeamTime } from './features/teams/team-time.js';
import { ui, locale, usageSource, quotaLabel, createLanguageSelect, localizeMetadata, localizeError, setLanguage } from './app/i18n.js';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import '@xterm/xterm/css/xterm.css';
import './styles/style.css';
import './styles/theme.css';
import './features/accounts/account-cards.css';
import { renderTerminalPauseNotice } from './components/session-pause-notice.js';
import './components/session-list-resize.css';
import './features/terminals/terminal-workspace.css';
import './features/teams/team-prompt-log.css';
import './styles/mobile-navigation.css';
import { bindMobileSessionSwipe } from './components/mobile-session-swipe.js';
import { pulseMobile } from './components/mobile-haptics.js';
import './features/teams/team-header.css';
import codexLogo from '../../../common/assets/ai/codex.svg?raw';
import claudeLogo from '../../../common/assets/ai/claude.svg?raw';
import antigravityLogoUrl from '../../../common/assets/ai/antigravity-color.png';
import { createThemeToggle, terminalTheme } from './app/theme.js';
import { createTeamsView } from './features/teams/teams.js';
import { bindSessionListResize } from './components/session-list-resize.js';
import { renderSessionFolderSummary, sessionFolderName } from './components/session-folders.js';
import { bindFolderPicker } from './components/folders.js';
import { createSessionArchive } from './components/session-archive.js';
import { bindSessionRowHold, closeRowActions, openRowActions, mobileSessionTitle, rowActionsTrigger } from './components/session-row-actions.js';
import './components/session-row-actions.css';
import { createSessionPins } from './components/session-pins.js';
import './components/session-archive.css';
import { mountSessionArchives } from './features/terminals/terminal-archive-workspace.js';
import './features/terminals/terminal-archive-workspace.css';
import { sessionEndConfirmation } from './components/session-end-confirmation.js';
import { resumeSessionWithPassword } from './components/session-resume.js';
import { createTextCopier } from './components/text-copy.js';
import { groupAccounts, managedAccountStats } from './features/accounts/account-groups.js';
import { matchesAgentName } from './components/agent-search.js';
import { canReadAccountQuota, renderAccountQuota } from './features/accounts/account-quota.js';
import { accountFamilyBusy } from '../../../common/account-family.js';
import { resetImageCaches, clearImageScope, openSessionImage } from './features/workspace/images.js';
import { installerCommand } from '../../../common/installer-command.js';
import { createTerminalInput, sendTerminalPrompt, handleTerminalCopy } from './features/terminals/terminal-input.js';
import { bindTerminalTouch } from './features/terminals/terminal-touch.js';
import { bindTerminalClipboard } from './features/terminals/terminal-clipboard.js';
import { terminalHasInteraction } from './features/terminals/terminal-interaction.js';
import { createTerminalOutput } from './features/terminals/terminal-output.js';
import { createTerminalUsage } from './features/terminals/terminal-usage.js';
import { createServerControls } from './features/servers/servers.js';
import { trackWorkspaceViewport } from './app/workspace-viewport.js';
import { createSessionTools } from './features/workspace/session-tools.js';
import { clearMediaReturn, clearMediaWorkspace, readMediaReturn, readMediaWorkspace, rememberMediaWorkspace } from './features/workspace/media-return.js';
import './features/workspace/session-tools.css';
import './features/workspace/media-reply-chips.css';
import { renderServerMonitoring } from './features/servers/server-monitoring.js';
import './features/servers/server-monitoring.css';
import './components/voice-input.css';
import './components/composer-paste.css';
import './components/prompt-queue.css';
import './styles/session-selection.css';
import { sessionMediaSource } from '../../../common/session-media-links.js';
import { isDocumentLink } from '../../../common/document-links.js';
import { bindTerminalDocuments } from './features/terminals/terminal-documents.js';
import { createLiveSocket } from './app/live-socket.js';
import { createCompletionPushToggle, resolveNotificationDestination, clearNotificationDestination, stopCompletionNotifications, logoutCompletionPush } from './app/completion-push.js';
import { watchVersionUpdates } from './app/version-updates.js';
import './styles/mobile-dialog-viewport.css';
import './styles/session-config.css';
import './styles/controls.css';
import './styles/workspace-polish.css';
import './styles/wrapped-inputs.css';
import './features/teams/team-chat-density.css';
import './features/teams/team-request-progress.css';
import './features/teams/team-desktop-layout.css';
import './styles/dark-navy.css';
import './styles/theme-palettes.css';

const root = document.querySelector('#app');
const mobileTabFeedback = window.matchMedia('(max-width:720px) and (any-pointer:coarse)');
root.addEventListener('click', event => {
  if (event.detail > 0 && mobileTabFeedback.matches &&
      event.target.closest?.('[data-mobile-view],[data-team-tab],[data-status],#terminal-archives-tab')) pulseMobile();
}, true);
const copyText = createTextCopier({ openDialog, toast });
trackWorkspaceViewport(window);
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const names = { codex: 'Codex', claude: 'Claude', gemini: 'Antigravity', shell: 'Shell' };
const terminalSessions = () => (overview?.sessions || []).filter(session => session.kind !== 'team');
const terminalProviderLabel = session => names[session.provider] || session.provider;
function terminalAgentLabel(session) {
  return session.provider !== 'shell' && session.accountId
    ? agentAccounts.find(account => account.id === session.accountId)?.name || terminalProviderLabel(session)
    : terminalProviderLabel(session);
}

const terminalState = session => session.status === 'running' && session.paused ? 'paused' : session.status;
const terminalStateLabel = session => ui(({ running: 'Đang chạy', hibernated: 'Tạm dừng phiên', paused: 'Đã tạm dừng', stopped: 'Đã dừng' })[terminalState(session)] || 'Đã dừng');
const marks = {
  codex: codexLogo.replace('<svg ', '<svg aria-hidden="true" '),
  claude: claudeLogo.replace('<svg ', '<svg aria-hidden="true" '),
  gemini: `<img src="${antigravityLogoUrl}" alt="" aria-hidden="true">`,
};
const icon = (name, size = 20) => ['model', 'effort'].includes(name) ? sessionConfigIcon(name, size) : `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${({ layers:'<path d="m12 3 9 5-9 5-9-5 9-5Zm-9 9 9 5 9-5M3 16l9 5 9-5"/>', edit:'<path d="m4 16 12-12 4 4L8 20H4v-4Zm10-10 4 4"/>', info:'<circle cx="12" cy="12" r="9"/><path d="M12 11v5m0-8h.01"/>', tag:'<path d="M3 3h7l11 11-7 7L3 10V3Z"/><circle cx="7" cy="7" r="1"/>', activity:'<path d="M3 12h3l3-7 4 14 3-7h5"/>', terminal: '<rect x="3" y="4" width="18" height="16" rx="3"/><path d="m7 9 3 3-3 3m6 0h4"/>', grid: '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>', settings: '<path d="m9 3-.6 2.4-2 .9-2.2-.7-2 3.4 1.7 1.7v2.6L2.2 15l2 3.4 2.2-.7 2 .9L9 21h4l.6-2.4 2-.9 2.2.7 2-3.4-1.7-1.7v-2.6l1.7-1.7-2-3.4-2.2.7-2-.9L13 3Z"/><circle cx="11" cy="12" r="3"/>', workflow: '<rect x="9" y="2" width="6" height="5" rx="1"/><rect x="2" y="17" width="6" height="5" rx="1"/><rect x="16" y="17" width="6" height="5" rx="1"/><path d="M12 7v5M5 17v-5h14v5"/>', message: '<path d="M21 11a8 8 0 0 1-8 8H7l-5 3 2-6a8 8 0 0 1-1-5V5a3 3 0 0 1 3-3h12a3 3 0 0 1 3 3Z"/><path d="M7 7h10M7 11h7"/>', chart: '<path d="M4 4v16h17M9 15v-4m5 4V7m5 8v-6"/>', team: '<circle cx="12" cy="7" r="3"/><path d="M6 21v-2a6 6 0 0 1 12 0v2M6 4a3 3 0 0 0 0 6m12-6a3 3 0 0 1 0 6M3 20v-2a5 5 0 0 1 2-4m16 6v-2a5 5 0 0 0-2-4"/>', 'team-plus': '<circle cx="8" cy="8" r="3"/><path d="M2 21v-2a6 6 0 0 1 12 0v2M13 12a5 5 0 0 1 6 5v4M12 4a3 3 0 0 1 2 5"/><circle cx="19" cy="6" r="4"/><path d="M19 4v4m-2-2h4"/>', sliders: '<path d="M4 6h5m4 0h7M4 12h10m4 0h2M4 18h2m4 0h10"/><circle cx="11" cy="6" r="2"/><circle cx="16" cy="12" r="2"/><circle cx="8" cy="18" r="2"/>', users: '<circle cx="9" cy="8" r="3"/><path d="M3 21v-2a6 6 0 0 1 12 0v2M16 5a3 3 0 0 1 0 6m2 4a5 5 0 0 1 3 4v2"/>', account: '<rect x="3" y="4" width="18" height="16" rx="3"/><circle cx="9" cy="10" r="2"/><path d="M6 16a3 3 0 0 1 6 0m3-7h3m-3 4h3"/>', cpu: '<rect x="6" y="6" width="12" height="12" rx="2"/><rect x="9" y="9" width="6" height="6" rx="1"/><path d="M9 3v3m6-3v3M9 18v3m6-3v3M3 9h3m-3 6h3m12-6h3m-3 6h3"/>', server: '<rect x="3" y="3" width="18" height="7" rx="2"/><rect x="3" y="14" width="18" height="7" rx="2"/><path d="M7 6.5h.01M7 17.5h.01m5-11h5m-5 11h5"/>', play: '<path d="m7 4 14 8-14 8Z"/>', pause: '<rect x="6" y="4" width="4" height="16" rx="1"/><rect x="14" y="4" width="4" height="16" rx="1"/>', stop: '<rect x="5" y="5" width="14" height="14" rx="2"/>', archive: '<rect x="3" y="4" width="18" height="4" rx="1"/><path d="M5 8v11a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8m-9 4h4"/>', plus: '<path d="M12 5v14M5 12h14"/>', logout: '<path d="M9 4H4v16h5m6-12 4 4-4 4M9 12h10"/>', refresh: '<path d="M20 7v5h-5M4 17v-5h5"/><path d="M6 7a7 7 0 0 1 12-1l2 6M4 12l2 6a7 7 0 0 0 12-1"/>', trash: '<path d="M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7"/>', close: '<path d="m6 6 12 12M6 18 18 6"/>', shield: '<path d="m12 3 8 3v5c0 5-8 10-8 10S4 16 4 11V6l8-3Z"/><path d="m8 12 3 3 5-6"/>', search: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 4 4"/>', robot: '<rect x="5" y="7" width="14" height="13" rx="3"/><path d="M12 3v4M2 11v5m20-5v5M9 16h6"/><circle cx="9" cy="11" r="1"/><circle cx="15" cy="11" r="1"/>', folder: '<path d="M3 7a2 2 0 0 1 2-2h5l2 2h7a2 2 0 0 1 2 2v10H3Z"/>', 'folder-plus': '<path d="M3 7a2 2 0 0 1 2-2h5l2 2h7a2 2 0 0 1 2 2v10H3Z"/><path d="M12 10v6M9 13h6"/>' })[name] || ''}</svg>`;
let overview;
let usage = [];
let agentAccounts = [];
let accountQuery = '';
let accountProvider = 'all', accountFolderType = 'all';
const accountBusy = new Set();
const expandedAccountGroups = new Set();
const expandedAccountDetails = new Set();
const accountQuotaChecked = new Map();
let accountQuotaRefresh = null;
let auth;
let selectedServer = localStorage.getItem('selected-server') || '', serverEpoch = 0, switchingServer = false, serverControls;
let filter = 'all';
const terminalStorageKey = (provider = filter) => {
  const base = selectedServer === 'local' ? 'selected-terminal' : 'selected-terminal:' + selectedServer;
  return provider === 'all' ? base : JSON.stringify([base, provider]);
};
let selected = localStorage.getItem(terminalStorageKey());
let view = 'terminals';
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
let terminalUsage, disposeTerminalSessionResize;
let refreshing = null;
let poll;
let teamsView;
let sessionTools;
let mobileSelectedRun = null;
let stopVersionUpdates, disposeMobileSessionSwipe, disposeSessionRowHold;
let workspaceActivity;
let themeToggle = createThemeToggle(() => { if (terminal) selectSession(selected, true); });

function toast(message) {
  const target = document.querySelector('#toast');
  target.textContent = localizeError(message);
  target.classList.add('visible');
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => target.classList.remove('visible'), 5000);
}
const terminalArchives = createSessionArchive({ api, esc, icon, openDialog, toast });
let disposeArchiveWorkspace;
function closeTerminalArchives() {
  if (!disposeArchiveWorkspace) return;
  disposeArchiveWorkspace();
  disposeArchiveWorkspace = undefined;
  root.querySelector('#terminals-view')?.classList.remove('showing-terminal-archive');
  root.querySelector('#terminal-archives')?.setAttribute('aria-expanded', 'false');
  const tab = root.querySelector('#terminal-archives-tab');
  tab?.classList.remove('active');
  tab?.setAttribute('aria-pressed', 'false');
  root.querySelectorAll('#terminals-view [data-status]').forEach(button => button.classList.toggle('active', button.dataset.status === statusFilter));
}
function openTerminalArchives() {
  if (view !== 'terminals' || disposeArchiveWorkspace) return;
  const host = root.querySelector('#terminals-view');
  if (!host) return;
  terminalInput?.stopVoice();
  sessionTools?.close();
  closeRowActions();
  host.classList.add('showing-terminal-archive');
  root.querySelector('#terminal-archives')?.setAttribute('aria-expanded', 'true');
  const tab = root.querySelector('#terminal-archives-tab');
  tab?.classList.add('active');
  tab?.setAttribute('aria-pressed', 'true');
  host.querySelectorAll('[data-status]').forEach(button => button.classList.remove('active'));
  disposeArchiveWorkspace = mountSessionArchives(host, {
    api, esc, icon, badge, names, toast, serverId: selectedServer, provider: filter, widthKey: 'terminal-archive-width:' + selectedServer,
    back: () => { changeView('terminals'); root.querySelector('#terminal-archives')?.focus(); },
    remove: (row, reload) => stopDialog({ ...row, status: 'archived' }, reload),
    restore: row => terminalArchives.restore(row, row.id, `/sessions/${encodeURIComponent(row.id)}/restore-archive`, false, async (result, id) => {
      const restoredId = result?.session?.id || result?.id || id;
      let archiveHistory = '', historyLoaded = true;
      try { archiveHistory = (await api(`/sessions/${encodeURIComponent(restoredId)}/history`)).output || ''; }
      catch (error) { historyLoaded = false; toast(ui('Đã mở lại phiên nhưng không tải được lịch sử terminal.') + ' ' + error.message); }
      changeView('terminals');
      await refresh();
      await selectSession(restoredId, true, archiveHistory);
      if (historyLoaded) toast(ui('Đã bỏ lưu trữ phiên.'));
    }),
  });
}
async function api(path, options = {}) {
  const { onProgress, ...requestOptions } = options;
  options = requestOptions;
  const scoped = !/^\/(auth|login|logout|setup|servers|notifications|push|version)(?:[/?]|$)/.test(path), epoch = serverEpoch;
  // SSH relay forwards JSON only. Keep honest indeterminate loading there.
  const streamProgress = onProgress && scoped && selectedServer === 'local';
  const controller = !options.signal && (!options.method || options.method === 'GET') ? new AbortController() : null;
  const timeout = controller ? setTimeout(() => controller.abort(), 20_000) : null;
  try {
    let response, body, status;
    try {
      response = await fetch(`/api${path}`, { ...options, signal: options.signal || controller?.signal, headers: { 'Content-Type': 'application/json', ...(scoped ? { 'X-Harbor-Server': selectedServer } : {}), ...(streamProgress ? { Accept: setupProgressMediaType } : {}), ...options.headers } });
      if (streamProgress) ({ body, status } = await readSetupResponse(response, onProgress));
      else { body = await response.json(); status = response.status; }
    } catch (cause) {
      if (cause.name !== 'TypeError') throw cause;
      if (scoped && epoch !== serverEpoch) throw new Error(ui('Đã đổi máy chủ; bỏ qua phản hồi của máy trước.'));
      const status = document.querySelector('#host-status'); if (status) status.textContent = ui('Mất kết nối');
      const tag = document.querySelector('.connection-tag'); if (tag) tag.textContent = ui('Đang kết nối lại…');
      throw Object.assign(new Error(ui('Mất kết nối đến máy chủ. Kiểm tra mạng/VPN rồi thử lại.'), { cause }), { code: 'NETWORK_ERROR' });
    }
    if (scoped && epoch !== serverEpoch) throw new Error(ui('Đã đổi máy chủ; bỏ qua phản hồi của máy trước.'));
    if (status < 200 || status >= 300) {
      if (status === 401 && path !== '/login' && path !== '/auth') await checkAuthSession();
      throw Object.assign(new Error(localizeError(body?.error) || ui('Không thể kết nối.')), {
        status,
        code: status === 404 && body?.error === 'Không tìm thấy API.' ? 'API_NOT_FOUND' : ['SUDO_PASSWORD_REQUIRED','SUDO_PASSWORD_INVALID'].includes(body?.code) ? body.code : undefined,
      });
    }
    return localizeMetadata(body);
  } finally { clearTimeout(timeout); }
}
api.binaryMedia = () => selectedServer === 'local';
async function checkAuthSession() {
  const previous = auth;
  if (!previous?.authenticated) return;
  const current = await api('/auth').catch(() => null);
  if (auth === previous && current?.authenticated === false) {
    clearInterval(poll);
    disposeTerminal();
    auth = current;
    renderAuth();
  }
}
const date = value => value ? new Date(value).toLocaleString(locale(), { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : ui('Chưa có dữ liệu');
const number = value => Number.isFinite(value) ? new Intl.NumberFormat(locale(), { notation: 'compact', maximumFractionDigits: 1 }).format(value) : '—';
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
  workspaceActivity?.dispose(); workspaceActivity = null;
  clearMediaReturn();
  clearMediaWorkspace();
  disposeMobileSessionSwipe?.(); disposeMobileSessionSwipe = undefined;
  disposeSessionRowHold?.(); disposeSessionRowHold = undefined;
  closeRowActions();
  closeTerminalArchives();
  disposeTerminalSessionResize?.();
  disposeTerminalSessionResize = undefined;
  stopVersionUpdates?.();
  stopCompletionNotifications();
  terminalUsage?.dispose();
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
    const form = event.currentTarget, button = form.querySelector('button');
    if (button.disabled) return;
    button.disabled = true;
    form.querySelector('#auth-error').textContent = '';
    try {
      const fields = Object.fromEntries(new FormData(form));
      await api(setup ? '/setup' : '/login', { method: 'POST', body: JSON.stringify(fields) });
      auth = await api('/auth');
      if (!auth.authenticated) {
        if (setup && auth.configured) renderAuth();
        throw new Error(ui('Không xác nhận được phiên đăng nhập. Kiểm tra trình duyệt có cho phép cookie rồi thử lại.'));
      }
      await start();
    } catch (error) {
      const notice = root.querySelector('#auth-error');
      if (notice) notice.textContent = localizeError(error.message);
    }
    finally { button.disabled = false; }
  };
}

function renderShell(preserveUI = false) {
  workspaceActivity?.dispose(); workspaceActivity = null;
  disposeMobileSessionSwipe?.();
  disposeSessionRowHold?.();
  closeRowActions();
  closeTerminalArchives();
  disposeTerminalSessionResize?.();
  terminalUsage?.dispose();
  terminalUsage = createTerminalUsage(api, accountId => { viewProfileUsage(accountId).catch(error => toast(error.message)); });
  sessionTools?.dispose();
  sessionTools = createSessionTools({ api, serverId: selectedServer, triggerIcon: 'checklist', menuGroup: 'terminal-header-menu', onMediaReply: (session, files) => {
    if (view !== 'terminals' || selected !== session.id || session.provider === 'shell') throw new Error(ui('Mở phiên để phản hồi cho agent.'));
    return terminalInput.addMediaReply(files);
  } });
  const inputState = preserveUI ? terminalInput?.captureState() : undefined;
  const teamState = preserveUI ? teamsView?.captureState() : undefined;
  terminalInput?.dispose({ preserveDrafts: preserveUI });
  teamsView?.dispose({ preserveDrafts: preserveUI });
  root.innerHTML = ui`<div class="workspace"><aside class="sidebar"><a class="brand" href="/">${icon('terminal', 25)}<span>agent<span class="brand-light">harbor</span><small>TERMINAL WORKSPACE</small></span></a><span class="nav-caption">WORKSPACE</span><nav><button data-view="terminals">${icon('terminal')}<span>Terminals</span><span id="nav-count" class="nav-count"></span></button><button data-view="host">${icon('cpu')}<span>Máy chủ</span></button></nav><div class="sidebar-divider"></div><span class="nav-caption">AGENTS</span><div class="provider-nav">${Object.entries(names).map(([id, name]) => `<button data-filter="${id}">${badge(id)}<span>${name}</span><span id="count-${id}" class="provider-count">0</span></button>`).join('')}</div><div class="sidebar-bottom"><div class="host-mini">${icon('server')}<div><strong id="host-name">Mac</strong><span id="host-status">Đã kết nối</span></div><span class="online-dot"></span></div><button id="admin-avatar" class="user-button" aria-expanded="false" aria-controls="admin-site-menu"><span class="avatar">${esc(auth.username?.slice(0, 1).toUpperCase())}</span><span>${esc(auth.username)}<small>Quản trị viên</small></span>${icon('chevron', 17)}</button><div id="admin-site-menu" class="admin-site-menu" hidden><button id="switch-employee-site" type="button">${icon('team',17)}<span>Chuyển site</span></button><button id="logout" type="button">${icon('logout',17)}<span>Đăng xuất</span></button></div></div></aside><main class="main"><header class="topbar"><div><span class="breadcrumb">Workspace</span><span class="slash">/</span><strong id="page-breadcrumb">Terminals</strong></div><div class="topbar-right"><span class="connection-tag"><span class="online-dot"></span>Mac connected</span></div></header><div class="page-content"><div class="page-title"><div><h1 id="page-title">Terminal agents<span class="title-dot">.</span></h1><p id="page-description">Tạo phiên, theo dõi công việc và tiếp tục từ nơi bạn đã dừng.</p></div><button id="create" class="primary">${icon('plus', 18)}Tạo terminal</button></div><section id="stats" class="stats"></section><div id="terminals-view"><div class="section-toolbar"><button id="toggle-terminal-sessions" class="secondary" aria-expanded="false" aria-controls="sessions">${icon('grid', 17)}Phiên</button><div class="tabs"><button data-status="all" class="active">${icon('grid',16)}<span class="workspace-filter-label">Tất cả phiên</span> <span id="total-count">0</span></button><button data-status="running">${icon('play',16)}<span class="workspace-filter-label">Đang chạy</span></button><button data-status="paused">${icon('pause',16)}<span class="workspace-filter-label">Tạm dừng</span></button><button type="button" id="terminal-archives-tab" aria-pressed="false">${icon('archive',16)}<span class="workspace-filter-label">Đã lưu trữ</span></button></div></div><div class="terminal-layout"><div class="session-list-resize terminal-session-resize" role="separator" tabindex="0" aria-orientation="vertical" aria-controls="terminal-session-panel" aria-label="Đổi chiều rộng danh sách phiên" title="Kéo để đổi chiều rộng; nhấp đúp để đặt lại"></div><section id="terminal-session-panel" class="session-panel"><div class="panel-heading"><span>PHIÊN LÀM VIỆC</span><div class="session-heading-actions"><button id="create-terminal" class="icon-button" aria-label="Tạo terminal" title="Tạo terminal">${icon('plus', 18)}</button><button id="terminal-archives" type="button" class="icon-button" aria-expanded="false" aria-label="Phiên đã lưu trữ" title="Phiên đã lưu trữ">${icon('archive', 18)}</button><button id="refresh" class="icon-button" aria-label="Làm mới">${icon('refresh', 16)}</button></div></div><div class="search">${icon('search', 17)}<input id="search" aria-label="Tìm terminal" placeholder="Tìm terminal…"></div><div id="sessions" class="session-list"></div><div class="session-footer">${icon('shield', 14)} Terminal/Shell: tạm dừng sau 15 phút nhàn rỗi, xóa phiên sau 24 giờ không hoạt động.</div></section><section class="terminal-panel"><div id="terminal-heading"></div><div id="terminal-placeholder"></div><div id="terminal" aria-label="Nội dung terminal"></div><section id="terminal-prompt-queue" hidden></section><div id="terminal-footer" class="terminal-footer" hidden><section id="terminal-prompt-controls" hidden></section><div id="terminal-footer-tools"></div></div><div id="terminal-input" hidden></div></section></div><section id="external" class="external-section"></section></div><section id="usage-view" hidden></section><section id="host-view" hidden></section></div></main></div><dialog id="modal"></dialog>`;
  disposeTerminalSessionResize = bindSessionListResize(root.querySelector('.terminal-layout'), root.querySelector('.terminal-session-resize'), 'terminal-session-width:' + selectedServer);
  const languageControl = document.createElement('div');
  languageControl.className = 'language-control';
  languageControl.append(createLanguageSelect(changeLanguage));
  const activityServerId = selectedServer;
  const activity = createWorkspaceActivity({
    workspace: root.querySelector('.workspace'), icon, badge, esc,
    serverId: () => selectedServer === activityServerId ? activityServerId : null,
    onNavigate: (kind, id) => {
      if (selectedServer !== activityServerId) return;
      closeMobileNavigation();
      if (kind === 'terminal') { changeView('terminals'); selectSession(id); }
      else {
        mobileSelectedRun = id; changeView('teams');
        void teamsView.openRun(id).catch(error => toast(error.message));
      }
    }
  });
  workspaceActivity = activity;
  document.querySelector('.topbar-right').prepend(languageControl, themeToggle, activity.toggle, createCompletionPushToggle(api, toast));
  const employeeAdminLink = document.createElement('a'); employeeAdminLink.href='/employee/admin.html'; employeeAdminLink.className='icon-button'; employeeAdminLink.title=ui('Quản lý tài khoản nhân viên'); employeeAdminLink.setAttribute('aria-label', employeeAdminLink.title); employeeAdminLink.innerHTML=icon('team', 18); if (auth.employeeWorkspace !== false) document.querySelector('.topbar-right').prepend(employeeAdminLink);
  stopVersionUpdates?.();
  stopVersionUpdates = watchVersionUpdates({ api, anchor: document.querySelector('.topbar') });
  document.querySelectorAll('.provider-count').forEach(count => { count.hidden = true; });
  document.querySelector('.topbar>div:first-child').insertAdjacentHTML('afterbegin', '<span class="topbar-brand"><span class="harbor-brand-name"><img class="harbor-app-logo" src="/icons/agent-harbor-192.png" alt="" width="24" height="24"><span class="harbor-wordmark">agent<span>harbor</span></span></span><small class="harbor-brand-tagline">YOUR LOCAL AGENT WORKSPACE</small></span>');
  document.querySelector('[data-view="host"]').insertAdjacentHTML('beforebegin', ui`<button data-view="accounts">${icon('account')}<span>Tài khoản agents</span></button>`);
  document.querySelector('#usage-view').insertAdjacentHTML('beforebegin', '<section id="accounts-view" hidden></section>');
  document.querySelector('[data-view="terminals"]').insertAdjacentHTML('afterend', `<button data-view="teams">${icon('team')}<span>Agent Teams</span></button>`);
  document.querySelector('#accounts-view').insertAdjacentHTML('afterend', '<section id="teams-view" hidden></section>');
  teamsView = createTeamsView({ initialState: teamState, serverId: selectedServer, api, esc, icon, badge, openDialog, toast, refreshWorkspace: refresh, onPinsChange: renderMobileNavigation,
    onActivity: runs => {
      if (workspaceActivity !== activity || selectedServer !== activityServerId) return;
      const sessions = overview?.sessions || [], unverified = new Set(sessions.filter(row => row.kind === 'team' && row.statusKnown === false).map(row => row.id));
      activity.update(sessions, runs.filter(run => !unverified.has(run.terminalId || run.sessionId)));
    }, defaultCwd: () => overview.defaultCwd });
  serverControls = createServerControls({ api, esc, openDialog, selected: selectedServer, onSelect: switchServer, onError: toast });
  terminalInput = createTerminalInput(document.querySelector('#terminal-input'), {
    promptControls: true,
    queueRoot: document.querySelector('#terminal-prompt-queue'),
    queueControlsRoot: document.querySelector('#terminal-prompt-controls'),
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
    interaction: () => terminalHasInteraction(terminal),
    onDirect: (enabled, focus) => { if (terminal) { terminal.textarea.readOnly = !enabled; terminal.options.cursorBlink = enabled; if (enabled && focus) terminal.focus(); } },
  });
  document.querySelector('#terminal').addEventListener('paste', event => { if (terminalInput.pasteImages(event)) { event.stopImmediatePropagation(); return; } if (!terminalInput.direct) { terminalInput.pasteText(event); event.preventDefault(); event.stopImmediatePropagation(); } }, true);
  document.querySelectorAll('[data-view]').forEach(button => {
    button.setAttribute('aria-label', { terminals: 'Terminals', teams: 'Agent Teams', accounts: ui('Tài khoản agents'), host: ui('Máy chủ') }[button.dataset.view]);
    button.dataset.tooltip = button.getAttribute('aria-label');
    button.onclick = () => button.dataset.view === 'terminals' ? showTerminalProvider('all') : changeView(button.dataset.view);
  });
  document.querySelectorAll('[data-filter]').forEach(button => {
    button.setAttribute('aria-label', ui`Lọc ${names[button.dataset.filter]}`);
    button.dataset.tooltip = names[button.dataset.filter];
    button.onclick = () => showTerminalProvider(button.dataset.filter);
  });
  document.querySelector('.brand').setAttribute('aria-label', 'Agent Harbor');
  document.querySelectorAll('[data-status]').forEach(button => button.onclick = () => {
    statusFilter = button.dataset.status;
    if (disposeArchiveWorkspace) { closeTerminalArchives(); requestAnimationFrame(fitTerminal); }
    document.querySelectorAll('[data-status]').forEach(item => item.classList.toggle('active', item === button));
    renderSessions();
  });
  document.querySelector('#toggle-terminal-sessions').onclick = event => {
    const open = document.querySelector('.terminal-layout').classList.toggle('sessions-open');
    event.currentTarget.setAttribute('aria-expanded', String(open));
  };
  document.querySelector('#search').oninput = event => { query = event.target.value.toLowerCase(); renderSessions(); };
  document.querySelector('#create-terminal').onclick = createDialog;
  document.querySelector('#terminal-archives').onclick = openTerminalArchives;
  document.querySelector('#terminal-archives-tab').onclick = openTerminalArchives;
  document.querySelector('#create').onclick = () => view === 'teams' ? teamsView.create() : view === 'accounts' ? addAccountDialog() : createDialog();
  document.querySelector('#refresh').onclick = () => refresh().catch(error => toast(error.message));
  const adminAvatar = document.querySelector('#admin-avatar'), adminSiteMenu = document.querySelector('#admin-site-menu');
  const setSiteMenu = open => { adminSiteMenu.hidden=!open; adminAvatar.setAttribute('aria-expanded', String(open)); };
  adminAvatar.onclick=()=>setSiteMenu(adminSiteMenu.hidden);
  const employeeSwitch = document.querySelector('#switch-employee-site'); employeeSwitch.hidden = auth.employeeWorkspace === false; employeeSwitch.onclick=()=>location.assign('/employee/');
  adminAvatar.parentElement.addEventListener('focusout',e=>{if(!adminAvatar.parentElement.contains(e.relatedTarget))setSiteMenu(false);});
  document.querySelector('#logout').onclick = async () => { try { await logoutCompletionPush(api); await api('/logout', { method: 'POST' }); clearInterval(poll); disposeTerminal(); auth = await api('/auth'); renderAuth(); } catch (error) { toast(error.message); } };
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
  root.insertAdjacentHTML('beforeend', ui`<div id="mobile-nav-backdrop" hidden></div><aside id="mobile-nav" aria-label="Menu ứng dụng" hidden><div class="mobile-nav-heading"><div class="mobile-drawer-brand"><span class="harbor-brand-name"><img class="harbor-app-logo" src="/icons/agent-harbor-192.png" alt="" width="24" height="24"><strong class="harbor-wordmark">Agent Harbor</strong></span><small class="harbor-brand-tagline">YOUR LOCAL AGENT WORKSPACE</small></div><button type="button" id="mobile-nav-close" class="icon-button" aria-label="Đóng menu">${icon('close', 20)}</button></div><nav id="mobile-nav-apps" aria-label="Ứng dụng"></nav><section class="mobile-nav-history"><h2>Phiên làm việc</h2><div id="mobile-nav-sessions"></div></section><button type="button" id="mobile-nav-logout">${icon('logout', 17)}Đăng xuất</button></aside>`);
  mobileMenu.onclick = () => openMobileNavigation();
  disposeSessionRowHold = bindSessionRowHold(root);
  const mobileGesture = window.matchMedia('(max-width:720px)');
  disposeMobileSessionSwipe = bindMobileSessionSwipe(root, {
    canOpen: () => mobileGesture.matches && Boolean(selectedServer && overview)
      && !switchingServer && !mobileMenu.disabled && !root.querySelector('.page-content')?.inert
      && root.querySelector('#mobile-nav')?.hidden
      && !document.querySelector('dialog[open],.session-row-actions-menu'),
    open: openMobileNavigation,
  });
  document.querySelector('#mobile-nav-close').onclick = closeMobileNavigation;
  document.querySelector('#mobile-nav-backdrop').onclick = closeMobileNavigation;
  const mobileSwitch=document.createElement('button');mobileSwitch.type='button';mobileSwitch.innerHTML=icon('team',17)+'<span>'+ui('Chuyển site')+'</span>';mobileSwitch.onclick=()=>location.assign('/employee/');if (auth.employeeWorkspace !== false) document.querySelector('#mobile-nav-logout').before(mobileSwitch);
  document.querySelector('#mobile-nav-logout').onclick = () => { closeMobileNavigation(); document.querySelector('#logout').click(); };
  root.onkeydown = event => { if (!event.defaultPrevented && event.key === 'Escape' && !document.querySelector('#mobile-nav')?.hidden) closeMobileNavigation(); };
  changeView(view);
}
let statusFilter = 'all';
const terminalProviderMatches = session => filter === 'all' || session.provider === filter;
const terminalListMatches = session => (statusFilter === 'all' || (statusFilter === 'paused' ? ['paused', 'hibernated', 'stopped'].includes(terminalState(session)) : terminalState(session) === statusFilter))
  && `${session.name} ${session.cwd} ${session.provider}`.toLowerCase().includes(query);
function showTerminalProvider(provider) {
  if (!overview || switchingServer) return;
  const previous = selected;
  filter = provider;
  const matches = terminalSessions().filter(terminalProviderMatches).filter(terminalListMatches);
  const remembered = localStorage.getItem(terminalStorageKey());
  const target = matches.find(session => session.id === remembered)
    || matches.find(session => session.id === previous)
    || (provider === 'all' ? null : matches[0]);
  selected = target?.id ?? null;
  changeView('terminals');
  if (target) selectSession(target.id);
  else renderSessions();
}
const collapsedTerminalFolders = new Set();
const terminalPins = () => createSessionPins(selectedServer, 'terminal');
function redrawTerminalPins() {
  renderSessions();
  renderMobileNavigation();
}

function rememberTerminalFolder(folder) {
  const { terminalFolder } = folder.dataset;
  if (folder.open) collapsedTerminalFolders.delete(terminalFolder);
  else collapsedTerminalFolders.add(terminalFolder);
}

function renderTerminalFolders(container, sessions, renderSession, expand = false) {
  for (const folder of container.querySelectorAll('details[data-terminal-folder]')) rememberTerminalFolder(folder);
  const folders = new Map();
  for (const session of sessions) {
    const path = session.cwd || '';
    if (!folders.has(path)) folders.set(path, []);
    folders.get(path).push(session);
  }
  const pins = terminalPins();
  return pins.order(folders, 'folder', ([path]) => path).map(([path, rows]) => {
    const key = JSON.stringify([selectedServer, container.id, path]);
    const track = expand ? '' : `data-terminal-folder="${esc(key)}"`;
    return `<details class="session-folder" ${track} ${expand || !collapsedTerminalFolders.has(key) ? 'open' : ''} aria-label="${esc(path || sessionFolderName(path))}">${renderSessionFolderSummary(path, { esc, icon, ...pins.folderSummary(path, sessionFolderName(path), esc) })}<div class="session-folder-runs">${pins.order(rows, 'session', row => row.id).map(renderSession).join('')}</div></details>`;
  }).join('');
}

function bindTerminalFolders(container) {
  // The mobile drawer also contains Team folders; those have their own pin scope.
  terminalPins().bindFolders(container.querySelector('[data-mobile-session-kind=terminals]') || container, redrawTerminalPins, toast);
  container.querySelectorAll('details[data-terminal-folder]').forEach(folder => {
    folder.ontoggle = () => { if (folder.isConnected) rememberTerminalFolder(folder); };
  });
}

function openMobileNavigation() {
  const drawer = document.querySelector('#mobile-nav');
  renderMobileNavigation();
  drawer.hidden = false;
  drawer.querySelector('.mobile-nav-history').scrollTop = 0;
  document.querySelector('#mobile-nav-backdrop').hidden = false;
  document.querySelector('#mobile-menu-toggle').setAttribute('aria-expanded', 'true');
  document.querySelector('#mobile-nav-close').focus({ preventScroll: true });
}
function closeMobileNavigation() {
  document.querySelector('#mobile-nav').hidden = true;
  document.querySelector('#mobile-nav-backdrop').hidden = true;
  document.querySelector('#mobile-menu-toggle').setAttribute('aria-expanded', 'false');
}
function renderMobileNavigation() {
  const apps = document.querySelector('#mobile-nav-apps');
  if (!apps) return;
  const sessionFilter = view === 'terminals' || view === 'teams' ? view : '';
  const drawer = document.querySelector('#mobile-nav');
  if (drawer?.dataset) {
    if (sessionFilter) drawer.dataset.sessionFilter = sessionFilter;
    else delete drawer.dataset.sessionFilter;
  }
  apps.innerHTML = [['terminals', 'Terminals', 'terminal'], ['teams', 'Agent Teams', 'team'], ['accounts', ui('Tài khoản agents'), 'account'], ['host', ui('Máy chủ'), 'cpu']]
    .map(([key, label, glyph]) => `<button type="button" data-mobile-view="${key}" ${view === key ? 'aria-current="page"' : ''}>${icon(glyph, 19)}<span>${label}</span></button>`).join('');
  apps.querySelectorAll('[data-mobile-view]').forEach(button => { button.onclick = event => {
    if (button.dataset.mobileView === 'terminals') showTerminalProvider('all');
    else changeView(button.dataset.mobileView);
    closeMobileNavigation();
    if (event.detail === 0) root.querySelector('#mobile-menu-toggle')?.focus({ preventScroll: true });
  }; });
  const terminalRows = terminalSessions().filter(session => view !== 'terminals' || terminalProviderMatches(session));
  const teamGroups = teamsView?.listRunGroups() || [];
  const pins = terminalPins(), teamPins = createSessionPins(selectedServer, 'team');
  const list = document.querySelector('#mobile-nav-sessions');
  list.innerHTML = ui`<section data-mobile-session-kind="terminals" aria-label="Terminals" ${sessionFilter === "teams" ? "hidden" : ""}><div class="mobile-nav-section-heading"><h3>Terminals</h3><div class="mobile-archive-heading-actions"><button type="button" data-mobile-create-terminal aria-label="Tạo terminal">${icon('plus', 18)}</button><button type="button" data-mobile-archive-terminal aria-label="Phiên đã lưu trữ" title="Phiên đã lưu trữ">${icon('archive', 18)}</button></div></div>${renderTerminalFolders(list, terminalRows, session => `<div class="mobile-nav-run" data-session-state="${esc(terminalState(session))}"><button type="button" data-mobile-terminal="${esc(session.id)}" data-session-state="${esc(terminalState(session))}" class="mobile-nav-session ${selected === session.id && view === 'terminals' ? 'active' : ''}">${badge(session.provider)}<span><strong><span class="session-pin-title">${esc(session.name)}</span>${pins.marker('session', session.id)}</strong><small class="team-run-meta">${session.provider === 'shell' ? '' : `<span class="mobile-session-full-meta">${esc(terminalAgentLabel(session))}</span>`}<span class="session-state-label">${terminalStateLabel(session)}</span>${renderTeamTime(session.createdAt, esc, { session: true })}</small></span></button>${rowActionsTrigger('terminal:' + session.id, session.name, `data-mobile-terminal-actions="${esc(session.id)}"`, esc)}</div>`) || ui('<p>Chưa có phiên terminal.</p>')}</section><section data-mobile-session-kind="teams" aria-label="Agent Teams" ${sessionFilter === "terminals" ? "hidden" : ""}><div class="mobile-nav-section-heading"><h3>Agent Teams</h3><div class="mobile-archive-heading-actions"><button type="button" data-mobile-create-team aria-label="Tạo phiên team">${icon('plus', 18)}</button><button type="button" data-mobile-archive-team aria-label="Phiên đã lưu trữ" title="Phiên đã lưu trữ">${icon('archive', 18)}</button></div></div>${teamGroups.map(team => `<details class="mobile-team-group" data-mobile-team-group="${esc(team.key)}" ${team.collapsed ? '' : 'open'} aria-label="${esc(team.name)}"><summary>${icon('team', 18)}<span>${esc(team.name)}</span></summary><div class="mobile-team-sessions">${team.folders.map(folder => `<details class="session-folder" data-mobile-team-group="${esc(folder.key)}" ${folder.collapsed ? '' : 'open'} aria-label="${esc(folder.path || folder.name)}">${renderSessionFolderSummary(folder.path, { esc, icon, ...teamPins.folderSummary(folder.path, folder.name, esc, folder.key) })}<div class="session-folder-runs">${folder.runs.map(run => `<div class="mobile-nav-run" data-session-state="${esc(run.status)}"><button type="button" data-mobile-run="${esc(run.sessionId)}" aria-current="${view === 'teams' && mobileSelectedRun === run.sessionId}" class="mobile-nav-session ${view === 'teams' && mobileSelectedRun === run.sessionId ? 'active' : ''}">${icon('message', 17)}<span><strong><span class="session-pin-title">${esc(teamSessionTitle(run))}</span>${teamPins.marker('session', run.sessionId)}</strong><small class="team-run-meta"><span class="session-state-label">${esc(run.stateLabel)}</span>${renderTeamTime(run.createdAt, esc, { session: true })}</small></span></button>${rowActionsTrigger('team:' + run.sessionId, teamSessionTitle(run), `data-mobile-team-actions="${esc(run.sessionId)}"`, esc)}</div>`).join('')}</div></details>`).join('') || ui('<p>Chưa có phiên team.</p>')}</div></details>`).join('') || ui('<p>Chưa có phiên team.</p>')}</section>`;
  bindTerminalFolders(list);
  teamPins.bindFolders(list.querySelector('[data-mobile-session-kind=teams]'), () => {
    teamsView?.renderRunList();
    renderMobileNavigation();
  }, toast);
  if (document.querySelector('[data-mobile-archive-terminal]')) document.querySelector('[data-mobile-archive-terminal]').onclick = () => { closeMobileNavigation(); changeView('terminals'); openTerminalArchives(); };
  if (document.querySelector('[data-mobile-archive-team]')) document.querySelector('[data-mobile-archive-team]').onclick = () => { closeMobileNavigation(); changeView('teams'); teamsView.openArchived({ allTeams: true }); };
  document.querySelector('[data-mobile-create-terminal]').onclick = () => { closeMobileNavigation(); changeView('terminals'); createDialog(); };
  document.querySelector('[data-mobile-create-team]').onclick = () => { closeMobileNavigation(); changeView('teams'); teamsView.create(); };
  document.querySelectorAll('details[data-mobile-team-group]').forEach(group => {
    group.ontoggle = () => teamsView.setRunGroupExpanded(group.dataset.mobileTeamGroup, group.open);
  });
  document.querySelectorAll('[data-mobile-terminal]').forEach(button => { button.onclick = () => { changeView('terminals'); selectSession(button.dataset.mobileTerminal); closeMobileNavigation(); }; });
  document.querySelectorAll('[data-mobile-run]').forEach(button => { button.onclick = async () => {
    const id = button.dataset.mobileRun;
    mobileSelectedRun = id; renderMobileNavigation(); changeView('teams');
    await teamsView.openRun(id);
    closeMobileNavigation();
  }; });
  document.querySelectorAll('[data-mobile-terminal-actions]').forEach(button => {
    button.onclick = () => openTerminalRowActions(button, button.dataset.mobileTerminalActions, closeMobileNavigation);
  });
  document.querySelectorAll('[data-mobile-team-actions]').forEach(button => {
    button.onclick = () => teamsView.openSessionRowActions(button, button.dataset.mobileTeamActions, closeMobileNavigation);
  });
}
function changeView(next, { restoringWorkspace = false } = {}) {
  if (!selectedServer) return;
  if (next !== view && !restoringWorkspace) clearMediaWorkspace();
  closeRowActions();
  closeTerminalArchives();
  if (next !== 'terminals') {
    terminalInput?.stopVoice();
    sessionTools?.close();
    closeRowActions();
  }
  view = next;
  workspaceActivity?.reposition();
  document.querySelector('.workspace').classList.toggle('terminal-workspace', view === 'terminals');
  const copy = { terminals: ['Terminals', 'Terminal agents', ui('Tạo phiên, theo dõi công việc và tiếp tục từ nơi bạn đã dừng.')], teams: ['Agent Teams', 'Agent Teams', ui('Chọn folder agent, giao nhiệm vụ và theo dõi trưởng nhóm điều phối.')], accounts: [ui('Tài khoản agents'), ui('Tài khoản agents'), ui('Thêm tài khoản, quản lý đăng nhập và chọn tài khoản cho từng terminal.')], usage: [ui('Usage & giới hạn'), ui('Usage & giới hạn'), ui('Quota tài khoản và chi phí API, với nguồn dữ liệu rõ ràng.')], host: [ui('Máy chủ'), 'Mac workspace', ui('Kết nối, tiến trình và cách truy cập workspace của bạn.')] }[view];
  for (const key of ['terminals', 'teams', 'accounts', 'usage', 'host']) document.querySelector(`#${key}-view`).hidden = key !== view;
  teamsView?.setVisible(view === 'teams');
  document.querySelector('.main').dataset.view = view;
  document.querySelectorAll('[data-view]').forEach(button => button.classList.toggle('active', button.dataset.view === view));
  document.querySelector('#page-breadcrumb').textContent = copy[0];
  document.querySelector('#page-title').innerHTML = `${copy[1]}<span class="title-dot">.</span>`;
  document.querySelector('#page-description').textContent = copy[2];
  document.querySelector('#create').hidden = view === 'terminals' || view === 'teams' || view === 'host';
  document.querySelector('#create').innerHTML = `${icon('plus', 18)}${view === 'teams' ? ui('Tạo phiên team') : view === 'accounts' ? ui('Thêm tài khoản') : ui('Tạo terminal')}`;
  if (view === 'terminals') setTimeout(() => fitTerminal(), 0);
  if (view === 'accounts') refreshAccountQuotas();
  renderMobileNavigation();
}
function renderStats() {
  const sessions = terminalSessions();
  const active = sessions.filter(s => s.status === 'running').length;
  const accounts = managedAccountStats(agentAccounts);
  document.querySelector('#stats').innerHTML = [
    [ui('Phiên đang chạy'), active, ui`${sessions.length} phiên được quản lý`, 'terminal', 'mint'],
    [ui('Tài khoản agent khả dụng'), `${accounts.available}<span class="stat-denominator">/ ${accounts.total}</span>`, ui('Đã thiết lập / Đang quản lý'), 'grid', 'blue'],
    [ui('Tiến trình bên ngoài'), overview.external.length, ui('Được phát hiện trên máy chủ'), 'server', 'amber'],
    [ui('Lưu phiên'), ui('<span class="stat-text">Đang bật</span>'), overview.windowsSessions ? 'ConPTY · Windows' : ui('tmux · độc lập với trình duyệt'), 'shield', 'mint'],
  ].map(([label, value, subtitle, glyph, color]) => `<article class="stat-card"><div class="stat-top"><span>${label}</span><span class="stat-icon ${color}">${icon(glyph, 18)}</span></div><strong class="stat-number">${value}</strong><small>${subtitle}</small></article>`).join('');
  document.querySelector('#nav-count').textContent = active;
  document.querySelector('#total-count').textContent = sessions.length;
  document.querySelector('#host-name').textContent = overview.hostname;
  if (overview.windowsSessions) document.querySelector('.session-footer').textContent = ui('Shell Windows tiếp tục chạy khi đóng tab, cho tới khi kết thúc phiên hoặc chủ phiên dừng.');
  for (const id of Object.keys(names)) {
    const count = sessions.filter(s => s.provider === id && s.status === 'running').length;
    const badge = document.querySelector(`#count-${id}`);
    badge.textContent = count;
    badge.hidden = count === 0;
  }
}
function renderSessions() {
  const sessions = terminalSessions().filter(terminalProviderMatches);
  if (selected && !sessions.some(session => session.id === selected)) {
    if (localStorage.getItem(terminalStorageKey()) === selected) localStorage.removeItem(terminalStorageKey());
    selected = null;
  }
  document.querySelector('#total-count').textContent = sessions.length;
  const list = sessions.filter(terminalListMatches);
  document.querySelectorAll('[data-filter]').forEach(button => button.classList.toggle('selected', button.dataset.filter === filter));
  const sessionList = document.querySelector('#sessions'), pins = terminalPins();
  sessionList.innerHTML = list.length ? renderTerminalFolders(sessionList, list, s => `<div class="terminal-run-row" data-session-state="${esc(terminalState(s))}"><button type="button" class="session-card workspace-session-card ${selected === s.id ? 'selected' : ''}" data-session="${esc(s.id)}" data-session-state="${esc(terminalState(s))}"><div class="session-card-top">${badge(s.provider)}<span class="session-name">${esc(s.name)}</span>${pins.marker('session', s.id)}<span class="workspace-session-dot" aria-hidden="true"></span></div><div class="workspace-session-meta"><span class="terminal-account-label" title="${esc(terminalAgentLabel(s))}">${esc(terminalAgentLabel(s))}</span><span class="workspace-session-stamp"><span class="session-state-label">${terminalStateLabel(s)}</span><span aria-hidden="true">·</span>${renderTeamTime(s.createdAt, esc, { session: true })}</span></div></button>${rowActionsTrigger('terminal:' + s.id, s.name, `data-terminal-row-actions="${esc(s.id)}"`, esc)}</div>`, Boolean(query)) : ui`<div class="empty-list"><span class="workspace-empty-mark">${icon('terminal', 28)}</span><strong>${sessions.length ? ui('Không có phiên phù hợp') : ui('Workspace sẵn sàng')}</strong><p>${sessions.length ? ui('Thử đổi bộ lọc hoặc từ khóa.') : ui('Tạo terminal đầu tiên để bắt đầu.')}</p><button id="empty-create" class="secondary workspace-empty-action">${icon('plus', 15)}Tạo terminal</button></div>`;
  bindTerminalFolders(sessionList);
  document.querySelectorAll('[data-session]').forEach(button => button.onclick = () => selectSession(button.dataset.session));
  sessionList.querySelectorAll('[data-terminal-row-actions]').forEach(button => {
    button.onclick = () => openTerminalRowActions(button, button.dataset.terminalRowActions);
  });
  document.querySelector('#empty-create')?.addEventListener('click', createDialog);
  const selectedSession = sessions.find(s => s.id === selected);
  for (const id of ['terminal-input', 'terminal-footer']) document.querySelector('#' + id).hidden = !selectedSession;
  if (selectedSession) { renderTerminalHeader(selectedSession); }
  else {
    sessionTools.bind(null, null);
    if (mountedId) disposeTerminal();
    document.querySelector('#terminal-heading').innerHTML = ui`<div class="terminal-heading workspace-empty-header"><span class="terminal-label">${icon('terminal', 17)} TERMINAL</span><span class="workspace-empty-status">Chưa chọn phiên ${icon('info',15)}</span></div>`;
    document.querySelector('#terminal-placeholder').hidden = false;
    document.querySelector('#terminal-placeholder').innerHTML = ui`<div class="terminal-empty"><div class="empty-terminal-icon">${icon('terminal', 38)}</div><span class="eyebrow">READY WHEN YOU ARE</span><h2>Một không gian cho mọi agent.</h2><p>Tạo terminal Codex, Claude hoặc Antigravity.<br>Mọi phiên đều ở đây khi bạn quay lại.</p><button id="terminal-create" class="primary">${icon('plus', 17)}Tạo terminal đầu tiên</button><div class="empty-command"><span>$</span> your next great idea starts here<span class="cursor"></span></div></div>`;
    document.querySelector('#terminal-create').onclick = createDialog;
    document.querySelector('#terminal-footer-tools').innerHTML = '';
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
const copyTerminalSelection = text => copyText(text || terminal?.getSelection());
function updateSocketState(status) {
  const state = document.querySelector('#socket-state');
  if (!state) return;
  state.dataset.state = status;
  state.textContent = ui(({ connected: 'Đã kết nối', hibernated: 'Tạm dừng phiên', stopped: 'Đã dừng', connecting: 'Đang kết nối…', disconnected: 'Mất kết nối' })[status]);
}
function openTerminalRowActions(anchor, id, beforeAction = () => {}, { shellDetails = false } = {}) {
  const getSession = () => terminalSessions().find(row => row.id === id);
  const session = getSession();
  if (!session) return;
  const action = (id, label, run, tone) => ({ id, label, tone, run: () => {
    const current = getSession();
    if (!current) return;
    beforeAction();
    return run(current);
  } });
  const endpoint = `/sessions/${encodeURIComponent(id)}`;
  const editable = session.kind === 'agent' && session.provider !== 'shell';
  const shell = session.provider === 'shell';
  openRowActions(anchor, [
    terminalPins().action('session', id, redrawTerminalPins),
    (editable || shell || shellDetails) && action('info', 'Thông tin', row => {
      if (!editable) {
        return openDialog(ui('Thông tin phiên'), ui`<section class="session-config-section"><dl class="session-config-summary"><dt>Tên phiên</dt><dd>${esc(row.name || row.id)}</dd><dt>Folder project</dt><dd>${esc(row.cwd || '')}</dd><dt>Trạng thái</dt><dd>${terminalStateLabel(row)}</dd></dl></section>`, ui('Đóng'), () => {});
      }
      const accountName = terminalAgentLabel(row), providerName = terminalProviderLabel(row);
      return editTerminalSession(row, { api, esc, openDialog, toast, refresh, agentLabel: accountName === providerName ? providerName : accountName + ' · ' + providerName });
    }),
    session.status === 'hibernated' && action('resume', 'Tiếp tục', row => resumeSessionWithPassword({ api, endpoint: endpoint + '/resume', openDialog, esc, sessionName: row.name, afterResume: async () => {
      terminalInput?.resetStream(id); await refresh();
      if (selected === id && (!socket || mountedId !== id)) selectSession(id, true);
    } })),
    session.kind === 'agent' && session.status === 'running' && session.backend !== 'windows-conpty' &&
      action('pause', 'Tạm dừng', async () => { await api(endpoint + '/hibernate', { method: 'POST' }); await refresh(); }, 'pause-action'),
    session.kind === 'agent' && session.backend !== 'windows-conpty' && session.statusKnown !== false &&
      action('archive', 'Lưu trữ', () => terminalArchives.confirm(endpoint + '/archive', async () => {
        if (selected === id) { disposeTerminal(); selected = null; localStorage.removeItem(terminalStorageKey()); }
        await refresh(); toast(ui('Đã lưu trữ phiên.'));
      }), 'archive-action'),
    action('delete', 'Xóa', stopDialog, 'danger-text'),
  ], toast);
}
function renderTerminalHeader(session) {
  const heading = document.querySelector('#terminal-heading');
  const name = session.name || session.id;
  heading.innerHTML = ui`<div class="terminal-heading">
    <div class="terminal-title">
      <div class="terminal-title-name">${badge(session.provider)}<strong class="session-title-static" title="${esc(name)}">${esc(name)}</strong>${mobileSessionTitle('terminal-title:' + session.id, name, esc)}</div>
      <span id="terminal-usage"></span>
    </div>
    <span id="socket-state" class="socket-state composer-queue-status" role="status"></span>
    <aside id="terminal-session-tools" class="session-tools"></aside>
  </div>`;
  heading.querySelector('[data-mobile-title-actions]').onclick = event => {
    if (window.matchMedia('(max-width:720px)').matches)
      openTerminalRowActions(event.currentTarget, session.id, undefined, { shellDetails: true });
  };
  sessionTools.bind(heading.querySelector('#terminal-session-tools'), { ...session, canMediaReply: session.kind === 'agent' && session.provider !== 'shell' && session.status !== 'hibernated' });
  updateSocketState(session.status === 'hibernated' ? 'hibernated' : socket?.readyState === WebSocket.OPEN ? 'connected' : session.status === 'stopped' ? 'stopped' : 'connecting');
  heading.insertAdjacentHTML('beforeend', renderTerminalPauseNotice(session.status));
  terminalUsage.mount(document.querySelector('#terminal-usage'), session);
  if (['login', 'logout', 'check'].includes(session.kind)) document.querySelector('#terminal-heading').insertAdjacentHTML('beforeend', ui`<div class="auth-terminal-notice">Làm theo hướng dẫn CLI: mở URL đăng nhập trên thiết bị của bạn và nhập mã khi được yêu cầu. Kiểm tra lại trạng thái trong Tài khoản agents.</div>`);
  if (session.kind === 'install') document.querySelector('#terminal-heading').insertAdjacentHTML('beforeend', ui('<div class="auth-terminal-notice">Đang chạy lệnh cài CLI trong folder hồ sơ. Xem kết quả bên dưới; Kết thúc phiên để hủy cài đặt.</div>'));
  if (session.kind === 'team') document.querySelector('#terminal-heading').insertAdjacentHTML('beforeend', ui('<div class="auth-terminal-notice">Phiên team tự điều phối. Xem hội thoại và kết quả trong tab Agent Teams.</div>'));
  const footerTools = document.querySelector('#terminal-footer-tools');
  footerTools.innerHTML = ui('<button id="interrupt" type="button">Ctrl + C</button><button id="terminal-select-all" type="button">Chọn tất cả</button><button id="terminal-copy" type="button" disabled>Sao chép</button><span class="terminal-touch-hint">Giữ và kéo để chọn chữ, rồi bấm Sao chép.</span>');
  terminalInput?.mountTools(footerTools);
  document.querySelector('#interrupt').onclick = () => sendTerminalInput('\x03');
  const copy = document.querySelector('#terminal-copy');
  copy.disabled = !terminalClipboard?.hasSelection();
  copy.onpointerdown = event => event.preventDefault();
  copy.onclick = () => terminalClipboard?.copy();
  document.querySelector('#terminal-select-all').onclick = () => terminalClipboard?.selectAll();
}
function updateTerminalInput() {
  const session = overview?.sessions.find(row => row.id === selected);
  terminalInput?.update(session?.id || null, socket?.readyState === WebSocket.OPEN && mountedId === selected, Boolean(session?.attachable), session?.provider !== 'shell' && ['agent', 'team'].includes(session?.kind), `/${session?.kind === 'team' ? 'team-runs' : 'sessions'}/${encodeURIComponent(session?.id)}/prompts`, session?.status === 'hibernated');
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
function terminalFontSize() {
  return window.matchMedia('(max-width:720px)').matches ? 12 : 14;
}
function fitTerminal() {
  if (!fit || !terminal || view !== 'terminals') return;
  try {
    terminal.options.fontSize = terminalFontSize();
    const dimensions = fit.proposeDimensions();
    const screen = terminal.element.querySelector('.xterm-screen');
    const screenWidth = screen.offsetWidth;
    const availableWidth = parseFloat(getComputedStyle(terminal.element.parentElement).width);
    if (dimensions && screenWidth > 0 && availableWidth > 0) {
      // FitAddon still reserves scrollbar space even after the scrollbar is hidden.
      const cols = Math.max(2, Math.floor(availableWidth * terminal.cols / screenWidth));
      terminal.resize(cols, dimensions.rows);
    }
    if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ type: 'resize', cols: terminal.cols, rows: terminal.rows }));
  } catch {}
}
function selectSession(id, force = false, archiveHistory = null) {
  const session = terminalSessions().find(session => session.id === id);
  if (!session) return;
  const switchProvider = !terminalProviderMatches(session);
  // Links from accounts, archives or notifications follow the target provider.
  if (switchProvider) filter = session.provider;
  selected = id;
  if (view === "terminals" && !archiveHistory && session.backend !== "windows-conpty") {
    rememberMediaWorkspace({ id, kind: "terminal", serverId: selectedServer });
  }
  if (switchProvider) renderMobileNavigation();
  document.querySelector('.terminal-layout').classList.remove('sessions-open');
  document.querySelector('#toggle-terminal-sessions').setAttribute('aria-expanded', 'false');
  localStorage.setItem(terminalStorageKey(), id);
  if (filter === 'all') localStorage.setItem(terminalStorageKey(session.provider), id);
  renderSessions();
  if (mountedId === id && !force) return;
  disposeTerminal();
  mountedId = id;
  document.querySelector('#terminal-placeholder').hidden = true;
  const light = document.documentElement.dataset.theme === 'light';
  let output = createTerminalOutput(light);
  const smoothScrollDuration = !window.matchMedia('(any-pointer:coarse), (prefers-reduced-motion:reduce)').matches ? 100 : 0;
  terminal = new Terminal({ cursorBlink: terminalInput.direct, fontSize: terminalFontSize(), fontFamily: '"JetBrains Mono", "SFMono-Regular", Menlo, Consolas, monospace', fontWeight: 400, fontWeightBold: 700, scrollback: 10_000, smoothScrollDuration, minimumContrastRatio: light ? 7 : 4.5, theme: terminalTheme(), linkHandler: {
    allowNonHttpProtocols: true,
    activate(event, source) {
      event.preventDefault();
      const media = sessionMediaSource(source, { origin: location.origin, cwd: session.cwd });
      if (media) sessionTools.showMedia({ ...session, canMediaReply: session.kind === 'agent' && session.provider !== 'shell' }, media.startsWith('harbor-') ? media : media.split('/').map(encodeURIComponent).join('/'));
      else if (/\.(png|jpe?g|webp|gif)(?:[?#].*)?$/i.test(source)) openSessionImage(api, id, source).catch(error => toast(error.message));
      else if (isDocumentLink(source)) sessionTools.showDocument(session, source);
      else if (/^https?:\/\//i.test(source)) window.open(source, '_blank', 'noopener,noreferrer');
    },
  } });
  fit = new FitAddon();
  terminal.loadAddon(fit);
  terminal.open(document.querySelector('#terminal'));
  terminal.onSelectionChange(() => {
    const copy = document.querySelector('#terminal-copy');
    if (copy) copy.disabled = !terminalClipboard?.hasSelection();
  });
  terminalDocuments = bindTerminalDocuments(terminal, source => sessionMediaSource(source) ? sessionTools.showMedia({ ...session, canMediaReply: session.kind === 'agent' && session.provider !== 'shell' }, source) : sessionTools.showDocument(session, source),
    session.provider === 'codex' ? label => api(`/session-tools/${session.id}/document-link?label=${encodeURIComponent(label)}`).then(result => result.source) : null);
  terminalTouch = bindTerminalTouch(terminal, { openDocumentAt: event => terminalDocuments?.openAt(event) });
  terminalClipboard = bindTerminalClipboard(terminal, {
    copy: copyTerminalSelection,
    copied: () => toast(ui('Đã sao chép vào clipboard của thiết bị này.')),
    selectionChanged: selected => { const copy = document.querySelector('#terminal-copy'); if (copy) copy.disabled = !selected; },
    selectAll: () => terminalTouch.selectAll(),
    active: () => view === 'terminals' && !disposeArchiveWorkspace && mountedId === selected && !document.querySelector('dialog[open]'),
  });
  // Keep terminal protocol replies enabled while directing keyboard input to the composer.
  terminal.textarea.readOnly = !terminalInput.direct;
  terminal.attachCustomKeyEventHandler(event => {
    const selection = document.getSelection();
    if (selection && !selection.isCollapsed && (event.ctrlKey || event.metaKey) && !event.altKey && !event.isComposing && event.key?.toLowerCase() === 'c') return false;
    if (handleTerminalCopy(event, terminal, text => terminalClipboard.copy(text))) return false;
    if (terminalInput.direct) return true;
    terminalInput.handleKeyEvent(event);
    return false;
  });
  const target = terminal;
  function attach() {
    if (terminal !== target) return;
    if (!session.attachable) {
      if (session.status === 'hibernated') {
        const target = terminal;
        if (!archiveHistory) api(`/sessions/${id}/history`).then(result => { if (terminal === target) { target.write(result.output.replace(/\r?\n/g, '\r\n')); fitTerminal(); } }).catch(error => toast(error.message));
      } else terminal.writeln(session.backend === 'windows-conpty' && session.statusKnown === false
        ? ui('\r\nChưa kết nối được bộ giữ phiên Windows. Hãy thử làm mới.')
        : ui('\r\nPhiên này đã dừng và không còn terminal để mở lại.'));
      updateTerminalInput();
      return;
    }
    socket = createLiveSocket(`${location.protocol === 'https:' ? 'wss:' : 'ws:'}//${location.host}/terminal/${id}${selectedServer === 'local' ? '' : '?serverId=' + encodeURIComponent(selectedServer)}`, {
      onOpen() { output = createTerminalOutput(light); fitTerminal(); updateTerminalInput(); refresh().catch(() => {}); },
      onStatus(status) { updateTerminalInput(); updateSocketState(status === 'live' ? 'connected' : 'connecting'); },
      onMessage(_event, message) {
        if (!message) return;
        if (message.type === 'lifecycle') { socket?.dispose(); socket = null; updateTerminalInput(); refresh().catch(() => {}); return; }
        if (message.type === 'reset' && session.backend === 'windows-conpty') { terminal?.reset(); output = createTerminalOutput(light); }
        if (message.type === 'output') terminal?.write(output(message.data));
        if (message.type === 'exit') { terminal?.writeln(ui('\r\n[Kết nối terminal đã kết thúc]')); refresh().catch(() => {}); }
      },
      onClose(event) {
        updateTerminalInput();
        updateSocketState('disconnected');
        if (event.code === 4001) { void checkAuthSession(); return; }
        refresh().catch(() => {});
      },
    });
    terminal.onData(data => {
      if (socket?.readyState !== WebSocket.OPEN) return;
      socket.send(JSON.stringify({ type: 'input', data }));
      if (terminalInput.direct) terminalInput.receiveDirectInput(data);
    });
    observer = new ResizeObserver(() => fitTerminal());
    observer.observe(document.querySelector('#terminal'));
    setTimeout(fitTerminal, 50);
  }
  if (archiveHistory) {
    // Parse the saved display before opening the socket so terminal replies
    // generated by the replay cannot be sent as input to the new shell.
    fitTerminal();
    return new Promise((resolve, reject) => {
      // The new pane redraws the visible screen; put saved text in scrollback first.
      const blanks = session.attachable ? target.rows : 1;
      target.write(output(archiveHistory.replace(/\r?\n/g, '\r\n') + '\x1b[0m' + '\r\n'.repeat(blanks)), () => {
        try { attach(); resolve(); } catch (error) { reject(error); }
      });
    });
  }
  attach();
}
function renderExternal() {
  document.querySelector('#external').innerHTML = ui`<div class="external-heading"><h3>${icon('server', 17)}Tiến trình ngoài workspace <span class="count-chip">${overview.external.length}</span></h3><span>Chỉ xem thông tin</span></div>${overview.external.length ? `<div class="external-list">${overview.external.map(row => ui`<div class="external-row">${badge(row.provider)}<strong>${names[row.provider]}</strong><code>PID ${row.pid}</code><span>TTY ${esc(row.tty)}</span><span class="subtle">Không thể gắn trực tiếp</span></div>`).join('')}</div>` : ui('<p class="external-empty">Chưa phát hiện tiến trình agent nào bên ngoài workspace.</p>')}<p class="external-note">Phiên mở trực tiếp trong SSH hoặc ứng dụng khác chưa được quản lý ở đây. Tạo phiên mới trong workspace để mở lại qua web.</p>`;
}

function accountGroups() { return groupAccounts(agentAccounts); }
function usageCard(data, extra = '') {
  const p = overview.providers.find(p => p.id === data.provider);
  const manual = data.manual;
  return ui`<article class="usage-card"><div class="usage-card-heading">${badge(data.provider)}<h2>${p.name}</h2><span class="installed">${p.installed ? ui('Đã cài') : ui('Chưa cài')}</span></div><p class="usage-account-name">${esc(data.accountName)}</p><h4>QUOTA GÓI ĐĂNG KÝ</h4>${data.windows.length ? data.windows.map(w => ui`<div class="quota-line"><span>${w.group ? `${esc(w.group)} · ` : ''}${esc(quotaLabel(w.label))}${w.expired ? ui(' · Đã qua kỳ reset') : ''}</span><strong>${w.remainingPercent}% <small>còn lại</small></strong></div><div class="progress ${w.expired ? 'stale' : ''}"><span style="width:${w.remainingPercent}%"></span></div><p class="metric-note">Reset ${date(w.resetAt)}</p>`).join('') : ui('<div class="unknown-metric">—<span>Chưa có dữ liệu tự động</span></div>')}<p class="source-label">${data.source ? `${esc(usageSource(data.source))} · ${date(data.observedAt)}` : data.provider === 'codex' ? ui('Bấm Làm mới quota để đọc trực tiếp từ Codex; không cần log phiên.') : ui`Xem trong agent bằng ${esc(p.usageCommand)}`}</p>${data.quotaError ? `<p class="error" role="status">${esc(data.quotaError)}${data.source ? ui(' Đang hiển thị số liệu ghi nhận trước đó.') : ''}</p>` : ''}${manual?.remainingPercent != null ? ui`<div class="manual-quota"><span>Quota nhập tay</span><strong>${manual.remainingPercent}% còn lại</strong><small>Reset ${date(manual.resetAt)} · Cập nhật ${date(manual.observedAt)}</small></div>` : ''}<div class="token-summary">${data.accountTokens?.lifetimeTokens != null ? ui`<span>Tokens tài khoản · Codex API</span><strong>${number(data.accountTokens.lifetimeTokens)}</strong><small>${date(data.observedAt)}</small>` : data.tokens ? data.provider === 'codex' ? ui`<span>Tokens · phiên ghi nhận mới nhất</span><strong>${number(data.tokens.total_tokens)}</strong><small>${date(data.tokens.observedAt)}</small>` : ui`<span>Tokens · cache Claude</span><strong>${number(Object.values(data.tokens.models || {}).reduce((n, m) => n + (m.inputTokens || 0) + (m.outputTokens || 0) + (m.cacheReadInputTokens || 0) + (m.cacheCreationInputTokens || 0), 0))}</strong><small>${esc(data.tokens.observedAt)} · có thể cũ</small>` : ui('<span>Token thống kê</span><strong>—</strong><small>Chưa có nguồn dữ liệu</small>')}</div><div class="usage-card-actions">${['codex', 'gemini'].includes(data.provider) ? ui`<button type="button" class="secondary full" data-view-profile-usage="${data.accountId}">Làm mới quota</button>` : ''}<button type="button" class="secondary full" data-manage-accounts>Quản lý đăng nhập / tài khoản</button>${extra}</div></article>`;
}
function renderUsage() {
  const groups = accountGroups().filter(group => group.active);
  document.querySelector('#usage-view').innerHTML = ui`<div class="notice usage-notice">${icon('chart', 20)}<div><strong>Usage theo agent gốc</strong><p>Bấm Làm mới quota để đọc trực tiếp từ Codex hoặc Antigravity. Nhiều clone có thể dùng chung quota của tài khoản đăng nhập; không cộng dồn phần trăm quota.</p></div></div><div class="usage-grid">${groups.map(group => {
    const data = usage.find(row => row.accountId === group.root.id) || { provider: group.root.provider, accountId: group.root.id, accountName: group.root.name, windows: [], tokens: null, manual: null };
    return usageCard(data, ui`<button type="button" class="secondary full" data-account-check="${group.root.id}">Kiểm tra agent gốc</button>${cloneSection(group)}`);
  }).join('')}</div><p class="usage-footnote">Quota Codex đọc trực tiếp khi bạn mở usage hoặc làm mới; log phiên là nguồn dự phòng. Từng số liệu có nguồn và thời điểm ghi nhận riêng.</p>`;
  bindUsageActions(); bindAccountActions();
}
function bindUsageActions() {
  document.querySelectorAll('[data-manage-accounts]').forEach(button => { button.onclick = () => { document.querySelector('#modal')?.close(); changeView('accounts'); }; });
}
function renderHost() {
  document.querySelector('#host-view').innerHTML = ui`<div class="host-card"><div class="host-visual">${icon('server', 64)}<span class="connection-tag"><span class="online-dot"></span>Đã kết nối</span></div><div><span class="eyebrow">LOCAL EXECUTION · REMOTE ACCESS</span><h2>${esc(overview.hostname)}</h2><p>Agent chạy trên máy chủ đang chọn bằng CLI hoặc API trực tiếp, với tài khoản và thư mục của máy đó.</p><dl><dt>Hệ điều hành</dt><dd>${esc(overview.platform)}</dd><dt>Thư mục mặc định</dt><dd><code>${esc(overview.defaultCwd)}</code></dd><dt>Giữ phiên</dt><dd>${overview.windowsSessions ? 'ConPTY · Windows' : ui('tmux · không phụ thuộc trình duyệt hay SSH')}</dd><dt>Truy cập dự kiến</dt><dd>${esc(overview.accessUrl)} · ${overview.vpnOnly ? 'Cloudflare One Client / WARP' : ui('Truy cập cục bộ')}</dd><dt>Đăng nhập web</dt><dd>${esc(auth.username)} · Phiên đăng nhập 12 giờ</dd></dl></div></div>${renderServerMonitoring(overview.monitoring, esc)}<div class="host-notes"><article>${icon('shield', 24)}<h3>Phiên tiếp tục chạy</h3><p>${overview.windowsSessions ? ui('Shell Windows chạy độc lập với tab và tiến trình web. Chế độ thử nghiệm chưa hỗ trợ agent, team hoặc SSH từ xa.') : ui('Đóng tab, ngắt SSH hoặc khởi động lại web server sẽ không dừng agent trong tmux.')}</p></article><article>${icon('server', 24)}<h3>Máy chủ cần hoạt động</h3><p>Máy ngủ sẽ tạm ngừng truy cập và tác vụ. Tắt hoặc khởi động lại máy chủ sẽ mất tiến trình đang chạy.</p></article><article>${icon('terminal', 24)}<h3>CLI giữ quyền mặc định</h3><p>Web không bật chế độ bỏ qua phê duyệt của Codex, Claude hay Antigravity. Agent vẫn có thể hỏi bạn xác nhận trong terminal.</p></article></div>`;
}
const accountStates = () => ({ 'logged-in': ui('Đã lưu đăng nhập'), 'logged-out': ui('Chưa đăng nhập'), unknown: ui('Chưa xác định'), unchecked: ui('Chưa kiểm tra') });
function accountLogoutButton(account) {
  const busy = accountFamilyBusy(account, agentAccounts, overview.sessions, accountBusy);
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
  const queue = agentAccounts.filter(account => visible.has(account.id) && canReadAccountQuota(account, overview.sessions, accountBusy) && (accountQuotaChecked.get(account.id)?.identity !== accountQuotaIdentity(account) || Date.now() - accountQuotaChecked.get(account.id).at >= 60_000));
  if (!queue.length) return;
  const state = { epoch: serverEpoch }; accountQuotaRefresh = state;
  const read = async () => {
    while (queue.length && state.epoch === serverEpoch && view === 'accounts' && !switchingServer) {
      const account = queue.shift(), identity = accountQuotaIdentity(account);
      accountQuotaChecked.set(account.id, { at: Date.now(), identity });
      try {
        const data = await api(`/accounts/${encodeURIComponent(account.id)}/usage`);
        if (state.epoch !== serverEpoch) return;
        const current = agentAccounts.find(row => row.id === account.id);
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
function accountStatusLabel(account) {
  return account.needsApiSetup ? ui('Thiếu token API') : account.authMode === 'api-key' && account.apiKeyConfigured ? account.keyVerified ? ui('API Key đã xác minh') : ui('Đã lưu API Key · chưa xác minh') : accountStates()[account.status] || accountStates().unknown;
}
function accountBody(account) {
  const running = overview.sessions.filter(session => session.accountId === account.id && session.kind !== 'team' && session.status === 'running');
  const busy = accountBusy.has(account.id) || account.busy;
  return ui`<div class="account-info"><p class="directory-help account-meta-row" title="${esc(account.path)}">${icon('folder', 16)}<span>${esc(account.path)}</span></p>${account.authMode === 'api-key' ? `<p class="account-identity account-meta-row">${icon('account', 16)}<span>${account.connectionMode === 'api' ? ui('API trực tiếp · ') + esc(account.model) : ui('CLI dùng API Key')}</span></p>` : ''}${account.email || account.loginMethod ? `<p class="account-identity account-meta-row">${icon('account', 16)}<span>${esc(account.email || '')}${account.loginMethod ? ` · ${esc(account.loginMethod)}` : ''}</span></p>` : ''}${account.modelSelection ? ui`<p class="account-identity account-meta-row account-model-meta">${icon('model', 16)}<span class="account-model-label">Model</span><span class="account-model-value" title="${esc(account.modelSelection.model)}">${esc(account.modelSelection.model)}</span></p><p class="account-identity account-meta-row account-model-meta">${icon('effort', 16)}<span class="account-model-label">Effort</span><span class="account-model-value" title="${esc(account.modelSelection.effort || ui('Mặc định'))}">${esc(account.modelSelection.effort || ui('Mặc định'))}</span></p>` : ''}<p class="metric-note account-meta-row">${icon('activity', 16)}<span>${account.checkedAt ? ui`Kiểm tra ${date(account.checkedAt)}` : ui('Bấm kiểm tra để đọc trạng thái từ CLI.')}</span></p>${running.length ? ui`<p class="account-running">${running.length} phiên đang hoạt động.</p><button type="button" class="text-button" data-account-session="${running[0].id}">Mở phiên đang hoạt động</button>` : ''}${!account.installed ? ui('<p class="metric-note">CLI chưa được cài trên máy chủ.</p>') : ''}</div>${accountQuota(account)}<div class="account-controls"><button type="button" class="secondary" data-account-check="${account.id}" ${accountBusy.has(account.id) || !account.installed ? 'disabled' : ''}>${icon('play', 14)}Kiểm tra</button>${['codex', 'claude', 'gemini'].includes(account.provider) ? ui`<button type="button" class="secondary" data-account-models="${account.id}" ${accountBusy.has(account.id) || account.authenticationBusy || !account.installed ? 'disabled' : ''}>${icon('model', 14)}Model và effort</button>` : ''}${!account.system && !account.archivedAt && account.authMode === 'cli' && ['claude', 'codex'].includes(account.provider) ? ui`<button type="button" class="secondary" data-account-json="${account.id}" ${busy ? 'disabled' : ''}>${icon('terminal', 14)}Nhập cấu hình</button>` : ''}${!account.system ? ui`<button type="button" class="secondary" data-account-resources="${account.id}" ${busy ? 'disabled' : ''}>${icon('folder', 14)}Rules/skills chung và thư mục</button>` : ''}${account.authMode === 'api-key' ? ui`<button type="button" class="secondary" data-account-connection="${account.id}" ${busy ? 'disabled' : ''}>${icon('settings', 14)}Cấu hình key</button>` : ''}${!account.system && account.authMode === 'cli' && (account.needsApiSetup || !account.installed) ? ui`<button type="button" class="primary" data-account-install="${account.id}" ${busy ? 'disabled' : ''}>${icon('terminal', 14)}${account.installed ? ui('Cài lại CLI') : ui('Cài CLI')}</button>` : ''}${!account.needsApiSetup && account.status !== 'logged-in' && account.authMode !== 'api-key' ? ui`<button type="button" class="primary" data-account-login="${account.id}" ${busy || !account.installed ? 'disabled' : ''}>${icon('account', 14)}Đăng nhập</button>` : ''}${account.status !== 'logged-in' && !account.needsApiSetup && !account.system && account.authMode !== 'api-key' ? ui`<button type="button" class="secondary" data-account-command="${account.id}">${icon('terminal', 14)}Lệnh login terminal</button>` : ''}</div>`;
}
function accountMobileDetails(account) {
  return ui`<details class="account-mobile-details" data-account-detail="${esc(account.id)}" ${expandedAccountDetails.has(account.id) ? 'open' : ''}><summary>Thông tin agent</summary><div class="account-mobile-detail-content"><strong>${esc(account.name)}</strong><span>${esc(accountStatusLabel(account))}</span>${account.email || account.loginMethod ? `<span>${esc(account.email || '')}${account.loginMethod ? ' · ' + esc(account.loginMethod) : ''}</span>` : ''}${account.modelSelection ? ui`<span class="account-mobile-metric account-model-meta">${icon('model',13)}<span class="account-model-label">Model</span><span class="account-model-value" title="${esc(account.modelSelection.model)}">${esc(account.modelSelection.model)}</span></span><span class="account-mobile-metric account-model-meta">${icon('effort',13)}<span class="account-model-label">Effort</span><span class="account-model-value" title="${esc(account.modelSelection.effort || ui('Mặc định'))}">${esc(account.modelSelection.effort || ui('Mặc định'))}</span></span>` : ''}<span class="account-mobile-full-path">${icon('folder', 13)}<span>${esc(account.path)}</span></span></div></details>`;
}
function cloneSection(group) {
  if (!group.clones.length) return '<p class="directory-help clone-count">0 agent clone</p>';
  return `<details class="account-clones" data-account-clones="${group.root.id}" ${expandedAccountGroups.has(group.root.id) ? 'open' : ''}><summary>${group.clones.length} agents clone · ${esc([...new Set(group.clones.map(account => account.cloneTeam?.name || ui('Bản sao độc lập')))].join(' · '))}</summary>${group.clones.map(account => `<section class="account-clone"><p class="clone-team">${esc(account.cloneTeam?.name || ui('Bản sao độc lập'))}</p><p class="directory-help">${esc(account.path)}</p></section>`).join('')}</details>`;
}
function renderAccounts() {
  const active = groupAccounts(agentAccounts);
  const searching = Boolean(accountQuery.trim()) || accountProvider !== 'all' || accountFolderType !== 'all';
  const displayed = active.filter(group => (accountProvider === 'all' || group.root.provider === accountProvider) && (accountFolderType === 'all' || (group.root.system ? 'shared' : 'private') === accountFolderType)).flatMap(group => {
    if (matchesAgentName(group.root.name, accountQuery)) return [group];
    const clones = group.clones.filter(account => matchesAgentName(account.name, accountQuery));
    return clones.length ? [{ ...group, clones }] : [];
  });
  const panel = document.querySelector('#accounts-view');
  if (!panel.querySelector('#account-search')) panel.innerHTML = ui`<div class="notice usage-notice">${icon('shield', 20)}<div><strong>Quản lý theo agent gốc</strong><p>Các tài khoản đang kết nối được nhóm theo agent gốc.</p></div></div><div class="account-toolbar"><div class="account-filters"><label class="account-search-field" for="account-search">Agent<span class="search agent-account-search">${icon('search', 17)}<input id="account-search" type="search" aria-label="Tìm tên agent trong tài khoản" placeholder="Tìm tên agent…" value="${esc(accountQuery)}"></span></label><label>Nhóm agent<select id="account-provider"><option value="all">Tất cả nhóm</option><option value="codex">Codex</option><option value="claude">Claude</option><option value="gemini">Antigravity</option></select></label><label>Loại thư mục<select id="account-folder-type"><option value="all">Tất cả loại</option><option value="shared">Dùng chung</option><option value="private">Folder riêng</option></select></label></div></div><div class="account-grid"></div>`;
  const cards = displayed.map(group => `<article class="account-card" data-root-account="${esc(group.root.id)}"><div class="account-heading">${badge(group.root.provider)}<div class="account-heading-identity"><h2 title="${esc(group.root.name)}">${esc(group.root.name)}</h2><span>${names[group.root.provider]} · ${group.root.system ? ui('Dùng chung trên máy chủ') : group.root.sourceAccountId ? 'Agent clone' : ui('Agent gốc')}</span></div><span class="account-status account-status-chip ${group.root.status === 'logged-in' && !group.root.needsApiSetup ? 'signed-in' : ''}"><i class="account-status-dot" aria-hidden="true"></i>${esc(accountStatusLabel(group.root))}</span>${accountLogoutButton(group.root)}</div>${accountBody(group.root)}<footer class="account-card-footer">${accountMobileDetails(group.root)}${cloneSection(group)}</footer></article>`).join('');
  const addTile = ui`<button type="button" class="account-add-card" data-add-account><span class="account-add-icon">${icon('layers', 24)}</span><strong>Thêm tài khoản</strong><span class="account-add-subtitle">Thêm tài khoản agent</span><span class="account-add-cta">${icon('plus', 17)}Thêm tài khoản</span></button>`;
  panel.querySelector('.account-grid').innerHTML = (cards || `<p class="team-empty account-empty" role="status">${searching ? ui('Không tìm thấy agent phù hợp.') : ui('Chưa có agent gốc trong danh sách này.')}</p>`) + addTile;
  panel.querySelector('[data-add-account]')?.addEventListener('click', addAccountDialog);
  const providerFilter = panel.querySelector('#account-provider'), folderFilter = panel.querySelector('#account-folder-type');
  providerFilter.value = accountProvider; folderFilter.value = accountFolderType;
  enhanceProviderSelects(panel, badge);
  providerFilter.onchange = () => { accountProvider = providerFilter.value; renderAccounts(); };
  folderFilter.onchange = () => { accountFolderType = folderFilter.value; renderAccounts(); };
  const input = document.querySelector('#account-search');
  input.oninput = () => {
    accountQuery = input.value;
    if (accountQuery.trim()) for (const group of active) {
      if (!matchesAgentName(group.root.name, accountQuery) && group.clones.some(account => matchesAgentName(account.name, accountQuery))) expandedAccountGroups.add(group.root.id);
    }
    renderAccounts();
  };
  bindAccountActions(); refreshAccountQuotas();
}
function bindAccountActions() {
  document.querySelectorAll('[data-account-detail]').forEach(details => {
    details.addEventListener('toggle', () => {
      if (details.open) expandedAccountDetails.add(details.dataset.accountDetail); else expandedAccountDetails.delete(details.dataset.accountDetail);
    });
  });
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
  document.querySelectorAll('[data-account-check]').forEach(button => { button.onclick = () => checkAccount(button.dataset.accountCheck); });
  document.querySelectorAll('[data-account-models]').forEach(button => { button.onclick = async () => {
    button.disabled = true;
    try { await editAccountModel(button.dataset.accountModels); }
    catch (error) { toast(error.message); }
    finally { if (button.isConnected) button.disabled = false; }
  }; });
  document.querySelectorAll('[data-account-json]').forEach(button => { button.onclick = () => importAccountJson(button.dataset.accountJson); });
  document.querySelectorAll('[data-account-resources]').forEach(button => { button.onclick = () => editAccountResources(button.dataset.accountResources); });
  document.querySelectorAll('[data-account-connection]').forEach(button => { button.onclick = () => editAccountConnection(button.dataset.accountConnection); });
  document.querySelectorAll('[data-account-install]').forEach(button => { button.onclick = () => addAccountDialog(agentAccounts.find(account => account.id === button.dataset.accountInstall)); });
  document.querySelectorAll('[data-account-login]').forEach(button => { button.onclick = () => loginAccount(button.dataset.accountLogin); });
  document.querySelectorAll('[data-account-logout]').forEach(button => { button.onclick = () => logoutAccountDialog(button.dataset.accountLogout); });
  document.querySelectorAll('[data-account-session]').forEach(button => { button.onclick = () => { changeView('terminals'); selectSession(button.dataset.accountSession); }; });
  document.querySelectorAll('[data-account-command]').forEach(button => { button.onclick = () => showLoginCommand(button.dataset.accountCommand).catch(error => toast(error.message)); });
}
async function editAccountModel(id) {
  const account = agentAccounts.find(account => account.id === id);
  if (!account) return;
  const modelsPath = `/accounts/${encodeURIComponent(id)}/models`;
  const catalog = await api(modelsPath);
  let controls;
  openDialog(ui('Model và effort') + ' · ' + esc(account.name), ui`<p class="dialog-description">Chọn model và effort cho tài khoản. Áp dụng cho phiên mới hoặc khôi phục; phiên đang chạy giữ cấu hình hiện tại.</p>${account.provider === 'gemini' ? ui('<p class="directory-help">Antigravity dùng chung model/effort giữa Tài khoản và Team. Đổi ở một nơi sẽ đồng bộ sang nơi còn lại.</p>') : ''}${renderModelEffort(catalog, catalog, esc)}`, ui('Lưu model và effort'), async () => {
    await api(`/accounts/${encodeURIComponent(id)}/model-settings`, { method: 'PUT', body: JSON.stringify({ revision: catalog.revision, ...controls.value() }) });
    await refresh(); toast(ui('Đã lưu model/effort của tài khoản.'));
  });
  controls = bindModelEffort(document.querySelector('#dialog-form'), { selection: catalog, catalog, esc, api, modelsPath });
}
async function checkAccount(id) {
  if (accountBusy.has(id)) return;
  accountBusy.add(id); renderAccounts();
  try {
    const checked = await api(`/accounts/${id}/check`, { method: 'POST' });
    agentAccounts = agentAccounts.map(account => account.id === id ? { ...account, ...checked } : account);
    toast(checked.authMode === 'api-key' ? checked.keyVerified ? ui('Nhà cung cấp đã xác minh API Key.') : ui('Chưa xác minh được API Key. Kiểm tra key, quyền và kết nối.') : checked.status === 'logged-in' ? ui('CLI đã lưu đăng nhập cho tài khoản này.') : checked.status === 'logged-out' ? ui('Tài khoản chưa đăng nhập.') : ui('Chưa xác định được trạng thái. Kiểm tra trong CLI.'));
  } catch (error) { toast(error.message); }
  finally { accountBusy.delete(id); renderStats(); renderAccounts(); renderUsage(); }
}
async function openAccountSession(id, action) {
  const result = await api(`/accounts/${id}/${action}`, { method: 'POST', body: JSON.stringify({ confirmed: action === 'logout' }) });
  await refresh();
  if (result.session) {
    if (overview.sessions.some(session => session.id === result.session.id)) { changeView('terminals'); selectSession(result.session.id); }
    else if (action === 'login') { changeView('accounts'); toast(ui('CLI đã lưu đăng nhập cho tài khoản này.')); return; }
  }
  toast(result.removed ? ui('Đã đăng xuất và xóa tài khoản.') : result.instruction || ui('Đã chạy lệnh đăng xuất của CLI.'));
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
  if (accountFamilyBusy(account, agentAccounts, overview.sessions, accountBusy)) { toast(ui('Dừng các phiên của agent và clone trước khi đăng xuất.')); return; }
  openDialog(ui`Đăng xuất · ${esc(account.name)}`, `<p class="dialog-description">${account.system ? ui('Thao tác này thay đổi đăng nhập mặc định của CLI trên máy chủ; mục mặc định vẫn được giữ trong danh sách. ') : ui('Đăng xuất sẽ xóa vĩnh viễn tài khoản, các bản clone và folder hồ sơ khỏi mọi team. Lịch sử team được giữ. ')}${account.authMode === 'api-key' ? ui('API Key của hồ sơ này sẽ được xóa.') : ui('CLI sẽ xóa thông tin đăng nhập đã lưu của hồ sơ này.')}</p>`, account.system ? ui('Đăng xuất') : ui('Đăng xuất & gỡ hồ sơ'), () => openAccountSession(id, 'logout'));
}
const accountSharedFolders = {
  codex: ['sharedCodexPath', '.codex'],
  claude: ['sharedClaudePath', '.claude'],
  gemini: ['sharedGeminiPath', '.gemini'],
};
const antigravityInstaller = 'curl -fsSL https://antigravity.google/cli/install.sh | bash';
function accountResourceFields(provider, resources = {}) {
  const paths = accountResourcePaths(resources.skillsPaths);
  return ui`<div class="account-resource-groups"><section class="account-resource-group account-resource-group-skills" aria-labelledby="account-skill-label"><h4 id="account-skill-label" class="account-field-title">${icon('layers',16)}<span>Thư mục rules/skills chung</span></h4><input type="hidden" name="skillsPaths" id="account-skill-paths" value="${esc(JSON.stringify(paths))}"><div class="account-resource-entry"><div id="account-skill-list" class="account-resource-list" role="group" aria-labelledby="account-skill-label">${renderAccountResourceRows(paths, esc)}</div><div class="account-resource-actions"><input id="account-skill-source" type="hidden"><button type="button" class="secondary account-resource-picker-button" id="pick-account-skill" aria-label="Thêm thư mục" title="Thêm thư mục">${icon('folder-plus', 18)}</button></div></div><section id="account-skill-picker" class="folder-picker" hidden></section><p class="directory-help">Thêm thư mục có rules, skills hoặc cả hai (ví dụ AGENTS.md, CLAUDE.md, GEMINI.md, RULE.md, SKILL.md, rules/ hoặc skills/).</p></section><section class="account-resource-group account-resource-group-provider">${Object.entries(accountSharedFolders).map(([agent, [field, label]]) => ui`<fieldset class="account-profile-fields" data-shared-account-provider="${agent}" ${agent === provider ? '' : 'hidden disabled'}><label for="account-${field}"><span class="account-field-title">${icon('folder',16)}<span>Thư mục dùng chung ${label}</span></span></label><div class="directory-input"><span class="account-provider-path-control"><span class="compact-resource-field"><input id="account-${field}" name="${field}" value="${esc(resources[field] || '')}" maxlength="4096" spellcheck="false"><span class="account-provider-path-display" aria-hidden="true"></span></span><button type="button" class="secondary account-provider-clear" id="clear-account-${field}" aria-label="Bỏ chọn" title="Bỏ chọn">Bỏ</button></span><button type="button" class="secondary account-resource-picker-button" id="pick-account-${field}" aria-label="Chọn thư mục" title="Chọn thư mục">${icon('folder', 18)}</button></div><section id="account-${field}-picker" class="folder-picker" hidden></section></fieldset>`).join('')}<p class="directory-help">CLI dùng tài nguyên của thư mục tương ứng với agent đã chọn. Thông tin đăng nhập vẫn thuộc hồ sơ riêng.</p></section></div>`;
}
function bindAccountResourcePickers() {
  for (const [field] of Object.values(accountSharedFolders)) {
    const input = document.getElementById('account-' + field), clear = document.getElementById('clear-account-' + field);
    const updateClear = () => { clear.disabled = !input.value; };
    bindAccountResourcePathPreview(input, input.nextElementSibling);
    clear.onclick = () => { input.value = ''; input.dispatchEvent(new Event('input', { bubbles: true })); input.focus({ preventScroll: true }); };
    input.addEventListener('input', updateClear); updateClear();
    bindFolderPicker({ api, input, button: document.getElementById('pick-account-' + field), picker: document.getElementById('account-' + field + '-picker') });
  }
  const add = document.querySelector('#pick-account-skill');
  const resources = bindAccountResourceRows({ value: document.querySelector('#account-skill-paths'), list: document.querySelector('#account-skill-list'), add, esc });
  bindFolderPicker({ api, input: document.querySelector('#account-skill-source'), button: add, picker: document.querySelector('#account-skill-picker'), onSelect: path => resources.select(path) });
}
function accountResourceInput(fields, provider, previous) {
  const [field] = accountSharedFolders[provider];
  return {
    ...previous,
    skillsPaths: accountResourcePaths(fields.skillsPaths),
    [field]: (fields[field] || '').trim(),
  };
}
function editAccountResources(id) {
  const account = agentAccounts.find(row => row.id === id);
  if (!account) return;
  openDialog(ui('Rules/skills chung và thư mục') + ' · ' + esc(account.name), accountResourceFields(account.provider, account.resources), ui('Lưu tài nguyên'), async (fields, onProgress) => {
    await api(`/accounts/${encodeURIComponent(id)}/resources`, { method: 'PUT', onProgress, body: JSON.stringify(accountResourceInput(fields, account.provider, account.resources)) });
    await refresh(); toast(ui('Đã lưu tài nguyên cho hồ sơ riêng.'));
  }, { progress: true });
  bindAccountResourcePickers();
}
function addAccountDialog(existing = null) {
  if (!existing?.id) existing = null;
  openDialog(ui('Thêm tài khoản agent'), ui`<p class="dialog-description">Chọn hồ sơ cá nhân hoặc dùng chung với CLI trên máy chủ.</p><section class="session-config-section account-create-info"><h3>Thông tin agent</h3><fieldset id="personal-account-name" class="account-profile-fields"><label><span class="account-field-title">${icon('account',16)}<span>Tên tài khoản</span></span><input name="name" maxlength="80" placeholder="Ví dụ: Codex cá nhân / Công việc" required></label></fieldset>${renderAccountProviderPicker({ badge, names, esc, icon })}<label><span class="account-field-title">${icon('layers',16)}<span>Loại hồ sơ</span></span><select name="scope"><option value="personal">Cá nhân · folder riêng</option><option value="shared">Dùng chung · folder gốc trên máy chủ</option></select></label><fieldset id="personal-account-fields" class="account-profile-fields"><label for="account-path"><span class="account-field-title">${icon('folder',16)}<span>Folder hồ sơ cá nhân</span></span></label><div class="directory-input"><input id="account-path" name="path" readonly placeholder="Chọn hoặc tạo folder hồ sơ"><button type="button" class="secondary" id="browse-account-path" aria-expanded="false" aria-controls="account-path-picker">${icon('folder', 16)}Chọn folder</button></div><section id="account-path-picker" class="folder-picker" aria-label="Chọn folder hồ sơ tài khoản" hidden></section><p class="directory-help">Chọn folder đã có hoặc tạo folder mới. Nếu folder đã thuộc tài khoản cùng agent, tài khoản đó được dùng lại. File khác được giữ nguyên.</p></fieldset><div id="shared-account-fields" hidden><label><span class="account-field-title">${icon('server',16)}<span>Folder gốc trên máy chủ</span></span><input id="shared-account-path" readonly></label><p class="directory-help">Dùng mục Mặc định trên máy chủ của agent đã chọn. Đăng nhập hoặc đăng xuất tại đây áp dụng cho CLI đang dùng folder gốc này.</p></div></section><section class="session-config-section account-create-resources"><h3>Rules/skills chung và thư mục</h3><fieldset id="account-create-resource-fields" class="account-profile-fields">${accountResourceFields(existing?.provider || 'codex', existing?.resources)}</fieldset><p id="account-create-shared-resource-note" class="directory-help" hidden>Hồ sơ dùng chung sử dụng cấu hình tài nguyên gốc trên máy chủ.</p></section>`, ui('Tạo hồ sơ & lấy lệnh login'), async (fields, onProgress) => {
    if (fields.scope === 'shared') {
      const checked = await api(`/accounts/mac-${fields.provider}/check`, { method: 'POST' });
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
    const account = await api('/accounts', { method: 'POST', onProgress, body: JSON.stringify({ name: fields.name, provider: fields.provider, path: fields.path, connectionMode: 'cli', authMode: 'cli', ...(hasResources ? { resources } : {}), ...(fields.connectionChoice === 'install' ? { installProfile: true } : {}), ...(fields.connectionChoice === 'json' ? { ...(fields.profileJson ? { profileJson: fields.profileJson } : {}), ...(fields.configToml ? { configToml: fields.configToml } : {}), ...(fields.modelCatalogPath ? { modelCatalogPath: fields.modelCatalogPath } : {}) } : {}) }) });
    const installation = fields.connectionChoice === 'install' ? await api(`/accounts/${encodeURIComponent(account.id)}/install`, { method: 'POST', onProgress, body: JSON.stringify({ command: fields.installCommand }) }) : null;
    await refresh(); changeView('accounts');
    if (installation) return () => {
      if (!overview.sessions.some(session => session.id === installation.id)) { toast(ui('Cài CLI hoàn tất.')); return; }
      changeView('terminals'); selectSession(installation.id); toast(ui('Đã bắt đầu cài CLI. Theo dõi kết quả trong terminal.'));
    };
    if (fields.connectionChoice === 'json') return () => toast(ui('Đã lưu cấu hình vào hồ sơ riêng. Tạo terminal để sử dụng.'));
    return () => showLoginCommand(account.id);
  }, { progress: true });
  const form = document.querySelector('#dialog-form');
  const mode = document.createElement('div'); mode.className = 'agent-connection-fields';
  mode.innerHTML = ui`<label><span class="account-field-title">${icon('terminal',16)}<span>Cách kết nối</span></span><select name="connectionChoice"><option value="cli">CLI · đăng nhập tài khoản</option><option value="json">CLI · nhập file cấu hình</option><option value="install">CLI · cài bằng lệnh</option></select></label><div id="cli-install-fields" hidden><label>Lệnh cài CLI<textarea name="installCommand" rows="7" maxlength="32000" spellcheck="false" autocomplete="off" placeholder="Dán lệnh curl ... | ... bash vào đây"></textarea></label><p class="directory-help">Chạy lệnh trực tiếp trong folder hồ sơ trên máy chủ. Kết quả hiển thị trong terminal cài đặt.</p></div>`;
  mode.insertAdjacentHTML('beforeend', ui('<div id="profile-json-fields" hidden><label id="profile-toml-label" hidden>Nội dung .codex/config.toml<textarea name="configToml" rows="10" maxlength="49152" spellcheck="false" autocomplete="off" placeholder="Dán cấu hình TOML, model_provider và model_providers vào đây"></textarea></label><label id="profile-json-label">JSON cấu hình<textarea name="profileJson" rows="10" maxlength="49152" spellcheck="false" autocomplete="off" placeholder="Dán nội dung JSON vào đây"></textarea></label><p class="directory-help">Cấu hình chỉ lưu trong hồ sơ riêng, không gửi lại token về trình duyệt. Codex: nhập nội dung cấu hình hoặc đường dẫn codex-models.json; để trống để giữ nguyên.</p></div>'));
  mode.querySelector('#profile-toml-label').insertAdjacentHTML('afterend', '<div id="profile-catalog-field">' + modelCatalogField + '</div>');
  form.querySelector('.account-provider-picker').after(mode);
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
    const nameField = form.querySelector('#personal-account-name');
    nameField.hidden = shared; nameField.disabled = shared;
    const resourceFields = form.querySelector('#account-create-resource-fields');
    resourceFields.hidden = shared; resourceFields.disabled = shared;
    form.querySelector('#account-create-shared-resource-note').hidden = !shared;
    for (const fieldset of resourceFields.querySelectorAll('[data-shared-account-provider]')) {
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
  bindAccountProviderPicker(form, badge);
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
  const account = agentAccounts.find(row => row.id === id); if (!account) return;
  openDialog(ui`Kết nối · ${esc(account.name)}`, ui`<p class="dialog-description">${account.connectionMode === 'api' ? ui('API trực tiếp') : ui('CLI dùng API Key')} · ${esc(names[account.provider])}. Key cũ không được gửi về trình duyệt. Các bản clone có key riêng; cập nhật hồ sơ này không đổi key của clone.</p><label>API Key mới<input type="password" name="apiKey" autocomplete="off" maxlength="8192" placeholder="Để trống để giữ key hiện tại"></label>${account.provider === 'codex' && account.connectionMode === 'cli' ? modelCatalogField : ''}${account.connectionMode === 'api' ? `<label><span class="model-effort-label">${icon('model',15)}Model API</span><input name="model" value="${esc(account.model)}" maxlength="100" required></label>` : ''}`, ui('Lưu kết nối'), async fields => {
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
function openDialog(title, body, submitText, submit, { canSubmit, canSelectTab, tabLockedTitle, destructive = false, archive = false, progress = false } = {}) {
  const dialog = document.querySelector('#modal');
  dialog.innerHTML = ui`<form id="dialog-form"${destructive ? ' class="dialog-destructive"' : ''}><div class="dialog-heading"><h2>${title}</h2><button type="button" class="icon-button" id="close-dialog" aria-label="Đóng">${icon('close')}</button></div>${body}<p class="error" id="dialog-error" role="alert"></p><div class="dialog-actions">${destructive ? '' : ui('<button type="button" class="secondary" id="cancel-dialog">Hủy</button>')}<button class="${destructive ? 'dialog-danger-submit' : archive ? 'archive-confirm-button' : 'primary'}" id="submit-dialog">${submitText}</button></div></form>`;
  const form = dialog.querySelector('#dialog-form');
  enhanceProviderSelects(form, badge);
  const button = form.querySelector('#submit-dialog');
  const agentInfoEditor = Boolean(form.querySelector('.agent-info-dialog-content'));
  if (agentInfoEditor) {
    form.classList.add('agent-info-dialog-form');
    const heading = form.querySelector('.dialog-heading'), headingText = heading.querySelector('h2');
    const mark = document.createElement('span'); mark.className = 'session-config-heading-icon'; mark.innerHTML = icon('layers', 24);
    const copy = document.createElement('div'); copy.className = 'session-config-heading-copy';
    headingText.before(mark, copy); copy.append(headingText);
    const description = form.querySelector(':scope>.dialog-description');
    if (description) { description.className = 'session-config-subtitle'; copy.append(description); }
    button.insertAdjacentHTML('afterbegin', '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m5 12 4 4L19 6"/></svg>');
  }
  const readFields = () => Object.fromEntries(new FormData(form));
  let submitting = false;
  const progressView = progress ? createSetupProgress(form.querySelector('#dialog-error')) : null;
  const close = () => { if (!progressView || !submitting) dialog.close(); };
  dialog.oncancel = event => { if (progressView && submitting) event.preventDefault(); };
  const updateSubmit = () => { button.disabled = submitting || (canSubmit ? !canSubmit(readFields(), form) : false); };
  if (canSubmit) { form.addEventListener('input', updateSubmit); form.addEventListener('change', updateSubmit); updateSubmit(); }
  document.querySelector('#close-dialog').onclick = close;
  const cancel = form.querySelector('#cancel-dialog');
  if (cancel) cancel.onclick = close;
  form.onsubmit = async event => {
    event.preventDefault();
    const fields = readFields();
    if (submitting || (canSubmit && !canSubmit(fields, form))) return;
    submitting = true; updateSubmit();
    const locked = new Map();
    if (progressView) {
      form.querySelector('#dialog-error').textContent = ''; progressView.start();
      button.setAttribute('aria-busy', 'true');
    }
    try {
      // The callback captures model controls and checked values synchronously
      // before the first await; disabling them earlier can change the value.
      const submission = submit(fields, progressView?.step);
      if (progressView) for (const control of form.querySelectorAll('input, textarea, select, button')) { locked.set(control, control.disabled); control.disabled = true; }
      const after = await submission; progressView?.finish(); dialog.close(); if (typeof after === 'function') await after();
    }
    catch (error) { progressView?.fail(); const errorField = form.querySelector('#dialog-error'); if (dialog.open && form.isConnected && errorField) errorField.textContent = localizeError(error.message); else toast(error.message); }
    finally { submitting = false; for (const [control, disabled] of locked) control.disabled = disabled; button.removeAttribute('aria-busy'); updateSubmit(); }
  };
  document.querySelectorAll('.language-select').forEach(select => { select.disabled = true; });
  dialog.onclose = () => document.querySelectorAll('.language-select').forEach(select => { select.disabled = false; });
  const accountCreateForm = Boolean(form.querySelector('.account-create-info'));
  if (accountCreateForm) form.classList.add('account-create-dialog-form');
  bindSessionConfigTabs(form, { canSelect: canSelectTab ? index => canSelectTab(index, readFields()) : undefined, lockedTitle: tabLockedTitle, decorate: !agentInfoEditor && !accountCreateForm });
  compactMobileDialogFields(form);
  dialog.showModal();
}
function createDialog() {
  let subagents, sudo;
  openDialog(ui('Tạo terminal mới'), ui`<section class="session-config-section terminal-create-details"><h3>Thông tin phiên</h3><label>Tên phiên<input name="name" placeholder="Ví dụ: Backend · sửa API" maxlength="80" required></label><label>Agent/ Shell<select name="provider">${overview.providers.map(p => `<option value="${p.id}" ${p.installed ? '' : 'disabled'}>${p.name}${p.installed ? '' : ui(' · Chưa cài')}</option>`).join('')}</select></label><label for="cwd">Thư mục làm việc</label><div class="directory-input"><input id="cwd" name="cwd" value="${esc(overview.defaultCwd)}" required><button type="button" id="browse-directory" class="secondary" aria-label="Chọn thư mục" title="Chọn thư mục" aria-expanded="false" aria-controls="folder-picker">${icon('folder', 16)}<span>Chọn thư mục</span></button></div><section id="folder-picker" class="folder-picker" aria-label="Chọn thư mục trên máy chủ" hidden></section>${terminalSudoFields({}, esc)}</section><section class="session-config-section" data-terminal-subagent-section><h3>Subagents</h3>${terminalSubagentFields(null, esc)}</section>`, ui('Tạo & mở terminal'), async fields => {
    const { leaderSubagentsEnabled, ...input } = fields;
    let session;
    try { session = await api('/sessions', { method: 'POST', body: JSON.stringify({ ...input, ...(fields.provider !== 'shell' ? { subagentsEnabled: leaderSubagentsEnabled === 'on', subagentSettings: subagents.value(), fullServerAccess: fields.fullServerAccess === 'on' } : {}) }) }); }
    finally { const password = document.querySelector('#dialog-form [name="sudoPassword"]'); if (password) password.value = ''; }
    await refresh(); changeView('terminals'); statusFilter = 'all'; query = ''; document.querySelector('#search').value = ''; document.querySelectorAll('[data-status]').forEach(b => b.classList.toggle('active', b.dataset.status === 'all')); selectSession(session.id); toast(ui('Đã tạo terminal ') + session.name);
  });
  const input = document.querySelector('#cwd');
  if (overview.windowsSessions) {
    const select = document.querySelector('#dialog-form [name="provider"]');
    select.value = 'shell';
    select.closest('label').insertAdjacentHTML('afterend', '<label>Shell Windows<select name="shell"><option value="powershell">PowerShell</option><option value="cmd">CMD</option></select></label>');
    if (!overview.windowsSessions.available) {
      document.querySelector('#submit-dialog').disabled = true;
      document.querySelector('#dialog-error').textContent = overview.windowsSessions.compatible === false
        ? ui('Cần binary harbor-host.exe tương thích để mở phiên Windows.')
        : ui('Chưa kết nối được bộ giữ phiên Windows. Hãy thử làm mới.');
    }
  }
  const agentSelect = document.querySelector('#dialog-form [name="provider"]');
  if (!overview.windowsSessions && [...agentSelect.options].some(option => option.value === filter && !option.disabled)) agentSelect.value = filter;
  const accountField = document.createElement('label');
  accountField.innerHTML = ui`<span class="session-config-field-label">${icon('account',18)}Tài khoản</span><select name="accountId" aria-label="Tài khoản agent"></select>`;
  agentSelect.closest('label').after(accountField);
  const selectedAccount = () => agentAccounts.find(account => account.id === accountField.querySelector('select').value);
  subagents = bindTerminalSubagents(document.querySelector('#dialog-form .subagent-settings'), { api, esc, account: selectedAccount, provider: () => agentSelect.value });
  sudo = bindTerminalSudo(document.querySelector('#dialog-form'));
  function updateSessionOptions() {
    subagents.refreshAccount();
    sudo.setSupported(agentSelect.value !== 'shell' && selectedAccount()?.connectionMode !== 'api');
  }
  accountField.querySelector('select').onchange = updateSessionOptions;
  function updateAccountOptions() {
    const select = accountField.querySelector('select');
    accountField.hidden = agentSelect.value === 'shell';
    select.disabled = accountField.hidden;
    select.innerHTML = agentAccounts.filter(account => account.provider === agentSelect.value && !account.sourceAccountId && (!account.rootAccountId || account.rootAccountId === account.id)).map(account => `<option value="${account.id}">${esc(account.name)}</option>`).join('');
  }
  agentSelect.onchange = () => { updateAccountOptions(); updateSessionOptions(); };
  updateAccountOptions();
  updateSessionOptions();
  bindFolderPicker({ api, esc, icon, input,
    button: document.querySelector('#browse-directory'),
    picker: document.querySelector('#folder-picker'),
  });
}
function stopDialog(session, afterDelete) {
  const confirmation = sessionEndConfirmation(session.name || session.id, esc);
  openDialog(session.status === 'archived' ? ui('Xóa phiên đã lưu trữ?') : session.status === 'running' ? ui('Kết thúc phiên terminal?') : ui('Xóa phiên đã dừng?'), `<p class="dialog-description">${session.status === 'running' ? ui('Agent và lệnh đang chạy trong phiên sẽ bị dừng. Đóng hộp thoại này nếu bạn chỉ muốn rời terminal.') : ui('Xóa phiên khỏi danh sách quản lý.')}</p>${confirmation.markup}`, session.status === 'running' ? ui('Kết thúc phiên') : ui('Xóa phiên'), async () => {
    const result = await api(`/sessions/${encodeURIComponent(session.id)}`, { method: 'DELETE' });
    for (const scope of result.imageScopeIds || [session.imageScopeId || session.id]) clearImageScope(scope);
    if (selected === session.id) { disposeTerminal(); selected = null; localStorage.removeItem(terminalStorageKey()); }
    await refresh(); toast(ui('Đã xóa phiên.'));
    return afterDelete;
  }, confirmation.options);
}
async function viewProfileUsage(accountId) {
  const data = await api(`/accounts/${encodeURIComponent(accountId)}/usage`);
  usage = [...usage.filter(row => row.accountId !== accountId), data];
  const account = agentAccounts.find(row => row.id === accountId);
  openDialog(`Usage · ${esc(data.accountName)}`, ui`<p class="dialog-description">${esc(account?.cloneTeam?.name || ui('Agent gốc'))} · ${accountStates()[account?.status] || ui('Chưa kiểm tra')}. Số liệu riêng của hồ sơ này.</p>${usageCard(data, ui`<button type="button" id="check-usage-profile" class="secondary full">Kiểm tra agent</button>`)}`, ui('Đóng'), async () => {});
  bindUsageActions(); bindAccountActions();
  document.querySelector('#check-usage-profile').onclick = async event => {
    const button = event.currentTarget; button.disabled = true;
    try { await checkAccount(accountId); await viewProfileUsage(accountId); }
    catch (error) { toast(error.message); }
    finally { if (button.isConnected) button.disabled = false; }
  };
}
async function refresh() {
  if (!selectedServer) return;
  // A mutation must fetch fresh state after any poll already in progress.
  while (refreshing) { try { await refreshing; } catch {} }
  refreshing = (async () => {
    const refreshEpoch = serverEpoch;
    const previousSessions = overview?.sessions || [];
    [overview, usage, agentAccounts] = await Promise.all([api('/overview'), api('/usage'), api('/accounts')]);
    for (const session of previousSessions) if (session.status === 'running' && !overview.sessions.some(current => current.id === session.id && (['running', 'hibernated'].includes(current.status) || current.statusKnown === false))) clearImageScope(session.imageScopeId || session.id);
    const activeSession = overview.sessions.find(row => row.id === selected);
    const previousSession = previousSessions.find(row => row.id === selected);
    const accountSession = activeSession || previousSession;
    const completedAuth = view === 'terminals' && ['login', 'install'].includes(accountSession?.kind)
      && (!activeSession || activeSession.status === 'stopped' && activeSession.statusKnown !== false && activeSession.exitCode === 0) ? accountSession : null;
    const changedTerminal = mountedId && activeSession?.kind === 'agent' && (previousSession?.status !== activeSession.status
      || activeSession.backend === 'windows-conpty' && previousSession?.attachable !== activeSession.attachable);
    renderStats(); renderSessions(); renderUsage(); renderHost(); renderAccounts();
    if (changedTerminal && overview.sessions.some(row => row.id === selected)) { terminalInput?.resetStream(selected); selectSession(selected, true); }
    await teamsView.refresh(agentAccounts, usage);
    renderMobileNavigation();
    document.querySelector('#host-status').textContent = ui('Đã kết nối');
    document.querySelector('.connection-tag').innerHTML = '<span class="online-dot"></span>' + esc(overview.hostname);
    if (completedAuth?.accountId && serverEpoch === refreshEpoch && view === 'terminals' && (selected === completedAuth.id || !selected && !activeSession)) {
      try {
        const checked = activeSession ? await api(`/accounts/${encodeURIComponent(completedAuth.accountId)}/check`, { method: 'POST' }) : agentAccounts.find(account => account.id === completedAuth.accountId);
        if ((!activeSession || completedAuth.kind === 'install' || checked?.status === 'logged-in') && serverEpoch === refreshEpoch && view === 'terminals' && (selected === completedAuth.id || !selected && !activeSession)) {
          if (checked) agentAccounts = agentAccounts.map(account => account.id === checked.id ? { ...account, ...checked } : account);
          disposeTerminal(); selected = null; localStorage.removeItem(terminalStorageKey());
          renderStats(); renderAccounts(); changeView('accounts'); toast(ui(completedAuth.kind === 'install' && checked?.status !== 'logged-in' ? 'Cài CLI hoàn tất.' : 'CLI đã lưu đăng nhập cho tài khoản này.'));
        }
      } catch {} // Retry on the next refresh while the account is being checked.
    }
  })();
  try { await refreshing; }
  finally { refreshing = null; }
}
async function switchServer(id, { restoreWorkspace = false } = {}) {
  if (switchingServer) { const selector = document.querySelector('#active-server'); if (selector) selector.value = selectedServer; return; }
  if (id === selectedServer) return;
  if (!restoreWorkspace) { clearMediaWorkspace(); clearMediaReturn(); }
  resetImageCaches();
  workspaceActivity?.dispose(); workspaceActivity = null;
  switchingServer = true; clearInterval(poll); sessionTools?.dispose(); teamsView?.dispose(); disposeTerminal(); terminalInput?.dispose(); serverEpoch++; accountQuotaChecked.clear(); accountQuotaRefresh = null;
  mobileSelectedRun = null; closeMobileNavigation();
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
    const notificationUrl = new URL(location.href);
    const hasNotice = notificationUrl.searchParams.has('harborNotice');
    let destination = null;
    try { destination = await resolveNotificationDestination(notificationUrl, api); }
    catch (error) {
      if (error.status !== 404 && error.status !== 410) throw error;
    }
    if (hasNotice && !destination) {
      clearNotificationDestination();
      toast(ui('Không mở được phiên trong thông báo.'));
    }
    if (destination && destination.serverId !== selectedServer) {
      if (profiles.some(profile => profile.id === destination.serverId) && !switchingServer) {
        await switchServer(destination.serverId);
        return;
      }
      clearNotificationDestination();
      toast(ui('Máy chủ trong thông báo không còn khả dụng.'));
    }
    if (!profiles.some(profile => profile.id === selectedServer)) {
      selectedServer = ''; workspaceActivity?.dispose(); workspaceActivity = null; localStorage.removeItem('selected-server'); selected = null;
      overview = null; usage = []; agentAccounts = [];
      teamsView?.dispose(); disposeTerminal();
      document.querySelector('.workspace').classList.remove('terminal-workspace');
      document.querySelector('.page-content').inert = false;
      document.querySelector('.page-content').innerHTML = ui('<div class="server-connection-error"><h2>Thêm máy chủ để bắt đầu</h2><p>Chọn máy đang chạy Agent Harbor hoặc thêm một máy khác qua SSH.</p><button type="button" class="primary" id="setup-servers">Thêm máy chủ</button></div>');
      document.querySelector('#setup-servers').onclick = () => serverControls.manage().catch(error => toast(error.message));
      document.querySelectorAll('[data-view],[data-filter],#mobile-menu-toggle').forEach(button => { button.disabled = true; });
      document.querySelector('#host-name').textContent = ui('Chưa chọn máy chủ');
      document.querySelector('#host-status').textContent = ui('Chưa kết nối');
      document.querySelector('.connection-tag').textContent = ui('Chưa chọn máy chủ');
      document.querySelector('.server-controls').remove();
      serverControls = createServerControls({ api, esc, openDialog, selected: '', onSelect: switchServer, onError: toast });
      await serverControls.refresh();
      return;
    }
    const mediaReturn = destination ? null : readMediaReturn() || readMediaWorkspace();
    if (mediaReturn && mediaReturn.serverId !== selectedServer &&
        profiles.some(profile => profile.id === mediaReturn.serverId) && !switchingServer && !preserveUI) {
      await switchServer(mediaReturn.serverId, { restoreWorkspace: true });
      return;
    }
    await refresh();
    document.querySelector('.page-content').inert = false;
    if (destination?.serverId === selectedServer) {
      clearNotificationDestination();
      clearMediaReturn();
      if (destination.kind === 'team') {
        changeView('teams');
        if (!await teamsView.openRun(destination.id)) toast(ui('Không mở được phiên trong thông báo.'));
      } else if (terminalSessions().some(session => session.id === destination.id)) {
        changeView('terminals');
        selectSession(destination.id);
      } else toast(ui('Không mở được phiên trong thông báo.'));
    } else {
      const media = !preserveUI && mediaReturn;
      if (media) clearMediaReturn();
      if (media?.serverId === selectedServer && media.kind === 'team') {
        changeView('teams', { restoringWorkspace: true });
        if (media.mode === 'session') await teamsView.openRun(media.id);
        else await teamsView.restoreMedia(media);
      } else if (media?.serverId === selectedServer && terminalSessions().some(session => session.id === media.id)) {
        changeView('terminals');
        selectSession(media.id);
        if (media.mode !== 'session') sessionTools.restoreMedia(media);
      } else if (selected && overview.sessions.some(s => s.id === selected)) selectSession(selected);
    }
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

observeSelects(document, badge);

try {
  // Load both weights before xterm measures cells or caches Vietnamese glyphs.
  await Promise.allSettled([document.fonts.load('400 14px "JetBrains Mono"'), document.fonts.load('700 14px "JetBrains Mono"')]);
  auth = await api('/auth');
  if (auth.authenticated) await start(); else renderAuth();
} catch (error) { root.innerHTML = ui`<div class="boot error">${esc(error.message)}<br>Hãy tải lại trang để kết nối lại.</div>`; }
