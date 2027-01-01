import { createAccountModels } from './modules/accounts/account-models.js';
import express from 'express';
import { createServer } from 'node:http';
import { thumbnail } from './modules/workspace/media-thumbnails.js';
import { pipeline } from 'node:stream/promises';
import { createServer as createHttpsServer } from 'node:https';
import { WebSocketServer, WebSocket } from 'ws';
import { fileURLToPath } from 'node:url';
import { join, resolve, dirname, isAbsolute, relative, sep } from 'node:path';
import { existsSync, readFileSync, watch } from 'node:fs';
import { readdir, realpath, stat, mkdir } from 'node:fs/promises';
import { hostname, homedir } from 'node:os';
import { openStore, passwordRecord, checkPassword, cookieToken } from './infrastructure/store.js';
import { createTerminals, providers, executable } from './modules/terminals/terminals.js';
import { createUsage, validateManualUsage } from './modules/accounts/usage.js';
import { probeAgent } from './modules/accounts/agent-probe.js';
import { computerUseStatus, prepareComputerUse } from './modules/accounts/computer-use-setup.js';
import { teamBrowserEnabled } from '../common/team-browser-feature.js';
import { createTeamBrowser } from './modules/workspace/team-browser.js';
import { createAccounts } from './modules/accounts/accounts.js';
import { createClientGate } from './infrastructure/network.js';
import { createTeams } from './modules/teams/teams.js';
import { installEmployeeWorkspace } from '../apps/employee/server/employee-workspace.js';
import { readAgentMarkdown } from './modules/teams/agent-markdown.js';
import { createCompletionReader } from './modules/notifications/completions.js';
import { createWebPush } from './modules/notifications/web-push.js';
import { createVersionStatus } from './modules/releases/versions.js';
import { createImageStore } from './modules/workspace/images.js';
import { codexImages } from './modules/workspace/codex-images.js';
import { chooseNativeFolder } from './runtime/native-folder.js';
import { chooseNativeFile } from './runtime/native-file.js';
import { startCliInstaller } from './modules/accounts/cli-installer.js';
import { sendSetupProgress } from './modules/accounts/setup-progress.js';
import { createSudoSession, verifySudoPassword } from './modules/teams/team-sudo.js';
import { createServerAccessPolicy } from './modules/servers/server-access-policy.js';
import { createServers } from './modules/servers/servers.js';
import { createWorkspaceReview } from './modules/workspace/workspace-review.js';
import { installWebPreview, readPreviewResource } from './modules/workspace/web-preview.js';
import { createServerMonitoring } from './modules/servers/monitoring.js';
import { createNativeHost } from './runtime/native-runtime.js';
import { createWindowsSessions, windowsSessionsRequested } from './runtime/windows-sessions.js';
import { readSessionDocument } from './modules/workspace/documents.js';
import { createCodexDocumentLinks } from './modules/workspace/codex-document-links.js';
import { createSessionAttachments } from './modules/workspace/session-attachments.js';
import { createSessionMedia, stagedMediaItem, readStagedMedia, openStagedMediaStream } from './modules/workspace/session-media.js';
import { sessionWorkspaceImages } from './modules/workspace/session-images.js';
import { bindTerminalSocket } from './modules/terminals/terminal-socket.js';
import { binaryAttachmentChunk } from '../common/attachment-limits.js';
import { mediaByteRange, unsignedDecimal } from './modules/workspace/media-byte-range.js';
import { subagentSettings } from '../common/leader-subagent-settings.js';
import { createTerminalSubagentOptions, validateTerminalSubagents } from './modules/terminals/terminal-subagents.js';
import { createTerminalPrompts } from './modules/terminals/terminal-prompts.js';
import { createTerminalConversations } from './modules/terminals/terminal-conversation.js';
import { createTerminalModels } from './modules/terminals/terminal-models.js';

