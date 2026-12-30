import { agentTimeoutSeconds, defaultAgentTimeoutSeconds, maxAgentTimeoutSeconds } from '../../../../../common/team-member-settings.js';
import { teamBrowserEnabled } from '../../../../../common/team-browser-feature.js';
import { mountTeamBrowserPanel } from '../../../../../common/team-browser-panel.js';
import { enhanceProviderSelects } from '../../components/provider-select.js';
import { createSetupProgress } from '../../components/setup-progress.js';
import { renderTeamReportParts, renderTeamReportStatistics } from './team-report.js';
import './team-report.css';
import { renderTeamLiveActivity, createTeamLiveResponseBinder } from './team-live-activity.js';
import './team-live-activity.css';
import { renderAgentMarkdownImport, bindAgentMarkdownImport } from './agent-markdown-import.js';
import { renderTeamAgentCard, renderTeamAddAgentCard, openTeamAgentMarkdown, bindTeamAgentPathLists } from './team-agent-cards.js';
import './team-agent-cards.css';
import { renderAgentAccessChoices } from '../../components/agent-access.js';
import { computerUseGuideMarkup, bindComputerUseGuide } from './team-computer-use.js';
import { getSessionMembers, renderSessionMemberRoster, readSessionMemberSettings, bindSessionMemberRoster, bindSessionMemberProbes } from './team-session-members.js';
import { rememberMediaWorkspace } from "../workspace/media-return.js";
import { renderModelEffort, bindModelEffort } from '../../components/model-effort.js';
import { bindSessionListResize } from '../../components/session-list-resize.js';
import { ui, getLanguage } from '../../app/i18n.js';
import { agentMarkdownMaxBytes } from '../../../../../common/agent-markdown.js';
import { createImageInput, hydrateImages, clearImageScope } from '../workspace/images.js';
import { bindFolderPicker } from '../../components/folders.js';
import { sessionEndConfirmation } from '../../components/session-end-confirmation.js';
import { resumeSessionWithPassword } from '../../components/session-resume.js';
import { renderTeamPauseNotice, teamSessionPaused } from '../../components/session-pause-notice.js';
import { renderTeamFlow, updateTeamFlowPanel, mountFlowEdges } from './team-flow.js';
import { watchTeamRun } from './team-live.js';
import { renderMarkdown } from '../../components/chat-content.js';
import { renderTeamUsage, teamUsageAccounts } from './team-usage.js';
import { matchesAgentName } from '../../components/agent-search.js';
import { orderedTeamAgents, filterTeamAgents } from './team-agent-filter.js';
import { createMediaReplyDrafts, renderMediaReplyChips, mergeMediaReplyText, splitMediaReplyText } from '../workspace/media-reply-chips.js';
import { createSessionTools } from '../workspace/session-tools.js';
import { sessionMediaSource } from '../../../../../common/session-media-links.js';
import { agentProbeMessage } from '../accounts/agent-probe-ui.js';
import { questionAttachmentSources } from '../../../../../common/team-question-attachments.js';
import { teamQuestionImages, hydrateTeamQuestionImages } from './team-question-images.js';
import { hasTeamResultLink, requestPreviewFiles, renderRequestPreviewLinks } from './team-result-links.js';
import { createVoiceInput } from '../../components/voice-input.js';
import { createComposerQueue, renderComposerAction } from '../../components/prompt-queue.js';
import { teamSessionTitle } from '../../../../../common/team-session-title.js';
import { teamAgentName } from '../../../../../common/agent-names.js';
import { createTeamMemberUsage } from './team-member-usage.js';
import { renderTeamHarness, isTeamStatusQuery, readTeamProgress, renderTeamProgress } from './team-harness.js';
import { bindTeamCommands } from './team-commands.js';
import { appendTeamReply, createTeamReply, readTeamReply } from './team-message-reply.js';
import { teamConversationTimeline, localizeSteerStatus } from './team-conversation.js';
import { teamProgressCards, renderRequestProgress, bindRequestProgress, updateRequestProgressEstimate, teamRequestCancelSlot } from './team-request-progress.js';
import { renderTeamTime } from './team-time.js';
import { renderLeaderSubagents } from './leader-subagents.js';
import { renderSubagentSettings, bindSubagentSettings } from './leader-subagent-settings.js';
import { createTeamPromptLog } from './team-prompt-log.js';
import { renderSessionFolderSummary, sessionFolderName } from '../../components/session-folders.js';

import { createSessionArchive } from '../../components/session-archive.js';
import { closeRowActions, mobileSessionTitle, openRowActions, rowActionsTrigger } from '../../components/session-row-actions.js';
import { createSessionPins } from '../../components/session-pins.js';
import { mountSessionArchives } from '../terminals/terminal-archive-workspace.js';

export function createTeamsView({ initialState, serverId = 'local', api, esc, icon, badge, openDialog, toast, defaultCwd, refreshWorkspace, onPinsChange, onActivity }) {
  const pins = createSessionPins(serverId, 'team');
  function redrawPins() {
    renderRunList();
    onPinsChange?.();
  }
  const archives = createSessionArchive({ api, esc, icon, openDialog, toast });
  let disposeArchiveWorkspace;
  function closeArchiveWorkspace() {
    disposeArchiveWorkspace?.();
    disposeArchiveWorkspace = undefined;
    root.classList.remove('showing-team-archive');
  }
  function openArchived({ allTeams = false } = {}) {
    if (disposed || disposeArchiveWorkspace) return;
    voice.stop(); closeInfo(); closeSessionMenu(); sessionTools.close();
    root.classList.add('showing-team-archive');
    disposeArchiveWorkspace = mountSessionArchives(root, {
      api, esc, icon, badge, kind: 'team', toast, serverId, teamId: allTeams ? undefined : selectedTeamId,
      widthKey: 'team-archive-width:' + serverId,
      back: () => {
        closeArchiveWorkspace(); updateLive();
        const buttons = [...root.querySelectorAll('#team-desktop-archives,#team-mobile-archives')];
        buttons.find(button => button.offsetWidth)?.focus();
      },
      remove: (row, reload) => deleteRun(row.sessionId, row, reload),
      restore: row => archives.restore(row, row.sessionId, `/team-runs/${encodeURIComponent(row.sessionId)}/restore-archive`, true, async (_result, id) => {
        closeArchiveWorkspace();
        await refreshWorkspace();
        await openRun(id);
        toast(ui('Đã bỏ lưu trữ phiên.'));
      }),
    });
    updateLive();
  }
  const root = document.querySelector('#teams-view');
  let browserPanel = null;
  function closeBrowserPanel(){ browserPanel?.dispose(); browserPanel=null; }
  function openTeamBrowser(run) {
    if (!teamBrowserEnabled) return;
    if (browserPanel) { closeBrowserPanel(); return; }
    if (!run?.sessionId) return;
    closeInfo();
    const workspace = root.querySelector('.team-chat-workspace');
    if (!workspace) return;
    browserPanel = mountTeamBrowserPanel(workspace, {
      api, endpoint: '/team-runs/' + encodeURIComponent(run.sessionId) + '/browser', streamEndpoint: serverId === 'local' ? '/api/team-runs/' + encodeURIComponent(run.sessionId) + '/browser/stream' : null, translate: ui,
      onClose: () => { browserPanel=null;root.querySelector('#team-browser-trigger')?.setAttribute('aria-pressed','false'); },
      onAsk: () => { if(matchMedia('(max-width:900px)').matches)closeBrowserPanel(); const input=root.querySelector('#team-followup-prompt');if(input&&!input.disabled){if(!input.value)input.value='Dùng Browser của task này để ';input.focus();input.dispatchEvent(new Event('input',{bubbles:true}));} }
    });
    root.querySelector('#team-browser-trigger')?.setAttribute('aria-pressed','true');
  }

  const sessionTools = createSessionTools({ api, serverId, kind: 'team', triggerIcon: 'checklist', menuGroup: 'team-header-menu', onMediaReply: (session, files) => {
    if (currentRun?.sessionId !== session.id || !currentRun.canContinue) throw new Error(ui('Mở phiên để phản hồi cho agent.'));
    const input = root.querySelector('#team-followup-prompt');
    if (!input || input.disabled) throw new Error(ui('Mở phiên để phản hồi cho agent.'));
    mediaReplies.add(session.id, files); showMediaReplies(session.id); updateTeamSend();
    return () => input.focus({ preventScroll: false });
  } });
  const memberUsage = createTeamMemberUsage(api, () => { closeInfo(); selectTab('usage'); }, badge);
  const deletedRuns = new Set();
  const collapsedRunGroups = new Set(initialState?.collapsedRunGroups);
  let openingRun = 0;
  let library = { agents: [], errors: [] }, runs = [], allRuns = [], activeRun = initialState?.activeRun || null, libraryVersion = '', runVersion = '';
  let libraryMutationVersion = 0;
  let skillsBusy = false;
  const leaderSaving = new Set();
  let skillsDirty = initialState?.skillsDirty || false, selectedSkills = initialState?.selectedSkills || [], teamFolders = [], availableAccounts = [];
  const sharedFields = { codex: 'sharedCodexPath', claude: 'sharedClaudePath', gemini: 'sharedGeminiPath' };
  const providerNames = { codex: 'Codex', claude: 'Claude', gemini: 'Antigravity' };
  let sharedProvider = initialState?.sharedProvider || 'codex', sharedBusy = false;
  const sharedPaths = { ...initialState?.sharedPaths }, sharedDirty = new Set(initialState?.sharedDirty);
  let accountUsage = [], usageErrors = new Map(), usageLoading = false, usageRequest = 0, disposed = false;
  const teamStorageKey = serverId === 'local' ? 'selected-team' : 'selected-team:' + serverId;
  let selectedTeamId = localStorage.getItem(teamStorageKey) || '';
  let visible = !root.hidden, stopLive = null, watchedRun = null, stopEdges = null, currentRun = null;
  let flowSelection = { node: 'system:runner', message: null }, liveStatus = 'connecting';
  const promptLog = createTeamPromptLog({ api, esc, badge, isVisible: () => visible && currentTab === 'flow' && !disposed });
  const bindLiveResponses = createTeamLiveResponseBinder({api, isCurrent: (id, requestId) => !disposed && visible && activeRun === id && currentRun?.sessionId === id && currentRun?.liveActivity?.requestId === requestId,
    openResponse: target => {
      if (activeRun !== target.sessionId || currentRun?.liveActivity?.requestId !== target.requestId) return;
      flowSelection = {node:'agent:' + target.agentId,message:null};
      selectTab('flow'); promptLog.openResponse(target);
    },
  });
  let promptQueue;
  const editBackups = new Map(initialState?.editBackups);
  const replyDrafts = new Map(initialState?.replyDrafts);
  const mediaReplies = createMediaReplyDrafts(initialState?.mediaReplies);
  function showMediaReplies(id) {
    if (currentRun?.sessionId !== id) return;
    renderMediaReplyChips(root.querySelector('#team-followup-form'), mediaReplies.get(id), line => {
      mediaReplies.remove(id,line); showMediaReplies(id); updateTeamSend(); root.querySelector('#team-followup-prompt')?.focus();
    }, sending.has(id) || teamSessionPaused(currentRun.status));
  }
  function showReplyDraft(id) {
    const form = root.querySelector('#team-followup-form'), bar = form?.querySelector('.team-reply-draft');
    if (!bar || currentRun?.sessionId !== id) return;
    const quote = replyDrafts.get(id);
    bar.hidden = !quote;
    if (!quote) return;
    bar.querySelector('strong').textContent = quote.author === 'user' ? ui('Trả lời bạn') : ui('Trả lời Agent Harbor');
    bar.querySelector('span').textContent = quote.excerpt;
  }
  function setReplyDraft(id, quote) {
    if (quote) replyDrafts.set(id, quote); else replyDrafts.delete(id);
    showReplyDraft(id);
  }
  const images = createImageInput(api, () => activeRun, updateTeamSend);
  const voice = createVoiceInput(() => activeRun);
  const drafts = new Map(initialState?.drafts), reading = new Map(initialState?.reading), sending = new Set();
  const progressReplies = new Map(initialState?.progressReplies);
  function updateTeamSend() {
    const form = root.querySelector('#team-followup-form');
    if (!form || !currentRun) return;
    const legacyBusy = ['running', 'paused', 'pausing'].includes(currentRun.status) || currentRun.pending;
    const text = form.querySelector('textarea').value, statusQuery = isTeamStatusQuery(text);
    renderComposerAction(form.querySelector('[type="submit"], [data-action]'), { text, hasAttachments: images.hasImages || mediaReplies.get(currentRun.sessionId).length > 0, state: promptQueue?.state, disabled: currentRun.requiresMemberConfiguration || teamSessionPaused(currentRun.status) || sending.has(currentRun.sessionId) || !statusQuery && (images.blocked || promptQueue?.checking || promptQueue?.busy || !promptQueue?.supported && legacyBusy) }, action => promptQueue.control(action));
  }
  promptQueue = createComposerQueue({
    api, initialState: initialState?.queue, onState: updateTeamSend,
    teamRequestControls: (scope, state) => teamRequestCancelSlot(root, currentRun, scope, state),
    onError: message => { const error = root.querySelector('#team-followup-error'); if (error) error.textContent = message; },
    async onRestore(item, kind) {
      const id = currentRun?.sessionId, textarea = root.querySelector('#team-followup-prompt');
      if (!textarea || id !== activeRun) return;
      if (kind === 'cancel') {
        const backup = editBackups.get(id); editBackups.delete(id);
        textarea.value = backup?.text || ''; images.restoreState([[id, backup?.images || []]]);
        setReplyDraft(id, backup?.quote); mediaReplies.set(id,backup?.media);
      } else {
        if (!editBackups.has(id)) editBackups.set(id, { text: textarea.value, images: images.snapshot(), quote: replyDrafts.get(id), media: mediaReplies.get(id) });
        await images.restoreAttachments(id, item.attachments);
        if (disposed || currentRun?.sessionId !== id || activeRun !== id) return;
        const saved = readTeamReply(item.prompt || item.text);
        setReplyDraft(id, saved.quote);
        const split=splitMediaReplyText(saved.quote && item.text === item.prompt ? saved.text : item.text); textarea.value=split.text; mediaReplies.set(id,split.entries);
      }
      showMediaReplies(id); drafts.set(id, textarea.value); textarea.oninput(); updateTeamSend(); textarea.focus({ preventScroll: true });
    },
  });
  if (initialState?.images) images.restoreState(initialState.images);
  let currentTab = initialState?.tab || 'sessions';
  const scoped = (path, id = selectedTeamId) => path + (id ? `?teamId=${encodeURIComponent(id)}` : '');
  const states = { running: ui('Đang chạy'), pausing: ui('Đang tạm dừng…'), paused: ui('Tạm dừng'), idle: ui('Chờ lệnh'), completed: ui('Chờ lệnh'), failed: ui('Lỗi'), stopped: ui('Tạm dừng'), hibernated: ui('Tạm dừng') };
  root.innerHTML = ui`<section class="team-library"><div class="team-selector"><label for="team-selector">Chọn team đang có hoặc tạo team mới</label><div class="directory-input"><div class="team-select-control"><select id="team-selector" aria-label="Chọn team đang có"></select><div class="team-select-value" aria-hidden="true"><span class="team-select-title"><strong class="team-select-prefix">Team:</strong><span id="team-selected-name">Chưa có team</span></span><span id="team-folder-path"></span></div></div><button type="button" id="new-team-folder" class="secondary">Tạo team mới</button><button type="button" id="add-team-members" class="primary" disabled>${icon('users',16)}Thêm agents</button><button type="button" id="rename-team-folder" class="secondary" disabled>${icon('edit',16)}Đổi tên team</button><button type="button" id="delete-team-folder" class="secondary team-delete-button" disabled>${icon('trash',16)}Xóa team</button></div><p class="directory-help">Mở folder Codex, Claude, Antigravity hoặc folder chứa các hồ sơ này. Không cần cấu trúc hay file của ứng dụng; vai trò và cấu hình được bổ sung khi bạn lưu chỉnh sửa hoặc tạo team.</p></div><form id="agent-skills-form" class="team-skills-form"><label class="team-settings-section-label">${icon('layers',18)}<span>Rules/skills chung</span></label><p class="team-settings-description">Chọn thư mục có rules, skills hoặc cả hai cho các agent bên dưới.</p><div id="agent-skills-list" class="shared-skills-list"></div><p id="agent-skills-diagnostic" class="directory-help" role="status" hidden></p><div class="team-skills-actions"><input id="agent-skills-path" type="hidden"><button type="button" id="browse-agent-skills" class="secondary" aria-expanded="false" aria-controls="agent-skills-picker">${icon('folder', 16)}Thêm thư mục rules/skills</button><button type="submit" class="secondary">${icon('layers',16)}Áp dụng rules/skills cho tất cả agents</button></div><section id="agent-skills-picker" class="folder-picker" aria-label="Chọn thư mục rules/skills trên máy chủ" hidden></section><p class="directory-help team-settings-note">${icon('info',15)}<span>Bỏ thư mục đã áp dụng sẽ gỡ rules/skills chung khỏi team ngay. Rules/skills riêng không đổi.</span></p><p id="agent-skills-error" class="error" role="alert"></p></form><form id="shared-provider-form" class="team-skills-form"><label for="shared-provider"><span class="team-settings-section-label">${icon('cpu',18)}Loại agent dùng thư mục chung</span><select id="shared-provider"><option value="codex">Codex</option><option value="claude">Claude</option><option value="gemini">Antigravity</option></select></label><label id="shared-provider-label" for="shared-provider-path">Thư mục Codex dùng chung</label><div class="directory-input shared-provider-directory"><div class="shared-provider-path-control"><input id="shared-provider-path" readonly><button type="button" id="clear-shared-provider" class="secondary" aria-label="Bỏ chọn" title="Bỏ chọn">Bỏ</button></div><button type="button" id="browse-shared-provider" class="secondary" aria-expanded="false" aria-controls="shared-provider-picker">${icon('folder', 16)}Chọn thư mục Codex</button></div><section id="shared-provider-picker" class="folder-picker" aria-label="Chọn thư mục dùng chung trên máy chủ" hidden></section><p id="shared-provider-help" class="directory-help"></p><button type="submit" class="secondary">Áp dụng cho agents Codex</button><p class="directory-help team-settings-note">${icon('info',15)}<span>Chỉ lưu cho agent cùng loại trong team hiện tại. Mở phiên mới để dùng cấu hình vừa lưu.</span></p><p id="shared-provider-error" class="error" role="alert"></p></form><div class="team-library-heading"><h2>${icon('layers',19)}Folder agents <span id="team-agent-filter-count-mobile" role="status" aria-live="polite"></span></h2><span>Chọn Leader tại đây. Chọn thành viên khi mở phiên.</span></div><div class="team-agent-filters"><label class="team-agent-search">${icon('search',16)}<input type="search" id="team-agent-search" aria-label="Tìm tên agent…" placeholder="Tìm tên agent…" autocomplete="off"></label><select id="team-agent-type" aria-label="Loại agent"><option value="all">Tất cả loại agent</option><option value="codex">Codex</option><option value="claude">Claude</option><option value="gemini">Antigravity</option></select><span id="team-agent-filter-count" role="status" aria-live="polite"></span></div><div id="agent-folders" class="account-grid"></div><p id="team-agent-filter-empty" class="team-empty" hidden>Không tìm thấy agent phù hợp.</p><div id="agent-folder-errors"></div></section><div class="team-history"><section><h2>Phiên team</h2><div id="team-run-list"></div></section><section id="team-run-detail" class="team-run-detail"><p class="subtle">Chọn một phiên để xem phân công, phản hồi và kết quả.</p></section></div>`;
  root.querySelector('.team-history').outerHTML = ui`<div class="team-history team-chat-workspace" id="team-panel-sessions" role="tabpanel" aria-labelledby="team-tab-sessions"><div class="team-session-toolbar"><button type="button" class="secondary" id="chat-session-toggle" aria-expanded="false" aria-controls="team-session-list">${icon('message', 18)}Danh sách phiên</button><button type="button" class="primary" id="chat-new-session">${icon('plus', 18)}Tạo phiên</button><button type="button" class="icon-button" id="team-mobile-archives" aria-label="Phiên đã lưu trữ">${icon('archive', 18)}<span>Phiên đã lưu trữ</span></button></div><aside id="team-session-list" class="team-sessions" aria-label="Phiên làm việc của team"><div class="session-list-resize team-session-resize" role="separator" tabindex="0" aria-orientation="vertical" aria-controls="team-session-list" aria-label="Đổi chiều rộng danh sách phiên" title="Kéo để đổi chiều rộng; nhấp đúp để đặt lại"></div><div class="chat-sidebar-heading"><h2>Phiên làm việc</h2><div class="session-heading-actions"><button type="button" class="icon-button team-desktop-collapse" id="team-collapse-sessions" aria-label="Thu gọn danh sách phiên" title="Thu gọn danh sách phiên" aria-controls="team-session-list" aria-expanded="true"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m11 7-5 5 5 5m7-10-5 5 5 5"/></svg></button><button type="button" id="team-desktop-archives" class="icon-button" aria-label="Phiên đã lưu trữ" title="Phiên đã lưu trữ">${icon('archive', 18)}</button><button type="button" id="team-desktop-create" class="icon-button" aria-label="Tạo phiên team" title="Tạo phiên team">${icon('plus', 18)}</button></div></div><div class="search team-session-search">${icon('search', 17)}<input id="team-session-search" type="search" aria-label="Tìm phiên team" placeholder="Tìm phiên team…"></div><div id="team-run-list"></div><div class="session-footer team-session-footer">${icon('shield', 14)}<span>Team: chờ lệnh 1 giờ → tạm dừng. Có thể tiếp tục lại.</span></div></aside><section id="team-run-detail" class="team-run-detail"></section></div>`;
  root.prepend(root.querySelector('.team-selector'));
  renderEmptyRun();
  const layout = document.createElement('div'); layout.className = 'team-layout';
  layout.innerHTML = ui`<aside class="team-tab-sidebar"><nav id="team-tab-list" class="team-tabs" role="tablist" aria-label="Agent team" aria-orientation="vertical"><button type="button" id="team-tab-sessions" role="tab" data-team-tab="sessions" aria-controls="team-panel-sessions" aria-label="Phiên làm việc">${icon('message', 18)}<span>Phiên làm việc</span></button><button type="button" id="team-tab-flow" role="tab" data-team-tab="flow" aria-controls="team-panel-flow" aria-label="Luồng Agent · điều phối realtime">${icon('workflow', 18)}<span>Luồng Agent · điều phối realtime</span></button><button type="button" id="team-tab-usage" role="tab" data-team-tab="usage" aria-controls="team-panel-usage" aria-label="Usage">${icon('chart', 18)}<span>Usage</span></button><button type="button" id="team-tab-settings" role="tab" data-team-tab="settings" aria-controls="team-panel-settings" aria-label="Cấu hình team & agent">${icon('sliders', 18)}<span>Cấu hình team & agent</span></button></nav></aside><div class="team-panels"></div>`;
  const expandSessions = document.createElement('button');
  expandSessions.type = 'button';
  expandSessions.id = 'team-expand-sessions';
  expandSessions.className = 'icon-button team-desktop-expand';
  expandSessions.setAttribute('aria-label', ui('Mở rộng danh sách phiên'));
  expandSessions.title = ui('Mở rộng danh sách phiên');
  expandSessions.setAttribute('aria-controls', 'team-session-list');
  expandSessions.setAttribute('aria-expanded', 'false');
  expandSessions.innerHTML = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 7 5 5-5 5m7-10 5 5-5 5"/></svg>';
  expandSessions.hidden = true;
  layout.querySelector('.team-tab-sidebar').append(expandSessions);
  root.append(layout);
  const panels = layout.querySelector('.team-panels');
  const settings = document.createElement('section'); settings.id = 'team-panel-settings';
  settings.setAttribute('role', 'tabpanel'); settings.setAttribute('aria-labelledby', 'team-tab-settings');
  settings.append(root.querySelector('.team-library'));
  const teamActions = document.createElement('div'); teamActions.className = 'team-settings-actions';
  root.querySelectorAll('.team-selector .directory-input>button:not(#new-team-folder)').forEach(button => teamActions.append(button));
  const defaultFolderButton = document.createElement('button');
  defaultFolderButton.type = 'button'; defaultFolderButton.id = 'team-default-folder'; defaultFolderButton.className = 'secondary';
  defaultFolderButton.innerHTML = icon('folder', 16) + ui('Folder làm việc mặc định');
  teamActions.insertBefore(defaultFolderButton, teamActions.querySelector('#delete-team-folder'));
  const defaultFolderPath = document.createElement('span');
  defaultFolderPath.id = 'team-default-folder-path'; defaultFolderPath.className = 'team-default-workspace-path';
  teamActions.append(defaultFolderPath);
  settings.querySelector('.team-library').prepend(teamActions);
  const teamSelector = root.querySelector('.team-selector');
  const newTeam = teamSelector.querySelector('#new-team-folder');
  newTeam.innerHTML = icon('team-plus', 20); newTeam.setAttribute('aria-label', ui('Tạo team mới')); newTeam.title = ui('Tạo team mới');
  const configuration = document.createElement('div'); configuration.className = 'team-configuration-grid';
  const skillsForm = settings.querySelector('#agent-skills-form');
  skillsForm.before(configuration);
  configuration.append(skillsForm, settings.querySelector('#shared-provider-form'));
  const flow = document.createElement('section'); flow.id = 'team-panel-flow';
  flow.setAttribute('role', 'tabpanel'); flow.setAttribute('aria-labelledby', 'team-tab-flow');
  flow.innerHTML = '<section id="team-flow-overview" class="team-flow-overview"></section>';
  const usagePanel = document.createElement('section'); usagePanel.id = 'team-panel-usage';
  usagePanel.setAttribute('role', 'tabpanel'); usagePanel.setAttribute('aria-labelledby', 'team-tab-usage');
  usagePanel.innerHTML = ui`<div class="section-toolbar"><h2>Usage của team</h2><button type="button" class="secondary" id="team-refresh-usage">${icon('refresh', 16)}Làm mới usage</button></div><p class="usage-footnote team-usage-note">Quota và token lấy từ tài khoản cha của từng agent, gồm cả hoạt động ngoài team. Các agent cùng tài khoản cha dùng chung quota; không cộng dồn phần trăm.</p><div id="team-usage-list" class="usage-grid"></div>`;
  panels.append(flow, settings, root.querySelector('.team-history'), usagePanel);
  const disposeSessionResize = bindSessionListResize(root.querySelector('.team-chat-workspace'), root.querySelector('.team-session-resize'), 'team-session-width:' + serverId);
  usagePanel.querySelector('#team-refresh-usage').onclick = refreshTeamUsage;
  function renderUsage() {
    const button = usagePanel.querySelector('#team-refresh-usage');
    button.disabled = usageLoading || !library.agents.some(agent => agent.accountId);
    button.innerHTML = `${icon('refresh', 16)}${usageLoading ? ui('Đang đọc usage…') : ui('Làm mới usage')}`;
    usagePanel.querySelector('#team-usage-list').setAttribute('aria-busy', String(usageLoading));
    usagePanel.querySelector('#team-usage-list').innerHTML = renderTeamUsage(teamUsageAccounts(library.agents, availableAccounts), accountUsage, usageErrors, esc, badge);
  }
  async function refreshTeamUsage() {
    if (usageLoading || disposed) return;
    const teamId = selectedTeamId, request = ++usageRequest;
    const ids = [...new Set(teamUsageAccounts(library.agents, availableAccounts).map(agent => agent.accountId).filter(Boolean))];
    usageLoading = true; usageErrors.clear(); renderUsage();
    const results = await Promise.allSettled(ids.map(id => api(`/accounts/${encodeURIComponent(id)}/usage`)));
    if (disposed || request !== usageRequest || teamId !== selectedTeamId) return;
    results.forEach((result, index) => {
      if (result.status === 'fulfilled') accountUsage = [...accountUsage.filter(row => row.accountId !== ids[index]), result.value];
      else usageErrors.set(ids[index], result.reason.message);
    });
    usageLoading = false; renderUsage();
  }
  function selectTab(name) {
    if (name !== 'sessions') { voice.stop(); sessionTools.close(); closeBrowserPanel(); }
    currentTab = name;
    syncDesktopSessions();
    closeSessionMenu();
    closeInfo();
    root.querySelector('#team-actions-menu[open]')?.removeAttribute('open');
    const conversation = root.querySelector('.team-conversation');
    if (conversation?.clientHeight && currentRun?.sessionId) reading.set(currentRun.sessionId, { ...reading.get(currentRun.sessionId), scroll: conversation.scrollTop, bottom: conversation.scrollHeight - conversation.clientHeight - conversation.scrollTop < 80 });
    // Request progress has nested tabpanels; only switch the four Team workspaces.
    layout.querySelectorAll('.team-panels > [role="tabpanel"]').forEach(panel => { panel.hidden = panel.id !== 'team-panel-' + name; });
    panels.scrollTop = 0;
    root.querySelectorAll('[data-team-tab]').forEach(button => {
      const active = button.dataset.teamTab === name;
      button.setAttribute('aria-selected', String(active)); button.tabIndex = active ? 0 : -1;
    });
    if (name === 'sessions' && conversation) {
      const position = reading.get(currentRun?.sessionId);
      conversation.scrollTop = !position || position.bottom ? conversation.scrollHeight : position.scroll || 0;
    }
    if (name === 'flow' && currentRun) renderFlow(currentRun);
    if (name === 'usage') { renderUsage(); void refreshTeamUsage(); }
  }
  const tabs = [...layout.querySelectorAll('[data-team-tab]')];
  const mobileTabs = window.matchMedia('(max-width:720px)');
  const desktopTabs = window.matchMedia('(min-width:761px)');
  const sessionPanel = root.querySelector('#team-panel-sessions');
  const collapseSessions = root.querySelector('#team-collapse-sessions');
  const collapseKey = 'team-session-collapsed:' + serverId;
  let desktopSessionsCollapsed = false;
  try { desktopSessionsCollapsed = localStorage.getItem(collapseKey) === 'true'; } catch {}
  function syncDesktopSessions() {
    const collapsed = desktopTabs.matches && desktopSessionsCollapsed;
    sessionPanel.classList.toggle('desktop-sessions-collapsed', collapsed);
    collapseSessions.setAttribute('aria-expanded', String(!collapsed));
    expandSessions.hidden = !collapsed || currentTab !== 'sessions';
  }
  function setDesktopSessionsCollapsed(value) {
    desktopSessionsCollapsed = value;
    try { localStorage.setItem(collapseKey, String(value)); } catch {}
    syncDesktopSessions();
    (value ? expandSessions : collapseSessions).focus({ preventScroll: true });
  }
  collapseSessions.onclick = () => setDesktopSessionsCollapsed(true);
  expandSessions.onclick = () => setDesktopSessionsCollapsed(false);
  const sessionTab = root.querySelector('#team-tab-sessions');
  const sessionToolbar = root.querySelector('.team-session-toolbar');
  const tabSidebar = root.querySelector('.team-tab-sidebar');
  let holdTimer, holdStart, held = false;
  function cancelSessionHold() { clearTimeout(holdTimer); holdStart = null; }
  function closeSessionMenu() {
    cancelSessionHold();
    tabSidebar.classList.remove('session-menu-open');
    sessionTab.setAttribute('aria-expanded', 'false');
  }
  function setAgentsOpen(open) {
    const panel = root.querySelector('#team-header-agent-list'), trigger = root.querySelector('#team-header-agents-trigger');
    if (!panel || !trigger) return;
    panel.hidden = !open; trigger.setAttribute('aria-expanded', String(open));
    memberUsage.setOpen(open);
  }
  function closeAgents() { setAgentsOpen(false); }
  function setInfoOpen(open) {
    const menu = root.querySelector('.team-header-more'), trigger = root.querySelector('#team-info-trigger');
    if (!menu || !trigger) return;
    menu.dataset.open = String(open); trigger.setAttribute('aria-expanded', String(open));
  }
  function closeInfo() { setInfoOpen(false); closeAgents(); }
  function openSessionMenu() {
    selectTab('sessions');
    tabSidebar.classList.add('session-menu-open');
    sessionTab.setAttribute('aria-expanded', 'true');
  }
  const updateTabOrientation = () => {
    closeSessionMenu();
    closeInfo();
    root.querySelector('#team-tab-list').setAttribute('aria-orientation', desktopTabs.matches ? 'vertical' : 'horizontal');
    syncDesktopSessions();
    if (mobileTabs.matches) {
      layout.prepend(tabSidebar);
      tabSidebar.append(sessionToolbar);
      sessionTab.setAttribute('aria-controls', 'team-panel-sessions team-session-actions');
    } else {
      if (desktopTabs.matches) layout.prepend(tabSidebar);
      else teamSelector.append(tabSidebar);
      root.querySelector('#team-panel-sessions').prepend(sessionToolbar);
      sessionTab.setAttribute('aria-controls', 'team-panel-sessions');
      sessionTab.removeAttribute('aria-expanded');
    }
  };
  sessionToolbar.id = 'team-session-actions';
  sessionToolbar.setAttribute('aria-label', ui('Thao tác phiên làm việc'));
  sessionTab.onpointerdown = event => {
    held = false;
    if (!mobileTabs.matches || event.button !== 0) return;
    holdStart = { x: event.clientX, y: event.clientY };
    holdTimer = setTimeout(() => { held = true; openSessionMenu(); }, 450);
  };
  sessionTab.onpointermove = event => {
    if (holdStart && Math.hypot(event.clientX - holdStart.x, event.clientY - holdStart.y) > 10) cancelSessionHold();
  };
  sessionTab.onpointerup = sessionTab.onpointercancel = sessionTab.onpointerleave = cancelSessionHold;
  sessionTab.oncontextmenu = event => { if (mobileTabs.matches) event.preventDefault(); };
  const dismissSessionMenu = event => {
    if (!tabSidebar.contains(event.target)) closeSessionMenu();
    if (!memberUsage.contains(event.target) && !root.querySelector('.team-header-more')?.contains(event.target)) closeInfo();
  };
  const escapeSessionMenu = event => {
    if (event.defaultPrevented) return;
    if (event.key === 'Escape' && tabSidebar.classList.contains('session-menu-open')) { closeSessionMenu(); sessionTab.focus(); }
    if (event.key === 'Escape' && root.querySelector('#team-header-agent-list')?.hidden === false) { closeAgents(); root.querySelector('#team-header-agents-trigger').focus(); }
    else if (event.key === 'Escape' && root.querySelector('.team-header-more')?.dataset.open === 'true') { closeInfo(); root.querySelector('#team-info-trigger').focus(); }
  };
  document.addEventListener('pointerdown', dismissSessionMenu);
  document.addEventListener('keydown', escapeSessionMenu);
  updateTabOrientation();
  mobileTabs.addEventListener('change', updateTabOrientation);
  desktopTabs.addEventListener('change', updateTabOrientation);
  root.querySelector('#chat-session-toggle').title = ui('Danh sách phiên');
  root.querySelector('#chat-new-session').title = ui('Tạo phiên');
  tabs.forEach((button, index) => {
    button.onclick = event => {
      if (button === sessionTab && held) { held = false; event.preventDefault(); return; }
      selectTab(button.dataset.teamTab);
    };
    button.onkeydown = event => {
      if (button === sessionTab && mobileTabs.matches && (event.key === 'ContextMenu' || event.shiftKey && event.key === 'F10')) {
        event.preventDefault(); openSessionMenu(); sessionToolbar.querySelector('button').focus(); return;
      }
      const offset = { ArrowRight: 1, ArrowLeft: -1, ...(desktopTabs.matches && { ArrowDown: 1, ArrowUp: -1 }), Home: -index, End: tabs.length - 1 - index }[event.key];
      if (offset === undefined) return;
      event.preventDefault();
      const next = tabs[(index + offset + tabs.length) % tabs.length]; next.click(); next.focus();
    };
  });
  selectTab(currentTab);
  root.querySelector('#team-desktop-archives').onclick = () => openArchived();
  root.querySelector('#team-mobile-archives').onclick = () => openArchived();
  root.querySelector('#chat-new-session').onclick = () => { closeSessionMenu(); create(); };
  root.querySelector('#team-desktop-create').onclick = create;
  root.querySelector('#team-session-search').oninput = renderRunList;
  root.querySelector('#chat-session-toggle').setAttribute('aria-expanded', String(window.matchMedia('(min-width:761px)').matches));
  root.querySelector('#chat-session-toggle').onclick = () => {
    closeSessionMenu();
    const panel = root.querySelector('#team-panel-sessions');
    const open = getComputedStyle(root.querySelector('#team-session-list')).display === 'none';
    panel.classList.toggle('sessions-open', open);
    panel.classList.toggle('sessions-hidden', !open);
    root.querySelector('#chat-session-toggle').setAttribute('aria-expanded', String(open));
  };
  root.querySelector('#team-selector').onchange = async event => {
    openingRun++;
    selectedTeamId = event.target.value; localStorage.setItem(teamStorageKey, selectedTeamId);
    skillsDirty = false; selectedSkills = []; sharedDirty.clear(); libraryVersion = '';
    root.querySelector('#agent-skills-picker').hidden = true;
    root.querySelector('#agent-skills-error').textContent = '';
    voice.stop(); activeRun = null; currentRun = null; runVersion = ''; updateLive();
    renderEmptyRun();
    root.querySelector('#team-session-search').value = '';
    renderRunList();
    usageRequest++; usageLoading = false; usageErrors.clear(); library = { agents: [], errors: [] }; renderUsage(); renderSharedProvider(); renderSharedSkills(); renderLibrary();
    try { await refresh(); if (!usagePanel.hidden) await refreshTeamUsage(); } catch (error) { toast(error.message); }
  };
  root.querySelector('#new-team-folder').onclick = createTeamFolder;
  root.querySelector('#add-team-members').onclick = addTeamMembers;
  root.querySelector('#rename-team-folder').onclick = renameTeamFolder;
  defaultFolderButton.onclick = editTeamDefaultFolder;
  root.querySelector('#delete-team-folder').onclick = deleteTeamFolder;
  let skillsPickerTeam;
  const skillsBrowse = root.querySelector('#browse-agent-skills');
  bindFolderPicker({ api, input: root.querySelector('#agent-skills-path'),
    button: skillsBrowse, picker: root.querySelector('#agent-skills-picker'), onSelect: path => {
      if (skillsPickerTeam !== selectedTeamId || skillsBusy || selectedSkills.includes(path)) return;
      if (selectedSkills.length >= 32) { toast(ui('Chọn tối đa 32 thư mục rules/skills.')); return; }
      skillsDirty = true; selectedSkills = [...selectedSkills, path]; renderSharedSkills();
    },
  });
  const chooseSkillsFolder = skillsBrowse.onclick;
  skillsBrowse.onclick = () => { skillsPickerTeam = selectedTeamId; return chooseSkillsFolder(); };
  function renderSharedProvider() {
    const name = providerNames[sharedProvider], field = sharedFields[sharedProvider];
    root.querySelector('#shared-provider').disabled = sharedBusy;
    root.querySelector('#shared-provider-label').textContent = ui`Thư mục ${name} dùng chung`;
    const input = root.querySelector('#shared-provider-path');
    input.value = sharedPaths[sharedProvider] || '';
    input.placeholder = library['default' + field[0].toUpperCase() + field.slice(1)] || '';
    const browse = root.querySelector('#browse-shared-provider');
    browse.innerHTML = ui`${icon('folder', 16)}Chọn thư mục ${name}`; browse.disabled = sharedBusy || browse.getAttribute('aria-busy') === 'true';
    root.querySelector('#clear-shared-provider').disabled = sharedBusy;
    root.querySelector('#shared-provider-help').textContent = ({ codex: ui('Dùng chung plugins, rules, skills và hướng dẫn AGENTS.md / RTK.md.'), claude: ui('Chọn thư mục .claude để dùng chung skills, commands, agents, rules và hướng dẫn CLAUDE.md / RTK.md.'), gemini: ui('Chọn thư mục .gemini để dùng chung skills, commands và hướng dẫn GEMINI.md / RTK.md.') })[sharedProvider] + ui(' Xác thực, cấu hình riêng và lịch sử của từng agent được giữ riêng.');
    const button = root.querySelector('#shared-provider-form [type="submit"]');
    const count = library.agents.filter(agent => agent.provider === sharedProvider).length;
    button.innerHTML = icon('layers', 16) + esc(sharedBusy ? ui('Đang áp dụng…') : ui`Áp dụng cho agents ${name} (${count})`);
    button.disabled = sharedBusy || !count;
  }
  root.querySelector('#shared-provider').onchange = event => {
    sharedProvider = event.target.value;
    root.querySelector('#shared-provider-picker').hidden = true;
    root.querySelector('#browse-shared-provider').setAttribute('aria-expanded', 'false');
    root.querySelector('#shared-provider-error').textContent = '';
    renderSharedProvider();
  };
  let pickerProvider, pickerTeam;
  bindFolderPicker({ api, esc, icon, input: root.querySelector('#shared-provider-path'), button: root.querySelector('#browse-shared-provider'), picker: root.querySelector('#shared-provider-picker'), onSelect: path => {
    if (pickerProvider !== sharedProvider || pickerTeam !== selectedTeamId) throw new Error(ui('Đã đổi team hoặc loại agent. Chọn lại thư mục.'));
    sharedPaths[sharedProvider] = path; sharedDirty.add(sharedProvider);
  } });
  const sharedBrowse = root.querySelector('#browse-shared-provider'), chooseSharedFolder = sharedBrowse.onclick;
  sharedBrowse.onclick = () => {
    if (sharedBrowse.getAttribute('aria-busy') === 'true') return;
    pickerProvider = sharedProvider; pickerTeam = selectedTeamId; return chooseSharedFolder();
  };
  root.querySelector('#clear-shared-provider').onclick = () => { sharedPaths[sharedProvider] = ''; sharedDirty.add(sharedProvider); renderSharedProvider(); };
  const sharedProviderProgress = createSetupProgress(root.querySelector('#shared-provider-error'));
  const sharedSkillsProgress = createSetupProgress(root.querySelector('#agent-skills-error'));
  root.querySelector('#shared-provider-form').onsubmit = async event => {
    event.preventDefault();
    if (sharedBusy) return;
    const provider = sharedProvider, teamId = selectedTeamId, path = sharedPaths[provider] || '';
    sharedBusy = true; renderSharedProvider(); sharedProviderProgress.start();
    root.querySelector('#shared-provider-error').textContent = '';
    try {
      const result = await api(scoped('/agent-library/skills', teamId), { method: 'PUT', onProgress: sharedProviderProgress.step, body: JSON.stringify({ provider, [sharedFields[provider]]: path }) });
      if (selectedTeamId === teamId) sharedDirty.delete(provider);
      libraryVersion = ''; await refresh();
      sharedProviderProgress.finish(); toast(ui`Đã áp dụng thư mục dùng chung cho ${result.updated} agent ${providerNames[provider]}. Mở phiên mới để sử dụng.`);
    } catch (error) { sharedProviderProgress.fail(); root.querySelector('#shared-provider-error').textContent = error.message; }
    finally { sharedBusy = false; renderSharedProvider(); }
  };
  renderSharedProvider();
  function skillRows(paths, key) {
    return paths.length ? paths.map((path, index) => ui`<div class="shared-skill-row"><code>${esc(path)}</code><button type="button" class="secondary" data-${key}="${index}" aria-label="Bỏ thư mục ${esc(path)}">Bỏ</button></div>`).join('') : ui('<p class="directory-help">Chưa chọn thư mục rules/skills.</p>');
  }
  async function saveSharedSkills(payload, removed = null) {
    if (skillsBusy || !selectedTeamId || !library.path) return;
    const teamId = selectedTeamId;
    const pending = selectedSkills.filter(path => !(library.skillsPaths || []).includes(path));
    const error = root.querySelector('#agent-skills-error');
    error.textContent = '';
    skillsBusy = true; renderSharedSkills(); sharedSkillsProgress.start();
    try {
      const result = await api(scoped('/agent-library/skills', teamId), { method: 'PUT', onProgress: sharedSkillsProgress.step, body: JSON.stringify(payload) });
      if (selectedTeamId === teamId) {
        if (removed === null) {
          selectedSkills = [...result.skillsPaths]; skillsDirty = false;
        } else {
          selectedSkills = [...new Set([...result.skillsPaths, ...pending])];
          skillsDirty = pending.some(path => !result.skillsPaths.includes(path));
        }
        library = result; libraryVersion = ''; renderSharedSkills(); renderLibrary();
      }
      sharedSkillsProgress.finish(); toast(ui`Đã cập nhật rules/skills cho ${result.updated} agent.`);
    } catch (failure) { sharedSkillsProgress.fail(); if (selectedTeamId === teamId) error.textContent = failure.message; }
    finally { skillsBusy = false; if (root.isConnected) renderSharedSkills(); }
  }
  function renderSharedSkills() {
    const list = root.querySelector('#agent-skills-list');
    const browse = root.querySelector('#browse-agent-skills');
    browse.disabled = skillsBusy || !selectedTeamId || browse.getAttribute('aria-busy') === 'true';
    root.querySelector('#agent-skills-form [type="submit"]').disabled = skillsBusy || !library.agents.length;
    list.innerHTML = skillRows(selectedSkills, 'remove-skill');
    const diagnostic = root.querySelector('#agent-skills-diagnostic');
    const resolved = library.resourceDiagnostics;
    const valid = !skillsDirty && selectedSkills.length && resolved && ['skills', 'rules', 'skippedExternalSkillAliases'].every(key => Number.isSafeInteger(resolved[key]) && resolved[key] >= 0);
    diagnostic.hidden = !valid;
    diagnostic.textContent = valid ? ui`Đã nhận diện ${resolved.skills} skills, ${resolved.rules} rules.` +
      (resolved.skippedExternalSkillAliases ? ' ' + ui`Bỏ qua ${resolved.skippedExternalSkillAliases} liên kết thư mục ngoài vùng đã chọn. Thêm trực tiếp thư mục chứa skills để dùng chúng.` : '') +
      (resolved.skillsLimitReached === true ? ' ' + ui('Đã đạt giới hạn danh mục skills; có thể còn skills chưa được nhận diện.') : '') : '';
    list.querySelectorAll('[data-remove-skill]').forEach(button => {
      button.disabled = skillsBusy;
      button.onclick = () => {
        const path = selectedSkills[Number(button.dataset.removeSkill)];
        if ((library.skillsPaths || []).includes(path)) return saveSharedSkills({ removePath: path }, path);
        selectedSkills = selectedSkills.filter(value => value !== path);
        skillsDirty = JSON.stringify(selectedSkills) !== JSON.stringify(library.skillsPaths || []);
        renderSharedSkills();
      };
    });
  }
  root.querySelector('#agent-skills-form').onsubmit = event => {
    event.preventDefault();
    return saveSharedSkills({ paths: [...selectedSkills] });
  };

  function editAgentSkills(id) {
    const teamId = selectedTeamId;
    const agent = library.agents.find(row => row.id === id);
    if (!agent) return;
    let paths = [...(agent.personalSkillsPaths || [])];
    openDialog(ui('Danh sách rules/skills') + ' · ' + esc(agent.name), ui`<p class="dialog-description">Chỉ áp dụng cho agent này trong team hiện tại. Thư mục có thể chứa rules, skills hoặc cả hai. Rules/skills chung vẫn giữ nguyên. Mở phiên mới để dùng cấu hình vừa lưu.</p><div id="personal-skills-list" class="shared-skills-list"></div><input id="personal-skills-path" type="hidden"><button type="button" id="browse-personal-skills" class="secondary">${icon('folder', 16)}Thêm thư mục rules/skills</button><section id="personal-skills-picker" class="folder-picker" aria-label="Chọn thư mục rules/skills trên máy chủ" hidden></section>`, ui('Lưu rules/skills riêng'), async (_fields, onProgress) => {
      if (teamId !== selectedTeamId || !root.isConnected) throw new Error(ui('Đã đổi team. Chọn lại agent.'));
      const updated = await api(scoped('/agents/' + encodeURIComponent(id) + '/skills', teamId), { method: 'PUT', onProgress, body: JSON.stringify({ paths, revision: agent.skillsRevision }) });
      if (teamId === selectedTeamId && root.isConnected) {
        library = { ...library, agents: library.agents.map(row => row.id === id ? updated : row) };
        libraryVersion = ''; renderLibrary();
      }
      toast(ui('Đã lưu rules/skills riêng cho agent.'));
    }, { progress: true });
    const form = document.querySelector('#dialog-form');
    const list = form.querySelector('#personal-skills-list'), input = form.querySelector('#personal-skills-path');
    input.value = paths[0] || '';
    function render() {
      list.innerHTML = skillRows(paths, 'remove-personal-skill');
      list.querySelectorAll('[data-remove-personal-skill]').forEach(button => {
        button.onclick = () => { paths = paths.filter((_, index) => index !== Number(button.dataset.removePersonalSkill)); render(); };
      });
    }
    bindFolderPicker({ api, input, button: form.querySelector('#browse-personal-skills'), picker: form.querySelector('#personal-skills-picker'), onSelect: path => {
      if (teamId !== selectedTeamId || !form.closest('dialog')?.open || paths.includes(path)) return;
      if (paths.length >= 32) { toast(ui('Chọn tối đa 32 thư mục rules/skills.')); return; }
      paths = [...paths, path]; render();
    } });
    render();
  }
  function antigravityOwner(account) {
    if (account.provider !== 'gemini') return null;
    return teamFolders.find(team => (team.sharedAccountIds || []).includes(account.rootAccountId || account.id));
  }
  function createTeamFolder() {
    const sources = availableAccounts.filter(account => !account.sourceAccountId && !account.cloneTeam && (!account.rootAccountId || account.rootAccountId === account.id) && ['codex', 'claude', 'gemini'].includes(account.provider));
    if (sources.length < 2) { toast(ui('Thêm ít nhất hai tài khoản agent trong Tài khoản agents trước.')); return; }
    openDialog(ui('Tạo folder team'), ui`<div class="team-create-fields"><p class="dialog-description">Chọn tài khoản Codex, Claude hoặc Antigravity và folder trống cho team. Codex và Claude dùng bản sao hồ sơ riêng; Antigravity dùng trực tiếp hồ sơ gốc.</p><label>Tên team<input id="new-team-name" name="name" maxlength="80" required></label><label for="new-team-path">Folder team trên máy chủ</label><div class="directory-input"><input id="new-team-path" name="path" readonly placeholder="Chọn hoặc tạo folder mới"><button type="button" id="browse-new-team" class="secondary" aria-expanded="false" aria-controls="new-team-picker">${icon('folder', 16)}Chọn folder</button></div><section id="new-team-picker" class="folder-picker" aria-label="Chọn nơi lưu team" hidden></section><p class="directory-help">Dùng Tạo folder mới trong bộ duyệt để tự đặt tên folder.</p><label for="new-team-default-cwd">Thư mục làm việc mặc định</label><div class="directory-input"><input id="new-team-default-cwd" name="defaultCwd" readonly value="${esc(defaultCwd())}" placeholder="Chọn folder project"><button type="button" id="browse-new-team-default-cwd" class="secondary" aria-expanded="false" aria-controls="new-team-default-picker">${icon('folder',16)}Chọn folder</button></div><section id="new-team-default-picker" class="folder-picker" aria-label="Chọn thư mục làm việc mặc định" hidden></section><p class="directory-help">Folder làm việc của phiên mới. Admin có thể thay đổi khi tạo phiên; Nhân viên dùng mặc định của Team.</p><div class="team-source-filters"><div class="search agent-account-search">${icon('search', 17)}<input id="new-team-source-search" type="search" aria-label="Tìm agent để tạo team" placeholder="Tìm tên agent hoặc đường dẫn…"></div><select id="new-team-source-provider" aria-label="Lọc theo loại agent"><option value="all">Tất cả loại agent</option><option value="codex">Codex</option><option value="claude">Claude</option><option value="gemini">Antigravity</option></select></div><div class="team-source-accounts">${sources.map(account => `<label class="agent-pick"><input type="checkbox" name="sourceAccount" value="${esc(account.id)}" ${account.authenticationBusy || antigravityOwner(account) ? 'disabled' : ''}>${badge(account.provider)}<span><strong>${esc(account.name)}</strong><small>${esc(account.provider)} · ${esc(account.path)}${antigravityOwner(account) ? ui` · Đang thuộc team ${esc(antigravityOwner(account).name)}` : ''}</small></span></label>`).join('')}</div><p id="new-team-source-empty" class="directory-help" role="status" hidden>Không tìm thấy agent phù hợp.</p><p class="directory-help">Cảnh báo: Antigravity dùng hồ sơ gốc, không tạo clone. Model/effort có thể chọn tại Tài khoản hoặc Team và tự đồng bộ. Mỗi hồ sơ chỉ thuộc một team cho đến khi được gỡ khỏi team đó.</p></div>`, ui('Tạo team'), async (fields, onProgress) => {
      const accountIds = [...document.querySelectorAll('#dialog-form [name="sourceAccount"]:checked')].map(input => input.value);
      if (!fields.defaultCwd?.trim()) throw new Error(ui('Chọn thư mục làm việc mặc định.'));
      const team = await api('/teams', { method: 'POST', onProgress, body: JSON.stringify({ name: fields.name, path: fields.path, defaultCwd: fields.defaultCwd, accountIds }) });
      selectedTeamId = team.id; localStorage.setItem(teamStorageKey, team.id); skillsDirty = false; sharedDirty.clear(); libraryVersion = '';
      await refreshWorkspace(); toast(ui('Đã tạo team; Antigravity dùng hồ sơ gốc, Codex và Claude dùng bản sao riêng.'));
    }, { progress: true });
    const search = document.querySelector('#new-team-source-search');
    const provider = document.querySelector('#new-team-source-provider');
    const picks = [...document.querySelectorAll('#dialog-form .team-source-accounts .agent-pick')];
    const filterSources = () => {
      picks.forEach((pick, index) => {
        const account = sources[index];
        pick.hidden = (provider.value !== 'all' && account.provider !== provider.value) || !matchesAgentName(`${account.name} ${account.path || ''}`, search.value);
      });
      document.querySelector('#new-team-source-empty').hidden = picks.some(pick => !pick.hidden);
    };
    search.oninput = filterSources; provider.onchange = filterSources;
    search.onkeydown = event => { if (event.key === 'Enter') event.preventDefault(); };
    bindFolderPicker({ api, esc, icon, input: document.querySelector('#new-team-path'), button: document.querySelector('#browse-new-team'), picker: document.querySelector('#new-team-picker'), allowCreate: true, onSelect: path => {
      const name = document.querySelector('#new-team-name'); if (!name.value.trim()) name.value = path.split('/').at(-1);
    } });
    bindFolderPicker({ api, esc, icon, input: document.querySelector('#new-team-default-cwd'), button: document.querySelector('#browse-new-team-default-cwd'), picker: document.querySelector('#new-team-default-picker'), allowCreate: true });
  }
  function editTeamDefaultFolder() {
    const team = teamFolders.find(row => row.id === selectedTeamId);
    if (!team) return;
    const suggestion = team.defaultCwd || (allRuns.find(r => r.teamId === team.id && r.cwd)?.cwd) || defaultCwd();
    openDialog(ui('Thư mục làm việc mặc định') + ' · ' + esc(team.name), ui`<p class="dialog-description">Áp dụng cho phiên mới của Team ở cả Admin và Nhân viên. Không thay đổi thư mục của các phiên đã tạo.</p><label for="edit-team-default-cwd">Folder project mặc định</label><div class="directory-input"><input id="edit-team-default-cwd" name="defaultCwd" value="${esc(suggestion)}" readonly><button type="button" id="browse-edit-team-default-cwd" class="secondary" aria-expanded="false" aria-controls="edit-team-default-picker">${icon('folder',16)}Chọn folder</button></div><section id="edit-team-default-picker" class="folder-picker" aria-label="Thư mục làm việc mặc định" hidden></section>`, ui('Lưu cấu hình'), async fields => {
      if (!fields.defaultCwd) throw new Error(ui('Chọn thư mục làm việc mặc định.'));
      const updated = await api('/teams/' + encodeURIComponent(team.id) + '/workspace', { method: 'PUT', body: JSON.stringify({defaultCwd:fields.defaultCwd}) });
      teamFolders = teamFolders.map(row => row.id === team.id ? {...row,...updated} : row);
      if (selectedTeamId === team.id) {
        defaultFolderPath.textContent = updated.defaultCwd;
        defaultFolderPath.title = updated.defaultCwd;
      }
      await refreshWorkspace();toast(ui('Đã lưu thư mục mặc định của Team.'));
    });
    bindFolderPicker({ api, esc, icon, input: document.querySelector('#edit-team-default-cwd'), button: document.querySelector('#browse-edit-team-default-cwd'), picker: document.querySelector('#edit-team-default-picker'), allowCreate:true });
  }
  function addTeamMembers() {
    const team = teamFolders.find(row => row.id === selectedTeamId);
    if (!team) return;
    const linked = team.profileLibrary || team.legacy;
    const existing = new Set([...(team.members || []).flatMap(member => [member.accountId, member.sourceAccountId]), ...library.agents.map(agent => agent.accountId), ...(team.additionalAccountIds || [])]);
    const remaining = linked ? 10 : 10 - (team.members || []).length;
    if (remaining <= 0) { toast(ui('Team đã có đủ 10 agent.')); return; }
    const sources = availableAccounts.filter(account => !account.sourceAccountId && !account.cloneTeam && (!account.rootAccountId || account.rootAccountId === account.id) && !existing.has(account.id) && ['codex', 'claude', 'gemini'].includes(account.provider));
    if (!sources.length) { toast(ui('Không còn tài khoản phù hợp để thêm. Thêm tài khoản mới trong Tài khoản agents trước.')); return; }
    openDialog(ui`Thêm agents · ${esc(team.name)}`, ui`<p class="dialog-description">${linked ? ui('Thêm hồ sơ có sẵn vào danh sách folder; đăng nhập và vị trí hồ sơ được giữ nguyên.') : ui('Codex và Claude mới dùng bản sao hồ sơ riêng; Antigravity liên kết trực tiếp hồ sơ gốc.')} Terminal riêng và tiến trình trong team chạy độc lập, có thể dùng đồng thời. Phiên team đang chạy giữ danh sách thành viên cũ. Antigravity dùng model/effort gốc và chỉ thuộc một team cho đến khi được gỡ.</p><div class="team-source-filters"><div class="search agent-account-search">${icon('search', 17)}<input id="team-source-search" type="search" aria-label="Tìm tên agent để thêm vào team" placeholder="Tìm tên agent…"></div><select id="team-source-provider" aria-label="Lọc theo loại agent"><option value="all">Tất cả loại agent</option><option value="codex">Codex</option><option value="claude">Claude</option><option value="gemini">Antigravity</option></select></div><div class="team-source-accounts">${sources.map(account => `<label class="agent-pick"><input type="checkbox" name="additionalAccount" value="${esc(account.id)}" ${account.authenticationBusy || antigravityOwner(account) ? 'disabled' : ''}>${badge(account.provider)}<span><strong>${esc(account.name)}</strong><small>${esc(account.provider)} · ${esc(account.path)}${account.authenticationBusy ? ui(' · Đang xác thực hoặc cài CLI') : ''}${antigravityOwner(account) ? ui` · Đang thuộc team ${esc(antigravityOwner(account).name)}` : ''}</small></span></label>`).join('')}</div><p id="team-source-empty" class="directory-help" role="status" hidden>Không tìm thấy agent phù hợp.</p><p class="directory-help">Chọn từ 1 đến ${remaining} agent để bổ sung.</p>`, ui('Thêm agents'), async (_fields, onProgress) => {
      const accountIds = [...document.querySelectorAll('#dialog-form [name="additionalAccount"]:checked')].map(input => input.value);
      if (!accountIds.length || accountIds.length > remaining) throw new Error(ui`Chọn từ 1 đến ${remaining} agent.`);
      await api(`/teams/${encodeURIComponent(team.id)}/members`, { method: 'POST', onProgress, body: JSON.stringify({ accountIds }) });
      libraryVersion = '';
      await refreshWorkspace(); toast(ui('Đã thêm agents vào team. Các phiên đang chạy giữ cấu hình cũ.'));
    }, { progress: true });
    const search = document.querySelector('#team-source-search');
    const provider = document.querySelector('#team-source-provider');
    const filterSources = () => {
      const picks = [...document.querySelectorAll('#dialog-form .team-source-accounts .agent-pick')];
      picks.forEach((pick, index) => { pick.hidden = (provider.value !== 'all' && sources[index].provider !== provider.value) || !matchesAgentName(sources[index].name, search.value); });
      document.querySelector('#team-source-empty').hidden = picks.some(pick => !pick.hidden);
    };
    search.oninput = filterSources; provider.onchange = filterSources;
    search.onkeydown = event => { if (event.key === 'Enter') event.preventDefault(); };
  }
  function renameTeamFolder() {
    const team = teamFolders.find(row => row.id === selectedTeamId);
    if (!team) return;
    openDialog(ui('Đổi tên team'), ui`<label>Tên team<input name="name" maxlength="80" value="${esc(team.name)}" required></label>`, ui('Lưu tên'), async fields => {
      await api(`/teams/${encodeURIComponent(team.id)}`, { method: 'PUT', body: JSON.stringify({ name: fields.name }) });
      await refreshWorkspace(); toast(ui('Đã đổi tên team.'));
    });
  }
  function deleteTeamFolder() {
    const team = teamFolders.find(row => row.id === selectedTeamId);
    if (!team) return;
    openDialog(ui`Xóa team · ${esc(team.name)}`, ui`<p class="dialog-description">Xóa vĩnh viễn team và các tài khoản clone cùng folder agent của team. Tài khoản gốc và lịch sử team được giữ. Hãy dừng các phiên của team trước khi xóa.</p><p class="directory-help">${esc(team.path)}</p>`, ui('Xóa team'), async () => {
      await api(`/teams/${encodeURIComponent(team.id)}`, { method: 'DELETE' });
      selectedTeamId = ''; localStorage.removeItem('selected-team');
      voice.stop(); skillsDirty = false; sharedDirty.clear(); libraryVersion = ''; activeRun = null; runVersion = '';
      renderEmptyRun();
      await refreshWorkspace(); toast(ui('Đã xóa team và gỡ các agent clone khỏi danh sách đang quản lý.'));
    });
  }
  function applyTeamAgentFilters() {
    const search = root.querySelector('#team-agent-search'), type = root.querySelector('#team-agent-type');
    const matching = new Set(filterTeamAgents(library.agents, library.leaderId, search.value, type.value).map(agent => agent.id));
    root.querySelectorAll('[data-agent-folder-id]').forEach(card => { card.hidden = !matching.has(card.dataset.agentFolderId); });
    root.querySelector('#team-agent-filter-empty').hidden = !library.agents.length || matching.size > 0;
    const addCard = root.querySelector('[data-add-team-agent]');
    if (addCard) addCard.hidden = Boolean(search.value.trim() || type.value !== 'all');
    const count = library.agents.length ? ui`${matching.size}/${library.agents.length} agents` : '';
    root.querySelector('#team-agent-filter-count').textContent = count;
    root.querySelector('#team-agent-filter-count-mobile').textContent = count;
  }
  const agentSearchField = root.querySelector('#team-agent-search'), agentFilterType = root.querySelector('#team-agent-type');
  enhanceProviderSelects(root, badge);
  agentSearchField.value = initialState?.agentSearch || '';
  agentFilterType.value = ['codex','claude','gemini'].includes(initialState?.agentFilter) ? initialState.agentFilter : 'all';
  agentSearchField.oninput = applyTeamAgentFilters;
  agentFilterType.onchange = applyTeamAgentFilters;
  // Safari may anchor to a removed/reordered focused card (including a new
  // leader at the top). Retain the viewport offset rather than scrolling there.
  const cardMarkup = new WeakMap();
  let dialogScrollRestore;
  function captureSettingsScroll() {
    if (currentTab !== 'settings' || !visible || !root.isConnected || root.hidden) return () => {};
    const top = panels.scrollTop, teamId = selectedTeamId;
    const restore = () => {
      if (currentTab === 'settings' && visible && root.isConnected && !root.hidden && selectedTeamId === teamId)
        panels.scrollTop = Math.min(top, Math.max(0, panels.scrollHeight - panels.clientHeight));
    };
    return () => {
      restore();
      requestAnimationFrame(restore);
      const dialog = document.querySelector('#modal[open]');
      if (dialog) {
        if (!dialogScrollRestore) dialog.addEventListener('close', () => {
          const finish = dialogScrollRestore; dialogScrollRestore = undefined;
          finish?.(); requestAnimationFrame(() => finish?.());
        }, { once: true });
        dialogScrollRestore = restore;
      }
    };
  }
  const teamProbeBusy=new Set(), teamProbeResults=new Map();
  function renderLibrary() {
    const restoreScroll = captureSettingsScroll();
    root.querySelector('#agent-skills-form [type="submit"]').disabled = skillsBusy || library.agents.length === 0;
    const grid = root.querySelector('#agent-folders');
    const existing = new Map([...grid.children].filter(card => card.dataset.agentFolderId).map(card => [card.dataset.agentFolderId, card]));
    const ordered = orderedTeamAgents(library.agents, library.leaderId);
    if (!ordered.length) grid.innerHTML = `<p class="team-empty">${library.path ? ui('Team chưa có thành viên hợp lệ. Kiểm tra các file cấu hình hoặc tạo team từ tài khoản.') : ui('Bấm Tạo team mới để bắt đầu.')}</p>`;
    else {
      const wanted = new Set(ordered.map(agent => agent.id));
      for (const child of [...grid.children]) if (!wanted.has(child.dataset.agentFolderId)) child.remove();
      for (const [index, agent] of ordered.entries()) {
        const markup = renderTeamAgentCard(agent, { esc, icon, badge, leaderId: library.leaderId, leaderSaving: leaderSaving.has(selectedTeamId), skillsPaths: library.skillsPaths, providerNames, sharedFields, probe:teamProbeResults.get(selectedTeamId+':'+agent.id),probeBusy:teamProbeBusy.has(selectedTeamId+':'+agent.id) });
        let card = existing.get(agent.id);
        if (!card || cardMarkup.get(card) !== markup) {
          const template = document.createElement('template'); template.innerHTML = markup.trim();
          const replacement = template.content.firstElementChild;
          if (card) card.replaceWith(replacement);
          card = replacement; cardMarkup.set(card, markup);
        }
        // Keep unchanged card DOM intact; move only cards whose order changed.
        if (grid.children[index] !== card) grid.insertBefore(card, grid.children[index] || null);
      }
    }
    grid.insertAdjacentHTML('beforeend', renderTeamAddAgentCard(teamFolders.find(team => team.id === selectedTeamId), { icon }));
    const addCard = root.querySelector('[data-add-team-agent]');
    if (addCard) addCard.onclick = addTeamMembers;
    bindTeamAgentPathLists(root.querySelector('#agent-folders'));
    root.querySelectorAll('[data-team-agent-probe]').forEach(button=>{
      button.onclick=async()=>{
        const teamId=selectedTeamId,id=button.dataset.teamAgentProbe,key=teamId+':'+id;
        if(!teamId||teamProbeBusy.has(key))return;
        teamProbeBusy.add(key);renderLibrary();
        try{
          const result=await api('/agents/'+encodeURIComponent(id)+'/probe?teamId='+encodeURIComponent(teamId),{method:'POST'});
          teamProbeResults.set(key,result.probe);
          if(!disposed&&teamId===selectedTeamId)toast(agentProbeMessage(result.probe));
        }catch(error){if(!disposed&&teamId===selectedTeamId)toast(error.message);}
        finally{teamProbeBusy.delete(key);if(!disposed&&teamId===selectedTeamId)renderLibrary();}
      };
    });

    root.querySelectorAll('[data-agent-readme]').forEach(button => { button.onclick = () => editAgentMarkdown(button.dataset.agentReadme, 'preview'); });

    root.querySelectorAll('[data-team-leader]').forEach(button => {
      button.disabled = leaderSaving.has(selectedTeamId);
      button.onclick = async () => {
        const teamId = selectedTeamId, id = button.dataset.teamLeader;
        if (!teamId || leaderSaving.has(teamId)) return;
        const leaderId = library.leaderId === id ? null : id;
        leaderSaving.add(teamId);
        root.querySelectorAll('[data-team-leader]').forEach(toggle => { toggle.disabled = true; });
        try {
          const updated = await api('/teams/' + encodeURIComponent(teamId) + '/leader', { method: 'PUT', body: JSON.stringify({ leaderId }) });
          if (selectedTeamId === teamId) {
            library = { ...library, leaderId: updated.leaderId };
            libraryMutationVersion++;
            libraryVersion = JSON.stringify(library);
          }
          toast(leaderId ? ui('Đã chọn Leader với quyền Full access. Không tự bật sudo.') : ui('Đã bỏ Leader mặc định.'));
        } catch (error) { toast(error.message); }
        finally {
          leaderSaving.delete(teamId);
          if (selectedTeamId === teamId && root.isConnected) {
            const restoreScroll = captureSettingsScroll();
            renderLibrary();
            const toggle = [...root.querySelectorAll('[data-team-leader]')].find(toggle => toggle.dataset.teamLeader === id);
            const rect = toggle?.getBoundingClientRect(), viewport = panels.getBoundingClientRect();
            // Never force focus to a newly promoted leader outside the visible page.
            if (rect && rect.top >= viewport.top && rect.bottom <= viewport.bottom) toggle.focus({ preventScroll: true });
            restoreScroll();
          }
        }
      };
    });
    root.querySelectorAll('[data-agent-access]').forEach(radio => {
      radio.onchange = async () => {
        if (!radio.checked || radio.disabled) return;
        const agent = library.agents.find(row => row.id === radio.dataset.agentAccess), teamId = selectedTeamId;
        if (!agent || agent.id === library.leaderId) return;
        const group = radio.closest('.agent-access-choices'), choices = [...group.querySelectorAll('input[type="radio"]')];
        for (const choice of choices) choice.disabled = true;
        group.setAttribute('aria-busy', 'true');
        try {
          const updated = await api(scoped(`/agents/${encodeURIComponent(agent.id)}`, teamId), { method: 'PUT', body: JSON.stringify({ revision: agent.revision, model: agent.model, effort: agent.effort, instructions: agent.instructions, accessMode: radio.value }) });
          if (selectedTeamId === teamId && root.isConnected) {
            libraryMutationVersion++;
            const current = library.agents.find(row => row.id === agent.id);
            // A concurrent refresh may already have a newer authoritative
            // revision. Never resurrect a removed row or overwrite that state.
            if (current && updated.id === agent.id && (current.revision === agent.revision || current.revision === updated.revision)) {
              library = { ...library, agents: library.agents.map(row => row.id === updated.id ? updated : row) };
              libraryVersion = JSON.stringify(library);
              renderLibrary();
              if (currentRun?.preview) { currentRun = { ...currentRun, members: library.agents }; renderFlow(currentRun); }
            }
          }
          toast(ui('Đã lưu quyền agent. Mở phiên team mới để áp dụng.'));
        } catch (error) {
          for (const choice of choices) choice.checked = choice.value === (agent.accessMode || 'default');
          toast(error.message);
        } finally {
          if (group.isConnected) {
            for (const choice of choices) choice.disabled = agent.id === library.leaderId;
            group.removeAttribute('aria-busy');
          }
        }
      };
    });
    root.querySelectorAll('[data-remove-team-agent]').forEach(button => {
      button.onclick = () => {
        const agent = library.agents.find(agent => agent.id === button.dataset.removeTeamAgent), teamId = selectedTeamId;
        openDialog(ui`Gỡ ${esc(agent.name)} khỏi team?`, ui`<p class="dialog-description">${agent.sharedProfile ? ui('Chỉ gỡ liên kết Antigravity và giải phóng hồ sơ gốc cho team khác. Hồ sơ gốc và lịch sử được giữ. Dừng các phiên team đang dùng hồ sơ trước khi gỡ.') : ui('Hồ sơ clone do team tạo và toàn bộ folder agent đó trên máy sẽ bị xóa vĩnh viễn. Tài khoản gốc, rules/skills chung và lịch sử hội thoại được giữ lại. Hồ sơ gốc được liên kết vào team chỉ được gỡ liên kết.')}</p><p class="directory-help">${agent.sharedProfile ? '' : ui('Cần kết thúc các phiên đang dùng clone trước khi xóa. Có thể tạo bản sao mới bằng nút Thêm agents.')}${library.agents.length <= 2 ? ui(' Cần ít nhất 2 agent để tạo phiên team mới.') : ''}</p>`, ui('Gỡ khỏi team'), async () => {
          await api(`/teams/${encodeURIComponent(teamId)}/members/${encodeURIComponent(agent.id)}`, { method: 'DELETE' });
          libraryVersion = '';
          await refreshWorkspace(); toast(ui(agent.sharedProfile ? 'Đã gỡ liên kết Antigravity; hồ sơ gốc được giữ nguyên.' : 'Đã gỡ agent; hồ sơ và folder clone do team tạo đã được xóa.'));
        });
      };
    });
    root.querySelectorAll('[data-computer-use-agent]').forEach(button => { button.onclick = () => openComputerUse(button.dataset.computerUseAgent); });
    root.querySelectorAll('[data-edit-agent-skills]').forEach(button => { button.onclick = () => editAgentSkills(button.dataset.editAgentSkills); });
    root.querySelectorAll('[data-edit-agent]').forEach(button => {
      button.onclick = async () => {
        button.disabled = true;
        button.textContent = ui('Đang tải model…');
        try { await editAgent(button.dataset.editAgent); }
        catch (error) { toast(error.message); }
        finally { if (button.isConnected) { button.disabled = false; button.textContent = ui('Thông tin agent'); } }
      };
    });
    applyTeamAgentFilters();
    root.querySelector('#agent-folder-errors').innerHTML = library.errors.map(error => `<p class="team-folder-error"><strong>${esc(error.folder)}</strong>: ${esc(error.error)}</p>`).join('');
    restoreScroll();
  }
  function editAgentMarkdown(id, initialMode) {
    const editingTeamId = selectedTeamId;
    const agent = library.agents.find(row => row.id === id);
    if (!agent || !editingTeamId) return;
    openTeamAgentMarkdown(agent, { esc, icon, api, openDialog, renderMarkdown, initialMode,
      endpoint: scoped(`/agents/${encodeURIComponent(id)}/import-markdown`, editingTeamId),
      save: async (instructions, onProgress) => {
        if (editingTeamId !== selectedTeamId || !root.isConnected) throw new Error(ui('Đã đổi team. Chọn lại agent.'));
        await api(scoped(`/agents/${encodeURIComponent(id)}`, editingTeamId), { method: 'PUT', onProgress,
          body: JSON.stringify({ revision: agent.revision, model: agent.model, effort: agent.effort, accessMode: agent.accessMode, instructions }) });
        await refreshWorkspace(); toast(ui('Đã lưu cấu hình và agent.md.'));
      },
    });
  }
  function openComputerUse(id) {
    const agent = library.agents.find(row => row.id === id);
    if (!agent || agent.provider !== 'codex' || agent.connectionMode === 'api') return;
    const teamId = selectedTeamId;
    openDialog(ui('Computer Use') + ' · ' + esc(agent.name), computerUseGuideMarkup(icon), ui('Đóng'), async () => {});
    const form = document.querySelector('#dialog-form');
    if (form) {
      const dialog = form.closest('dialog'), title = form.querySelector('.dialog-heading h2');
      if (dialog && title) {
        title.id = 'computer-use-dialog-title';
        dialog.setAttribute('aria-labelledby', title.id);
        dialog.addEventListener('close', () => { if (dialog.getAttribute('aria-labelledby') === title.id) dialog.removeAttribute('aria-labelledby'); }, { once: true });
      }
      bindComputerUseGuide(form, { api, endpoint: scoped('/agents/' + encodeURIComponent(id) + '/computer-use', teamId) });
    }
  }
  async function editAgent(id) {
    const editingTeamId = selectedTeamId;
    const agent = library.agents.find(row => row.id === id);
    if (!agent) return;
    let catalogError = '', catalog = {};
    try { catalog = await api(scoped(`/agents/${encodeURIComponent(id)}/models`, editingTeamId)); }
    catch (error) { catalogError = error.message; }
    if (!root.isConnected || editingTeamId !== selectedTeamId) return;
    let modelControls, importer, helperControls;
    const leaderDefaults = library.leaderId === agent.id ? ui`<section class="agent-info-card"><h3>${icon('grid',18)}Cấu hình subagent cho Leader</h3>${renderSubagentSettings({ leaderSubagentSettings: agent.leaderSubagentSettings }, esc, { defaultsOnly: true })}</section>` : '';
    openDialog(ui('Thông tin agent') + ' · ' + esc(agent.name), ui`<p class="dialog-description">Lưu tên, vai trò, model và effort của thành viên. Áp dụng cho phiên team mới.</p><section class="session-config-section agent-info-dialog-content agent-info-details"><h3>Thông tin</h3><section class="agent-info-card"><h3>${icon('info',18)}Thông tin cơ bản</h3><div class="form-grid agent-basic-fields"><label>Tên agent<input name="name" value="${esc(agent.name)}" maxlength="80" required></label><label>Timeout (giây)<input name="timeoutSeconds" type="number" min="1" max="${maxAgentTimeoutSeconds}" step="1" inputmode="numeric" value="${agentTimeoutSeconds(agent.timeoutSeconds)}" required title="${esc(ui('Timeout tính theo giây cho mỗi lượt xử lý (1–86400). Mặc định: 1800 giây.'))}"></label></div><p class="directory-help">Timeout mặc định cho phiên mới của Team. Admin có thể chỉnh riêng khi tạo phiên, Nhân viên dùng mặc định.</p>${agent.sharedProfile ? ui`<p class="directory-help">Antigravity dùng hồ sơ gốc, không tạo clone. Có thể chọn model/effort tại đây hoặc trong Tài khoản agent; hai nơi luôn đồng bộ. Mỗi hồ sơ chỉ thuộc một team đến khi được gỡ.<br><code>${esc(agent.profilePath)}</code></p>` : ''}</section><section class="agent-info-card"><h3>${icon('model',18)}Cấu hình model</h3>${renderModelEffort(agent, catalog, esc)}<p class="directory-help agent-info-note">${icon('info',15)}<span>Model/effort được giới hạn theo lựa chọn tài khoản hỗ trợ. Áp dụng cho phiên team mới.</span></p>${catalogError ? ui`<p class="error" role="status">${esc(catalogError)} Bạn vẫn có thể chỉnh agent.md và giữ model/effort hiện tại.</p>` : ''}</section><section class="agent-info-card"><h3>${icon('shield',18)}Quyền thực thi</h3>${renderAgentAccessChoices({ mode: agent.accessMode, locked: library.leaderId === agent.id }, esc)}<p class="directory-help agent-info-note">${icon('info',15)}<span>Full access: toàn quyền công cụ CLI. Ask leader: trưởng nhóm duyệt các thao tác cần cấp quyền; trưởng nhóm tự quyết định quyền của mình. API trực tiếp giữ bộ công cụ file hiện có.</span></p></section>${leaderDefaults}</section><section class="session-config-section agent-info-dialog-content agent-info-document"><h3>Agent.md</h3><section class="agent-info-card"><h3><label for="agent-instructions">${icon('message',18)}Nội dung agent.md</label></h3>${renderAgentMarkdownImport(icon)}<textarea name="instructions" id="agent-instructions" rows="10" maxlength="65536" spellcheck="false" required></textarea><p class="directory-help">${esc(agent.path)}/agent.md · Tối đa 64 KiB UTF-8.</p></section></section>`, ui('Lưu thay đổi'), async (fields, onProgress) => {
      const saved = await api(scoped(`/agents/${encodeURIComponent(id)}`, editingTeamId), { method: 'PUT', onProgress, body: JSON.stringify({ revision: agent.revision, name: fields.name, timeoutSeconds: agentTimeoutSeconds(Number(fields.timeoutSeconds ?? agent.timeoutSeconds ?? defaultAgentTimeoutSeconds)), ...modelControls.value(), instructions: fields.instructions, accessMode: fields.accessMode, ...(helperControls ? { leaderSubagentSettings: helperControls.value(), leaderSubagentApply: fields.leaderSubagentApply || 'future' } : {}) }) });
      if (saved?.id === id && selectedTeamId === editingTeamId && root.isConnected) {
        const { leaderSubagentApplyResult, ...updated } = saved;
        libraryMutationVersion++;
        library = { ...library, agents: library.agents.map(row => row.id === id ? updated : row) };
        libraryVersion = '';
        renderLibrary();
      }
      await refreshWorkspace();
      const applied = saved?.leaderSubagentApplyResult;
      if (applied) toast(ui('Đã lưu mặc định.') + ' ' + (applied.applied + applied.unchanged) + ' phiên đã đồng bộ' + (applied.disabled ? '; ' + applied.disabled + ' phiên đang tắt được giữ nguyên' : '') + (applied.deferred ? '; ' + applied.deferred + ' phiên cần mở lại để áp dụng' : '') + (applied.failed.length ? '; ' + applied.failed.length + ' phiên chưa áp dụng: ' + applied.failed.map(f => f.name).join(', ') : '') + '.');
      else toast(ui('Đã lưu cấu hình và agent.md.'));
    }, { progress: true, canSubmit: () => !importer?.busy });
    document.querySelector('#agent-instructions').value = agent.instructions;
    importer = bindAgentMarkdownImport(document.querySelector('#dialog-form'), { api, endpoint: scoped(`/agents/${encodeURIComponent(id)}/import-markdown`, editingTeamId), initialPath: agent.path });
    modelControls = bindModelEffort(document.querySelector('#dialog-form'), { selection: agent, catalog, esc, api, modelsPath: scoped(`/agents/${encodeURIComponent(id)}/models`, editingTeamId) });
    if (leaderDefaults) helperControls = bindSubagentSettings(document.querySelector('#dialog-form .subagent-settings'), {
      api, esc, catalogPath: model => {
        const query = new URLSearchParams({ teamId: editingTeamId });
        if (model) query.set('model', model);
        return '/agents/' + encodeURIComponent(id) + '/subagent-models?' + query;
      },
    });
  }
  async function showRun(id) {
    if (deletedRuns.has(id)) return;
    if (id !== activeRun) voice.stop();
    if (window.matchMedia('(max-width:760px)').matches) {
      root.querySelector('#team-panel-sessions').classList.remove('sessions-open');
      root.querySelector('#chat-session-toggle').setAttribute('aria-expanded', 'false');
    }
    activeRun = id; runVersion = ''; flowSelection = { node: 'system:runner', message: null }; updateLive();
    root.querySelectorAll('[data-team-run]').forEach(button => button.classList.toggle('active', button.dataset.teamRun === id));
    try { const run = await api(`/team-runs/${encodeURIComponent(id)}`); if (activeRun === id) { renderRun(run); if (visible) rememberMediaWorkspace({ id, kind: "team", serverId }); } return run; }
    catch (error) { toast(error.message); }
  }
  async function openRun(id, tab = 'sessions') {
    const summary = allRuns.find(run => run.sessionId === id);
    const teamId = summary?.teamId || 'legacy';
    if (!summary || deletedRuns.has(id) || !teamFolders.some(team => team.id === teamId)) return;
    let switching;
    if (teamId !== selectedTeamId) {
      const selector = root.querySelector('#team-selector');
      selector.value = teamId;
      switching = selector.onchange({ target: selector });
    }
    const selection = ++openingRun;
    await switching;
    if (selection !== openingRun || teamId !== selectedTeamId || deletedRuns.has(id)) return;
    selectTab(tab);
    return showRun(id);
  }

  function updateLive() {
    const desired = visible && !disposeArchiveWorkspace && activeRun && !(currentRun?.sessionId === activeRun && currentRun.canContinue === false) ? activeRun : null;
    if (watchedRun === desired) return;
    stopLive?.(); stopLive = null; watchedRun = desired;
    liveStatus = desired ? 'connecting' : 'inactive';
    if (desired) stopLive = watchTeamRun(desired, api, run => { if (activeRun === desired && root.isConnected) renderRun(run); }, status => { liveStatus = status; renderLiveStatus(); }, serverId);
    renderLiveStatus();
  }
  function renderLiveStatus() {
    const badge = root.querySelector('#team-live-status');
    if (!badge) return;
    badge.dataset.state = liveStatus;
    badge.textContent = currentRun?.preview ? ui('Chưa có phiên đang chạy') : ({ live: ui('Trực tiếp · WebSocket'), connecting: ui('Đang kết nối…'), reconnecting: ui('Đang kết nối lại · đối chiếu mỗi 2 giây'), stale: ui('Dữ liệu có thể cũ · đang thử lại'), inactive: ui('Đang xem dữ liệu đã lưu') })[liveStatus] || ui('Đang kết nối…');
  }
  function showFlow(index = null) {
    flowSelection.message = index;
    selectTab('flow');
    if (currentRun) renderFlow(currentRun);

  }
  function renderFlow(run) {
    const panel = root.querySelector('#team-flow-overview');
    const focused = panel.contains(document.activeElement) ? document.activeElement.dataset.flowPick : null;
    const scroll = Number.isInteger(flowSelection.message) ? panel.querySelector('.flow-exchange pre')?.scrollTop || 0 : 0;
    stopEdges?.();
    updateTeamFlowPanel(panel, renderTeamFlow(run, runs, flowSelection, esc));
    enhanceProviderSelects(panel, badge);
    promptLog.mount(flow, run, flowSelection.node?.startsWith('agent:') ? flowSelection.node.slice(6) : '');
    panel.querySelector('#flow-run-selector').onchange = event => openRun(event.target.value, 'flow');
    panel.querySelectorAll('[data-flow-pick]').forEach(button => { button.onclick = () => { flowSelection = { node: button.dataset.flowPick, message: null }; renderFlow(run); }; });
    stopEdges = mountFlowEdges(panel, run);
    if (focused) [...panel.querySelectorAll('[data-flow-pick]')].find(button => button.dataset.flowPick === focused)?.focus({ preventScroll: true });
    const exchange = panel.querySelector('.flow-exchange pre'); if (exchange) exchange.scrollTop = scroll;
    renderLiveStatus();
  }
  const requestTokenSnapshots = new Map();
  function requestTokenKey(run) {
    const last = (run.messages || []).findLastIndex(message => ['result','leader_result'].includes(message.kind) || message.kind === 'error' && !message.target);
    return last < 0 ? '' : last + ':' + (run.messages[last]?.at || '');
  }
  function requestTokenSnapshot(run) {
    const id=run.sessionId, key=requestTokenKey(run);
    if (!id || !key) return {reports:{},statistics:{}};
    let cached=requestTokenSnapshots.get(id);
    if (cached?.key !== key || cached.failed && Date.now() >= cached.retryAt) {
      const next={key,reports:cached?.reports||{},statistics:cached?.statistics||{}};
      requestTokenSnapshots.set(id,next);
      if (requestTokenSnapshots.size>32) requestTokenSnapshots.delete(requestTokenSnapshots.keys().next().value);
      api(`/team-runs/${encodeURIComponent(id)}/request-tokens`).then(data=>{
        if(requestTokenSnapshots.get(id)!==next)return;
        next.reports=data?.reports&&typeof data.reports==='object'?data.reports:{};
        next.statistics=data?.statistics&&typeof data.statistics==='object'?data.statistics:{};
        if(!disposed&&activeRun===id&&currentRun?.sessionId===id&&requestTokenKey(currentRun)===key){runVersion='';renderRun(currentRun);}
      }).catch(()=>{
        if(requestTokenSnapshots.get(id)===next){next.failed=true;next.retryAt=Date.now()+30_000;}
      });
      cached=next;
    }
    return cached;
  }
  const requestMediaSnapshots = new Map(), questionImageCache=new Map();
  function requestMediaSnapshot(run) {
    const id=run.sessionId, requests=run.harness?.requests||[];
    const inputSources=[...new Set((run.messages||[]).filter(m=>['task','steer'].includes(m.kind)).flatMap(m=>questionAttachmentSources(m.text)))];
    if(!id||(!inputSources.length&&!requests.some(r=>r.status==='completed'&&!hasTeamResultLink(r.result))))return [];
    const key=(requestTokenKey(run)||requests.filter(r=>r.status==='completed').map(r=>r.id+':'+r.finishedAt).join('|'))+':'+inputSources.join('|');
    let cached=requestMediaSnapshots.get(id);
    if(cached?.key!==key||cached.failed&&Date.now()>=cached.retryAt){
      const next={key,items:cached?.items||[]};
      requestMediaSnapshots.set(id,next);
      if(requestMediaSnapshots.size>32)requestMediaSnapshots.delete(requestMediaSnapshots.keys().next().value);
      api('/session-tools/'+encodeURIComponent(id)+'/media').then(data=>{
        if(requestMediaSnapshots.get(id)!==next)return;
        next.items=Array.isArray(data?.items)?data.items:[];
        if(!disposed&&activeRun===id&&currentRun?.sessionId===id){runVersion='';renderRun(currentRun);}
      }).catch(()=>{if(requestMediaSnapshots.get(id)===next){next.failed=true;next.retryAt=Date.now()+30000;}});
      cached=next;
    }
    return cached.items;
  }
  function renderRun(run) {
    if (deletedRuns.has(run.sessionId)) return;
    const stats = requestTokenSnapshot(run), resultMedia = requestMediaSnapshot(run);
    run = { ...run, members: run.members.map(member => ({ ...member, name: teamAgentName(member) })), requestTokenUsage: stats.reports, requestStatistics: stats.statistics };
    if (currentRun?.sessionId === run.sessionId && (run.revision || 0) < (currentRun.revision || 0)) return;
    allRuns = allRuns.map(row => row.sessionId === run.sessionId ? { ...row, status: run.status, pauseRequested: run.pauseRequested, hasTerminal: run.hasTerminal, leaderId: run.leaderId, members: run.members, requiresMemberConfiguration: run.requiresMemberConfiguration } : row);
    onActivity?.(allRuns);
    const {serverNow, ...versionedRun} = run;
    const version = JSON.stringify(versionedRun);
    if (version === runVersion) { updateRequestProgressEstimate(root, run); renderRunList(); return; }
    const previousId = currentRun?.sessionId;
    const detail = root.querySelector('#team-run-detail');
    const selection = document.getSelection();
    const selectedConversation = detail.querySelector('.team-conversation');
    const selectedHelpers = detail.querySelector('#team-leader-subagents');
    // The next live poll retries after native text selection ends.
    if (previousId === run.sessionId && selection && !selection.isCollapsed &&
      (selectedConversation?.contains(selection.anchorNode) || selectedConversation?.contains(selection.focusNode) || selectedHelpers?.contains(selection.anchorNode) || selectedHelpers?.contains(selection.focusNode))) return;
    const agentsOpen = previousId === run.sessionId && detail.querySelector('#team-header-agent-list')?.hidden === false;
    const infoOpen = previousId === run.sessionId && detail.querySelector('.team-header-more')?.dataset.open === 'true';
    const previous = detail.querySelector('.team-conversation');
    if (previousId && previous?.clientHeight) reading.set(previousId, { ...reading.get(previousId), scroll: previous.scrollTop, bottom: previous.scrollHeight - previous.clientHeight - previous.scrollTop < 80 });
    const draft = detail.querySelector('#team-followup-prompt');
    if (draft && previousId) drafts.set(previousId, draft.value);
    const focused = previousId === run.sessionId && draft && document.activeElement === draft;
    const reuseComposer = previousId === run.sessionId && draft && run.canContinue;
    const cursor = focused ? [draft.selectionStart, draft.selectionEnd] : null;
    const expanded = new Set([...detail.querySelectorAll('[data-exchanges][open]')].map(item => item.dataset.exchanges));
    const focusedProgress = previousId === run.sessionId && detail.contains(document.activeElement) && document.activeElement.matches?.('[data-progress-tab]') ? document.activeElement.id : null;
    const focusedCancel = previousId === run.sessionId && detail.contains(document.activeElement) ? document.activeElement.closest?.('[data-team-cancel-slot]')?.dataset.teamCancelSlot : null;
    const focusedStatistics = previousId === run.sessionId && detail.contains(document.activeElement) ? document.activeElement.closest?.('.team-report-statistics>summary')?.parentElement.dataset.exchanges : null;
    const focusedResultTab = previousId === run.sessionId && detail.contains(document.activeElement) && document.activeElement.matches?.('[data-result-tab]') ? document.activeElement.id : null;
    const selectedResults = new Map([...detail.querySelectorAll('[data-request-result]')].map(item => [item.dataset.requestResult, item.dataset.selectedResultTab]));
    const selectedProgress = new Map([...detail.querySelectorAll('[data-request-progress]')].map(item => [item.dataset.requestProgress, item.dataset.selectedTab]));
    runVersion = version; currentRun = run; updateLive();
    if (previousId !== run.sessionId) { closeBrowserPanel(); flowSelection = { node: 'system:runner', message: null }; }
    renderFlow(run);
    const paused = ['paused', 'pausing'].includes(run.status), busy = run.status === 'running' || paused || run.pending;
    const composerPaused = teamSessionPaused(run.status) || Boolean(run.requiresMemberConfiguration);
    const timeline = teamConversationTimeline(run, progressReplies.get(run.sessionId) || [], busy, { compact: true });
    const memberName = id => [...run.members, ...(run.historicalMembers || [])].find(member => member.id === id)?.name || ({ user: ui('Bạn'), system: ui('Hệ thống') })[id] || id;
    const text = (value, error = false) => error ? `<pre class="team-error-detail">${esc(value)}</pre>` : `<div class="chat-markdown">${renderMarkdown(value, { origin: globalThis.location?.origin, cwd: run.cwd })}</div>`;
    const replyTargets = [];
    function replyButton(author, value) {
      const target = run.canContinue && !composerPaused && createTeamReply(author, value);
      if (!target) return '';
      const index = replyTargets.push(target) - 1;
      return ui`<button type="button" class="team-reply-message" data-team-reply="${index}"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M10 7 5 12l5 5m-5-5h10a4 4 0 0 1 4 4v2"/></svg>Trả lời tin nhắn</button>`;
    }
    function questionBody(value) {
      const saved = readTeamReply(value), quote = saved.quote, attachments=teamQuestionImages(saved.text,resultMedia,esc);
      const content=(quote ? `<blockquote class="team-reply-quote"><strong>${quote.author === 'user' ? ui('Trả lời bạn') : ui('Trả lời Agent Harbor')}</strong><span>${esc(quote.excerpt)}</span></blockquote>` : '') + (attachments.text ? text(attachments.text) : '');
      return attachments.markup + (content ? `<div class="team-question-content">${content}</div>` : '');
    }
    const memberIdentity = (id, suffix = '') => { const member = [...(run.members || []), ...(run.historicalMembers || [])].find(member => member.id === id); return `<span class="team-message-agent">${member ? badge(member.provider) : ''}<span>${esc(memberName(id) + suffix)}</span></span>`; };
    const cards = teamProgressCards(run, timeline);
    function renderProgressCard(turn) {
      const card = cards.get(turn.key);
      if (!card) return '';
      // A unified detail tab contains all exchange fragments for this request.
      // User steering/status snapshots and permission denials stay in the
      // timeline; final answers are rendered once in the independent result section.
      const detailTurn = { ...turn, key: 'detail:' + card.key, exchanges: card.group.exchanges, working: card.working };
      const detailMarkup = `${detailTurn.exchanges.length ? ui`<details class="chat-agent-exchanges" data-exchanges="${detailTurn.key}" ${expanded.has(detailTurn.key) && previousId === run.sessionId ? 'open' : ''}><summary>${detailTurn.exchanges.length} trao đổi giữa các agent</summary>${detailTurn.exchanges.map(message => ui`<section><header><strong class="team-exchange-participants">${memberIdentity(message.agentId)}${message.target ? `<span aria-hidden="true">→</span>${memberIdentity(message.target)}` : ''}</strong>${message.kind === 'coordinator_validation' ? ui('<span class="team-response-kind">Kiểm tra điều phối</span>') : ''}${renderTeamTime(message.at, esc)}<button type="button" class="text-button" data-flow-message="${message.index}">Xem trên sơ đồ</button></header>${text(message.text)}</section>`).join('')}</details>` : ''}${detailTurn.working ? `<div class="chat-working${run.status === 'running' && run.activity?.agentId ? ' chat-working-active' : ''}"${run.status === 'running' && run.activity?.agentId ? ` style="--processing-phase:-${Date.now() % 1600}ms"` : ''} role="status"><span class="flow-working-dot" aria-hidden="true"></span>${paused ? esc(run.status === 'pausing' ? ui('Đang chờ lượt agent hiện tại kết thúc để tạm dừng…') : ui('Team đã tạm dừng. Bấm Tiếp tục để làm việc tiếp.')) : run.activity?.agentId ? memberIdentity(run.activity.agentId, run.activity.phase === 'approving' ? ui(' đang duyệt quyền thao tác…') : ui(' đang xử lý…')) : esc(ui('Team đang xử lý yêu cầu…'))}</div>${renderTeamLiveActivity(run, { esc, badge, expanded: previousId === run.sessionId ? expanded : new Set() })}` : ''}`;
      const ledger = card.request ? renderTeamHarness(run, esc, previousId === run.sessionId ? expanded : new Set(), card.request) : '';
      const issues = [];
      const reviewRequired=card.overview.status==='needs-review';
      const resultMarkup = card.group.answers.map(message => {
        const parts = message.report ? renderTeamReportParts(message.report, { esc, text, badge, expanded: previousId === run.sessionId ? expanded : new Set(), includeStatistics: false, reviewRequired }) : null;
        if (parts?.issues) issues.push(parts.issues);
        const isFinal=message===card.group.answers.findLast(item=>['result','leader_result'].includes(item.kind)||reviewRequired&&item.report?.outcome==='incomplete');
        const previews=isFinal?renderRequestPreviewLinks(requestPreviewFiles(card.request,run.harness?.requests,resultMedia,message.report?.resultContent?.text||message.text),esc,ui('Xem kết quả')):'';

        return `<div class="team-request-result-message ${message.kind === 'error' && !reviewRequired ? 'chat-error' : ''}"><header class="team-request-result-meta">${message.kind === 'error' && !message.report ? `<strong>${ui(reviewRequired?'Cần nghiệm thu':'Có lỗi trong lượt này')}</strong>` : ''}${renderTeamTime(message.at, esc)}${message.report ? `<span class="team-response-kind">${ui(message.report.outcome === 'leader-direct' ? (message.report.workerAcceptanceRequired === false ? 'Leader trả kết quả' : 'Leader trả kết quả · Chưa nghiệm thu qua Worker') : 'Báo cáo tổng hợp')}</span>` : message.kind === 'error' ? message.agentId === run.leaderId && message.agentId ? memberIdentity(message.agentId) : '' : `<span class="team-response-kind">${ui('Kết quả của team')}</span>`}</header>${parts ? parts.summary : text(message.text, message.kind === 'error' && !reviewRequired)}${previews}${message.report || ['result', 'leader_result'].includes(message.kind) ? replyButton('harbor', message.report?.resultContent?.text || message.text) : ''}</div>`;
      }).join('');
      const report = card.group.answers.findLast(message => message.report)?.report;
      const statisticsMarkup = report ? renderTeamReportStatistics(report, { esc, badge, expanded: previousId === run.sessionId ? expanded : new Set() }) : '';
      return renderRequestProgress(card, { esc, detailMarkup: ledger + detailMarkup, resultMarkup, issueMarkup: issues.join(''), statisticsMarkup, selectedTab: previousId === run.sessionId ? selectedProgress.get(card.key) : 'overview', selectedResultTab: previousId === run.sessionId ? selectedResults.get(card.key) : 'result' });
    }
    const sessionLeader = run.members.find(member => member.id === run.leaderId);
    const computerUseLeader = sessionLeader && library.agents.find(agent => agent.id === sessionLeader.id && agent.accountId === sessionLeader.accountId && agent.provider === 'codex' && agent.connectionMode !== 'api' && !agent.metadataPending);
    const computerUseAction = computerUseLeader ? ui`<button type="button" class="secondary team-action" data-session-computer-use>${icon('shield',16)}Computer Use</button>` : '';
    const agentList = ui`<div class="team-header-agents"><button type="button" id="team-header-agents-trigger" class="secondary team-action" aria-expanded="false" aria-controls="team-header-agent-list">${icon('robot', 14)}Danh sách agent</button><div id="team-header-agent-list" class="team-header-agent-list" role="region" aria-label="Agents trong phiên" hidden><p>Agents trong phiên</p>${run.members.map(member => `<div class="team-header-member" data-team-member="${esc(member.id)}"><button type="button" class="team-header-member-info" aria-label="${esc(ui('Usage của agent') + ': ' + member.name)}" aria-expanded="false" aria-haspopup="dialog" aria-controls="team-member-usage-popover">${badge(member.provider)}<span><strong>${esc(member.name)}</strong><small>${member.id === run.leaderId ? ui('Trưởng nhóm') : ui('Thành viên')} · ${esc(providerNames[member.provider] || member.provider)}</small></span></button><div class="terminal-usage team-member-usage"><button type="button" class="icon-button team-member-usage-trigger" aria-label="${esc(ui('Usage của agent') + ': ' + member.name)}" aria-expanded="false" aria-haspopup="dialog" aria-controls="team-member-usage-popover"></button></div></div>`).join('')}</div></div>`;
    const header = ui`<div class="team-chat-heading"><header class="team-chat-header">
      <div class="team-header-info">
        <h2 class="team-header-title" title="${esc(run.name)}">${icon('message', 20)}<span class="session-title-static">${esc(run.name)}</span>${mobileSessionTitle('team-title:' + run.sessionId, run.name, esc)}</h2>
        <div id="team-leader-subagents"></div>
      </div>
      <div class="team-header-actions">
        <button type="button" style="${teamBrowserEnabled?'':'display:none!important'}" ${teamBrowserEnabled?'':'hidden'} id="team-browser-trigger" class="secondary team-browser-trigger" aria-label="Browser" title="Browser trên server" aria-pressed="${Boolean(browserPanel)}" ${!run.canContinue||run.requiresMemberConfiguration?'disabled':''}><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 9h18"/></svg><span>Browser</span></button>
        <span class="chat-run-state composer-queue-status" data-state="${esc(run.status)}" role="status">${esc(states[run.status] || run.status)}</span>
        <div class="team-header-more" data-open="false">
          <button type="button" id="team-info-trigger" class="session-tools-trigger team-agents-trigger" aria-label="Agents và luồng" title="Agents và luồng" aria-expanded="false" aria-controls="team-info-options">${icon('robot', 20)}</button>
          <div id="team-info-options" class="team-info-options">${agentList}<button type="button" class="secondary team-action" id="chat-show-flow">Luồng agent</button>${computerUseAction}</div>
        </div>
        <aside class="session-tools team-session-tools"></aside>
      </div>
    </header>${run.requiresMemberConfiguration ? ui`<div class="session-pause-notice" role="status">Agent đã bị gỡ khỏi phiên. Chọn lại Leader và thành viên trước khi tiếp tục. <button type="button" class="secondary" id="repair-team-members">Cấu hình lại</button></div>` : renderTeamPauseNotice(run)}</div>`;
    const markup = ui`${header}<div class="team-conversation" role="region" aria-label="Hội thoại team" tabindex="0">${timeline.map(turn => turn.type === 'approval_denied' ? ui`<article class="chat-turn team-approval-denial"><section class="chat-assistant-message chat-error"><header><span class="chat-assistant-mark">${icon('shield', 17)}</span><strong>Leader đã từ chối thao tác</strong>${renderTeamTime(turn.message.at, esc)}</header>${text(turn.message.text, true)}</section></article>` : turn.type === 'leader_report' ? ui`<article class="chat-turn team-leader-report"><section class="chat-assistant-message"><header><strong>${memberIdentity(turn.message.agentId)}</strong>${renderTeamTime(turn.message.at, esc)}<span class="team-response-kind">Báo cáo của trưởng nhóm</span></header>${text(turn.message.text)}</section></article>` : turn.type === 'cancelled' ? ui`<article class="chat-turn"><section class="chat-assistant-message" role="status"><header><span class="chat-assistant-mark harbor-assistant-mark"><img class="harbor-app-logo" src="/icons/agent-harbor-192.png" alt="" width="29" height="29"></span><strong>Agent Harbor</strong>${renderTeamTime(turn.message.at, esc)}<span class="team-response-kind">Đã hủy yêu cầu</span></header>${text(ui(turn.message.text))}</section></article>` : turn.type === 'progress' ? ui`<article class="chat-turn">${renderTeamProgress(turn.progress, esc, { key: turn.key, open: previousId === run.sessionId && expanded.has(turn.key) })}</article>` : turn.type === 'steer' ? ui`<article class="chat-turn"><div class="chat-user-message team-steer-message"><span class="chat-user-meta"><span>Bạn · Điều chỉnh</span>${renderTeamTime(turn.message.at, esc)}</span><div>${questionBody(turn.message.text)}</div></div></article>` : turn.type === 'steer_status' ? ui`<article class="chat-turn"><section class="team-steer-status" role="status"><header><strong>Trạng thái điều chỉnh</strong>${renderTeamTime(turn.message.at, esc)}</header><p>${esc(localizeSteerStatus(turn.message.text))}</p></section></article>` : ui`<article class="chat-turn" data-chat-turn="${turn.index}">${turn.question !== null ? ui`<div class="chat-user-message"><span class="chat-user-meta"><span>Bạn</span>${renderTeamTime(turn.questionAt, esc)}</span><div>${questionBody(turn.question)}</div>${replyButton('user', turn.question)}</div>` : ''}${renderProgressCard(turn)}</article>`).join('') || ui('<div class="chat-welcome"><h2>Hội thoại đang bắt đầu</h2><p>Phân công và kết quả sẽ xuất hiện tại đây.</p></div>')}${run.directPrompt ? ui`<article class="chat-turn team-direct-prompt"><div class="chat-user-message"><span class="chat-user-meta"><span>Bạn · Đang tiếp nhận</span>${renderTeamTime(run.directPrompt.at,esc)}</span><div>${questionBody(run.directPrompt.text)}</div></div></article>` : ''}${run.status !== 'running' && run.error && !timeline.some(turn => turn.answers?.some(answer => answer.kind === 'error')) ? `<p class="team-folder-error">${esc(run.error)}</p>` : ''}</div><div class="team-chat-bottom"><section class="team-prompt-queue"></section>${run.canContinue ? ui`<form id="team-followup-form" class="team-followup chat-composer"><section class="team-reply-draft" aria-live="polite" hidden><div><strong></strong><span></span></div><button type="button" class="team-reply-cancel" aria-label="Bỏ trả lời tin nhắn" title="Bỏ trả lời tin nhắn">×</button></section><label class="sr-only" for="team-followup-prompt">Yêu cầu tiếp theo trong phiên này</label><div class="team-composer-row"><section class="image-input"></section><div class="composer-text-field"><textarea id="team-followup-prompt" name="prompt" rows="1" maxlength="6000" placeholder="Nhắn cho team…"></textarea></div><span class="voice-input-control"><button type="button" class="voice-input-button" aria-haspopup="menu" aria-expanded="false"></button><span class="voice-input-language-menu" role="menu" aria-label="Ngôn ngữ giọng nói" hidden><button type="button" role="menuitemradio" data-voice-language="vi-VN" aria-checked="true">Tiếng Việt</button><button type="button" role="menuitemradio" data-voice-language="en-US" aria-checked="false">English</button></span></span><button class="primary" type="submit" aria-label="Gửi yêu cầu" ${sending.has(run.sessionId) ? 'disabled' : ''}><span aria-hidden="true">↑</span></button></div><p class="voice-input-status" role="status" aria-live="polite"></p><p class="error" id="team-followup-error" role="alert"></p></form>` : ui('<p class="chat-empty-note">Hội thoại đã lưu. Tạo phiên team mới để tiếp tục làm việc.</p>')}</div>`;
    if (reuseComposer) {
      // Keep the focused textarea connected while live messages update around it.
      // Replacing it dismisses mobile Paste/IME and loses pending clipboard input.
      const next = document.createElement('div'); next.innerHTML = markup;
      for (const selector of ['.team-chat-heading', '.team-conversation']) detail.querySelector(selector).replaceWith(next.querySelector(selector));
      const form = detail.querySelector('#team-followup-form'), replacement = next.querySelector('#team-followup-form');
    } else detail.innerHTML = markup;
    detail.querySelector('#team-leader-subagents').innerHTML = renderLeaderSubagents(run, esc, expanded.has('leader-subagents'));
    const mediaSession = { id: run.sessionId, name: run.name, cwd: run.cwd, canMediaReply: run.canContinue && !composerPaused };
    hydrateImages(detail, api, run.sessionId, run.canContinue, (source, image) => {
      if (!sessionMediaSource(source)) return false;
      sessionTools.showMedia(mediaSession, source, undefined, image.closest('.chat-user-message') ? 'user' : 'agent', image);
      return true;
    });
    hydrateTeamQuestionImages(detail,api,run.sessionId,questionImageCache);
    sessionTools.bindDocuments(detail, mediaSession);
    sessionTools.bind(detail.querySelector('.team-session-tools'), mediaSession);
    renderRunList();
    const conversation = detail.querySelector('.team-conversation'), position = reading.get(run.sessionId);
    conversation.scrollTop = !position || position.bottom ? conversation.scrollHeight : position.scroll || 0;
    conversation.onscroll = () => { if (!conversation.clientHeight) return; reading.set(run.sessionId, { ...reading.get(run.sessionId), scroll: conversation.scrollTop, bottom: conversation.scrollHeight - conversation.clientHeight - conversation.scrollTop < 80 }); };
    detail.querySelector('[data-mobile-title-actions]').onclick = event => {
      if (!window.matchMedia('(max-width:720px)').matches) return;
      closeInfo();
      const tools = detail.querySelector('.team-session-tools details');
      if (tools) tools.open = false;
      openSessionRowActions(event.currentTarget, run.sessionId);
    };
    detail.querySelectorAll('[data-session-computer-use]').forEach(button => { button.onclick = () => { closeInfo(); if (computerUseLeader) openComputerUse(computerUseLeader.id); }; });
    const browserTrigger = detail.querySelector('#team-browser-trigger'); if (browserTrigger) browserTrigger.onclick = () => openTeamBrowser(run);
    const repairButton = detail.querySelector('#repair-team-members');
    if (repairButton) repairButton.onclick = () => editSession(run);
    const agentPopover = detail.querySelector('.team-header-agents');
    const agentTrigger = detail.querySelector('#team-header-agents-trigger');
    const infoTrigger = detail.querySelector('#team-info-trigger');
    const toolsMenu = detail.querySelector('.team-session-tools details');
    setInfoOpen(infoOpen);
    infoTrigger.onclick = () => {
      const open = detail.querySelector('.team-header-more').dataset.open !== 'true';
      if (open) { closeRowActions(); toolsMenu.open = false; }
      setInfoOpen(open); if (!open) closeAgents();
    };
    setAgentsOpen(agentsOpen);
    agentTrigger.onclick = () => setAgentsOpen(detail.querySelector('#team-header-agent-list').hidden);
    agentPopover.onfocusout = event => { if (!detail.querySelector('.team-header-more').contains(event.relatedTarget) && !memberUsage.contains(event.relatedTarget)) closeAgents(); };
    memberUsage.bind(detail.querySelector('#team-header-agent-list'), run.members, availableAccounts, run.sessionId);
    toolsMenu.querySelector('summary').onclick = closeInfo;
    detail.querySelector('#chat-show-flow').onclick = () => showFlow();
    detail.querySelectorAll('[data-flow-message]').forEach(button => { button.onclick = () => showFlow(Number(button.dataset.flowMessage)); });
    bindRequestProgress(detail);
    if (focusedProgress) document.getElementById(focusedProgress)?.focus({ preventScroll: true });
    if (focusedStatistics) [...detail.querySelectorAll('.team-report-statistics')].find(node => node.dataset.exchanges === focusedStatistics)?.querySelector('summary')?.focus({ preventScroll: true });
    if (focusedResultTab) document.getElementById(focusedResultTab)?.focus({ preventScroll: true });
    bindLiveResponses(detail, run);
    if (!run.canContinue) { voice.stop(); return; }
    const form = detail.querySelector('#team-followup-form'), textarea = form.querySelector('textarea');
    const attachmentInput = form.querySelector('.image-input');
    form.toggleAttribute('data-composer-paused', composerPaused);
    textarea.disabled = composerPaused;
    attachmentInput.inert = composerPaused;
    form.querySelector('.team-reply-cancel').disabled = composerPaused;
    showReplyDraft(run.sessionId);
    showMediaReplies(run.sessionId);
    form.querySelector('.team-reply-cancel').onclick = () => { setReplyDraft(run.sessionId, null); textarea.focus(); };
    conversation.querySelectorAll('[data-team-reply]').forEach(button => { button.onclick = () => {
      if (currentRun?.sessionId !== run.sessionId || activeRun !== run.sessionId) return;
      setReplyDraft(run.sessionId, replyTargets[Number(button.dataset.teamReply)]);
      textarea.focus();
    }; });
    textarea.placeholder = ui(run.requiresMemberConfiguration ? 'Cần cấu hình lại Leader và thành viên…' : composerPaused ? 'Tiếp tục phiên để nhập lệnh…' : run.status === 'running' ? '/status để xem tiến độ hoạt động của team' : 'Nhắn cho team…');
    promptQueue.mount(detail.querySelector('.team-prompt-queue'), `/team-runs/${encodeURIComponent(run.sessionId)}/prompts`, run.sessionId);
    if (focusedCancel) [...detail.querySelectorAll('[data-team-cancel-slot]')].find(slot => slot.dataset.teamCancelSlot === focusedCancel)?.querySelector('button:not([disabled])')?.focus({ preventScroll: true });
    images.bind(textarea, attachmentInput, { attachmentMenu: true });
    const resize = () => { if (globalThis.CSS?.supports('field-sizing', 'content')) return; textarea.style.height = 'auto'; textarea.style.height = `${Math.min(170, textarea.scrollHeight)}px`; };
    const value = drafts.get(run.sessionId) || ''; if (textarea.value !== value) textarea.value = value; resize();
    const commands = bindTeamCommands(textarea);
    textarea.oninput = () => { drafts.set(run.sessionId, textarea.value); resize(); updateTeamSend(); commands.update(); };
    voice.bind(textarea, form.querySelector('.voice-input-button'), form.querySelector('.voice-input-status'), form.querySelector('.voice-input-language-menu'));
    if (composerPaused) voice.stop();
    textarea.onkeydown = event => {
      if (composerPaused || event.isComposing || event.keyCode === 229 || commands.keydown(event)) return;
      if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) { event.preventDefault(); if (!sending.has(run.sessionId) && (isTeamStatusQuery(textarea.value) || (!busy || promptQueue.supported) && !promptQueue.checking && !promptQueue.busy)) form.requestSubmit(); }
    };
    if (focused && !reuseComposer) { textarea.focus({ preventScroll: true }); textarea.setSelectionRange(...cursor); }
    form.onsubmit = async event => {
      event.preventDefault();
      if (activeRun !== run.sessionId || currentRun?.sessionId !== run.sessionId || currentRun.requiresMemberConfiguration || teamSessionPaused(currentRun.status)) return;
      if (isTeamStatusQuery(textarea.value)) {
        if (sending.has(run.sessionId)) return;
        voice.stop(); sending.add(run.sessionId); updateTeamSend();
        const draft = textarea.value;
        try {
          const progress = await readTeamProgress(api, run.sessionId);
          if (disposed || deletedRuns.has(run.sessionId)) return;
          progressReplies.set(run.sessionId, [...(progressReplies.get(run.sessionId) || []), { after: progress.messageCount, progress }]);
          if (drafts.get(run.sessionId) === draft) drafts.delete(run.sessionId);
          if (currentRun?.sessionId === run.sessionId && activeRun === run.sessionId) {
            if (textarea.value === draft) textarea.value = '';
            reading.set(run.sessionId, { ...reading.get(run.sessionId), bottom: true });
            runVersion = ''; renderRun(currentRun);
          }
        } catch (error) { if (form.isConnected) form.querySelector('#team-followup-error').textContent = error.message; }
        finally { sending.delete(run.sessionId); updateTeamSend(); }
        return;
      }
      if (images.blocked || busy && !promptQueue.supported || sending.has(run.sessionId) || promptQueue.checking || promptQueue.busy) return;
      voice.stop();
      const draft = textarea.value, media=mediaReplies.get(run.sessionId); if (!draft.trim() && !images.hasImages && !media.length) return;
      const attached = images.snapshot(), quote = replyDrafts.get(run.sessionId);
      const button = form.querySelector('[type="submit"], [data-action]'); sending.add(run.sessionId); button.disabled = true;
      images.setSending(run.sessionId, true); showMediaReplies(run.sessionId);
      try {
        const prepared = await images.prepare(run.sessionId, attached), textWithMedia=mergeMediaReplyText(draft,media), prompt = appendTeamReply(images.prompt(textWithMedia, prepared), quote);
        if (prompt.length > 6000) throw new Error(ui('Nội dung kèm đính kèm vượt 6.000 ký tự.'));
        if (disposed || activeRun !== run.sessionId || currentRun?.sessionId !== run.sessionId || teamSessionPaused(currentRun.status)) return;
        if (promptQueue.supported) await promptQueue.submit({ text: textWithMedia, prompt, attachments: prepared });
        else await api(`/team-runs/${encodeURIComponent(run.sessionId)}/messages`, { method: 'POST', body: JSON.stringify({ prompt }) });
        images.clear(run.sessionId, attached); mediaReplies.clear(run.sessionId); showMediaReplies(run.sessionId);
        if (replyDrafts.get(run.sessionId) === quote) setReplyDraft(run.sessionId, null);
        editBackups.delete(run.sessionId);
        if (drafts.get(run.sessionId) === draft) drafts.delete(run.sessionId);
        const input = detail.querySelector('#team-followup-prompt'); if (currentRun?.sessionId === run.sessionId && input?.value === draft) input.value = '';
        reading.set(run.sessionId, { ...reading.get(run.sessionId), bottom: true });
        await refreshWorkspace();
      } catch (error) { if (form.isConnected) form.querySelector('#team-followup-error').textContent = error.message; }
      finally { sending.delete(run.sessionId); images.setSending(run.sessionId, false); showMediaReplies(run.sessionId); updateTeamSend(); }
    };
    updateTeamSend();
  }
  function archiveRun(run) {
    return archives.confirm(`/team-runs/${encodeURIComponent(run.sessionId)}/archive`, async () => {
      const id = run.sessionId;
      allRuns = allRuns.filter(row => row.sessionId !== id); runs = runs.filter(row => row.sessionId !== id);
      drafts.delete(id); reading.delete(id); editBackups.delete(id); sending.delete(id); progressReplies.delete(id); replyDrafts.delete(id); mediaReplies.clear(id);
      promptQueue.forget(id);
      if (activeRun === id) {
        voice.stop(); closeInfo(); memberUsage.close(); sessionTools.close();
        stopLive?.(); stopLive = null; watchedRun = null; stopEdges?.(); stopEdges = null;
        activeRun = null; currentRun = null; runVersion = '';
        renderEmptyRun();
      }
      await refreshWorkspace();
      toast(ui('Đã lưu trữ phiên.'));
    });
  }
  async function toggleRunPause(run, resumable) {
    if (resumable) {
      if (run.requiresMemberConfiguration) return editSession(run);
      try {
        await resumeSessionWithPassword({ serverManaged: true, api, endpoint: `/team-runs/${encodeURIComponent(run.sessionId)}/resume`, openDialog, esc, sessionName: run.name, afterResume: refreshWorkspace });
      } catch (error) { toast(error.message); }
      return;
    }
    openDialog(ui('Tạm dừng phiên team?'), ui('<p class="dialog-description">Dừng các agent trong phiên này. Lịch sử được giữ để tiếp tục phiên sau.</p>'), ui('Tạm dừng phiên'), async () => {
      await api(`/team-runs/${encodeURIComponent(run.sessionId)}/stop`, { method: 'POST' });
      await refreshWorkspace(); toast(ui('Đã tạm dừng phiên team. Có thể tiếp tục lại.'));
    });
  }
  function openSessionRowActions(anchor, id, beforeAction = () => {}) {
    const getRun = () => allRuns.find(row => row.sessionId === id);
    const run = getRun();
    if (!run) return;
    const resumable = ['stopped', 'hibernated', 'failed', 'completed', 'paused'].includes(run.status);
    const action = (id, label, run, tone, disabled) => ({ id, label, tone, disabled, run: () => {
      const current = getRun();
      if (!current) return;
      beforeAction();
      return run(current);
    } });
    openRowActions(anchor, [
      pins.action('session', id, redrawPins),
      action('info', 'Thông tin', editSession, '', !run.canContinue),
      action(resumable ? 'resume' : 'pause', resumable ? 'Tiếp tục' : 'Tạm dừng', row => toggleRunPause(row, resumable), resumable ? '' : 'pause-action', (resumable && !run.canContinue) || run.status === 'pausing'),
      !run.preview && run.status !== 'pausing' && action('archive', 'Lưu trữ', archiveRun, 'archive-action'),
      action('delete', 'Xóa', row => deleteRun(row.sessionId), 'danger-text'),
    ], toast);
  }
  function deleteRun(id, archived, afterDelete) {
    const run = archived || allRuns.find(row => row.sessionId === id);
    if (!run) return;
    const confirmation = sessionEndConfirmation(teamSessionTitle(run) || id, esc);
    openDialog(ui(archived ? 'Xóa phiên đã lưu trữ?' : 'Kết thúc phiên team?'), ui`<p class="dialog-description">Xóa phiên, lịch sử hội thoại, bộ nhớ, hàng đợi và đính kèm do ứng dụng quản lý. Không thể tiếp tục lại phiên sau khi xóa.</p>${confirmation.markup}`, ui(archived ? 'Xóa phiên' : 'Kết thúc phiên'), async () => {
      const result = await api(`/team-runs/${encodeURIComponent(id)}`, { method: 'DELETE' });
      deletedRuns.add(id);
      drafts.delete(id); reading.delete(id); editBackups.delete(id); sending.delete(id); progressReplies.delete(id); replyDrafts.delete(id); mediaReplies.clear(id);
      promptQueue.forget(id);
      for (const scope of result.imageScopeIds || []) {
        clearImageScope(scope);
        localStorage.removeItem('web-preview:v2:' + serverId + ':' + scope);
      }
      allRuns = allRuns.filter(row => row.sessionId !== id); runs = runs.filter(row => row.sessionId !== id);
      if (activeRun === id) {
        voice.stop(); closeInfo(); memberUsage.close(); sessionTools.close();
        stopLive?.(); stopLive = null; watchedRun = null; stopEdges?.(); stopEdges = null;
        activeRun = null; currentRun = null; runVersion = '';
        renderEmptyRun();
      }
      await refreshWorkspace(); toast(ui('Đã xóa phiên và bộ nhớ hội thoại.'));
      return afterDelete;
    }, confirmation.options);
  }
  function renderEmptyRun() {
    closeBrowserPanel();
    const detail = root.querySelector('#team-run-detail');
    if (detail.querySelector('#team-create-first-session')) return;
    detail.innerHTML = ui`<div class="team-empty-state"><div class="terminal-heading workspace-empty-header"><span class="terminal-label">${icon('team', 17)} AGENT TEAMS</span><span class="workspace-empty-status">Chưa chọn phiên ${icon('info',15)}</span></div><div class="workspace-empty-surface"><div class="terminal-empty"><div class="empty-terminal-icon" aria-hidden="true">${icon('users', 38)}</div><h2>Một không gian cho cả team.</h2><p>Chọn một phiên có sẵn hoặc tạo phiên team để bắt đầu.</p><button type="button" class="primary" id="team-create-first-session">${icon('plus', 17)}Tạo phiên team</button></div></div></div>`;
    detail.querySelector('#team-create-first-session').onclick = create;
  }
  function listRunGroups(query = '', teamId = null) {
    return teamFolders.filter(team => teamId === null || team.id === teamId).map(team => {
      const matchesTeam = matchesAgentName(team.name, query);
      const folders = new Map();
      for (const run of allRuns) {
        if ((run.teamId || 'legacy') !== team.id) continue;
        const path = run.cwd || '', name = sessionFolderName(path);
        if (!matchesTeam && !matchesAgentName(path, query) && !matchesAgentName(teamSessionTitle(run), query)) continue;
        const key = JSON.stringify([team.id, path]);
        if (!folders.has(path)) folders.set(path, { key, collapsed: collapsedRunGroups.has(key), path, name, runs: [] });
        folders.get(path).runs.push({ ...run, stateLabel: states[run.status] || run.status });
      }
      const key = JSON.stringify([team.id]);
      return { id: team.id, key, collapsed: collapsedRunGroups.has(key), name: team.name, folders: pins.order(folders.values(), 'folder', folder => folder.path).map(folder => ({ ...folder, runs: pins.order(folder.runs, 'session', run => run.sessionId) })) };
    }).filter(team => !query || team.folders.length || matchesAgentName(team.name, query));
  }
  function setRunGroupExpanded(key, expanded) {
    if (expanded) collapsedRunGroups.delete(key); else collapsedRunGroups.add(key);
  }
  function renderRunList() {
    const list = root.querySelector('#team-run-list');
    const query = root.querySelector('#team-session-search').value.trim();
    // Native details toggle events are asynchronous. Capture the old tree before replacing it.
    for (const group of list.querySelectorAll('[data-track-expansion]')) {
      setRunGroupExpanded(group.dataset.teamRunGroup, group.open);
    }
    const folders = listRunGroups(query, selectedTeamId)[0]?.folders || [];
    const renderSession = run => `<div class="team-run-row" data-session-state="${esc(run.status)}"><button type="button" class="team-run-item workspace-session-card ${run.sessionId === activeRun ? 'active' : ''}" data-team-run="${esc(run.sessionId)}" aria-current="${run.sessionId === activeRun}"><span class="session-card-top"><span class="agent-mark workspace-team-mark">${icon('message', 16)}</span><span class="session-name">${esc(teamSessionTitle(run))}</span>${pins.marker('session', run.sessionId)}<span class="workspace-session-dot" aria-hidden="true"></span></span><span class="workspace-session-meta"><span>${run.members.length} agents</span><span class="workspace-session-stamp"><span class="session-state-label">${esc(run.stateLabel)}</span><span aria-hidden="true">·</span>${renderTeamTime(run.createdAt, esc, { session: true })}</span></span></button>${rowActionsTrigger('team:' + run.sessionId, teamSessionTitle(run), `data-team-row-actions="${esc(run.sessionId)}"`, esc)}</div>`;
    const renderFolder = folder => `<details class="session-folder" data-team-run-group="${esc(folder.key)}" ${query ? '' : 'data-track-expansion'} ${folder.collapsed && !query ? '' : 'open'} aria-label="${esc(folder.path || folder.name)}">${renderSessionFolderSummary(folder.path, { esc, icon, ...pins.folderSummary(folder.path, folder.name, esc) })}<div class="session-folder-runs">${folder.runs.map(renderSession).join('')}</div></details>`;
    list.innerHTML = folders.map(renderFolder).join('') || (query && selectedTeamId
      ? ui('<p class="directory-help">Không tìm thấy phiên phù hợp.</p>')
      : ui`<div class="team-session-empty"><div class="team-session-empty-desktop"><span class="workspace-empty-mark">${icon('team', 26)}</span><strong>Team sẵn sàng</strong><p>Tạo phiên team đầu tiên để bắt đầu.</p><button type="button" class="secondary workspace-empty-action" id="team-empty-create">${icon('plus', 16)}Tạo phiên team</button></div><p class="directory-help team-session-empty-mobile">Chưa có phiên team.</p></div>`);
    pins.bindFolders(list, redrawPins, toast);
    root.querySelector('#team-empty-create')?.addEventListener('click', create);
    root.querySelectorAll('details[data-team-run-group]').forEach(group => {
      if (!query) group.ontoggle = () => { if (group.isConnected) setRunGroupExpanded(group.dataset.teamRunGroup, group.open); };
    });
    root.querySelectorAll('[data-team-run]').forEach(button => { button.onclick = () => openRun(button.dataset.teamRun); });
    root.querySelectorAll('[data-team-row-actions]').forEach(button => { button.onclick = () => openSessionRowActions(button, button.dataset.teamRowActions); });
  }
  async function refresh(accounts, usage) {
    if (accounts) availableAccounts = accounts;
    if (usage) accountUsage = usage;
    teamFolders = await api('/teams');
    if (!teamFolders.some(team => team.id === selectedTeamId)) {
      selectedTeamId = teamFolders[0]?.id || '';
      usageRequest++; usageLoading = false; usageErrors.clear();
    }
    const requestedTeam = selectedTeamId;
    const selector = root.querySelector('#team-selector');
    selector.innerHTML = teamFolders.map(team => `<option value="${esc(team.id)}">${esc(team.name)}${team.profileLibrary ? ui(' · hồ sơ CLI') : team.legacy ? ui(' · thư viện cũ') : ''}${team.path ? ' — ' + esc(team.path) : ''}</option>`).join('') || ui('<option value="">Chưa có team</option>');
    selector.value = selectedTeamId;
    selector.title = teamFolders.find(team => team.id === selectedTeamId)?.name || ui('Chọn team');
    root.querySelector('#delete-team-folder').disabled = !selectedTeamId;
    root.querySelector('#rename-team-folder').disabled = !selectedTeamId;
    root.querySelector('#add-team-members').disabled = !selectedTeamId;
    const team = teamFolders.find(team => team.id === selectedTeamId);
    defaultFolderButton.disabled = !team;
    defaultFolderPath.textContent = team?.defaultCwd || ui('Chưa cấu hình folder làm việc mặc định');
    defaultFolderPath.title = team?.defaultCwd || '';
    root.querySelector('#team-selected-name').textContent = team ? team.name + (team.profileLibrary ? ui(' · hồ sơ CLI') : team.legacy ? ui(' · thư viện cũ') : '') : ui('Chưa có team');
    const path = root.querySelector('#team-folder-path');
    path.textContent = team?.path || ui('Tạo team mới từ các tài khoản trong Tài khoản agents.');
    path.title = team?.path || '';
    const readVersion = libraryMutationVersion;
    const [catalog, history] = await Promise.all([api(scoped('/agents', requestedTeam)), api('/team-runs')]);
    if (requestedTeam !== selectedTeamId) return;
    if (readVersion === libraryMutationVersion) library = catalog;
    renderUsage(); allRuns = history.filter(run => !deletedRuns.has(run.sessionId)); runs = allRuns.filter(run => (run.teamId || 'legacy') === selectedTeamId);
    onActivity?.(allRuns);
    if (activeRun && !runs.some(run => run.sessionId === activeRun)) { voice.stop(); activeRun = null; runVersion = ''; renderEmptyRun(); }
    const version = JSON.stringify(library);
    if (libraryVersion !== version) {
      const restoreScroll = captureSettingsScroll();
      libraryVersion = version;
      if (!skillsDirty) {
        selectedSkills = [...(library.skillsPaths || (library.skillsPath ? [library.skillsPath] : []))];
        root.querySelector('#agent-skills-path').value = selectedSkills[0] || '';
      }
      renderSharedSkills();
      for (const [provider, field] of Object.entries(sharedFields)) if (!sharedDirty.has(provider)) sharedPaths[provider] = library[field] || '';
      renderSharedProvider();
      renderLibrary();
      restoreScroll();
    }
    if (!activeRun && runs.length) activeRun = runs.find(run => run.status === 'running')?.sessionId || runs.find(run => run.status === 'idle')?.sessionId || runs[0].sessionId;
    renderRunList();
    updateLive();
    if (activeRun) { const id = activeRun, run = await api(`/team-runs/${encodeURIComponent(id)}`); if (activeRun === id) renderRun(run); }
    else {
      renderEmptyRun();
      currentRun = { preview: true, members: library.agents, messages: [], status: 'preview' }; renderFlow(currentRun);
    }
  }
  function create() { sessionDialog(); }
  async function editSession(run) {
    try {
      const configuration = await api(`/team-runs/${encodeURIComponent(run.sessionId)}/configuration`);
      sessionDialog({ ...configuration, configurationLocked: run.configurationLocked }, run.sessionId);
    } catch (error) { toast(error.message); }
  }
  function sessionDialog(configuration = null, sessionId = null) {
    let form, coordinationImporter;
    const teamDefaultCwd = typeof teamFolders !== 'undefined' && typeof selectedTeamId !== 'undefined' ? teamFolders.find(t => t.id === selectedTeamId)?.defaultCwd : null;
    const sessionCwd = configuration?.cwd || teamDefaultCwd || (typeof defaultCwd === 'function' ? defaultCwd() : '');
    const hasText = (fields, key) => typeof fields?.[key] === 'string' && Boolean(fields[key].trim());
    const detailsReady = fields => hasText(fields, 'name') && hasText(fields, 'cwd');
    const members = getSessionMembers(configuration, typeof library === 'undefined' ? {} : library);
    const configuredLeader = configuration?.configurationLocked ? configuration.leaderId || '' : library.leaderId || '';
    const memberIds = new Set(members.map(member => member.id));
    const initial = new Set((configuration ? configuration.agentIds || configuration.members?.map(member => member.id) || [] : [configuredLeader, ...members.map(member => member.id)].filter(Boolean)).filter(id => memberIds.has(id)));
    if (!configuration) for (const id of [...initial].slice(10)) initial.delete(id);
    if (configuredLeader && memberIds.has(configuredLeader)) initial.add(configuredLeader);
    const mustChooseLeader = Boolean(configuration?.requiresMemberConfiguration && !configuration.leaderId && !configuredLeader);
    const initialLeader = mustChooseLeader ? '' : configuredLeader || (initial.has(configuration?.leaderId) ? configuration.leaderId : members.find(member => initial.has(member.id))?.id || '');
    const memberCatalog = { api, modelsPath: id => configuration && members.find(member => member.id === id)?.savedSessionMember ? `/team-runs/${encodeURIComponent(sessionId)}/agents/${encodeURIComponent(id)}/models` : scoped(`/agents/${encodeURIComponent(id)}/models`) };
    const memberRoster = renderSessionMemberRoster({ members, initial, leaderId: initialLeader, fixedLeader: configuredLeader || (configuration ? initialLeader : ''), editing: Boolean(configuration), locked: configuration?.configurationLocked, esc, badge: typeof badge === 'undefined' ? () => '' : badge, providerNames: typeof providerNames === 'undefined' ? {} : providerNames });
    const selectedMemberIds = () => [...document.querySelectorAll('#dialog-form [name="sessionAgent"]:checked')].map(input => input.value);
    const uploadOptions = {
      canSubmit: (fields, dialogForm) => {
        if (coordinationImporter?.busy) return false;
        if (typeof fields.coordinationPrompt === 'string' && (!fields.coordinationPrompt.trim() || new TextEncoder().encode(fields.coordinationPrompt).byteLength > agentMarkdownMaxBytes)) return false;
        if (members.length) {
          const leaderId = fields.leaderId || initialLeader;
          const settings = readSessionMemberSettings(dialogForm, leaderId);
          if (!settings) return false;
          const ids = [...dialogForm.querySelectorAll('[name="sessionAgent"]:checked')].map(member => member.value);
          if (ids.length < 2 || ids.length > 10 || !ids.includes(leaderId)) return false;
        }
        if (configuration) return true;
        if (!detailsReady(fields) || !hasText(fields, 'coordinationPrompt')) return false;
        const checked = dialogForm ? [...dialogForm.querySelectorAll('[name="sessionAgent"]:checked')] : [];
        return checked.length >= 2 && checked.length <= 10 && checked.some(member => member.value === fields.leaderId);
      },
      ...(!configuration && {
        canSelectTab: (index, fields) => index === 0 || detailsReady(fields),
        tabLockedTitle: ui('Nhập tên phiên và chọn folder project trước.'),
      }),
    };
    function bindSessionFields() {
      form = document.querySelector('#dialog-form');
      coordinationImporter = bindAgentMarkdownImport(form, { api, endpoint: '/agent-library/import-markdown' + (typeof selectedTeamId !== 'undefined' && selectedTeamId ? '?teamId=' + encodeURIComponent(selectedTeamId) : ''), initialPath: sessionCwd || undefined, editorSelector: '[name="coordinationPrompt"]' });
    }
    const subagentsField = renderSubagentSettings(configuration || { leaderSubagentsEnabled: false, leaderSubagentSettings: members.find(m => m.id === initialLeader)?.leaderSubagentSettings }, esc);
    const catalog = typeof library === 'undefined' ? {} : library;
    const coordinationField = ui`<label>Rule điều phối chung<textarea name="coordinationPrompt" rows="6" maxlength="65536" required>\n${esc(configuration?.coordinationPrompt ?? catalog.coordinationRules?.[getLanguage()] ?? catalog.coordinationPrompt ?? '')}</textarea></label>${renderAgentMarkdownImport(icon, { teamRule: true })}<p class="directory-help">Tối đa 64 KiB UTF-8. Leader và Worker dùng rule này từ yêu cầu tiếp theo; không thay đổi quyền đã cấp.</p>`;
    let subagents;
    const savedCatalogPath = model => `/team-runs/${encodeURIComponent(sessionId)}/leader-subagent-models${model ? `?model=${encodeURIComponent(model)}` : ''}`;
    if (configuration?.configurationLocked) {
      openDialog(ui('Cấu hình phiên team'), ui`<p class="dialog-description">Phiên đang xử lý. Cấu hình phiên áp dụng từ yêu cầu tiếp theo; lịch sử được giữ lại.</p><section class="session-config-section"><h3>Thông tin phiên</h3><dl class="session-config-summary"><dt>Tên phiên</dt><dd>${esc(configuration.name || '')}</dd><dt>Folder project</dt><dd>${esc(configuration.cwd || '')}</dd></dl>${coordinationField}</section><section class="session-config-section"><h3>Thành viên</h3>${memberRoster}</section><section class="session-config-section"><h3>Subagents</h3>${subagentsField}</section>`, ui('Lưu cấu hình'), async fields => {
        const memberSettings = readSessionMemberSettings(form, initialLeader);
        if (!memberSettings) throw new Error(ui('Timeout phải là số nguyên từ 1 đến 86400 giây.'));
        const agentIds = members.length ? selectedMemberIds() : [];
        if (members.length && (agentIds.length < 2 || agentIds.length > 10 || !agentIds.includes(initialLeader))) throw new Error(ui('Chọn từ 2 đến 10 agents cho phiên.'));
        const result = await api(`/team-runs/${encodeURIComponent(sessionId)}/leader-subagents`, { method: 'PUT', body: JSON.stringify({ enabled: fields.leaderSubagentsEnabled === 'on', settings: subagents.value(), revision: configuration.leaderSubagentsRevision, ...(members.length ? { agentIds, memberSettings, memberRevision: configuration.revision } : {}), ...(fields.coordinationPrompt !== undefined && fields.coordinationPrompt !== configuration.coordinationPrompt ? { coordinationPrompt: fields.coordinationPrompt, memberRevision: configuration.revision } : {}) }) });
        await refreshWorkspace(); toast(ui(result.deferred ? 'Đã lưu. Phiên dùng runner cũ cần tạm dừng rồi tiếp tục để áp dụng subagents.' : 'Đã lưu cấu hình phiên. Áp dụng từ yêu cầu tiếp theo.'));
      }, uploadOptions);
      subagents = bindSubagentSettings(document.querySelector('#dialog-form .subagent-settings'), { api, esc, catalogPath: savedCatalogPath });
      bindSessionFields();
      bindSessionMemberRoster(form, { getLeader: () => initialLeader, syncLeader() {}, modelCatalog: memberCatalog });
      return;
    }

    if (members.length < 2) { selectTab('settings'); toast(ui('Team cần ít nhất 2 agent. Thêm agents vào team trước khi tạo phiên.')); return; }
    const leaderField = mustChooseLeader ? ui`<p class="directory-help">Leader cũ đã bị gỡ. Chọn Leader mới để tiếp tục phiên.</p><label>Leader<select id="team-session-leader" name="leaderId" required><option value="">Chọn Leader</option>${members.map(member => `<option value="${esc(member.id)}">${esc(member.name || member.id)}</option>`).join('')}</select></label>` : `<input type="hidden" id="team-session-leader" name="leaderId" value="${esc(initialLeader)}">`;
    openDialog(configuration ? ui('Cấu hình phiên team') : ui('Tạo phiên team'), ui`<p class="dialog-description">Chọn 2–10 agents và thư mục project. Team chờ tin nhắn đầu tiên để bắt đầu; tối đa 12 vòng phân công.</p><section class="session-config-section"><h3>Thông tin phiên</h3><label>Tên phiên<input name="name" maxlength="80" value="${esc(configuration?.name || '')}" required></label><label for="team-cwd">Folder project</label><div class="directory-input project-directory-input"><input id="team-cwd" name="cwd" value="${esc(sessionCwd)}" readonly><button type="button" id="browse-team-cwd" class="secondary" aria-label="Chọn folder project" title="Chọn folder project" aria-expanded="false" aria-controls="team-cwd-picker">${icon('folder', 16)}<span>Chọn folder project</span></button></div><section id="team-cwd-picker" class="folder-picker" aria-label="Chọn thư mục làm việc của team trên máy chủ" hidden></section>${coordinationField}${configuration ? ui('<p class="directory-help">Cấu hình áp dụng từ yêu cầu tiếp theo. Lịch sử được giữ lại; các agent mở kết nối mới theo cấu hình đã lưu.</p>') : ''}<p class="directory-help">Mỗi thành viên dùng CLI và hồ sơ riêng của mình trong cùng thư mục làm việc. Model và effort mặc định lấy từ cấu hình từng agent; thay đổi trong lúc tạo chỉ áp dụng cho phiên này.</p></section><section class="session-config-section"><h3>Thành viên</h3>${leaderField}${memberRoster}</section><section class="session-config-section"><h3>Subagents</h3>${subagentsField}</section>`, configuration ? ui('Lưu cấu hình') : ui('Tạo phiên team'), async fields => {
      const agentIds = selectedMemberIds();
      const memberSettings = readSessionMemberSettings(form, fields.leaderId);
      if (!memberSettings) throw new Error(ui('Timeout phải là số nguyên từ 1 đến 86400 giây.'));
      if (agentIds.length < 2 || agentIds.length > 10) throw new Error(ui('Chọn từ 2 đến 10 agents cho phiên.'));
      if (!agentIds.includes(fields.leaderId)) throw new Error(ui('Chọn trưởng nhóm trong các agents tham gia phiên.'));
      // Never overwrite the original mission or attachment history from settings.
      const { sessionAgent, taskPrompt: _legacyTask, prompt: _legacyPrompt, taskRevision: _legacyRevision, taskAttachmentSources: _legacySources, mediaAttachments: _legacyAttachments, ...values } = fields;
      if (configuration) {
        await api(`/team-runs/${encodeURIComponent(sessionId)}/configuration`, { method: 'PUT', body: JSON.stringify({ ...values, leaderSubagentsEnabled: fields.leaderSubagentsEnabled === 'on', leaderSubagentSettings: subagents.value(), agentIds, memberSettings, leaderSubagentsRevision: configuration.leaderSubagentsRevision, revision: configuration.revision }) });
        runVersion = ''; await refreshWorkspace(); toast(ui('Đã lưu cấu hình phiên. Áp dụng từ yêu cầu tiếp theo.')); return;
      }
      let result;
      result = await api('/team-runs', { method: 'POST', body: JSON.stringify({ ...values, promptLanguage: getLanguage(), leaderSubagentsEnabled: fields.leaderSubagentsEnabled === 'on', leaderSubagentSettings: subagents.value(), teamId: selectedTeamId, agentIds, memberSettings }) });
      voice.stop(); activeRun = result.session.id; runVersion = ''; selectTab('sessions'); await refreshWorkspace(); toast(ui('Đã tạo phiên team. Gửi tin nhắn để bắt đầu.'));
    }, uploadOptions);
    bindSessionFields();
    const leader = document.querySelector('#team-session-leader');
    subagents = bindSubagentSettings(document.querySelector('#dialog-form .subagent-settings'), { api, esc, catalogPath: model => {
      if (configuration && leader.value === configuration.leaderId) return savedCatalogPath(model);
      if (!leader.value) return null;
      const query = new URLSearchParams({ teamId: selectedTeamId });
      if (model) query.set('model', model);
      return `/agents/${encodeURIComponent(leader.value)}/subagent-models?${query}`;
    } });
    function syncLeader() {
      if (mustChooseLeader) {
        if (leader.value && !selectedMemberIds().includes(leader.value)) leader.value = '';
        return;
      }
      if (configuredLeader || configuration) { leader.value = configuredLeader || initialLeader; return; }
      const ids = new Set([...document.querySelectorAll('#dialog-form [name="sessionAgent"]:checked')].map(row => row.value));
      if (!ids.has(leader.value)) leader.value = members.find(member => ids.has(member.id))?.id || '';
    }
    syncLeader();
    const rosterControls = bindSessionMemberRoster(form, { getLeader: () => leader.value, syncLeader, onLeaderChange: () => subagents.refreshLeader(configuration ? undefined : members.find(m => m.id === leader.value)?.leaderSubagentSettings), modelCatalog: memberCatalog });
    if (mustChooseLeader) leader.addEventListener('change', () => {
      const target = [...form.querySelectorAll('[name="sessionAgent"]')].find(input => input.value === leader.value);
      if (target && !target.checked) {
        if (selectedMemberIds().length >= 10) { leader.value = ''; toast(ui('Chọn từ 2 đến 10 agents cho phiên.')); }
        else target.checked = true;
      }
      rosterControls?.update();
      subagents.refreshLeader(members.find(member => member.id === leader.value)?.leaderSubagentSettings);
      form.dispatchEvent(new Event('input', { bubbles: true }));
    });
    if(!configuration){
      const probeTeamId=selectedTeamId;
      bindSessionMemberProbes(form,{getProbe:id=>teamProbeResults.get(probeTeamId+':'+id),request:async id=>{
        const key=probeTeamId+':'+id;
        if(teamProbeBusy.has(key))throw new Error(ui('Agent đang được xử lý. Thử lại sau.'));
        teamProbeBusy.add(key);
        try{const result=await api('/agents/'+encodeURIComponent(id)+'/probe?teamId='+encodeURIComponent(probeTeamId),{method:'POST'});teamProbeResults.set(key,result.probe);return result;}
        finally{teamProbeBusy.delete(key);}
      }});
    }
    bindFolderPicker({ api, esc, icon, input: document.querySelector('#team-cwd'),
      button: document.querySelector('#browse-team-cwd'), picker: document.querySelector('#team-cwd-picker'),
    });
  }
  return { get busy() { return voice.active || images.busy || promptQueue.busy || sending.size > 0 || sharedBusy; }, captureState() { return { activeRun, collapsedRunGroups: [...collapsedRunGroups], tab: currentTab, agentSearch: agentSearchField.value, agentFilter: agentFilterType.value, drafts: [...drafts], replyDrafts: [...replyDrafts], mediaReplies: mediaReplies.capture(), reading: [...reading], progressReplies: [...progressReplies], skillsDirty, selectedSkills, sharedProvider, sharedPaths, sharedDirty: [...sharedDirty], images: images.captureState(), queue: promptQueue.captureState(), editBackups: [...editBackups] }; }, refresh, create, openRun, async restoreMedia(state) { if (await openRun(state.id)) sessionTools.restoreMedia(state); }, deleteRun, openSessionRowActions, openArchived, listRunGroups, renderRunList, setRunGroupExpanded, setVisible(value) { if (value && !visible) selectTab(currentTab); visible = value; if (!value) { closeBrowserPanel(); closeArchiveWorkspace(); voice.stop(); closeSessionMenu(); closeInfo(); sessionTools.close(); } updateLive(); if (value) requestAnimationFrame(() => { const conversation = root.querySelector('.team-conversation'), position = reading.get(activeRun); if (conversation) conversation.scrollTop = !position || position.bottom ? conversation.scrollHeight : position.scroll || 0; }); }, dispose(options) { closeBrowserPanel(); closeArchiveWorkspace(); disposeSessionResize(); promptLog.dispose(); memberUsage.dispose(); promptQueue.dispose(); voice.dispose(); sessionTools.dispose(); closeSessionMenu(); document.removeEventListener('pointerdown', dismissSessionMenu); document.removeEventListener('keydown', escapeSessionMenu); mobileTabs.removeEventListener('change', updateTabOrientation); desktopTabs.removeEventListener('change', updateTabOrientation); disposed = true; questionImageCache.clear(); usageRequest++; images.dispose(options); visible = false; stopLive?.(); stopLive = null; watchedRun = null; stopEdges?.(); } };
}