export async function createMonitor(options = {}) {
  const port = options.port ?? Number(process.env.PORT || 4310);
  const binaryMedia = options.binaryMedia ?? (process.env.HARBOR_MEDIA_BINARY !== '0');
  const localPort = options.localPort ?? (process.env.LOCAL_PORT ? Number(process.env.LOCAL_PORT) : null);
  const dataDir = resolve(options.dataDir || process.env.DATA_DIR || join(homedir(), '.local/share/terminal-monitor'));
  const origin = options.origin || process.env.PUBLIC_ORIGIN || `http://localhost:${port}`;
  const allowedOrigins = new Set([origin, `http://localhost:${port}`, `http://127.0.0.1:${port}`]);
  if (localPort) { allowedOrigins.add(`http://localhost:${localPort}`); allowedOrigins.add(`http://127.0.0.1:${localPort}`); }
  const allowedHosts = new Set([...allowedOrigins].map(value => new URL(value).host));
  const clientAllowed = createClientGate(options.allowedClientCidrs ?? process.env.ALLOWED_CLIENT_CIDRS?.split(','));
  const tls = options.tls || (process.env.TLS_CERT_FILE || process.env.TLS_KEY_FILE ? {
    cert: readFileSync(process.env.TLS_CERT_FILE), key: readFileSync(process.env.TLS_KEY_FILE),
  } : null);
  const store = openStore(dataDir);
  const sessionCookieName = options.sessionCookieName || process.env.SESSION_COOKIE_NAME || 'tm_session';
  const sessionToken = req => cookieToken(req, sessionCookieName);
  const accounts = createAccounts(store, dataDir, options.usageHome, options.apiFetch);
  const terminals = createTerminals(store, dataDir, accounts, { now: options.terminalClock });
  const nativeHost = createNativeHost();
  // The SSH companion disallows local setup and never exposes the Windows pilot.
  const windowsEnabled = options.allowSetup !== false && (Boolean(options.windowsSessions) || windowsSessionsRequested());
  const windowsSessions = windowsEnabled
    ? options.windowsSessions || await createWindowsSessions(dataDir, { enabled: true })
    : null;
  const windowsRow = row => ({ ...row, backend: 'windows-conpty', statusKnown: row.statusKnown ?? true });
  let lastWindowsSessions = [];
  async function readWindowsSessions() {
    if (!windowsSessions?.available) return { rows: [], reachable: false };
    try {
      lastWindowsSessions = (await windowsSessions.list()).map(windowsRow);
      return { rows: lastWindowsSessions, reachable: true };
    } catch {
      return { rows: lastWindowsSessions.map(row => ({ ...row, attachable: false, statusKnown: false })), reachable: false };
    }
  }
  const monitoring = createServerMonitoring(terminals.defaultCwd, nativeHost);
  const accountModels = createAccountModels(accounts, dataDir);
  const teams = createTeams(store, dataDir, accounts, terminals, { now: options.terminalClock, accountModels });
  const teamBrowser = teamBrowserEnabled ? createTeamBrowser({ dataDir, findRun: id => {
    const record = teams.records().find(row => row.sessionId === id || row.id === id);
    return record && !record.archivedAt ? teams.get(record.sessionId) : null;
  } }) : null;

  const terminalSubagentOptions = createTerminalSubagentOptions(accounts, dataDir);
  const terminalPrompts = createTerminalPrompts(store, terminals, accounts);
  const terminalConversation = createTerminalConversations(terminals, accounts, id => store.get('prompt-queue:' + id)?.active);
  const terminalModels = createTerminalModels(store, terminals, accounts, accountModels);
  const readCompletions = createCompletionReader({ terminalActivity: terminals.activity, teamCompletions: teams.completions });
  const push = options.allowSetup === false ? null : createWebPush(store, { deliver: options.deliverWebPush });
  const readVersion = createVersionStatus({ fetchRelease: options.releaseFetch });
  async function completionEvents(language) {
    const [local, windows] = await Promise.all([terminals.overview(), readWindowsSessions()]);
    return readCompletions([...local.sessions, ...windows.rows], { language });
  }
  let pushScan;
  function scanPush() {
    if (!push?.enabled || closing) return;
    if (!pushScan) pushScan = completionEvents()
      .then(events => closing ? undefined : push.publish(events))
      .catch(() => console.error('Không kiểm tra được thông báo Web Push; sẽ thử lại.'))
      .finally(() => { pushScan = null; });
    return pushScan;
  }
  const archivePending = new Set(), archivePendingAccounts = new Map();
  const archiveTerminal = id => terminals.isArchived(id);
  const teamArchiveRecord = id => teams.records().find(run => [run.sessionId, run.terminalId].includes(id));
  const isTeamArchived = run => Boolean(run && (['archiving', 'archived', 'restoring'].includes(teams.archiveStatus(run.sessionId)) || archivePending.has(run.sessionId)));
  const archiveBlocked = id => archivePending.has(id) || archiveTerminal(id) || isTeamArchived(teamArchiveRecord(id));
  const sessionForTools = id => {
    if (archiveBlocked(id)) return null;
    // Tool scope depends on registered sessions, not transient pane/runner state.
    const all = terminals.records(), run = teams.records().find(row => row.sessionId === id || row.terminalId === id);
    const session = run || all.find(row => row.id === id);
    if (!session) return null;
    const terminalId = run?.terminalId || run?.sessionId || session.id;
    const contains = (parent, child) => { const path = relative(parent, child); return path !== '..' && !path.startsWith('..' + sep) && !isAbsolute(path); };
    const sharedWorkspace = all.some(row => row.id !== terminalId && ['agent', 'team'].includes(row.kind) && (contains(session.cwd, row.cwd) || contains(row.cwd, session.cwd)));
    return { key: run?.id || session.id, reviewKey: run?.sessionId || session.id, cwd: session.cwd, sharedWorkspace };
  };
  const reviews = createWorkspaceReview(store, sessionForTools);
  const codexDocumentLink = createCodexDocumentLinks();
  const sudoSessions = new Map(), sudoResumePending = new Set();
  const hostAccess = createServerAccessPolicy({
    platform: windowsEnabled ? 'win32' : process.platform,
    verifyPassword: options.verifyServerSudoPassword || verifySudoPassword,
    createGrant: options.createSudoSession || createSudoSession,
  });
  const hostAccessKey = 'server-full-access-requested';
  let hostAccessTransition = false;
  const teamAccessSync = new Map();
  const serverAccessError = (message, code = 'SUDO_SERVER_AUTH_REQUIRED') => Object.assign(new Error(message), {status:409,code});
  const serverAccessStatus = (rows = null) => {
    const policy=hostAccess.snapshot(), requested=store.get(hostAccessKey)===true;
    let pendingCount=0,unsupportedCount=0;
    if(rows)for(const row of rows.filter(row=>row.kind==='agent'&&row.status==='running')){
      try { const status=terminals.serverAccess(row.id, row); if(!status.supported){if(policy.enabled)unsupportedCount++;}else if(status.pending||policy.enabled&&!status.grantConfigured)pendingCount++; } catch{}
    }
    return {...policy, requested, needsAuthorization:requested&&!policy.enabled, updating:hostAccessTransition,pendingCount,unsupportedCount};
  };
  function desiredServerAccess(restricted = false) {
    if (restricted) return false;
    if(hostAccessTransition) throw serverAccessError('Đang cập nhật quyền máy chủ. Thử lại sau.','SUDO_POLICY_BUSY');
    const policy=serverAccessStatus();
    if(policy.needsAuthorization)throw serverAccessError('Cần xác thực lại Full access + sudo tại Thông tin máy chủ hoặc tắt chế độ này.');
    return policy.enabled;
  }
  function rejectSessionPassword(password) {
    if(password!==undefined&&password!=='') throw serverAccessError('Mật khẩu sudo chỉ cấu hình tại Thông tin máy chủ.','SUDO_SERVER_AUTH_REQUIRED');
  }
  function assertClientAccess(requested, enabled) {
    if(requested!==undefined&&typeof requested!=='boolean')throw Object.assign(new Error('Tùy chọn toàn quyền không hợp lệ.'),{status:400});
    if(requested===true&&!enabled)throw serverAccessError('Bật Full access + sudo tại Thông tin máy chủ trước.');
  }
  function resolveTeamTerminalId(id) { const run=teams.get(id); return run?.terminalId || run?.sessionId || id; }
  async function newTeamGrant(idFor) {
    return hostAccess.grant({
      isActive: () => !idFor() || terminals.list().some(row=>row.id===resolveTeamTerminalId(idFor())&&row.status==='running'),
      teamRunnerPid: () => idFor() ? terminals.list().find(row=>row.id===resolveTeamTerminalId(idFor())&&row.kind==='team'&&row.status==='running')?.pid : undefined,
    });
  }
  async function newTerminalGrant(idFor) {
    return hostAccess.grant({isActive:()=>!idFor() || terminals.list().some(row=>row.id===idFor()&&row.kind==='agent'&&row.status==='running'),terminalPid:()=>idFor()?terminals.list().find(row=>row.id===idFor()&&row.kind==='agent'&&row.status==='running')?.pid:undefined});
  }
  function remapTeamGrant(sessionId, previous) {
    const next=resolveTeamTerminalId(sessionId);
    if(next!==previous&&sudoSessions.has(previous)){
      const grant=sudoSessions.get(previous);sudoSessions.delete(previous);sudoSessions.set(next,grant);
    }
  }
  async function syncTeamAccess(id, forced) {
    let run=teams.get(id);
    if(!run)return {enabled:false};
    if(run.employeeRestricted===true && forced!==false){
      // The persisted policy is generated only by the server from Admin Team settings.
      if(run.fullServerAccess===true && run.employeeTeamPolicy!==true)throw serverAccessError('Cấu hình task Nhân viên không được cấp quyền sudo.','SUDO_POLICY_RESTRICTED');
      teams.syncEmployeeMemberAccess(id);run=teams.get(id);
    }
    const access=teams.serverAccess(id);
    if(access.restricted)return {enabled:false};
    const enabled=forced??desiredServerAccess();
    const key=run.terminalId||run.sessionId;
    if(enabled&&!access.supported)throw serverAccessError('Team dùng API trực tiếp chưa hỗ trợ sudo máy chủ. Chọn CLI hoặc tắt chế độ này.','SUDO_UNSUPPORTED');
    if(!enabled){
      if(access.enabled||run.fullServerAccess===true||sudoSessions.has(key)){revokeSudo(key);teams.applyServerAccess(id,false);}
      return {enabled:false,key};
    }
    if(access.enabled&&sudoSessions.has(key))return {enabled:true,key};
    if(['running','pausing'].includes(run.status))throw serverAccessError('Đợi lượt Team hiện tại kết thúc để nhận quyền mới.','SUDO_POLICY_BUSY');
    if(teamAccessSync.has(id))return teamAccessSync.get(id);
    let promise;
    promise=(async()=>{
      const grant=await newTeamGrant(()=>id);
      try {
        let latest=teams.get(id);
        if(latest?.employeeRestricted) { teams.syncEmployeeMemberAccess(id); latest=teams.get(id); }
        const currentKey=resolveTeamTerminalId(id);
        if(!latest||latest.employeeRestricted&&!latest.employeeTeamPolicy||!hostAccess.snapshot().enabled||['running','pausing'].includes(latest.status))throw serverAccessError('Phiên đã thay đổi, thử lại.','SUDO_POLICY_CHANGED');
        teams.applyServerAccess(id,true,grant.environment);
        sudoSessions.get(currentKey)?.close();sudoSessions.set(currentKey,grant);
        return {enabled:true,key:currentKey,newGrant:true};
      }catch(error){grant.close();throw error;}
      finally{teamAccessSync.delete(id);}
    })();
    teamAccessSync.set(id,promise);
    return promise;
  }

  teams.clearResumeSudoGrants();
  function revokeSudo(id) { sudoSessions.get(id)?.close(); sudoSessions.delete(id); terminals.setSudoGrant(id, null); teams.setResumeSudoGrant(id,null); }
  function resumeResponseError(res,error,terminal=false) {
    const message=error.message.startsWith('Command failed')?(terminal?'Không khôi phục được terminal. Kiểm tra CLI và thư mục làm việc.':'Không tiếp tục được phiên team.'):error.message;
    return res.status(error.status||400).json({error:message,...(typeof error.code==='string'&&error.code.startsWith('SUDO_')?{code:error.code}:{})});
  }
  async function requireSessionSudo(id) { return syncTeamAccess(id); }
  async function startEmployeeTeam(input, { allowLeaderSupport, revalidate }) {
    let grant, sessionId;
    try {
      const enabled=desiredServerAccess();
      if(enabled)grant=await newTeamGrant(()=>sessionId);
      revalidate();
      if(desiredServerAccess()!==enabled)throw serverAccessError('Quyền máy chủ đã thay đổi. Tạo lại task.','SUDO_POLICY_CHANGED');
      const result=teams.start({...input,fullServerAccess:enabled},operationLocks(),grant?.environment,null,{employeeRestricted:true,employeeTeamPolicy:true,allowLeaderSupport});
      sessionId=result.session.id;
      if(grant)sudoSessions.set(sessionId,grant);
      return result;
    }catch(error){grant?.close();throw error;}
  }

  // Existing saved per-session sudo permissions are not inherited on migration
  // when the central host preference is off. No process is stopped or resumed.
  if (store.get(hostAccessKey)!==true && hostAccess.snapshot().supported) {
    for (const run of teams.list().filter(run=>run.canContinue&&run.fullServerAccess===true)) {
      try{teams.applyServerAccess(run.sessionId,false);}catch{}
    }
    for (const row of terminals.records().filter(row=>row.kind==='agent')) {
      try{const access=terminals.serverAccess(row.id);if(access.supported&&(access.enabled||!access.managed))terminals.applyServerAccess(row.id,false);}catch{}
    }
  }

  accounts.archiveRemovedTeamClones(account => teams.busy(account.id) || terminals.list().some(session => session.accountId === account.id && (session.status === 'running' || session.statusKnown === false)));
  accounts.archiveDetachedAntigravityClones(account => teams.busy(account.id) || terminals.list().some(session => session.accountId === account.id && (session.status === 'running' || session.statusKnown === false)));
  const images = createImageStore(dataDir, id => {
    if (archiveBlocked(id)) return null;
    const run = teams.get(id);
    const session = run || terminals.list().find(row => row.id === id);
    const account = session?.provider === 'codex' && accounts.get(session.accountId || 'mac-codex');
    const output = () => terminals.imageOutput(run?.terminalId || run?.sessionId || session.id);
    return session ? { key: run?.id || session.id, cwd: session.cwd, createdAt: session.createdAt, canResume: Boolean(run?.canContinue || session.canResume), active: Boolean(run?.canContinue) || terminals.list().some(row => row.id === (run?.terminalId || run?.sessionId || session.id) && (['running', 'hibernated'].includes(row.status) || row.statusKnown === false)), generatedImages: account ? () => codexImages(accounts.configPath(account), output(), session.createdAt) : undefined, workspaceImages: () => sessionWorkspaceImages(session.cwd, output()) } : null;
  });
  function mediaScope(id) {
    const record = teamArchiveRecord(id);
    if (archivePending.has(id) || record && archivePending.has(record.sessionId)) return null;
    if (record && teams.archiveStatus(record.sessionId) === 'archived') {
      return { key: record.id, archived: true };
    }
    if (!record && archiveTerminal(id) && terminals.listArchives().some(row => row.id === id && row.status === 'archived')) {
      return { key: id, archived: true };
    }
    const windows = lastWindowsSessions.find(row => row.id === id);
    if (windows) return { key: id, cwd: windows.cwd, output: () => '' };
    const workspace = sessionForTools(id);
    if (!workspace) return null;
    return { ...workspace, output: () => {
      const run = record && teams.get(id);
      const related = (run?.messages || []).slice(-120).map(message => String(message.text || '').slice(-12000));
      return [terminals.mediaOutput(record?.terminalId || id), ...related, String(run?.result || '').slice(-20000)].join('\n');
    } };
  }
  const media = createSessionMedia(mediaScope, images, dataDir);
  const attachments = createSessionAttachments(dataDir);
  const clearMedia = id => media.clear(id).catch(() => console.error('Không dọn được kho tệp phiên.'));
  let mediaScan, mediaCursor = 0;
  accounts.refreshResources();
  const resourceRefresh = setInterval(accounts.refreshResources, 15 * 60_000);
  resourceRefresh.unref();
  const mediaCapture = setInterval(() => {
    if (mediaScan || closing) return;
    mediaScan = Promise.resolve().then(async () => {
      const ids = [...new Set([
        ...terminals.records().filter(row => row.kind === 'agent' && !archiveTerminal(row.id)).map(row => row.id),
        ...teams.records().filter(row => !isTeamArchived(row)).map(row => row.sessionId),
      ])];
      if (!ids.length) return;
      const scope = mediaScope(ids[(mediaCursor++) % ids.length]);
      if (scope && !scope.archived) await media.capture(scope);
    }).catch(() => {}).finally(() => { mediaScan = null; });
  }, 4000);
  mediaCapture.unref();
  function reapImages() {
    const sessions = terminals.list();
    const active = new Set(sessions.filter(session => ['running', 'hibernated'].includes(session.status) || session.statusKnown === false).map(session => session.id));
    for (const run of teams.list(sessions)) if (run.canContinue || active.has(run.terminalId || run.sessionId)) active.add(run.id);
    const retained = new Set(active);
    for (const session of terminals.listArchives()) retained.add(session.id);
    for (const run of teams.records()) if (isTeamArchived(run) || archivePending.has(run.sessionId)) retained.add(run.id);
    for (const id of archivePending) retained.add(id);
    images.reap(retained);
    for (const [id] of sudoSessions) if (!active.has(id)) revokeSudo(id);
  }
  const imageCleanup = setInterval(() => { try { reapImages(); attachments.reap(); } catch { console.error('Không dọn được ảnh tạm; sẽ thử lại.'); } }, 5000);
  imageCleanup.unref();
  reapImages();
  const usage = createUsage(store, options.usageHome, accounts, nativeHost.scanUsage);
  const accountLocks = new Set();
  const servers = createServers(store, dataDir, { sshCommand: options.sshCommand });
  const app = express();
  const server = tls ? createHttpsServer({ ...tls, minVersion: 'TLSv1.2' }, app) : createServer(app);
  const localServer = localPort ? createServer(app) : null;
  const loopback = address => ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(address);
  const networkAllowed = req => clientAllowed(req.socket.remoteAddress) || Boolean(localPort && req.socket.localPort === localPort && loopback(req.socket.localAddress) && loopback(req.socket.remoteAddress));
  const wss = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024, perMessageDeflate: false });
  function publishLifecycle(events) {
    for (const event of events) {
      if (['hibernate', 'stop'].includes(event.action)) { revokeSudo(event.id); }
      if (event.action === 'remove') { revokeSudo(event.id); images.clear(event.id); void clearMedia(event.id); }
      for (const ws of wss.clients) if (!ws.serverId && ws.sessionId === event.id) {
        if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 'lifecycle', action: event.action }));
        ws.close(4003, event.action === 'hibernate' ? 'Terminal hibernated' : event.action === 'stop' ? 'Session stopped' : 'Session removed');
      }
    }
    return events;
  }
  function sweepTerminals(prepared) {
    return publishLifecycle([...terminals.sweepIdle(prepared), ...teams.sweepIdle()]);
  }
  let idleScan, closing = false;
  function scanIdle() {
    if (!idleScan && !closing) {
      idleScan = terminals.prepareIdle().then(prepared => closing ? [] : sweepTerminals(prepared))
        .finally(() => { idleScan = null; });
    }
    return idleScan || Promise.resolve([]);
  }
  const terminalCleanup = setInterval(() => {
    scanIdle().catch(() => console.error('Không kiểm tra được terminal nhàn rỗi; sẽ thử lại.'));
  }, 30_000);
  terminalCleanup.unref();
  let loginScan;
  function scanLogins() {
    if (!loginScan && !closing) loginScan = terminals.sweepLogins(accountLocks).then(ids => {
      for (const id of ids) {
        images.clear(id);
        for (const ws of wss.clients) if (!ws.serverId && ws.sessionId === id) {
          if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 'lifecycle', action: 'remove' }));
          ws.close(4003, 'Login completed');
        }
      }
      return ids;
    }).finally(() => { loginScan = null; });
    return loginScan || Promise.resolve([]);
  }
  const loginCleanup = setInterval(() => { scanLogins().catch(() => console.error('Không dọn được phiên đăng nhập; sẽ thử lại.')); }, 2000);
  loginCleanup.unref();
  const pushTimer = push ? setInterval(scanPush, 4000) : null;
  pushTimer?.unref();
  const failedLogins = new Map();
  const mediaStreams = new Set();
  app.disable('x-powered-by');
  app.use((req, res, next) => {
    res.set({
      'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer',
      'X-Frame-Options': 'DENY', 'Cache-Control': 'no-store',
      'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; img-src 'self' data: https: blob:; media-src 'self' blob:; font-src 'self'; frame-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
    });
    if (!networkAllowed(req)) return res.status(403).json({ error: 'Cần kết nối Cloudflare One Client/WARP của tổ chức để truy cập.' });
    if (!allowedHosts.has(req.headers.host)) return res.status(421).json({ error: 'Host không được phép.' });
    if (!req.path.startsWith('/preview/') && !['GET', 'HEAD', 'OPTIONS'].includes(req.method) && !allowedOrigins.has(req.headers.origin)) return res.status(403).json({ error: 'Origin không được phép.' });
    next();
  });
  app.use('/api/attachments', express.json({ limit: '768kb' }));
  app.use(['/api/images', '/api/files'], express.json({ limit: '2mb' }));
  app.use(['/api/agents', '/api/accounts'], express.json({ limit: '256kb' }));
  app.use('/api/team-runs/:id/prompts', express.json({ limit: '160kb' }));
  app.post('/api/team-runs', express.json({ limit: '6mb' }));
  app.put(['/api/team-runs/:id/configuration', '/api/team-runs/:id/leader-subagents'], express.json({ limit: '512kb' }));
  app.use(['/api/team-runs', '/api/agent-library', '/api/teams'], express.json({ limit: '64kb' }));
  app.use('/api/sessions', express.json({ limit: '320kb' }));
  app.use('/api/session-tools/:id/preview-resource', express.json({ limit: '2mb' }));
  const jsonBody = express.json({ limit: '16kb' });
  app.use((req, res, next) => req.path.startsWith('/preview/') ? next() : jsonBody(req, res, next));
  // Compose publishes only on host loopback, but Docker presents a bridge peer to Node.
  const dockerSetupHost = process.env.DOCKER_LOCAL_SETUP === '1' && ['localhost', '127.0.0.1'].includes(new URL(origin).hostname) ? new URL(origin).host : false;
  const setupAllowed = req => options.allowSetup !== false && (loopback(req.socket.remoteAddress) || dockerSetupHost && req.headers.host === dockerSetupHost)
    && ([`localhost:${port}`, `127.0.0.1:${port}`, ...(localPort ? [`localhost:${localPort}`, `127.0.0.1:${localPort}`] : [])].includes(req.headers.host) || dockerSetupHost && req.headers.host === dockerSetupHost)
    && !req.headers['cf-connecting-ip'] && !req.headers['x-forwarded-for'];
  const employeeLocalOnly = options.employeeLocalOnly ?? process.env.HARBOR_EMPLOYEE_LOCAL_ONLY === '1';
  const employeeAllowed = req => options.allowSetup !== false && (!employeeLocalOnly || setupAllowed(req));
  app.use(['/employee', '/api/employee', '/api/employee-admin'], (req,res,next) => employeeAllowed(req) ? next() : res.sendStatus(404));
  function setCookie(req, res, token, expires, name = sessionCookieName) {
    const secure = Boolean(req.socket.encrypted) || (new URL(origin).protocol === 'https:' && req.headers.host === new URL(origin).host);
    res.cookie(name, token, { httpOnly: true, sameSite: 'strict', secure, path: '/', expires: new Date(expires) });
  }
  function loggedIn(req) { return store.authorized(sessionToken(req)); }
  function requireLogin(req, res, next) {
    if (!loggedIn(req)) return res.status(401).json({ error: 'Vui lòng đăng nhập.' });
    next();
  }
  app.get('/api/auth', (req, res) => {
    const authenticated = loggedIn(req);
    res.json({ configured: Boolean(store.get('admin')), authenticated, setupAllowed: !store.get('admin') && setupAllowed(req), employeeWorkspace: employeeAllowed(req), ...(authenticated ? { username: store.get('admin').username } : {}) });
  });
  app.post('/api/setup', (req, res) => {
    if (store.get('admin')) return res.status(409).json({ error: 'Tài khoản quản trị đã được thiết lập.' });
    if (!setupAllowed(req)) return res.status(403).json({ error: 'Thiết lập tài khoản tại http://localhost:' + port + ' trên Mac.' });
    const { username, password } = req.body || {};
    if (typeof username !== 'string' || !/^[\w.@-]{3,64}$/.test(username) || typeof password !== 'string' || password.length < 12 || password.length > 256) return res.status(400).json({ error: 'Username 3–64 ký tự (chữ, số, . @ _ -), mật khẩu 12–256 ký tự.' });
    store.set('admin', { username, password: passwordRecord(password) });
    const login = store.login();
    setCookie(req, res, login.token, login.expires);
    res.status(201).json({ username });
  });
  app.post('/api/login', async (req, res) => {
    // A global window also prevents bypass through proxy/header spoofing.
    const now = Date.now();
    const attempts = failedLogins.get('all') || { count: 0, until: now + 15 * 60_000 };
    if (attempts.until <= now) { attempts.count = 0; attempts.until = now + 15 * 60_000; }
    if (attempts.count >= 10) return res.status(429).json({ error: 'Quá nhiều lần thử. Vui lòng thử lại sau 15 phút.' });
    const { username, password } = req.body || {};
    const admin = store.get('admin');
    if (!admin) return res.status(503).json({ error: 'Tạo tài khoản trước tại localhost trên Mac.' });
    const validPassword = typeof password === 'string' && password.length <= 256 && checkPassword(password, admin.password);
    if (username !== admin.username || !validPassword) {
      attempts.count++;
      failedLogins.set('all', attempts);
      return res.status(401).json({ error: 'Username hoặc mật khẩu không đúng.' });
    }
    failedLogins.delete('all');
    const login = store.login();
    setCookie(req, res, login.token, login.expires);
    res.json({ username: admin.username });
  });
  app.post('/api/logout', requireLogin, (req, res) => {
    const token = sessionToken(req);
    push?.logout(token);
    store.logout(token);
    for (const stream of mediaStreams) if (stream.token === token) stream.controller.abort();
    for (const client of wss.clients) if (client.token === token) client.close(4001, 'Logged out');
    setCookie(req, res, '', 0);
    res.json({ ok: true });
  });
  if (options.allowSetup !== false) installEmployeeWorkspace(app, { store, teams, media, reviews, attachments, teamBrowser, operationLocks, setCookie, requireAdmin: requireLogin, requireSessionSudo, startEmployeeTeam, remapTeamGrant, probeTeamAgent: (req,res,agent,authorized,employeeId) => runAgentProbe(req,res,accounts.get(agent.accountId),agent,{authorized,employeeId}), archiveTeamTask: id => performSessionArchive(teamArchiveRecord(id), true), stopTeamTask: stopTeamSession, removeTeamTask: removeTeamSession, restoreTeamTask: restoreEmployeeTeamArchive, lifecycleBusy: id => archivePending.has(id), getAdmin: req => loggedIn(req) ? store.get('admin') : null, clearAdmin(req,res) { const token=sessionToken(req); if(token){ store.logout(token); push?.logout(token); for(const stream of mediaStreams) if(stream.token===token)stream.controller.abort(); for(const client of wss.clients)if(client.token===token)client.close(4001,'Logged out'); setCookie(req,res,'',0); } }, allowExecution: !windowsEnabled });
  app.use('/api', requireLogin);
  // Sudo secrets must never cross plaintext LAN or an unverified TLS hop.
  // Requests without passwords still use the normal authenticated transport.
  const archivePasswordTransportError = 'Mở lại phiên bằng HTTPS đến Agent Harbor hoặc trên localhost của máy chạy dịch vụ.';
  function archivePasswordTransport(req) {
    return Boolean(req.socket.encrypted || (loopback(req.socket.remoteAddress)
      && /^http:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/.test(req.get('origin') || '')
      && !['forwarded', 'x-forwarded-for', 'x-forwarded-proto', 'cf-connecting-ip'].some(name => req.headers[name])));
  }
  app.post(/^\/api\/(?:sessions|team-runs)\/[^/]+\/restore-archive\/?$/, (req, res, next) => {
    if (Object.hasOwn(req.body || {}, 'sudoPassword') && !archivePasswordTransport(req)) {
      delete req.body.sudoPassword;
      return res.status(403).json({ error: archivePasswordTransportError });
    }
    next();
  });
  function resumePasswordTransport(req) {
    if (archivePasswordTransport(req)) return true;
    const trusted = options.trustLoopbackHttpsProxy ?? process.env.HARBOR_TRUST_LOOPBACK_HTTPS_PROXY === '1';
    const publicOrigin = new URL(origin);
    return trusted && publicOrigin.protocol==='https:' && publicOrigin.origin===origin &&
      req.headers.origin===origin && req.headers.host===publicOrigin.host &&
      req.headers['x-forwarded-proto']==='https' && !Object.hasOwn(req.headers,'forwarded') &&
      loopback(req.socket.remoteAddress) && loopback(req.socket.localAddress) && loopback(server.address()?.address);
  }
  app.post(/^\/api\/(?:sessions|team-runs)\/[^/]+\/resume\/?$/, (req,res,next) => {
    if (Object.hasOwn(req.body||{},'sudoPassword') && !resumePasswordTransport(req)) {
      delete req.body.sudoPassword;
      return res.status(403).json({error:archivePasswordTransportError,code:'SUDO_TRANSPORT_REQUIRED'});
    }
    next();
  });
  app.put('/api/server-access', (req,res,next)=>{
    if(Object.hasOwn(req.body||{},'sudoPassword')&&!resumePasswordTransport(req)){
      delete req.body.sudoPassword;return res.status(403).json({error:archivePasswordTransportError,code:'SUDO_TRANSPORT_REQUIRED'});
    }
    next();
  });
  app.get('/api/version', async (_req, res) => res.json(await readVersion()));
  app.get('/api/notifications/completions', async (req, res) => {
    res.json({ events: await completionEvents(req.query.language) });
  });
  if (push) {
    app.get('/api/push/key', (_req, res) => res.json(push.key()));
    app.post('/api/push/subscriptions', (req, res, next) => {
      try { push.subscribe(req.body, sessionToken(req)); res.status(201).json({ ok: true }); void scanPush(); }
      catch (error) { next(error); }
    });
    app.post('/api/push/test', async (req, res) => {
      try { res.json(await push.testNotification(req.body?.endpoint, sessionToken(req))); }
      catch (error) { res.status(error.status || 500).json({ error: error.status ? error.message : 'Không thể thử thông báo.' }); }
    });
    app.delete('/api/push/subscriptions', (req, res) => {
      push.remove(req.body?.endpoint);
      res.json({ ok: true });
    });
    app.get('/api/push/target/:handle', (req, res) => {
      const destination = push.resolve(req.params.handle);
      if (!destination) return res.status(404).json({ error: 'Phiên trong thông báo không còn khả dụng.' });
      res.json(destination);
    });
  }
  app.get('/api/servers', (_req, res) => res.json(servers.list()));
  app.post('/api/servers/identity-file/select', async (req, res) => {
    try { res.json(await (options.chooseFile || chooseNativeFile)(req.body?.path)); }
    catch (error) { res.status(400).json({ error: error.message }); }
  });
  app.post('/api/servers/local', (_req, res) => res.status(201).json(servers.addLocal()));
  app.post('/api/servers', (req, res) => { try { res.status(201).json(servers.save(req.body || {})); } catch (error) { res.status(error.status || 400).json({ error: error.message }); } });
  app.put('/api/servers/:id', (req, res) => { try { res.json(servers.save(req.body || {}, req.params.id)); } catch (error) { res.status(error.status || 400).json({ error: error.message }); } });
  app.delete('/api/servers/:id', (req, res) => { if (!servers.remove(req.params.id)) return res.status(404).json({ error: 'Không gỡ được máy chủ này.' }); res.json({ ok: true }); });
  app.post('/api/servers/:id/check', async (req, res) => { try { res.json(await servers.check(req.params.id)); } catch (error) { res.status(error.status || 502).json({ error: error.message }); } });
  const blockedPreviewPorts = [port, localPort].filter(Boolean);
  installWebPreview(app, { requireLogin, loggedInToken: sessionToken, authorized: token => store.authorized(token), sessionFor: sessionForTools, servers, blockedPorts: blockedPreviewPorts });
  app.use('/api', async (req, res, next) => {
    const id = req.headers['x-harbor-server'];
    if (!id || id === 'local') return next();
    if (/^\/team-runs\/[^/]+\/browser\/stream\/?$/.test(req.path)) return res.status(409).json({error:'Browser realtime chỉ dùng kết nối trực tiếp; sử dụng fallback.'});
    if (/^\/attachments\/(?:stage-binary|stage\/[^/]+\/media\/stream)\/?$/.test(req.path) || /^\/session-tools\/[^/]+\/media\/(?:stream|thumbnail)\/?$/.test(req.path)) return res.status(404).json({ error: 'Không tìm thấy API.' });
    if (typeof id !== 'string' || !servers.get(id)) return res.status(404).json({ error: 'Không tìm thấy máy chủ đã chọn.' });
    const forwardHost = req.method === 'POST' && /^\/attachments\/stage\/?$/.test(req.path) && req.body?.device === 'host' && req.body.rootHost === true;
    try {
      if (/^\/session-archives\/[^/]+\/output$/.test(req.path) || /^\/session-tools\/[^/]+\/media(?:\/read)?$/.test(req.path)) res.set('Cache-Control', 'no-store');
      const forward = body => servers.request(id, { path: req.originalUrl, method: req.method, ...(body === undefined ? {} : { body }) });
      const response = forwardHost
        ? await attachments.forwardHost(req.body, forward)
        : await forward(req.body);
      if (req.path === '/overview' && response.status === 200) Object.assign(response.body, { accessUrl: origin, vpnOnly: process.env.VPN_ONLY === '1', server: { id, name: servers.get(id).name, type: 'ssh' } });
      res.status(response.status === 401 ? 502 : response.status).json(response.status === 401 ? { error: 'Phiên SSH đã hết hiệu lực. Kết nối lại máy chủ.' } : response.body);
    } catch (error) {
      res.status(error.status || (forwardHost ? 400 : 502))
        .json({ error: forwardHost && error.code ? 'Không lưu được tệp hoặc thư mục.' : error.message });
    } finally { if (req.body && (req.path==='/server-access' || req.method==='POST' && /^\/(?:sessions|team-runs)\/[^/]+\/resume\/?$/.test(req.path))) delete req.body.sudoPassword; }
  });
  app.get('/api/server-access', (_req,res)=>res.json(serverAccessStatus(terminals.list())));
  app.put('/api/server-access', async(req,res)=>{
    let password=req.body?.sudoPassword;
    if(req.body)delete req.body.sudoPassword;
    if(typeof req.body?.enabled!=='boolean')return res.status(400).json({error:'Tùy chọn quyền máy chủ không hợp lệ.'});
    if(hostAccessTransition)return res.status(409).json({error:'Đang cập nhật quyền máy chủ.',code:'SUDO_POLICY_BUSY'});
    hostAccessTransition=true;
    const requestedBefore=store.get(hostAccessKey)===true;let enabledHere=false;
    try {
      if(req.body.enabled) {
        if(hostAccess.snapshot().enabled)return res.json({...serverAccessStatus(),updating:false});
        const candidates=teams.list().filter(run=>run.canContinue);
        // Never inject or change privileges during a real in-flight request.
        if(candidates.some(run=>['running','pausing'].includes(run.status)||teams.promptQueue(run.sessionId).read().active))throw serverAccessError('Đợi các phiên Team đang xử lý xong rồi bật quyền máy chủ.','SUDO_POLICY_BUSY');
        await hostAccess.enable(password,{isAuthorized:()=>loggedIn(req)&&!closing});
        enabledHere=true;password=null;
        if(candidates.some(run=>{const latest=teams.get(run.sessionId);return latest&&(['running','pausing'].includes(latest.status)||teams.promptQueue(run.sessionId).read().active);}))throw serverAccessError('Team vừa bắt đầu một yêu cầu. Thử bật quyền sau.','SUDO_POLICY_BUSY');
        const pending=[], unsupported=[];
        for(const run of candidates){
          if(!['idle','paused'].includes(run.status)||!run.hasTerminal)continue;
          if(run.employeeRestricted) { try { teams.syncEmployeeMemberAccess(run.sessionId); } catch { unsupported.push(run.name);continue; } }
          const entry=teams.serverAccess(run.sessionId);
          if(!entry.supported){unsupported.push(run.name);continue;}
          if(['idle','paused'].includes(run.status)&&run.hasTerminal)await syncTeamAccess(run.sessionId,true);
          // Saved sessions acquire a fresh broker automatically when reopened.
        }
        for(const row of terminals.list().filter(row=>row.kind==='agent'&&row.status==='running')){
          const entry=terminals.serverAccess(row.id);
          if(!entry.supported){unsupported.push(row.name);continue;}
          if(!entry.bridge){terminals.applyServerAccess(row.id,true);pending.push(row.name);continue;}
          const grant=await newTerminalGrant(()=>row.id);
          try{const applied=terminals.applyServerAccess(row.id,true,grant.environment);sudoSessions.get(row.id)?.close();sudoSessions.set(row.id,grant);if(applied.pending)pending.push(row.name);}
          catch(error){grant.close();throw error;}
        }
        store.set(hostAccessKey,true);
        return res.json({...serverAccessStatus(),updating:false,pendingCount:pending.length,unsupportedCount:unsupported.length});
      }
      hostAccess.disable();
      store.set(hostAccessKey,false);
      for(const [id] of [...sudoSessions])revokeSudo(id);
      for(const run of teams.list().filter(run=>run.canContinue)) {
        try{teams.applyServerAccess(run.sessionId,false);}catch{}
      }
      let pendingCount=0;
      for(const row of terminals.list().filter(row=>row.kind==='agent')){
        try{if(terminals.applyServerAccess(row.id,false).pending)pendingCount++;}catch{}
      }
      res.json({...serverAccessStatus(),updating:false,pendingCount});
    }catch(error){
      if(req.body.enabled&&enabledHere){
        hostAccess.disable();
        store.set(hostAccessKey,requestedBefore);
        for(const [id] of [...sudoSessions])revokeSudo(id);
        for(const run of teams.list().filter(run=>run.canContinue))try{teams.applyServerAccess(run.sessionId,false);}catch{}
        for(const row of terminals.list().filter(row=>row.kind==='agent'))try{terminals.applyServerAccess(row.id,false);}catch{}
      } else if(req.body.enabled&&!hostAccess.snapshot().enabled) { /* desired intent remains for explicit reauthentication */ }
      resumeResponseError(res,error);
    }finally{password=null;hostAccessTransition=false;}
  });
  const pendingRemovals = () => store.get('pendingAccountRemovals') || [];
  function operationLocks() {
    const ids = new Set(accountLocks);
    const transitional = [...archivePendingAccounts.values()].flat();
    for (const row of terminals.listArchives()) if (row.status === 'archiving') transitional.push(row.accountId);
    for (const run of teams.records()) if (['archiving', 'restoring'].includes(teams.archiveStatus(run.sessionId))) transitional.push(...run.accountIds);
    for (const id of transitional.filter(Boolean)) {
      ids.add(id);
      const account = accounts.get(id);
      if (account) for (const profile of accounts.family(account)) ids.add(profile.id);
    }
    for (const id of pendingRemovals()) {
      const account = accounts.get(id);
      if (account) for (const profile of accounts.family(account)) ids.add(profile.id);
    }
    return ids;
  }
  const archiveError = (status, message, code) => Object.assign(new Error(message), { status, code });
  const archiveBusy = () => archiveError(409, 'Phiên đang được cập nhật. Thử lại sau.');
  const archiveMissing = () => archiveError(404, 'Không tìm thấy phiên lưu trữ.');
  let verifyInFlight = false, archiveFailures = 0, archiveResetAt = 0;
  async function verifyArchivePassword(req) {
    let password = req.body?.sudoPassword;
    if (req.body) delete req.body.sudoPassword;
    try {
      if (typeof password !== 'string' || !password || password.length > 1024 || /[\r\n\0]/.test(password)) {
        throw archiveError(400, 'Nhập mật khẩu của tài khoản chạy agent trên máy chủ đang thực thi.');
      }
      const now = Date.now();
      if (archiveResetAt <= now) { archiveFailures = 0; archiveResetAt = now + 15 * 60_000; }
      if (archiveFailures >= 5) throw archiveError(429, 'Quá nhiều lần thử. Vui lòng thử lại sau 15 phút.');
      if (verifyInFlight) throw archiveBusy();
      verifyInFlight = true;
      try {
        if (await (options.verifyArchiveSudoPassword || verifySudoPassword)(password) !== true) throw new Error();
      } catch (error) {
        if (error.code === 'SUDO_SETUP_REQUIRED') throw archiveError(409, error.message, error.code);
        archiveFailures++;
        throw archiveError(403, 'Mật khẩu máy chủ không đúng hoặc tài khoản thực thi không có quyền sudo.');
      } finally { verifyInFlight = false; }
      archiveFailures = 0;
      if (!loggedIn(req)) throw archiveError(401, 'Vui lòng đăng nhập.');
      if (closing) throw archiveError(503, 'Dịch vụ đang dừng. Thử lại sau.');
    } finally { password = null; }
  }
  const archiveResponseError = (res, error) => {
    const expected = error.status >= 400 && error.status < 500;
    const message = expected || error.code === 'SUDO_SETUP_REQUIRED'
      ? error.message
      : 'Không cập nhật được phiên lưu trữ. Kiểm tra checkpoint và thử lại.';
    res.status(error.status || 409).json({ error: message, ...(expected && error.code && { code: error.code }), ...(expected && Array.isArray(error.replacementsRequired) && { replacementsRequired: error.replacementsRequired }) });
  };
  function disconnectArchived(ids) {
    for (const ws of wss.clients) if (!ws.serverId && (ids.has(ws.sessionId) || ids.has(ws.teamRunId))) {
      if (ws.sessionId && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 'lifecycle', action: 'stop' }));
      ws.close(4003, 'Session archived');
    }
  }
  async function performSessionArchive(row, team) {
    if (!row) throw archiveError(404, 'Không tìm thấy phiên hỗ trợ lưu trữ.');
    const id = team ? row.sessionId : row.id, terminalId = team ? row.terminalId || row.sessionId : id;
    const ids = new Set([id, terminalId]);
    if (archivePending.has(id)) throw archiveBusy();
    const captureScope = mediaScope(id);
    for (const key of ids) archivePending.add(key);
    archivePendingAccounts.set(id, team ? row.accountIds || [] : [row.accountId]);
    try {
      if (captureScope && !captureScope.archived) await media.capture(captureScope, true);
      const result = team ? await teams.archive(id) : await terminalPrompts.archiveSession(id, () => terminals.archive(id));
      disconnectArchived(ids);
      revokeSudo(terminalId);
      if (id !== terminalId) revokeSudo(id);
      return result;
    } catch (error) {
      if (!team && archiveTerminal(id)) disconnectArchived(ids);
      throw error;
    } finally {
      for (const key of ids) archivePending.delete(key);
      archivePendingAccounts.delete(id);
    }
  }
  async function restoreEmployeeTeamArchive(id) {
    if (archivePending.has(id)) throw archiveBusy();
    if (teams.archiveRequiresSudo(id) && !teams.records().some(row=>row.sessionId===id&&row.employeeRestricted&&row.employeeTeamPolicy)) throw archiveError(409, 'Phiên yêu cầu khôi phục từ Admin.');
    const options = teams.archiveRestoreOptions(id);
    if (options.replacementsRequired?.length) throw archiveError(409, 'Cần chọn agent thay thế tại Admin.');
    archivePending.add(id);
    try {
      const locks = operationLocks();
      for (const active of terminals.list()) if (active.accountId && active.status === 'running' && ['login','logout','check','install'].includes(active.kind)) locks.add(active.accountId);
      if (terminals.list().filter(item => item.status === 'running').length >= 32) throw archiveError(409, 'Tối đa 32 phiên đang chạy.');
      return await teams.restoreArchive(id, { accountLocks: locks, replacements: {} });
    } finally { archivePending.delete(id); }
  }
  function registerArchiveRoutes() {
    app.get('/api/session-archives', (_req, res) => res.json({ terminals: terminals.listArchives(), teams: teams.listArchives() }));
    app.get('/api/session-archives/:id/output', (req, res) => {
      res.set('Cache-Control', 'no-store');
      try {
        if (archivePending.has(req.params.id)) throw archiveBusy();
        const raw = req.query.before;
        if (raw !== undefined && (typeof raw !== 'string' || !/^\d{1,8}$/.test(raw))) throw archiveError(400, 'Vị trí lịch sử không hợp lệ.');
        res.json(terminals.archivedOutput(req.params.id, raw === undefined ? undefined : Number(raw)));
      } catch (error) { archiveResponseError(res, error); }
    });
    app.get('/api/session-archives/teams/:id/conversation', (req, res) => {
      res.set('Cache-Control', 'no-store');
      try {
        if (archivePending.has(req.params.id)) throw archiveBusy();
        const raw = req.query.before;
        if (raw !== undefined && (typeof raw !== 'string' || !/^\d{1,8}$/.test(raw))) throw archiveError(400, 'Vị trí lịch sử không hợp lệ.');
        res.json(teams.archivedConversation(req.params.id, raw === undefined ? undefined : Number(raw)));
      } catch (error) { archiveResponseError(res, error); }
    });
    for (const [prefix, team] of [['/api/sessions/:id', false], ['/api/team-runs/:id', true]]) {
      // In particular, the old /resume, /configuration, /messages and queue entry points
      // must not rehydrate or mutate an archive without the restore credential.
      app.use(prefix, (req, res, next) => {
        const run = team ? teamArchiveRecord(req.params.id) : null;
        const id = run?.sessionId || req.params.id;
        if (archivePending.has(id)) return archiveResponseError(res, archiveBusy());
        const archived = team ? isTeamArchived(run) : archiveTerminal(id);
        if (archived && !['/archive', '/restore-archive'].includes(req.path) && !(req.method === 'DELETE' && req.path === '/')) {
          return archiveResponseError(res, archiveError(409, 'Phiên đã lưu trữ. Hãy mở lại phiên trước.'));
        }
        next();
      });
      app.post(prefix + '/archive', async (req, res) => {
        const row = team ? teamArchiveRecord(req.params.id) : [...terminals.records(), ...terminals.listArchives()].find(item => item.id === req.params.id && item.kind === 'agent');
        try { res.json(await performSessionArchive(row, team)); }
        catch (error) { archiveResponseError(res, error); }
      });
      app.get(prefix + '/restore-archive', (req, res) => {
        res.set('Cache-Control', 'no-store');
        try {
          const result=team?teams.archiveRestoreOptions(req.params.id):{requiresSudo:terminals.archiveRequiresSudo(req.params.id)};res.json({...result,requiresSudo:result.requiresSudo&&!hostAccess.snapshot().enabled});
        }
        catch (error) { archiveResponseError(res, error); }
      });
      app.post(prefix + '/restore-archive', async (req, res) => {
        const id = req.params.id;
        try {
          const row = team ? teamArchiveRecord(id) : terminals.listArchives().find(item => item.id === id);
          if (!row || team && !isTeamArchived(row) || team && row.sessionId !== id) throw archiveMissing();
          if (archivePending.has(id)) throw archiveBusy();
          const replacements = req.body?.replacements;
          if (replacements !== undefined && (!team || !replacements || typeof replacements !== 'object' || Array.isArray(replacements)
            || Object.keys(replacements).length > 10 || Object.entries(replacements).some(([key, value]) => key.length > 128 || typeof value !== 'string' || !value || value.length > 128))) {
            throw archiveError(400, 'Danh sách agent thay thế không hợp lệ.');
          }
          archivePending.add(id);
          try {
            // This policy is derived from saved server state, not client input.
            const requiresSudo = team ? teams.archiveRequiresSudo(id) : terminals.archiveRequiresSudo(id);
            if (requiresSudo && !hostAccess.snapshot().enabled) {
              if (!archivePasswordTransport(req)) throw archiveError(403, archivePasswordTransportError);
              await verifyArchivePassword(req);
            }
            else if (req.body) delete req.body.sudoPassword;
            const locks = operationLocks();
            for (const active of terminals.list()) if (active.accountId && active.status === 'running' && ['login', 'logout', 'check', 'install'].includes(active.kind)) locks.add(active.accountId);
            if (terminals.list().filter(item => item.status === 'running').length >= 32) throw archiveError(409, 'Tối đa 32 phiên đang chạy.');
            if (!team && locks.has(row.accountId)) throw archiveError(409, 'Tài khoản đang được xử lý. Hoàn tất rồi tiếp tục phiên.');
            const enabled=desiredServerAccess(team&&row.employeeRestricted===true&&row.employeeTeamPolicy!==true);
            let grant;
            try{
              if(enabled&&!team){
                if(row.provider!=='shell'&&accounts.get(row.accountId||`mac-${row.provider}`)?.connectionMode==='api')throw serverAccessError('Agent API trực tiếp chưa hỗ trợ sudo máy chủ.','SUDO_UNSUPPORTED');
                grant=await newTerminalGrant(()=>id);
              }
              if(enabled&&team&&row.members?.some(member=>member.connectionMode==='api'))throw serverAccessError('Team API trực tiếp chưa hỗ trợ sudo máy chủ.','SUDO_UNSUPPORTED');
              const result = team
                ? await teams.restoreArchive(id, { replacements: replacements || {}, accountLocks: locks })
                : await terminals.restoreArchive(id, { accountLocks: locks,serverAccess:enabled,sudoEnvironment:grant?.environment });
              if(grant){sudoSessions.set(id,grant);grant=null;}
              if(enabled&&team)await syncTeamAccess(id,true);
              res.json(result?.session ? result : { session: result });
            }finally{grant?.close();}
          } finally { archivePending.delete(id); }
        } catch (error) { archiveResponseError(res, error); }
        finally { if (req.body) delete req.body.sudoPassword; }
      });
    }
  }
  registerArchiveRoutes();
  function finishRemoval(account, family = accounts.family(account)) {
    const result = accounts.snapshot(account);
    delete result.archivedAt;
    result.status = 'logged-out';
    if (account.system) { store.set('pendingAccountRemovals', pendingRemovals().filter(id => id !== account.id)); return result; }
    const ids = new Set(family.map(profile => profile.id));
    teams.folders.detachAccounts([...ids], () => {
      const completed = store.get('completedAccountRemovals') || {};
      for (const profile of family) { const archived = accounts.archive(profile); completed[profile.id] = archived.archivedAt; }
      store.set('completedAccountRemovals', completed);
      store.set('pendingAccountRemovals', pendingRemovals().filter(id => !ids.has(id)));
    });
    accounts.removeProfiles(family);
    return result;
  }
  async function finishPendingRemovals() {
    for (const id of pendingRemovals()) {
      const account = accounts.get(id);
      if (!account || account.archivedAt) { store.set('pendingAccountRemovals', pendingRemovals().filter(value => value !== id)); continue; }
      if ((await accounts.check(account)).status === 'logged-out') finishRemoval(account);
    }
    const sessions = terminals.list();
    for (const account of accounts.list(true).filter(profile => profile.archivedAt)) {
      if (!accounts.get(account.id)) continue;
      const completed = (store.get('completedAccountRemovals') || {})[account.id] === account.archivedAt;
      const family = completed ? [account] : accounts.family(account);
      if (family.some(profile => operationLocks().has(profile.id) || teams.busy(profile.id) || sessions.some(session => session.accountId === profile.id && (session.status === 'running' || session.statusKnown === false)))) continue;
      finishRemoval(account, family);
    }
  }
  app.use('/api/team-runs/:id', (req, res, next) => {
    const id = req.params.id;
    if (['POST', 'PUT', 'DELETE'].includes(req.method)) res.on('finish', () => {
      if (res.statusCode < 400 && teams.get(id)) teams.touch(id);
    });
    next();
  });
  app.get('/api/team-runs/:id/browser/stream', async (req,res) => {
    if (!teamBrowser) return res.status(404).json({error:'Browser đang tạm tắt.'});
    try { await teamBrowser.stream(req.params.id,res,()=>loggedIn(req)); }
    catch(e){if(!res.headersSent&&!res.destroyed)res.status(e.status||400).json({error:e.status?e.message:'Browser không khả dụng.'});}
  });
  app.get('/api/team-runs/:id/browser', async (req,res) => {
    if (!teamBrowser) return res.status(404).json({error:'Browser đang tạm tắt.'});
    try { res.set('Cache-Control','no-store').json(await teamBrowser.run(req.params.id,{action:'snapshot'})); }
    catch(e){res.status(e.status||400).json({error:e.status?e.message:'Browser không khả dụng.'});}
  });
  app.post('/api/team-runs/:id/browser', async (req,res) => {
    if (!teamBrowser) return res.status(404).json({error:'Browser đang tạm tắt.'});
    try { res.set('Cache-Control','no-store').json(await teamBrowser.run(req.params.id,req.body)); }
    catch(e){res.status(e.status||400).json({error:e.status?e.message:'Browser không khả dụng.'});}
  });
  app.get('/api/accounts', async (req, res) => {
    await finishPendingRemovals();
    const authenticating = new Set(accountLocks);
    for (const session of terminals.list()) if (session.status === 'running' && ['login', 'logout', 'check', 'install'].includes(session.kind)) authenticating.add(session.accountId);
    const profiles = accounts.list();
    for (let offset = 0; offset < profiles.length; offset += 4) await Promise.all(profiles.slice(offset, offset + 4).filter(account => !authenticating.has(account.id)).map(async account => {
      if (accountLocks.has(account.id)) return;
      accountLocks.add(account.id);
      try { await accounts.ensureStatus(account); }
      finally { accountLocks.delete(account.id); }
    }));
    const busy = operationLocks(), authenticationBusy = operationLocks(), sessions = terminals.list();
    for (const session of sessions) if (session.status === 'running' && ['login', 'logout', 'check', 'install'].includes(session.kind)) authenticationBusy.add(session.accountId);
    for (const session of sessions) if (session.kind !== 'team' && (session.status === 'running' || session.statusKnown === false)) busy.add(session.accountId);
    for (const run of teams.list(sessions)) if (['running', 'idle', 'paused', 'pausing'].includes(run.status) || run.pending || sessions.some(session => session.id === run.terminalId && session.statusKnown === false)) for (const id of run.accountIds) busy.add(id);
    res.json(accounts.list().map(account => ({ ...accounts.snapshot(account), authenticationBusy: authenticationBusy.has(account.id), busy: accounts.family(account).some(profile => busy.has(profile.id)) })));
  });
  app.get('/api/accounts/:id/usage', async (req, res) => {
    if (!accounts.get(req.params.id)) return res.status(404).json({ error: 'Không tìm thấy tài khoản.' });
    if (accountLocks.has(req.params.id) || terminals.list().some(session => session.accountId === req.params.id && session.status === 'running' && ['login', 'logout', 'check', 'install'].includes(session.kind))) return res.status(409).json({ error: 'Tài khoản đang xác thực hoặc kiểm tra. Hoàn tất rồi làm mới usage.' });
    accountLocks.add(req.params.id);
    try { res.json((await usage(req.params.id, true))[0]); }
    finally { accountLocks.delete(req.params.id); }
  });
  app.post('/api/accounts', (req, res) => {
    sendSetupProgress(req, res, progress => accounts.snapshot(accounts.create(req.body || {}, account => operationLocks().has(account.id) || teams.busy(account.id) || terminals.list().some(row => row.accountId === account.id && row.status === 'running'), progress)), 201);
  });
  app.post('/api/accounts/:id/install', (req, res) => {
    const account = accounts.get(req.params.id); if (!account) return res.status(404).json({ error: 'Không tìm thấy tài khoản.' });
    const sessions = terminals.list();
    if (operationLocks().has(account.id) || teams.busy(account.id) || sessions.some(row => row.accountId === account.id && row.status === 'running')) return res.status(409).json({ error: 'Dừng các phiên đang dùng hồ sơ trước khi cài đè CLI.' });
    if (sessions.filter(row => row.status === 'running').length >= 32) return res.status(409).json({ error: 'Tối đa 32 phiên đang chạy.' });
    sendSetupProgress(req, res, progress => startCliInstaller({ account, command: req.body?.command, dataDir, accounts, terminals, progress }), 201);
  });
  app.put('/api/accounts/:id/resources', (req, res) => {
    const account = accounts.get(req.params.id);
    if (!account) return res.status(404).json({ error: 'Không tìm thấy tài khoản.' });
    if (operationLocks().has(account.id) || teams.busy(account.id) || terminals.list().some(row => row.accountId === account.id && (row.status === 'running' || row.statusKnown === false))) return res.status(409).json({ error: 'Dừng phiên đang dùng hồ sơ trước khi đổi tài nguyên.' });
    sendSetupProgress(req, res, progress => accounts.snapshot(accounts.configureResources(account, req.body, progress)));
  });
  app.put('/api/accounts/:id/profile-json', (req, res) => {
    const account = accounts.get(req.params.id); if (!account) return res.status(404).json({ error: 'Không tìm thấy tài khoản.' });
    if (operationLocks().has(account.id) || teams.busy(account.id) || terminals.list().some(row => row.accountId === account.id && row.status === 'running')) return res.status(409).json({ error: 'Dừng các phiên đang dùng hồ sơ trước khi nhập JSON.' });
    try {
      const updated = accounts.configureProfileJson(account, req.body || {});
      store.set(`usageSince:${account.id}`, Date.now()); res.json(accounts.snapshot(updated));
    } catch (error) { res.status(400).json({ error: error.code ? 'Không lưu được file cấu hình hồ sơ.' : error.message }); }
  });
  app.put('/api/accounts/:id/connection', (req, res) => {
    const account = accounts.get(req.params.id); if (!account) return res.status(404).json({ error: 'Không tìm thấy tài khoản.' });
    if (operationLocks().has(account.id) || teams.busy(account.id) || terminals.list().some(row => row.accountId === account.id && row.status === 'running')) return res.status(409).json({ error: 'Dừng các phiên đang dùng hồ sơ trước khi đổi key/model.' });
    try { const updated = accounts.configureConnection(account, req.body || {}); store.set(`usageSince:${account.id}`, Date.now()); res.json(accounts.snapshot(updated)); } catch (error) { res.status(400).json({ error: error.message }); }
  });
  app.get('/api/accounts/:id/models', async (req, res) => {
    const account = accounts.get(req.params.id);
    if (!account) return res.status(404).json({ error: 'Không tìm thấy tài khoản.' });
    try { res.json(await accountModels.catalog(account, req.query.model)); }
    catch (error) { res.status(error.status || 503).json({ error: error.message }); }
  });
  app.put('/api/accounts/:id/model-settings', async (req, res) => {
    const account = accounts.get(req.params.id);
    if (!account) return res.status(404).json({ error: 'Không tìm thấy tài khoản.' });
    if (operationLocks().has(account.id)) return res.status(409).json({ error: 'Tài khoản đang xác thực. Hoàn tất rồi đổi model/effort.' });
    try { res.json(await accountModels.update(account, req.body || {})); }
    catch (error) { res.status(error.status || 400).json({ error: error.message }); }
  });
  app.get('/api/accounts/:id/login-command', (req, res) => {
    const account = accounts.get(req.params.id);
    if (!account) return res.status(404).json({ error: 'Không tìm thấy tài khoản.' });
    if (account.archivedAt) return res.status(404).json({ error: 'Không tìm thấy tài khoản.' });
    try { res.json({ command: accounts.loginCommand(account, req.query.platform), path: accounts.configPath(account), provider: account.provider, platform: req.query.platform || (process.platform === 'win32' ? 'windows' : process.platform === 'darwin' ? 'macos' : 'linux') }); }
    catch (error) { res.status(400).json({ error: error.message }); }
  });
  app.post('/api/accounts/:id/check', async (req, res) => {
    const account = accounts.get(req.params.id);
    if (!account) return res.status(404).json({ error: 'Không tìm thấy tài khoản.' });
    if (accountLocks.has(account.id) || terminals.list().some(row => row.accountId === account.id && row.kind === 'install' && row.status === 'running')) return res.status(409).json({ error: 'Tài khoản đang được xử lý. Vui lòng thử lại.' });
    accountLocks.add(account.id);
    try {
      const status = await accounts.check(account);
      const updated = status.status === 'logged-out' && pendingRemovals().includes(account.id) ? finishRemoval(account) : accounts.snapshot(account);
      res.json(updated);
    }
    finally { accountLocks.delete(account.id); }
  });
  // Explicit health probe, separate from cached sign-in checks. Employee calls
  // enter only through the scoped workspace route and receive a redacted result.
  // The per-account lock prevents simultaneous login/logout/config writes.
  let activeProbes=0;
  const employeeProbeUsers=new Map(), employeeProbeAccounts=new Map();
  async function runAgentProbe(req,res,account,agent=null,{authorized=()=>loggedIn(req),employeeId=null}={}) {
    if(!account||account.archivedAt)return res.status(404).json({error:'Không tìm thấy tài khoản.'});
    if(activeProbes>=3||operationLocks().has(account.id)||terminals.list().some(row=>row.accountId===account.id&&['login','logout','install','check'].includes(row.kind)&&row.status==='running'))
      return res.status(409).json({error:'Agent đang được xử lý. Thử lại sau.'});
    if(!authorized())return res.status(403).json({error:'Không được cấp quyền kiểm tra agent.'});
    if(employeeId){
      const now=Date.now();
      for(const [id,row] of employeeProbeUsers)if(row.until<=now)employeeProbeUsers.delete(id);
      for(const [id,until] of employeeProbeAccounts)if(until<=now)employeeProbeAccounts.delete(id);
      const budget=employeeProbeUsers.get(employeeId)||{count:0,until:now+60_000};
      if(budget.count>=10||employeeProbeAccounts.has(account.id))return res.status(429).json({error:'Vừa kiểm tra agent. Vui lòng thử lại sau ít giây.'});
      budget.count++;employeeProbeUsers.set(employeeId,budget);employeeProbeAccounts.set(account.id,now+15_000);
    }
    const abort=new AbortController(),onClose=()=>{if(!res.writableEnded)abort.abort();};
    res.on('close',onClose);activeProbes++;accountLocks.add(account.id);
    try {
      if(!agent)await accounts.check(account);
      if(abort.signal.aborted)return;
      if(!authorized())return res.status(403).json({error:'Không được cấp quyền kiểm tra agent.'});
      const probe=await probeAgent({account,agent,accounts,apiFetch:options.apiFetch,runtimeFactory:options.probeRuntimeFactory,signal:abort.signal});
      if(res.destroyed)return;
      if(!authorized())return res.status(403).json({error:'Không được cấp quyền kiểm tra agent.'});
      if(employeeId){const {status,verified,reason,latencyMs,checkedAt}=probe;return res.json({probe:{status,verified,reason,latencyMs,checkedAt}});}
      res.json({probe,...(!agent?{account:accounts.snapshot(account)}:{})});
    }catch(error){if(!res.destroyed)res.status(error.status||400).json({error:error.status?error.message:'Không kiểm tra được agent.'});}
    finally {res.off('close',onClose);accountLocks.delete(account.id);activeProbes--;}
  }
  app.post('/api/accounts/:id/probe',(req,res)=>runAgentProbe(req,res,accounts.get(req.params.id)));
  app.post('/api/agents/:id/probe',(req,res)=>{
    try{
      const agent=teams.library(req.query.teamId,false,{resources:false,diagnostics:false}).agents.find(row=>row.id===req.params.id);
      if(!agent||agent.metadataPending)return res.status(404).json({error:'Không tìm thấy cấu hình agent hợp lệ.'});
      return runAgentProbe(req,res,accounts.get(agent.accountId),agent);
    }catch(error){res.status(error.status||400).json({error:error.status?error.message:'Không đọc được cấu hình Team.'});}
  });
  // Computer Use setup is explicitly admin-only. No employee route proxies it.
  function computerUseTarget(req) {
    const agent = teams.library(req.query.teamId, false, { resources: false, diagnostics: false }).agents.find(row => row.id === req.params.id);
    const account = agent && !agent.metadataPending && accounts.get(agent.accountId);
    if (!account || account.archivedAt) return null;
    return { account, input: { profile: accounts.configPath(account), provider: account.provider, connectionMode: account.connectionMode, system: account.system, command: accounts.cliCommand(account) } };
  }
  app.get('/api/agents/:id/computer-use', (req, res) => {
    try {
      const target = computerUseTarget(req);
      if (!target) return res.status(404).json({ error: 'Không tìm thấy agent hợp lệ.' });
      res.set('Cache-Control', 'no-store').json(computerUseStatus(target.input));
    } catch { res.status(400).json({ error: 'Không kiểm tra được Computer Use.' }); }
  });
  app.post('/api/agents/:id/computer-use', async (req, res) => {
    let target;
    try { target = computerUseTarget(req); } catch {}
    if (!target) return res.status(404).json({ error: 'Không tìm thấy agent hợp lệ.' });
    if (req.body?.confirmed !== true) return res.status(400).json({ error: 'Cần xác nhận thiết lập Computer Use.' });
    const { account, input } = target;
    if (!loggedIn(req)) return res.sendStatus(401);
    const status = computerUseStatus(input);
    if (status.configured) return res.json(status);
    if (!status.canPrepare) return res.status(409).json({ error: 'Bật Computer Use trên ChatGPT Desktop của máy chủ trước.' });
    if (operationLocks().has(account.id) || teams.busy(account.id) || terminals.list().some(row => row.accountId === account.id && (row.status === 'running' || row.statusKnown === false))) return res.status(409).json({ error: 'Dừng các phiên dùng agent này trước khi thiết lập plugin.' });
    accountLocks.add(account.id);
    try { res.json(await prepareComputerUse(input)); }
    catch { res.status(409).json({ error: 'Chưa cài được plugin. Kiểm tra lại Desktop và cấu hình agent; không thay đổi quyền hệ thống.' }); }
    finally { accountLocks.delete(account.id); }
  });
  for (const action of ['login', 'logout']) app.post(`/api/accounts/:id/${action}`, async (req, res) => {
    const account = accounts.get(req.params.id);
    if (!account) return res.status(404).json({ error: 'Không tìm thấy tài khoản.' });
    if (action === 'logout' && req.body?.confirmed !== true) return res.status(400).json({ error: 'Cần xác nhận đăng xuất tài khoản.' });
    if (account.archivedAt) return res.status(404).json({ error: 'Không tìm thấy tài khoản.' });
    const affected = action === 'logout' ? accounts.family(account) : [account], locks = operationLocks();
    const sessions = terminals.list(), runs = teams.list();
    if (affected.some(profile => locks.has(profile.id) || teams.busy(profile.id) || sessions.some(row => row.accountId === profile.id && row.kind !== 'team' && (row.status === 'running' || row.statusKnown === false)) || runs.some(run => run.accountIds.includes(profile.id) && sessions.some(row => row.id === run.terminalId && row.statusKnown === false)))) return res.status(409).json({ error: 'Agent hoặc bản clone đang có phiên hoạt động. Dừng phiên đó trước khi đổi đăng nhập.' });
    for (const profile of affected) accountLocks.add(profile.id);
    try {
      if (account.authMode === 'api-key') {
        if (action === 'login') return res.status(400).json({ error: 'Cập nhật API Key trong cấu hình kết nối.' });
        const status = await accounts.logout(account), updated = finishRemoval(account);
        if (account.system) store.set(`usageSince:${account.id}`, Date.now());
        return res.json({ account: { ...updated, ...status }, removed: !account.system });
      }
      if (action === 'logout' && (await accounts.check(account)).status === 'logged-out') {
        const updated = finishRemoval(account);
        return res.json({ account: updated, removed: !account.system });
      }
      if (action === 'logout') {
        const status = await accounts.logout(account);
        if (account.system) store.set(`usageSince:${account.id}`, Date.now());
        const updated = status.status === 'logged-out' ? finishRemoval(account) : accounts.snapshot(account);
        return res.json({ account: { ...updated, ...status }, removed: !account.system && status.status === 'logged-out' });
      }
      if (terminals.list().filter(row => row.status === 'running').length >= 32) return res.status(409).json({ error: 'Tối đa 32 phiên đang chạy.' });
      const session = terminals.create({ name: `${action === 'login' ? 'Đăng nhập' : 'Đăng xuất'} ${providers[account.provider].name} · ${account.name}`.slice(0, 80), provider: account.provider, accountId: account.id, cwd: accounts.configPath(account) }, action);
      store.set(`usageSince:${account.id}`, Date.now());
      res.status(201).json({ session, instruction: 'Hoàn tất đăng nhập theo hướng dẫn của CLI. Phiên đăng nhập sẽ tự xoá sau khi đăng nhập thành công.' });
    } catch (error) { res.status(400).json({ error: error.message }); }
    finally { for (const profile of affected) accountLocks.delete(profile.id); }
  });
  app.get('/api/overview', async (req, res) => {
    const [{ sessions, external }, metrics, windows] = await Promise.all([terminals.overview(), monitoring(), readWindowsSessions()]);
    const scopes = new Map();
    for (const run of teams.records()) {
      scopes.set(run.sessionId, run.sessionId);
      if (run.terminalId) scopes.set(run.terminalId, run.sessionId);
    }
    res.json({
      hostname: hostname(), platform: process.platform, serverAccess: serverAccessStatus(sessions),
      accessUrl: origin, vpnOnly: process.env.VPN_ONLY === '1',
      ...(windowsEnabled ? { windowsSessions: { available: windows.reachable, shells: ['powershell', 'cmd'], ...(!windowsSessions?.available && { compatible: false }) } } : {}),
      sessions: [...windows.rows, ...sessions].map(session => {
        const queue = session.kind === 'agent' ? store.get('prompt-queue:' + session.id) : null;
        return {
          ...session,
          ...(session.kind === 'agent' ? { workState: session.workState || 'unknown', paused: Boolean(queue?.paused && (queue.active || queue.needsContinuation || queue.items?.length)) } : {}),
          imageScopeId: session.kind === 'team' ? scopes.get(session.id) || session.id : session.id,
        };
      }),
      external,
      providers: Object.entries(providers).map(([id, data]) => ({ id, ...data, installed: windowsEnabled
        ? id === 'shell' && windows.reachable
        : Boolean(executable(data.command)) || accounts.list().some(account => account.provider === id && (account.connectionMode === 'api' || Boolean(accounts.cliCommand(account)))) })),
      defaultCwd: terminals.defaultCwd,
      monitoring: metrics,
    });
  });
  app.post('/api/attachments/stage', (req, res) => {
    try { res.status(201).json(attachments.stage(req.body || {})); }
    catch (error) { res.status(error.status || 400).json({ error: error.code ? 'Không lưu được tệp hoặc thư mục.' : error.message }); }
  });
  // Keep a hard bound on aggregate buffered bodies before the raw parser runs.
  let binaryAttachments = 0;
  const binaryBody = express.raw({ type: 'application/octet-stream', limit: binaryAttachmentChunk, inflate: false });
  app.post('/api/attachments/stage-binary', (req, res, next) => {
    if (!binaryMedia) return res.status(404).json({ error: 'Không tìm thấy API.' });
    if (!req.is('application/octet-stream') || (req.headers['content-encoding'] && req.headers['content-encoding'] !== 'identity')) return res.status(415).json({ error: 'Đính kèm không hợp lệ.' });
    if (binaryAttachments >= 8) { res.set('Retry-After', '1'); return res.status(429).json({ error: 'Kho tải tệp tạm đã đầy. Hãy thử lại sau.' }); }
    binaryAttachments++;
    let released = false, processing = false;
    const release = () => {
      if (!released) { released = true; binaryAttachments--; }
    };
    res.once('close', () => { if (!processing) release(); });
    res.locals.releaseBinaryBody = release;
    binaryBody(req, res, error => {
      if (res.destroyed) return release();
      if (error) { release(); return next(error); }
      processing = true; next();
    });
  }, async (req, res) => {
    try {
      const { id, name, offset, size, last } = req.query;
      const bytes = Buffer.isBuffer(req.body) ? req.body : req.headers['content-length'] === '0' ? Buffer.alloc(0) : null;
      res.status(201).json(await attachments.stageBinary({ id, name, offset: unsignedDecimal(offset), size: unsignedDecimal(size), last: last === '1' ? true : last === '0' ? false : undefined, bytes }));
    } catch (error) {
      if (error.status === 429) res.set('Retry-After', '1');
      res.status(error.status || 400).json({ error: error.code ? 'Không lưu được tệp hoặc thư mục.' : error.message });
    } finally { res.locals.releaseBinaryBody(); }
  });
  app.delete('/api/attachments/stage/:id', (req, res) => {
    try { attachments.discard(req.params.id); res.json({ ok: true }); }
    catch (error) { res.status(error.status || 400).json({ error: error.code ? 'Không xóa được đính kèm tạm.' : error.message }); }
  });
  app.post('/api/attachments/commit', (req, res) => {
    const { scopeId, ids } = req.body || {};
    const scope = typeof scopeId === 'string' && mediaScope(scopeId);
    if (!scope || scope.archived) return res.status(404).json({ error: 'Không tìm thấy phiên.' });
    try {
      const published = attachments.publish(scope.key, ids);
      published.release();
      res.status(201).json({ items: published.items });
    } catch (error) { res.status(error.status || 400).json({ error: error.code ? 'Không lưu được tệp hoặc thư mục.' : error.message }); }
  });
  app.post('/api/files', (req, res) => {
    try { res.status(201).json(images.uploadFile(req.body || {})); }
    catch (error) { res.status(error.status || 400).json({ error: error.code ? 'Không lưu được tệp.' : error.message }); }
  });
  app.post('/api/images', (req, res) => {
    try { res.status(201).json(images.upload(req.body || {})); }
    catch (error) { res.status(error.status || 400).json({ error: error.code ? 'Không lưu được ảnh.' : error.message }); }
  });
  app.get('/api/images', (req, res) => {
    try { res.json(images.list(req.query.scopeId)); }
    catch (error) { res.status(error.status || 400).json({ error: error.code ? 'Không đọc được danh sách ảnh.' : error.message }); }
  });
  app.get('/api/images/read', (req, res) => {
    try { res.json(images.read(req.query.scopeId, req.query.source)); }
    catch (error) { res.status(error.status || 400).json({ error: error.code ? 'Không tìm thấy ảnh trong phiên.' : error.message }); }
  });
  app.post('/api/accounts/model-catalog/select', async (req, res) => {
    try { res.json(await (options.chooseFile || chooseNativeFile)(req.body?.path || homedir(), { prompt: 'Chọn codex-models.json cho Agent Harbor' })); }
    catch (error) { res.status(400).json({ error: error.message }); }
  });
  app.post('/api/directories/select', async (req, res) => {
    try { res.json(await (options.chooseFolder || chooseNativeFolder)(req.body?.path)); }
    catch (error) { res.status(400).json({ error: error.message }); }
  });
  app.get('/api/directories', async (req, res) => {
    const requested = req.query.path ?? homedir();
    if (typeof requested !== 'string' || !isAbsolute(requested) || requested.includes('\0')) return res.status(400).json({ error: windowsEnabled ? 'Thư mục phải là đường dẫn tuyệt đối trên Windows.' : 'Thư mục phải là đường dẫn tuyệt đối trên Mac.' });
    try {
      const path = await realpath(requested);
      const entries = await readdir(path, { withFileTypes: true });
      const directories = (await Promise.all(entries.map(async entry => {
        const child = join(path, entry.name);
        let isDirectory = entry.isDirectory();
        if (entry.isSymbolicLink()) {
          try { isDirectory = (await stat(child)).isDirectory(); } catch { return null; }
        }
        return isDirectory ? { name: entry.name, path: child } : null;
      }))).filter(Boolean).sort((a, b) => a.name.localeCompare(b.name, 'vi', { numeric: true }));
      const files = req.query.files === '1' ? entries.filter(entry => entry.isFile())
        .map(entry => ({ name: entry.name, path: join(path, entry.name) }))
        .sort((a, b) => a.name.localeCompare(b.name, 'vi', { numeric: true })) : undefined;
      res.json({ path, parent: dirname(path) === path ? null : dirname(path), directories, files });
    } catch (error) {
      if (['EACCES', 'EPERM'].includes(error.code)) return res.status(403).json({ error: 'Không có quyền đọc thư mục này trên Mac.' });
      if (['ENOENT', 'ENOTDIR', 'ELOOP'].includes(error.code)) return res.status(404).json({ error: 'Thư mục không tồn tại hoặc không mở được.' });
      throw error;
    }
  });
  app.post('/api/directories', async (req, res) => {
    const { parent, name } = req.body || {};
    if (typeof parent !== 'string' || !isAbsolute(parent) || typeof name !== 'string' || !name.trim() || name.length > 100 || /[\/\\\0]/.test(name) || ['.', '..'].includes(name.trim())) return res.status(400).json({ error: 'Tên folder cần từ 1–100 ký tự và không chứa dấu phân cách đường dẫn.' });
    try {
      const path = join(await realpath(parent), name.trim());
      await mkdir(path, { mode: 0o700 });
      res.status(201).json({ path });
    } catch (error) { res.status(error.code === 'EEXIST' ? 409 : 400).json({ error: error.code === 'EEXIST' ? 'Folder đã tồn tại.' : 'Không tạo được folder trên Mac.' }); }
  });
  app.get('/api/attachments/stage/:stageId/media', (req,res) => {
    res.set('Cache-Control','private, no-store');
    try { res.json({ items:[stagedMediaItem(attachments.completed(req.params.stageId))], rangeStreaming:binaryMedia }); }
    catch(error) { res.status(error.status || 400).json({ error: error.status ? error.message : 'Không đọc được tệp phương tiện.' }); }
  });
  app.get('/api/attachments/stage/:stageId/media/read', async (req,res) => {
    res.set('Cache-Control','private, no-store');
    try {
      const {key,version,purpose,offset='0'}=req.query;
      const start=typeof offset==='string' && /^\d{1,9}$/.test(offset) ? Number(offset) : NaN;
      res.json(await readStagedMedia(attachments.completed(req.params.stageId),key,version,purpose,start));
    } catch(error) { res.status(error.status || 400).json({ error:error.status ? error.message : 'Không đọc được tệp phương tiện.' }); }
  });
  app.get('/api/session-tools/:id/media', async (req, res) => {
    res.set('Cache-Control', 'no-store');
    try { res.json({ ...await media.list(req.params.id), rangeStreaming: binaryMedia }); }
    catch (error) { res.status(error.status || 400).json({ error: error.status ? error.message : 'Không đọc được tệp phương tiện.' }); }
  });
  app.get('/api/session-tools/:id/media/read', async (req, res) => {
    res.set('Cache-Control', 'no-store');
    try {
      const { key, version, purpose, offset = '0' } = req.query;
      const start = typeof offset === 'string' && /^\d{1,9}$/.test(offset) ? Number(offset) : NaN;
      res.json(await media.read(req.params.id, key, version, purpose, start));
    } catch (error) { res.status(error.status || 400).json({ error: error.status ? error.message : 'Không đọc được tệp phương tiện.' }); }
  });
  let thumbnailRequests = 0;
  app.get('/api/session-tools/:id/media/thumbnail', async (req, res) => {
    res.set({ 'Cache-Control': 'private, no-store', 'Cross-Origin-Resource-Policy': 'same-origin' });
    if (!binaryMedia) return res.sendStatus(404);
    if (closing || thumbnailRequests >= 8) return res.sendStatus(429);
    thumbnailRequests++;
    let file;
    try {
      file = await media.openStream(req.params.id, req.query.key, req.query.version, true);
      const bytes = await thumbnail(file);
      if (!store.authorized(sessionToken(req))) return res.sendStatus(401);
      if (!await file.current()) return res.sendStatus(409);
      if (!bytes) return res.status(204).end();
      res.type('image/jpeg').send(bytes);
    } catch (error) {
      res.sendStatus(error.status || 400);
    } finally {
      thumbnailRequests--;
      await file?.handle.close();
    }
  });
  app.get(['/api/session-tools/:id/media/stream','/api/attachments/stage/:stageId/media/stream'], async (req, res) => {
    if (!binaryMedia) return res.status(404).json({ error: 'Không tìm thấy API.' });
    if (closing || mediaStreams.size >= 12) return res.status(429).set('Retry-After', '1').json({ error: 'Đang mở nhiều tệp. Hãy thử lại sau.' });
    const controller = new AbortController(), token = sessionToken(req), entry = { token, controller };
    mediaStreams.add(entry);
    let file, permissionTimer;
    try {
      file = req.params.stageId ? await openStagedMediaStream(attachments.completed(req.params.stageId), req.query.key, req.query.version) : await media.openStream(req.params.id, req.query.key, req.query.version);
      if (res.destroyed) return;
      if (controller.signal.aborted || !store.authorized(token)) return res.status(401).json({ error: 'Vui lòng đăng nhập.' });
      const { handle, size, mime } = file;
      const etag = '"' + req.query.version + '"';
      const range = (!req.headers['if-range'] || req.headers['if-range'] === etag) ? req.headers.range : undefined;
      const part = mediaByteRange(range, size);
      res.set({ 'Accept-Ranges': 'bytes', 'Cache-Control': 'private, no-store', 'Cross-Origin-Resource-Policy': 'same-origin', ETag: etag });
      if (!part) return res.status(416).set('Content-Range', 'bytes */' + size).end();
      const { start, end } = part;
      const length = Math.max(0, end - start + 1);
      if (range !== undefined) res.status(206).set('Content-Range', 'bytes ' + start + '-' + end + '/' + size);
      res.set({ 'Content-Type': mime, 'Content-Length': String(length) });
      if (req.method === 'HEAD' || !length) return res.end();
      permissionTimer = setInterval(() => { if (!store.authorized(token)) controller.abort(); }, 1000);
      permissionTimer.unref();
      await pipeline(handle.createReadStream({ start, end, autoClose: false }), res, { signal: controller.signal });
    } catch (error) {
      if (res.destroyed) return;
      if (res.headersSent) return res.destroy(error);
      res.status(error.status || 400).json({ error: error.status ? error.message : 'Không đọc được tệp phương tiện.' });
    } finally {
      clearInterval(permissionTimer);
      try { await file?.handle.close(); }
      finally { mediaStreams.delete(entry); }
    }
  });
  app.get('/api/session-tools/:id/context', (req, res) => {
    const session = sessionForTools(req.params.id);
    if (!session) return res.status(404).json({ error: 'Không tìm thấy phiên.' });
    res.json(session);
  });
  app.get('/api/session-tools/:id/changes', async (req, res) => {
    try { res.json(await reviews.snapshot(req.params.id, { mode: req.query.mode, questionId: req.query.questionId, file: req.query.file })); }
    catch (error) { res.status(error.status || 400).json({ error: error.status ? error.message : 'Không đọc được thay đổi Git trong thư mục phiên.' }); }
  });
  app.get('/api/session-tools/:id/document', async (req, res) => {
    try { res.json(await readSessionDocument(sessionForTools(req.params.id), req.query.source, req.query.base)); }
    catch (error) { res.status(error.status || 400).json({ error: error.message }); }
  });
  app.get('/api/session-tools/:id/document-link', async (req, res) => {
    const session = terminals.list().find(row => row.id === req.params.id);
    const account = session?.provider === 'codex' && accounts.get(session.accountId || 'mac-codex');
    const source = account && await codexDocumentLink(accounts.configPath(account), session, req.query.label);
    if (!source) return res.status(404).json({ error: 'Không tìm thấy đường dẫn tài liệu cho nhãn này.' });
    res.json({ source });
  });
  app.post('/api/session-tools/:id/changes', async (req, res) => {
    try { res.json(await reviews.decide(req.params.id, req.body || {})); }
    catch (error) { res.status(error.status || 400).json({ error: error.status ? error.message : 'Không lưu được quyết định review.' }); }
  });
  app.post('/api/session-tools/:id/preview-resource', async (req, res) => {
    if (!sessionForTools(req.params.id)) return res.status(404).json({ error: 'Không tìm thấy phiên.' });
    try { res.json(await readPreviewResource(req.body || {}, blockedPreviewPorts)); }
    catch (error) { res.status(error.status || 502).json({ error: error.message }); }
  });
  app.post('/api/sessions', async (req, res) => {
    if (windowsEnabled) {
      const { provider, name, cwd, shell, accountId } = req.body || {};
      if (req.body?.fullServerAccess) return res.status(400).json({ error: 'Quyền sudo theo phiên chỉ hỗ trợ agent kết nối CLI.' });
      if (provider !== 'shell' || accountId) return res.status(400).json({ error: 'Windows native chỉ hỗ trợ PowerShell hoặc CMD cục bộ.' });
      if (!windowsSessions?.available) return res.status(503).json({ error: 'Cần binary harbor-host.exe tương thích để mở phiên Windows.' });
      let session, published;
      try {
        session = await windowsSessions.create({ name, cwd, shell });
        published = attachments.publish(session.id, req.body.mediaAttachments);
        const row = windowsRow(session);
        lastWindowsSessions = [...lastWindowsSessions.filter(item => item.id !== row.id), row];
        published.release();
        return res.status(201).json(row);
      } catch (error) {
        published?.rollback();
        if (session) await windowsSessions.remove(session.id).catch(() => {});
        return res.status(error.status || (session ? 400 : 503)).json({ error: error.message });
      }
    }
    if (terminals.list().filter(row => row.status === 'running').length >= 32) return res.status(409).json({ error: 'Tối đa 32 phiên đang chạy.' });
    const accountId = req.body?.accountId || (req.body?.provider === 'shell' ? null : `mac-${req.body?.provider}`);
    if (operationLocks().has(accountId) || terminals.list().some(row => row.accountId === accountId && ['login', 'logout', 'check', 'install'].includes(row.kind) && row.status === 'running')) return res.status(409).json({ error: 'Tài khoản đang đăng nhập/đăng xuất. Hoàn tất hoặc dừng phiên xác thực trước.' });
    const { sudoPassword, ...input } = req.body || {};
    if (req.body) delete req.body.sudoPassword;
    let grant, created, published;
    try {
      rejectSessionPassword(sudoPassword);
      const enabled=desiredServerAccess();assertClientAccess(input.fullServerAccess,enabled);
      if(enabled&&accountId&&accounts.get(accountId)?.connectionMode==='api')throw serverAccessError('Agent API trực tiếp chưa hỗ trợ sudo máy chủ.','SUDO_UNSUPPORTED');
      input.fullServerAccess=enabled;input.serverAccess=enabled;
      if (input.subagentsEnabled !== undefined || input.subagentSettings !== undefined) {
        input.subagentSettings = await validateTerminalSubagents({ enabled: input.subagentsEnabled ?? false, settings: input.subagentSettings }, input.subagentsEnabled ? await terminalSubagentOptions(accountId) : {});
      }
      if (input.fullServerAccess) grant = await newTerminalGrant(()=>created?.id);
      if(desiredServerAccess()!==input.fullServerAccess)throw serverAccessError('Quyền máy chủ đã thay đổi. Tạo lại phiên.','SUDO_POLICY_CHANGED');
      created = terminals.create(input);
      published = attachments.publish(created.id, input.mediaAttachments);
      if (grant) { terminals.setSudoGrant(created.id, grant.environment); sudoSessions.set(created.id, grant); }
      published.release();
      res.status(201).json(created);
    }
    catch (error) { published?.rollback(); grant?.close(); if (created) terminals.remove(created.id); res.status(400).json({ error: error.message.startsWith('Command failed') ? 'Không khởi tạo được tmux. Kiểm tra CLI và thư mục làm việc.' : error.message }); }
  });
  app.get('/api/accounts/:id/subagent-models', async (req, res) => {
    try { res.json(await terminalSubagentOptions(req.params.id, subagentSettings({ model: req.query.model || null }).model)); }
    catch (error) { res.status(error.status || 400).json({ error: error.message }); }
  });
  app.get('/api/sessions/:id/configuration', (req, res) => {
    try { res.json({ ...terminals.configuration(req.params.id), sudoAuthorized: sudoSessions.has(req.params.id) }); }
    catch (error) { res.status(error.status || 400).json({ error: error.message }); }
  });
  app.put('/api/sessions/:id/configuration', async (req, res) => {
    const { sudoPassword, mediaAttachments, ...input } = req.body || {};
    if (req.body) delete req.body.sudoPassword;
    let published;
    try {
      rejectSessionPassword(sudoPassword);
      const current=terminals.configuration(req.params.id), enabled=desiredServerAccess();
      assertClientAccess(input.fullServerAccess,enabled);
      if(input.revision!==current.revision)throw archiveError(409,'Cấu hình subagents đã thay đổi. Mở lại hộp cấu hình.');
      if(Object.keys(input).some(key=>!['enabled','settings','revision','fullServerAccess'].includes(key)))throw archiveError(400,'Cấu hình phiên không hợp lệ.');
      const session=terminals.records().find(row=>row.id===req.params.id),settings=subagentSettings(input.settings,current.settings);
      await validateTerminalSubagents({enabled:input.enabled,settings},input.enabled?await terminalSubagentOptions(session.accountId||`mac-${session.provider}`):{});
      published=attachments.publish(req.params.id,mediaAttachments);
      const result=terminals.setConfiguration(req.params.id,{...input,settings,fullServerAccess:current.fullServerAccess});
      published.release();res.json({...result,sudoAuthorized:sudoSessions.has(req.params.id)});
    }catch(error){published?.rollback();resumeResponseError(res,error,true);}
  });
  app.get('/api/sessions/:id/subagents', (req, res) => {
    try { res.json(terminals.subagentConfiguration(req.params.id)); }
    catch (error) { res.status(error.status || 400).json({ error: error.message }); }
  });
  app.put('/api/sessions/:id/subagents', async (req, res) => {
    try {
      const current = terminals.subagentConfiguration(req.params.id), input = req.body || {};
      if (input.revision !== current.revision) throw Object.assign(new Error('Cấu hình subagents đã thay đổi. Mở lại hộp cấu hình.'), { status: 409 });
      const session = terminals.records().find(row => row.id === req.params.id);
      const settings = subagentSettings(input.settings, current.settings);
      await validateTerminalSubagents({ enabled: input.enabled, settings }, input.enabled ? await terminalSubagentOptions(session.accountId || `mac-${session.provider}`) : {});
      res.json(terminals.setSubagents(req.params.id, { ...input, settings }));
    } catch (error) { res.status(error.status || 400).json({ error: error.message }); }
  });
  app.get('/api/sessions/:id/conversation', async (req, res) => {
    res.set('Cache-Control', 'no-store');
    try { res.json(await terminalConversation(req.params.id)); }
    catch (error) { res.status(error.status || 503).json({ error: error.message }); }
  });
  app.get('/api/sessions/:id/models', async (req, res) => {
    try { res.json(await terminalModels.catalog(req.params.id)); }
    catch (error) { res.status(error.status || 400).json({ error: error.message }); }
  });
  app.put('/api/sessions/:id/model-settings', async (req, res) => {
    try {
      const input = req.body || {};
      if (Object.keys(input).some(key => !['model', 'effort', 'revision'].includes(key))) throw new Error('Model hoặc effort không hợp lệ.');
      res.json(await terminalPrompts.configure(req.params.id, () => terminalModels.update(req.params.id, input)));
    } catch (error) { res.status(error.status || 400).json({ error: error.message }); }
  });
  app.get('/api/sessions/:id/usage', async (req, res) => {
    const row = terminals.list().find(row => row.id === req.params.id);
    if (!row || row.kind !== 'agent' || row.provider === 'shell') return res.status(404).json({ error: 'Không tìm thấy terminal agent.' });
    const accountId = row.accountId || `mac-${row.provider}`;
    try {
      const activity = terminals.activity(row.id);
      if (activity?.usage?.windows?.length) return res.json({ accountId, provider: row.provider, ...activity.usage });
      const refresh = ['codex', 'gemini'].includes(row.provider) && !accountLocks.has(accountId);
      res.json((await usage(accountId, refresh))[0] || { windows: [] });
    } catch (error) { res.status(400).json({ error: error.message }); }
  });
  function promptError(res, error) { res.status(error.status || 400).json({ error: error.message, ...(String(error.code||'').startsWith('SUDO_')?{code:error.code}:{}) }); }
  for (const [prefix, team] of [['/api/sessions', false], ['/api/team-runs', true]]) {
    app.get(prefix + '/:id/prompts', (req, res) => {
      try { res.json(team ? teams.promptState(req.params.id) : terminalPrompts.get(req.params.id)); } catch (error) { promptError(res, error); }
    });
    app.post(prefix + '/:id/prompts', async (req, res) => {
      try {
        const input = { ...req.body, attachments: images.attachments(req.params.id, req.body.attachments) };
        const access=team?await requireSessionSudo(req.params.id):null;
        const result=team?teams.addPrompt(req.params.id,input):await terminalPrompts.add(req.params.id,input);
        if(access?.key)remapTeamGrant(req.params.id,access.key);res.status(202).json(result);
      } catch (error) { promptError(res, error); }
    });
    app.post(prefix + '/:id/prompts/control', async (req, res) => {
      try {
        const { action } = req.body;
        if (!['pause', 'edit-current', 'resume', 'cancel'].includes(action)) throw new Error('Thao tác prompt không hợp lệ.');
        if(team&&action==='resume')await requireSessionSudo(req.params.id);
        const state = team ? action === 'resume' ? teams.resumePrompt(req.params.id) : action === 'cancel' ? teams.cancelPrompt(req.params.id, req.body.expectedId) : teams.pausePrompt(req.params.id, action === 'edit-current') : action === 'resume' ? await terminalPrompts.resume(req.params.id) : await terminalPrompts.pause(req.params.id, action === 'edit-current', action === 'cancel');
        res.json(state);
      } catch (error) { promptError(res, error); }
    });
    app.post(prefix + '/:id/prompts/:promptId/:action', async (req, res) => {
      try {
        const { id, promptId, action } = req.params, revision = req.body.revision;
        if (!['edit', 'cancel-edit', 'steer'].includes(action)) throw new Error('Thao tác hàng đợi không hợp lệ.');
        if (action === 'steer') res.json(team ? teams.steerPrompt(id, promptId, revision) : await terminalPrompts.steer(id, promptId, revision));
        else res.json(team ? teams.promptQueue(id)[action === 'edit' ? 'edit' : 'cancelEdit'](promptId, revision) : terminalPrompts[action === 'edit' ? 'edit' : 'cancelEdit'](id, promptId, revision));
      } catch (error) { promptError(res, error); }
    });
    app.delete(prefix + '/:id/prompts/:promptId', (req, res) => {
      try {
        const revision = req.query.revision === undefined ? undefined : Number(req.query.revision);
        res.json(team ? teams.promptQueue(req.params.id).remove(req.params.promptId, revision) : terminalPrompts.remove(req.params.id, req.params.promptId, revision));
      } catch (error) { promptError(res, error); }
    });
  }
  app.delete('/api/sessions/:id', async (req, res) => {
    const { id } = req.params;
    if (windowsEnabled && /^tm-[a-f0-9-]+$/.test(id) && !terminals.records().some(row => row.id === id)) {
      if (!windowsSessions?.available) return res.status(503).json({ error: 'Cần binary harbor-host.exe tương thích để mở phiên Windows.' });
      try {
        if (!(await windowsSessions.remove(id))) return res.status(404).json({ error: 'Không tìm thấy phiên.' });
        lastWindowsSessions = lastWindowsSessions.filter(row => row.id !== id);
        await clearMedia(id);
        for (const ws of wss.clients) if (!ws.serverId && ws.sessionId === id) ws.close(4003, 'Session deleted');
        return res.json({ ok: true, imageScopeIds: [id] });
      } catch (error) { return res.status(error.status || 503).json({ error: error.message }); }
    }
    const teamRuntime = teams.records().some(row => (row.terminalId || row.sessionId) === id);
    let removed;
    try { removed = teamRuntime ? await teams.removeRuntime(id) : await terminalPrompts.removeSession(id, () => terminals.remove(id)); }
    catch (error) { return res.status(error.status || 400).json({ error: error.code ? 'Không dừng được phiên.' : error.message }); }
    if (!removed) return res.status(404).json({ error: 'Không tìm thấy phiên.' });
    revokeSudo(req.params.id);
    // Removing a Team's tmux runtime does not remove the saved conversation.
    // Its uploads and deliverables are cleared by the Team deletion route only.
    if (!teamRuntime) {
      images.clear(id);
      await clearMedia(id);
    }
    res.json({ ok: true, imageScopeIds: teamRuntime ? [] : [id] });
  });
  app.get('/api/sessions/:id/history', (req, res) => {
    const session = terminals.list().find(row => row.id === req.params.id && row.kind === 'agent');
    if (!session) return res.status(404).json({ error: 'Không tìm thấy phiên.' });
    res.json({ output: terminals.history(session.id) });
  });
  app.post('/api/sessions/:id/hibernate', (req, res) => {
    try {
      const session = terminals.list().find(row => row.id === req.params.id && row.kind === 'agent');
      if (!session) return res.status(404).json({ error: 'Không tìm thấy phiên.' });
      if (session.provider !== 'shell' && session.status === 'running') {
        const prompts = terminalPrompts.get(session.id);
        if (prompts.active || prompts.processing || prompts.pausing || !prompts.paused && !prompts.waiting && prompts.items.some(item => !item.editing && !item.error)) return res.status(409).json({ error: 'Hoàn tất hoặc tạm dừng yêu cầu trước khi tạm dừng phiên.' });
      }
      const sleeping = terminals.hibernate(session.id);
      publishLifecycle([{ id: session.id, action: 'hibernate' }]);
      res.json(sleeping);
    } catch (error) { res.status(error.status || 400).json({ error: error.message.startsWith('Command failed') ? 'Không lưu được terminal để tạm dừng phiên. Thử lại sau.' : error.message }); }
  });
  function terminalResumeTarget(id) {
    const all=terminals.list(),session=all.find(row=>row.id===id&&row.kind==='agent');
    if(!session||archiveBlocked(id))throw archiveError(404,'Không tìm thấy phiên.');
    if(session.status!=='hibernated'||session.statusKnown===false)throw archiveError(409,'Phiên không ở trạng thái tạm dừng.');
    if(all.filter(row=>row.status==='running').length>=32)throw archiveError(409,'Tối đa 32 phiên đang chạy.');
    if(operationLocks().has(session.accountId)||all.some(row=>row.accountId===session.accountId&&['login','logout','check','install'].includes(row.kind)&&row.status==='running'))throw archiveError(409,'Tài khoản đang được xử lý. Hoàn tất rồi tiếp tục phiên.');
    terminals.validateResume(id);
    const configuration=terminals.serverAccess(id);
    return {session,configuration};
  }
  app.post('/api/sessions/:id/resume',async(req,res)=>{
    const id=req.params.id,password=req.body?.sudoPassword;let grant,locked=false;
    if(req.body)delete req.body.sudoPassword;
    try {
      rejectSessionPassword(password);if(sudoResumePending.has(id))throw archiveBusy();
      const target=terminalResumeTarget(id),enabled=desiredServerAccess();
      if(enabled&&!target.configuration.supported)throw serverAccessError('Phiên này chưa hỗ trợ sudo máy chủ.','SUDO_UNSUPPORTED');
      sudoResumePending.add(id);locked=true;
      if(enabled)grant=await newTerminalGrant(()=>id);
      if(!loggedIn(req))throw archiveError(401,'Vui lòng đăng nhập.');
      terminalResumeTarget(id);
      revokeSudo(id);
      const result=terminals.resume(id,{serverAccess:enabled,sudoEnvironment:grant?.environment});
      if(grant){sudoSessions.set(id,grant);grant=null;}
      res.json(result);
    }catch(error){grant?.close();return resumeResponseError(res,error,true);}
    finally{if(locked)sudoResumePending.delete(id);}
  });
  app.get('/api/teams', (req, res) => res.json(teams.folders.list().map(team => ({ ...team, sharedAccountIds: teams.library(team.id).agents.filter(agent => agent.sharedProfile).map(agent => agent.accountId) }))));
  app.post('/api/teams', (req, res) => {
    if (Array.isArray(req.body?.accountIds) && req.body.accountIds.some(id => operationLocks().has(id) || terminals.list().some(session => session.accountId === id && session.status === 'running' && ['login', 'logout', 'check', 'install'].includes(session.kind)))) return res.status(409).json({ error: 'Tài khoản đang được xử lý. Hoàn tất rồi tạo team.' });
    sendSetupProgress(req, res, progress => teams.folders.create(req.body || {}, progress), 201);
  });
  app.post('/api/teams/import', (req, res) => {
    try { res.json(teams.folders.open(req.body?.path)); }
    catch (error) { res.status(error.status || 400).json({ error: error.code ? 'Không mở được folder trên Mac. Kiểm tra đường dẫn và quyền đọc.' : error.message }); }
  });
  app.put('/api/teams/:id', (req, res) => {
    try { res.json(teams.folders.rename(req.params.id, req.body || {})); }
    catch (error) { res.status(error.status || 400).json({ error: error.message }); }
  });
  app.put('/api/teams/:id/workspace', (req, res) => {
    try { res.json(teams.folders.setDefaultCwd(req.params.id, req.body?.defaultCwd)); }
    catch (error) { res.status(error.status || 400).json({ error: error.message }); }
  });
  app.delete('/api/teams/:id', (req, res) => {
    try {
      teams.folders.get(req.params.id);
      if (accounts.teamClones(req.params.id).some(account => !account.archivedAt && (operationLocks().has(account.id) || teams.busy(account.id) || terminals.list().some(session => session.accountId === account.id && (session.status === 'running' || session.statusKnown === false))))) return res.status(409).json({ error: 'Dừng các phiên của team trước khi xóa để gỡ agent clone.' });
      res.json(teams.folders.remove(req.params.id));
    }
    catch (error) { res.status(error.status || 400).json({ error: error.message }); }
  });
  app.put('/api/teams/:id/leader', (req, res) => {
    try { res.json(teams.setLeader(req.params.id, req.body?.leaderId)); }
    catch (error) { res.status(error.status || 400).json({ error: error.message }); }
  });
  app.post('/api/teams/:id/members', (req, res) => {
    try {
      if (Array.isArray(req.body?.accountIds) && req.body.accountIds.some(id => operationLocks().has(id) || terminals.list().some(session => session.accountId === id && session.status === 'running' && ['login', 'logout', 'check', 'install'].includes(session.kind)))) return res.status(409).json({ error: 'Tài khoản đang đăng nhập hoặc đăng xuất. Hoàn tất rồi thử lại.' });
      sendSetupProgress(req, res, progress => teams.folders.addMembers(req.params.id, req.body || {}, progress));
    } catch (error) { res.status(error.status || 400).json({ error: error.message }); }
  });
  app.delete('/api/teams/:id/members/:agentId', (req, res) => {
    try { res.json(teams.folders.removeMember(req.params.id, req.params.agentId, account => operationLocks().has(account.id) || teams.busy(account.id) || terminals.list().some(session => session.accountId === account.id && (session.status === 'running' || session.statusKnown === false)))); }
    catch (error) { res.status(error.status || 400).json({ error: error.message }); }
  });
  app.get('/api/agents', (req, res) => {
    try { res.json(teams.library(req.query.teamId)); }
    catch (error) { res.status(error.status || 400).json({ error: error.message }); }
  });
  app.get('/api/agents/:id/models', async (req, res) => {
    try { res.json(await teams.models(req.params.id, req.query.teamId, req.query.model)); }
    catch (error) { res.status(error.status || 400).json({ error: error.message }); }
  });
  app.put('/api/agents/:id/skills', (req, res) => {
    sendSetupProgress(req, res, progress => teams.setPersonalSkills(req.params.id, req.body || {}, req.query.teamId, progress));
  });
  app.post('/api/agents/:id/import-markdown', async (req, res) => {
    res.set('Cache-Control', 'private, no-store');
    try {
      if (!teams.library(req.query.teamId).agents.some(agent => agent.id === req.params.id)) return res.status(404).json({ error: 'Không tìm thấy agent.' });
      res.json(await readAgentMarkdown(req.body?.path));
    } catch (error) { res.status(error.status || 400).json({ error: error.code ? 'Không đọc được file Markdown trên máy chủ.' : error.message }); }
  });
  app.post('/api/agent-library/import-markdown', async (req, res) => {
    res.set('Cache-Control', 'private, no-store');
    try {
      if (!teams.library(req.query.teamId).path) return res.status(404).json({ error: 'Không tìm thấy team.' });
      res.json(await readAgentMarkdown(req.body?.path));
    } catch (error) { res.status(error.status || 400).json({ error: error.code ? 'Không đọc được file Markdown trên máy chủ.' : error.message }); }
  });
  app.put('/api/agents/:id', async (req, res) => {
    await sendSetupProgress(req, res, progress => teams.update(req.params.id, req.body || {}, req.query.teamId, progress));
  });
  app.put('/api/agent-library', (req, res) => {
    try { res.json(teams.configure(req.body || {})); }
    catch (error) { res.status(error.status || 400).json({ error: error.message }); }
  });
  app.put('/api/agent-library/skills', (req, res) => {
    sendSetupProgress(req, res, progress => teams.setSkills(req.body || {}, req.query.teamId, progress));
  });
  app.get('/api/team-runs', (req, res) => res.json(teams.list()));
  async function removeTeamSession(id) {
    if (archivePending.has(id)) throw archiveBusy();
    archivePending.add(id);
    try {
      const result = await teams.remove(id);
      for (const scope of result.imageScopeIds) {
        images.clear(scope); await clearMedia(scope); sudoSessions.get(scope)?.close(); sudoSessions.delete(scope);
        for (const ws of wss.clients) if (!ws.serverId && (ws.teamRunId === scope || ws.sessionId === scope)) ws.close(4003, 'Session deleted');
      }
      return result;
    } finally { archivePending.delete(id); }
  }
  function stopTeamSession(id) {
    if (archiveBlocked(id)) throw archiveBusy();
    const result = teams.stop(id);
    revokeSudo(result.run.terminalId);
    return result;
  }
  app.delete('/api/team-runs/:id', async (req, res) => {
    try { res.json(await removeTeamSession(req.params.id)); }
    catch (error) { res.status(error.status || 400).json({ error: error.code ? 'Không xóa được phiên team.' : error.message }); }
  });
  app.post('/api/team-runs/:id/stop', (req, res) => {
    try { res.json(stopTeamSession(req.params.id)); }
    catch (error) { res.status(error.status || 400).json({ error: error.code ? 'Không dừng được phiên team.' : error.message }); }
  });
  app.get('/api/team-runs/:id', (req, res) => {
    const run = teams.get(req.params.id);
    if (!run) return res.status(404).json({ error: 'Không tìm thấy phiên team.' });
    res.json({...run, serverNow:Date.now()});
  });
  app.get('/api/team-runs/:id/configuration', (req, res) => {
    try { const run = teams.get(req.params.id); res.json({ ...teams.configuration(req.params.id), sudoAuthorized: sudoSessions.has(run?.terminalId || run?.sessionId) && terminals.list().some(session => session.id === (run?.terminalId || run?.sessionId) && session.status === 'running') }); }
    catch (error) { res.status(error.status || 400).json({ error: error.code ? 'Không đọc được cấu hình phiên.' : error.message }); }
  });
  for (const suffix of ['/prompt-log', '/prompt-log/:entryId']) app.get('/api/team-runs/:id' + suffix, (req, res) => {
    res.set('Cache-Control', 'no-store');
    try { res.json(teams.promptLog(req.params.id, req.params.entryId)); }
    catch (error) { res.status(error.status || 400).json({ error: error.code ? 'Không đọc được nhật ký prompt.' : error.message }); }
  });
  app.get('/api/team-runs/:id/request-tokens', async (req, res) => {
    res.set('Cache-Control', 'no-store');
    try { res.json(await teams.requestTokens(req.params.id)); }
    catch (error) { res.status(error.status || 400).json({ error: 'Không đọc được token của request.' }); }
  });
  app.get('/api/team-runs/:id/agents/:agentId/usage', async (req, res) => {
    try { res.json(await teams.memberUsage(req.params.id, req.params.agentId)); }
    catch (error) { res.status(error.status || 400).json({ error: error.code ? 'Không đọc được token phiên của agent.' : error.message }); }
  });
  app.get('/api/agents/:id/subagent-models', async (req, res) => {
    try { res.json(await teams.leaderSubagentOptions(req.params.id, req.query.teamId, subagentSettings({ model: req.query.model || null }).model)); }
    catch (error) { res.status(error.status || 400).json({ error: error.code ? 'Không đọc được lựa chọn subagents.' : error.message }); }
  });
  app.get('/api/team-runs/:id/agents/:agentId/models', async (req, res) => {
    res.set('Cache-Control', 'no-store');
    try { res.json(await teams.sessionMemberModels(req.params.id, req.params.agentId, req.query.model)); }
    catch (error) { res.status(error.status || 400).json({ error: error.code ? 'Không đọc được model/effort của thành viên.' : error.message }); }
  });
  app.get('/api/team-runs/:id/leader-subagent-models', async (req, res) => {
    try { res.json(await teams.sessionSubagentOptions(req.params.id, subagentSettings({ model: req.query.model || null }).model)); }
    catch (error) { res.status(error.status || 400).json({ error: error.code ? 'Không đọc được lựa chọn subagents.' : error.message }); }
  });
  app.put('/api/team-runs/:id/leader-subagents', async (req, res) => {
    try { res.json(await teams.setLeaderSubagents(req.params.id, req.body)); }
    catch (error) { res.status(error.status || 400).json({ error: error.code ? 'Không lưu được cấu hình subagents.' : error.message }); }
  });
  app.put('/api/team-runs/:id/configuration', async (req, res) => {
    const { sudoPassword, ...input } = req.body || {};
    if (req.body) delete req.body.sudoPassword;
    let grant, saved = false, key, previousGrant;
    try {
      const run = teams.get(req.params.id), configuration = teams.configuration(req.params.id);
      key = run.terminalId || run.sessionId;
      if (run.configurationLocked) { const error = new Error('Đợi phiên xử lý xong trước khi đổi cấu hình.'); error.status = 409; throw error; }
      if (input.revision !== configuration.revision) { const error = new Error('Cấu hình đã thay đổi. Mở lại hộp cấu hình.'); error.status = 409; throw error; }
      const configuredLeader = teams.validateLeader(input, run.teamId || 'legacy');
      rejectSessionPassword(sudoPassword);
      const fullAccess=desiredServerAccess(run.employeeRestricted===true&&run.employeeTeamPolicy!==true);assertClientAccess(input.fullServerAccess,fullAccess);input.fullServerAccess=fullAccess;
      previousGrant = sudoSessions.get(key);
      const running = terminals.list().some(session => session.id === key && session.status === 'running');
      let boundSession = key;
      input.leaderSubagentSettings = subagentSettings(input.leaderSubagentSettings, configuration.leaderSubagentSettings);
      const leaderUsesDefaultAccess = !configuredLeader || run.members.some(member => member.id === configuredLeader && member.accessMode === 'full-access');
      const onlyLiveSettings = !configuration.requiresMemberConfiguration && leaderUsesDefaultAccess && typeof input.leaderSubagentsEnabled === 'boolean' && typeof input.coordinationPrompt === 'string' &&
        ['name', 'cwd', 'leaderId'].every(field => input[field] === configuration[field]) && fullAccess === configuration.fullServerAccess &&
        Array.isArray(input.agentIds) && new Set(input.agentIds).size === input.agentIds.length && input.agentIds.length >= 2 &&
        input.agentIds.every(id => configuration.agentIds.includes(id)) && input.agentIds.includes(configuration.leaderId);
      if (onlyLiveSettings && !sudoPassword && (!fullAccess || previousGrant && running)) {
        await teams.setLeaderSubagents(req.params.id, { enabled: input.leaderSubagentsEnabled, settings: input.leaderSubagentSettings, revision: input.leaderSubagentsRevision ?? configuration.leaderSubagentsRevision, mediaAttachments: input.mediaAttachments, ...(input.coordinationPrompt !== configuration.coordinationPrompt ? { coordinationPrompt: input.coordinationPrompt, memberRevision: input.revision } : {}), ...(input.memberSettings !== undefined || JSON.stringify([...input.agentIds].sort()) !== JSON.stringify([...configuration.agentIds].sort()) ? { agentIds: input.agentIds, memberSettings: input.memberSettings, memberRevision: input.revision } : {}), ...(input.taskPrompt !== undefined || input.taskAttachmentSources !== undefined ? { taskPrompt: input.taskPrompt, taskRevision: input.taskRevision, taskAttachmentSources: input.taskAttachmentSources } : {}) });
        return res.json({ ...teams.configuration(req.params.id), sudoAuthorized: fullAccess && sudoSessions.has(key) });
      }
      const modelOverrides = await teams.validateSessionModelOverrides(input, req.params.id);
      if(fullAccess&&(!previousGrant||!running||input.leaderId!==configuration.leaderId))grant=await newTeamGrant(()=>req.params.id);
      input.leaderSubagentModels = (input.leaderSubagentsEnabled ?? configuration.leaderSubagentsEnabled) ? await teams.leaderSubagentModels(input.leaderId, run.teamId, input.leaderSubagentSettings) : [];
      if(desiredServerAccess(run.employeeRestricted===true&&run.employeeTeamPolicy!==true)!==fullAccess)throw serverAccessError('Quyền máy chủ đã thay đổi. Lưu lại cấu hình.','SUDO_POLICY_CHANGED');
      const result = teams.updateConfiguration(req.params.id, input, operationLocks(), grant?.environment || (fullAccess ? previousGrant?.environment : null), modelOverrides);
      saved = true;
      teams.setResumeSudoGrant(req.params.id,null);
      // Permission configuration never starts a stopped/paused session. Resume binds a fresh host grant automatically.
      if (grant || !fullAccess) { previousGrant?.close(); sudoSessions.delete(key); }
      if (grant) sudoSessions.set(boundSession, grant);
      res.json({ ...result, sudoAuthorized: fullAccess && sudoSessions.has(boundSession) });
    } catch (error) {
      grant?.close();
      if (saved) { previousGrant?.close(); sudoSessions.delete(key); }
      res.status(error.status || 400).json({ error: String(error.code||'').startsWith('SUDO_') ? error.message : sudoPassword && !error.status ? 'Không lưu được cấu hình phiên. Kiểm tra mật khẩu máy chủ, quyền sudo và cấu hình team.' : error.code ? 'Không lưu được cấu hình phiên.' : error.message });
    }
  });
  app.post('/api/team-runs', async (req, res) => {
    if (windowsEnabled) return res.status(409).json({ error: 'Windows native chưa hỗ trợ phiên team; chọn máy Unix hoặc WSL.' });
    const { sudoPassword, ...input } = req.body || {};
    if (req.body) delete req.body.sudoPassword;
    let grant, sessionId;
    try {
      if (input.cwd === undefined || input.cwd === '') {
        const team = teams.folders.list().find(t => t.id === (input.teamId || 'legacy'));
        if (team?.defaultCwd) input.cwd = team.defaultCwd;
      }
      teams.validateLeader(input, input.teamId || 'legacy');
      const modelOverrides = await teams.validateSessionModelOverrides(input);
      rejectSessionPassword(sudoPassword);
      const enabled=desiredServerAccess();assertClientAccess(input.fullServerAccess,enabled);input.fullServerAccess=enabled;
      if(enabled)grant=await newTeamGrant(()=>sessionId);
      if (input.leaderSubagentsEnabled !== undefined && typeof input.leaderSubagentsEnabled !== 'boolean') throw new Error('Tùy chọn subagents không hợp lệ.');
      const leaderDefaults = teams.library(input.teamId, false, { resources: false, diagnostics: false }).agents.find(a => a.id === input.leaderId)?.leaderSubagentSettings;
      input.leaderSubagentSettings = subagentSettings(input.leaderSubagentSettings, leaderDefaults);
      input.leaderSubagentModels = input.leaderSubagentsEnabled ? await teams.leaderSubagentModels(input.leaderId, input.teamId, input.leaderSubagentSettings) : [];
      if(desiredServerAccess()!==input.fullServerAccess)throw serverAccessError('Quyền máy chủ đã thay đổi. Tạo lại phiên.','SUDO_POLICY_CHANGED');
      const result = teams.start(input, operationLocks(), grant?.environment, modelOverrides);
      sessionId = result.session.id;
      if (grant) sudoSessions.set(sessionId, grant);
      res.status(201).json(result);
    } catch (error) {
      grant?.close();
      res.status(error.status || 400).json({ error: input.fullServerAccess ? String(error.code||'').startsWith('SUDO_') ? error.message : 'Không tạo được phiên toàn quyền. Kiểm tra mật khẩu của tài khoản trên máy chủ đang thực thi, quyền sudo và cấu hình team.' : error.message.startsWith('Command failed') ? 'Không khởi tạo được phiên team.' : error.message });
    }
  });
  app.post('/api/team-runs/:id/messages', async (req, res) => {
    try { const access=await requireSessionSudo(req.params.id);const result=teams.followup(req.params.id,req.body||{},operationLocks());if(access?.key)remapTeamGrant(req.params.id,access.key);res.status(202).json(result); }
    catch (error) { res.status(error.status || 400).json({ error: error.message }); }
  });
  app.post('/api/team-runs/:id/resume',async(req,res)=>{
    const id=req.params.id,password=req.body?.sudoPassword;
    if(req.body)delete req.body.sudoPassword;
    try{
      rejectSessionPassword(password);if(archiveBlocked(id)||sudoResumePending.has(id))throw archiveBusy();
      sudoResumePending.add(id);
      try {
        teams.validateResume(id,operationLocks());
        const access=await syncTeamAccess(id);
        const result=teams.reopen(id,{reauthorize:access.newGrant===true});
        if(access.key)remapTeamGrant(id,access.key);
        res.json(result);
      }finally{sudoResumePending.delete(id);}
    }catch(error){return resumeResponseError(res,error);}
  });
  for(const action of ['pause','continue'])app.post(`/api/team-runs/:id/${action}`,async(req,res)=>{
    try{if(action==='continue')await requireSessionSudo(req.params.id);res.status(202).json(teams.setPaused(req.params.id,action==='pause'));}
    catch(error){return resumeResponseError(res,error);}
  });
  app.get('/api/usage', async (req, res) => res.json(await usage()));
  app.put('/api/usage/:provider', (req, res) => {
    if (!['codex', 'claude', 'gemini'].includes(req.params.provider)) return res.status(404).json({ error: 'Agent không hợp lệ.' });
    const account = accounts.get(req.body?.accountId || `mac-${req.params.provider}`);
    if (!account || account.provider !== req.params.provider) return res.status(400).json({ error: 'Tài khoản không thuộc agent này.' });
    try { const report = validateManualUsage(req.body || {}); store.set(account.system ? `usage:${account.provider}` : `usage:account:${account.id}`, report); res.json(report); }
    catch (error) { res.status(400).json({ error: error.message }); }
  });
  app.use('/api', (req, res) => res.status(404).json({ error: 'Không tìm thấy API.' }));
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const staticDir = options.staticDir || join(root, 'dist');
  if (existsSync(join(staticDir, 'index.html'))) {
    app.use(express.static(staticDir));
    app.get('/', (req, res) => res.sendFile(join(staticDir, 'index.html')));
  } else if (!options.noVite) {
    const { createServer: createVite } = await import('vite');
    const vite = await createVite({ server: { middlewareMode: true, allowedHosts: [...allowedHosts].map(h => h.split(':')[0]), hmr: false }, appType: 'spa' });
    app.use(vite.middlewares);
    server.once('close', () => vite.close());
  }
  app.use((error, req, res, next) => {
    if (error.type === 'entity.too.large') return res.status(413).json({ error: 'Dung lượng yêu cầu vượt giới hạn của máy chủ.' });
    console.error('Request error:', error.name);
    if (!res.headersSent) res.status(error.status === 400 ? 400 : 500).json({ error: error.status === 400 ? 'JSON không hợp lệ.' : 'Lỗi máy chủ.' });
  });
  async function handleUpgrade(req, socket, head) {
    const reject = status => { socket.write(`HTTP/1.1 ${status}\r\nConnection: close\r\n\r\n`); socket.destroy(); };
    if (!networkAllowed(req)) return reject('403 Forbidden');
    if (!allowedHosts.has(req.headers.host) || !allowedOrigins.has(req.headers.origin)) return reject('403 Forbidden');
    if (!loggedIn(req)) return reject('401 Unauthorized');
    const url = new URL(req.url, 'http://localhost'), selectedServer = url.searchParams.get('serverId') || 'local';
    if (selectedServer !== 'local') {
      if (!servers.get(selectedServer)) return reject('404 Not Found');
      if (!/^\/(terminal|team-runs)\/tm-[a-f0-9-]+$/.test(url.pathname)) return reject('404 Not Found');
      if ([...wss.clients].filter(client => client.serverId === selectedServer).length >= 32) return reject('429 Too Many Requests');
      try { await servers.check(selectedServer); } catch { return reject('502 Bad Gateway'); }
      if (socket.destroyed) return;
      if (!loggedIn(req)) return reject('401 Unauthorized');
      wss.handleUpgrade(req, socket, head, ws => {
        wss.emit('connection', ws, req); ws.token = sessionToken(req); ws.serverId = selectedServer;
        let remote, queue = [], queuedBytes = 0;
        ws.on('message', raw => {
          if (!store.authorized(ws.token)) { ws.close(4001, 'Session expired'); return; }
          try { if (remote) remote.send(raw.toString()); else { queuedBytes += raw.length; if (queuedBytes > 64 * 1024) ws.close(4002, 'Connection pending'); else queue.push(raw.toString()); } } catch { ws.close(1011, 'SSH unavailable'); }
        });
        ws.on('close', () => remote?.close()); ws.on('error', () => ws.close());
        servers.socket(selectedServer, url.pathname, {
          data: data => { if (ws.readyState !== WebSocket.OPEN) return; if (!store.authorized(ws.token)) { ws.close(4001, 'Session expired'); return; } if (ws.bufferedAmount > 2 * 1024 * 1024) ws.close(4002, 'Slow connection'); else ws.send(data); },
          close: () => ws.close(1011, 'SSH channel closed'),
        }).then(channel => { remote = channel; if (ws.readyState !== WebSocket.OPEN) { remote.close(); return; } for (const data of queue) remote.send(data); queue = []; }).catch(() => ws.close(1011, 'SSH unavailable'));
      });
      return;
    }
    req.url = url.pathname;
    const teamId = req.url?.match(/^\/team-runs\/(tm-[a-f0-9-]+)$/)?.[1];
    if (teamId) {
      const run = teams.get(teamId);
      if (archiveBlocked(teamId) || !run || !run.canContinue) return reject('404 Not Found');
      if ([...wss.clients].filter(client => client.teamRunId === teamId).length >= 8) return reject('429 Too Many Requests');
      wss.handleUpgrade(req, socket, head, ws => {
        wss.emit('connection', ws, req);
        ws.token = sessionToken(req); ws.teamRunId = teamId;
        let watcher, timer;
        const changed = () => {
          if (ws.readyState !== WebSocket.OPEN) return;
          if (!store.authorized(ws.token)) { ws.close(4001, 'Session expired'); return; }
          if (ws.bufferedAmount > 64 * 1024) { ws.close(4002, 'Slow connection'); return; }
          ws.send(JSON.stringify({ type: 'team-changed' }));
        };
        try {
          watcher = watch(join(dataDir, 'team-runs', run.id), (_event, file) => {
            if (String(file) !== 'state.json') return;
            clearTimeout(timer); timer = setTimeout(changed, 50);
          });
          watcher.on('error', () => ws.close(1011, 'State unavailable'));
          changed();
        } catch { ws.close(1011, 'State unavailable'); }
        ws.on('message', () => ws.close(1008, 'Read-only channel'));
        ws.on('error', () => ws.close());
        ws.on('close', () => { clearTimeout(timer); watcher?.close(); });
      });
      return;
    }
    const id = req.url?.match(/^\/terminal\/(tm-[a-f0-9-]+)$/)?.[1];
    if (!id || archiveBlocked(id)) return reject('404 Not Found');
    const windows = windowsEnabled && !terminals.records().some(row => row.id === id);
    let session;
    if (windows) {
      const results = await readWindowsSessions();
      if (socket.destroyed) return;
      if (!loggedIn(req)) return reject('401 Unauthorized');
      if (!results.reachable) return reject('503 Service Unavailable');
      session = results.rows.find(row => row.id === id);
    } else session = terminals.list().find(row => row.id === id);
    if (!session || !session.attachable) return reject('404 Not Found');
    if ([...wss.clients].filter(client => client.sessionId === id).length >= 8) return reject('429 Too Many Requests');
    wss.handleUpgrade(req, socket, head, async ws => {
      wss.emit('connection', ws, req);
      ws.token = sessionToken(req);
      ws.sessionId = id;
      let term;
      const queued = []; let queuedBytes = 0;
      const queueInput = raw => { queuedBytes += raw.length; if (queuedBytes > 64 * 1024) ws.close(4002, 'Connection pending'); else queued.push(raw); };
      ws.on('message', queueInput);
      ws.on('error', () => ws.close());
      const attach = { cols: 120, rows: 35, cwd: session.cwd, env: { ...process.env, TERM: 'xterm-256color' } };
      try { term = windows ? await windowsSessions.attach(id)
        : await nativeHost.spawn(terminals.tmux, terminals.attachArgs(id), attach); }
      catch (error) { console.error('PTY attach failed:', error.message); ws.close(1011, 'Terminal unavailable'); return; }
      if (ws.readyState !== WebSocket.OPEN || !store.authorized(ws.token)) { try { term.kill(); } catch {} ws.close(); return; }
      ws.off('message', queueInput);
      if (windows) {
        // An attach replays a bounded suffix. Reset the browser first to avoid
        // duplicating old output when its existing xterm auto-reconnects.
        ws.send(JSON.stringify({ type: 'reset' }));
        bindTerminalSocket(ws, term, () => store.authorized(ws.token), queued, undefined, { readyOnAttach: true });
      } else bindTerminalSocket(ws, term, () => store.authorized(ws.token), queued, data => { terminals.touch(id, data); if (teams.get(id)) teams.touch(id); terminalPrompts.input(id, data); }, { inputAllowed: () => !archivePending.has(id) && !archiveTerminal(id) && !terminalPrompts.isConfiguring(id) });
    });
  }
  server.on('upgrade', handleUpgrade);
  localServer?.on('upgrade', handleUpgrade);
  const heartbeat = setInterval(() => {
    for (const ws of wss.clients) {
      if (!store.authorized(ws.token) || ws.alive === false) { ws.terminate(); continue; }
      ws.alive = false;
      ws.ping();
      if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 'heartbeat' }));
    }
  }, 30_000);
  heartbeat.unref();
  wss.on('connection', ws => { ws.alive = true; ws.on('pong', () => { ws.alive = true; }); });
  async function close() {
    closing = true;
    for (const stream of mediaStreams) stream.controller.abort();
    clearInterval(terminalCleanup);
    clearInterval(pushTimer);
    clearInterval(loginCleanup);
    clearInterval(mediaCapture);
    clearInterval(resourceRefresh);
    await Promise.allSettled([idleScan, loginScan, pushScan, mediaScan, terminalPrompts.close(), teamBrowser?.close()]);
    clearInterval(heartbeat);
    clearInterval(imageCleanup);
    servers.close();
    hostAccess.close();
    for (const [id] of sudoSessions) revokeSudo(id);
    for (const ws of wss.clients) ws.terminate();
    await windowsSessions?.close();
    nativeHost.close();
    await new Promise(resolve => server.close(resolve));
    if (localServer) await new Promise(resolve => localServer.close(resolve));
    wss.close();
    store.close();
  }
  await finishPendingRemovals();
  return { server, localServer, close, store, terminals, accounts, sweepTerminals, scanIdle };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const monitor = await createMonitor();
  const port = Number(process.env.PORT || 4310);
  monitor.server.listen(port, process.env.HOST || '127.0.0.1', () => console.log(`Terminal Monitor: ${process.env.PUBLIC_ORIGIN || `http://localhost:${port}`}`));
  if (monitor.localServer) monitor.localServer.listen(Number(process.env.LOCAL_PORT), '127.0.0.1', () => console.log(`Local administration: http://localhost:${process.env.LOCAL_PORT}`));
  for (const signal of ['SIGTERM', 'SIGINT']) process.once(signal, async () => { await monitor.close(); process.exit(0); });
}
