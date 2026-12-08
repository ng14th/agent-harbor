import { createImageInput, hydrateImages, refreshImageGallery, clearImageScope } from './images.js';
import { bindFolderPicker } from './folders.js';
import { renderTeamFlow, mountFlowEdges } from './team-flow.js';
import { watchTeamRun } from './team-live.js';
import { conversationTurns, renderMarkdown } from './chat-content.js';
import { renderTeamUsage } from './team-usage.js';
import { matchesAgentName } from './agent-search.js';

export function createTeamsView({ serverId = 'local', api, esc, icon, badge, openDialog, toast, openSession, defaultCwd, refreshWorkspace }) {
  const root = document.querySelector('#teams-view');
  const selected = new Set();
  const accessLabels = { default: 'Mặc định', 'full-access': 'Full access', 'ask-leader': 'Ask leader' };
  const accessOptions = mode => Object.entries(accessLabels).map(([value, label]) => `<option value="${value}" ${value === (mode || 'default') ? 'selected' : ''}>${label}</option>`).join('');
  let library = { agents: [], errors: [] }, runs = [], activeRun = null, libraryVersion = '', runVersion = '';
  let skillsDirty = false, selectedSkills = [], teamFolders = [], availableAccounts = [];
  const sharedFields = { codex: 'sharedCodexPath', claude: 'sharedClaudePath', gemini: 'sharedGeminiPath' };
  const providerNames = { codex: 'Codex', claude: 'Claude', gemini: 'Gemini' };
  let sharedProvider = 'codex', sharedBusy = false;
  const sharedPaths = {}, sharedDirty = new Set();
  let accountUsage = [], usageErrors = new Map(), usageLoading = false, usageRequest = 0, disposed = false;
  const teamStorageKey = serverId === 'local' ? 'selected-team' : 'selected-team:' + serverId;
  let selectedTeamId = localStorage.getItem(teamStorageKey) || '';
  let visible = !root.hidden, stopLive = null, watchedRun = null, stopEdges = null, currentRun = null;
  let flowSelection = { node: 'system:runner', message: null }, liveStatus = 'connecting';
  const images = createImageInput(api, () => activeRun);
  const drafts = new Map(), reading = new Map(), sending = new Set(), pauseBusy = new Set();
  const scoped = (path, id = selectedTeamId) => path + (id ? `?teamId=${encodeURIComponent(id)}` : '');
  const states = { running: 'Đang chạy', pausing: 'Đang tạm dừng…', paused: 'Đã tạm dừng', idle: 'Chờ yêu cầu tiếp', completed: 'Hoàn tất', failed: 'Lỗi', stopped: 'Đã dừng' };
  root.innerHTML = `<section class="team-library"><div class="team-selector"><label for="team-selector">Chọn team đang có hoặc tạo team mới</label><div class="directory-input"><div class="team-select-control"><select id="team-selector" aria-label="Chọn team đang có"></select><div class="team-select-value" aria-hidden="true"><span id="team-selected-name">Chưa có team</span><span id="team-folder-path"></span></div></div><button type="button" id="new-team-folder" class="secondary">Tạo team mới</button><button type="button" id="add-team-members" class="primary" disabled>Thêm agents</button><button type="button" id="open-team-folder" class="secondary">Mở folder agents</button><button type="button" id="rename-team-folder" class="secondary" disabled>Đổi tên team</button><button type="button" id="delete-team-folder" class="secondary team-delete-button" disabled>Xóa team</button></div><p class="directory-help">Mở folder Codex, Claude, Gemini hoặc folder chứa các hồ sơ này. Không cần cấu trúc hay file của ứng dụng; vai trò và cấu hình được bổ sung khi bạn lưu chỉnh sửa hoặc tạo team.</p></div><form id="agent-skills-form" class="team-skills-form"><label>Nhiều thư mục skills cho các agent bên dưới</label><div id="agent-skills-list" class="shared-skills-list"></div><div class="directory-input"><input id="agent-skills-path" type="hidden"><button type="button" id="browse-agent-skills" class="secondary" aria-expanded="false" aria-controls="agent-skills-picker">${icon('folder', 16)}Thêm thư mục skills</button></div><section id="agent-skills-picker" class="folder-picker" aria-label="Chọn thư mục skills trên máy chủ" hidden></section><button type="submit" class="secondary">Áp dụng skills cho tất cả agents</button><p class="directory-help">Lưu skills vào các agent trong team hiện tại.</p><p id="agent-skills-error" class="error" role="alert"></p></form><form id="shared-provider-form" class="team-skills-form"><label for="shared-provider">Loại agent dùng thư mục chung<select id="shared-provider"><option value="codex">Codex</option><option value="claude">Claude</option><option value="gemini">Gemini</option></select></label><label id="shared-provider-label" for="shared-provider-path">Thư mục Codex dùng chung</label><div class="directory-input"><input id="shared-provider-path" readonly><button type="button" id="browse-shared-provider" class="secondary" aria-expanded="false" aria-controls="shared-provider-picker">${icon('folder', 16)}Chọn thư mục Codex</button><button type="button" id="clear-shared-provider" class="secondary">Bỏ chọn</button></div><section id="shared-provider-picker" class="folder-picker" aria-label="Chọn thư mục dùng chung trên máy chủ" hidden></section><p id="shared-provider-help" class="directory-help"></p><button type="submit" class="secondary">Áp dụng cho agents Codex</button><p class="directory-help">Chỉ lưu cho agent cùng loại trong team hiện tại. Mở phiên mới để dùng cấu hình vừa lưu.</p><p id="shared-provider-error" class="error" role="alert"></p></form><div class="team-library-heading"><h2>Folder agents</h2><span id="agent-selected-count">Chưa chọn agent</span></div><div id="agent-folders" class="account-grid"></div><div id="agent-folder-errors"></div></section><div class="team-history"><section><h2>Phiên team</h2><div id="team-run-list"></div></section><section id="team-run-detail" class="team-run-detail"><p class="subtle">Chọn một phiên để xem phân công, phản hồi và kết quả.</p></section></div>`;
  root.querySelector('.team-history').outerHTML = `<div class="team-history team-chat-workspace" id="team-panel-sessions" role="tabpanel" aria-labelledby="team-tab-sessions"><aside class="team-sessions" aria-label="Phiên làm việc của team"><div class="chat-sidebar-heading"><h2>Phiên làm việc</h2><button type="button" class="icon-button" id="chat-new-session" aria-label="Tạo phiên team" title="Tạo phiên team">${icon('plus', 18)}</button></div><div id="team-run-list"></div></aside><section id="team-run-detail" class="team-run-detail"><div class="chat-welcome"><span class="eyebrow">AGENT TEAMS</span><h2>Bắt đầu một cuộc hội thoại</h2><p>Chọn phiên ở bên trái hoặc tạo phiên team mới.</p></div></section></div>`;
  root.prepend(root.querySelector('.team-selector'));
  const layout = document.createElement('div'); layout.className = 'team-layout';
  layout.innerHTML = `<aside class="team-tab-sidebar"><button type="button" class="secondary team-tabs-toggle" aria-expanded="true" aria-controls="team-tab-list" aria-label="Thu gọn cột tab" title="Thu gọn cột tab">«</button><nav id="team-tab-list" class="team-tabs" role="tablist" aria-label="Agent team" aria-orientation="vertical"><button type="button" id="team-tab-settings" role="tab" data-team-tab="settings" aria-controls="team-panel-settings" aria-label="Cấu hình team & agent" title="Cấu hình team & agent">${icon('folder', 18)}<span>Cấu hình team & agent</span></button><button type="button" id="team-tab-flow" role="tab" data-team-tab="flow" aria-controls="team-panel-flow" aria-label="Luồng Agent · điều phối realtime" title="Luồng Agent · điều phối realtime">${icon('grid', 18)}<span>Luồng Agent · điều phối realtime</span></button><button type="button" id="team-tab-sessions" role="tab" data-team-tab="sessions" aria-controls="team-panel-sessions" aria-label="Phiên làm việc" title="Phiên làm việc">${icon('terminal', 18)}<span>Phiên làm việc</span></button><button type="button" id="team-tab-usage" role="tab" data-team-tab="usage" aria-controls="team-panel-usage" aria-label="Usage" title="Usage">${icon('chart', 18)}<span>Usage</span></button></nav></aside><div class="team-panels"></div>`;
  const toggleTabs = layout.querySelector('.team-tabs-toggle');
  toggleTabs.onclick = () => {
    const collapsed = layout.classList.toggle('tabs-collapsed');
    toggleTabs.setAttribute('aria-expanded', String(!collapsed));
    const label = collapsed ? 'Mở rộng cột tab' : 'Thu gọn cột tab';
    toggleTabs.setAttribute('aria-label', label); toggleTabs.title = label;
    toggleTabs.textContent = collapsed ? '»' : '«';
    if (!flow.hidden && currentRun) renderFlow(currentRun);
  };
  root.append(layout);
  const panels = layout.querySelector('.team-panels');
  const settings = document.createElement('section'); settings.id = 'team-panel-settings';
  settings.setAttribute('role', 'tabpanel'); settings.setAttribute('aria-labelledby', 'team-tab-settings');
  settings.append(root.querySelector('.team-library'));
  const teamActions = document.createElement('div'); teamActions.className = 'team-settings-actions';
  root.querySelectorAll('.team-selector .directory-input>button:not(#new-team-folder)').forEach(button => teamActions.append(button));
  settings.querySelector('.team-library').prepend(teamActions);
  const configuration = document.createElement('div'); configuration.className = 'team-configuration-grid';
  const skillsForm = settings.querySelector('#agent-skills-form');
  skillsForm.before(configuration);
  configuration.append(skillsForm, settings.querySelector('#shared-provider-form'));
  const flow = document.createElement('section'); flow.id = 'team-panel-flow';
  flow.setAttribute('role', 'tabpanel'); flow.setAttribute('aria-labelledby', 'team-tab-flow');
  flow.innerHTML = '<section id="team-flow-overview" class="team-flow-overview"></section>';
  const usagePanel = document.createElement('section'); usagePanel.id = 'team-panel-usage';
  usagePanel.setAttribute('role', 'tabpanel'); usagePanel.setAttribute('aria-labelledby', 'team-tab-usage');
  usagePanel.innerHTML = `<div class="section-toolbar"><h2>Usage của team</h2><button type="button" class="secondary" id="team-refresh-usage">${icon('refresh', 16)}Làm mới usage</button></div><p class="usage-footnote team-usage-note">Quota và token theo hồ sơ tài khoản của từng agent, có thể gồm hoạt động ngoài team. Các bản sao có thể dùng chung quota; không cộng dồn phần trăm.</p><div id="team-usage-list" class="usage-grid"></div>`;
  panels.append(flow, settings, root.querySelector('.team-history'), usagePanel);
  usagePanel.querySelector('#team-refresh-usage').onclick = refreshTeamUsage;
  function renderUsage() {
    const button = usagePanel.querySelector('#team-refresh-usage');
    button.disabled = usageLoading || !library.agents.some(agent => agent.accountId);
    button.innerHTML = `${icon('refresh', 16)}${usageLoading ? 'Đang đọc usage…' : 'Làm mới usage'}`;
    usagePanel.querySelector('#team-usage-list').setAttribute('aria-busy', String(usageLoading));
    usagePanel.querySelector('#team-usage-list').innerHTML = renderTeamUsage(library.agents, accountUsage, usageErrors, esc, badge);
  }
  async function refreshTeamUsage() {
    if (usageLoading || disposed) return;
    const teamId = selectedTeamId, request = ++usageRequest;
    const ids = [...new Set(library.agents.map(agent => agent.accountId).filter(Boolean))];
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
    const conversation = root.querySelector('.team-conversation');
    if (conversation?.clientHeight && currentRun?.sessionId) reading.set(currentRun.sessionId, { ...reading.get(currentRun.sessionId), scroll: conversation.scrollTop, bottom: conversation.scrollHeight - conversation.clientHeight - conversation.scrollTop < 80 });
    layout.querySelectorAll('[role="tabpanel"]').forEach(panel => { panel.hidden = panel.id !== 'team-panel-' + name; });
    layout.querySelectorAll('[data-team-tab]').forEach(button => {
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
  tabs.forEach((button, index) => {
    button.onclick = () => selectTab(button.dataset.teamTab);
    button.onkeydown = event => {
      const offset = { ArrowDown: 1, ArrowUp: -1, Home: -index, End: tabs.length - 1 - index }[event.key];
      if (offset === undefined) return;
      event.preventDefault();
      const next = tabs[(index + offset + tabs.length) % tabs.length]; next.click(); next.focus();
    };
  });
  selectTab('settings');
  root.querySelector('#chat-new-session').onclick = create;
  root.querySelector('#team-selector').onchange = async event => {
    selectedTeamId = event.target.value; localStorage.setItem(teamStorageKey, selectedTeamId);
    selected.clear(); skillsDirty = false; sharedDirty.clear(); libraryVersion = '';
    activeRun = null; currentRun = null; updateLive();
    usageRequest++; usageLoading = false; usageErrors.clear(); library = { agents: [], errors: [] }; renderUsage(); renderSharedProvider();
    try { await refresh(); if (!usagePanel.hidden) await refreshTeamUsage(); } catch (error) { toast(error.message); }
  };
  root.querySelector('#new-team-folder').onclick = createTeamFolder;
  root.querySelector('#add-team-members').onclick = addTeamMembers;
  root.querySelector('#open-team-folder').onclick = openTeamFolder;
  root.querySelector('#rename-team-folder').onclick = renameTeamFolder;
  root.querySelector('#delete-team-folder').onclick = deleteTeamFolder;
  bindFolderPicker({ api, esc, icon, input: root.querySelector('#agent-skills-path'),
    button: root.querySelector('#browse-agent-skills'), picker: root.querySelector('#agent-skills-picker'), onSelect: path => { skillsDirty = true; if (!selectedSkills.includes(path)) selectedSkills.push(path); renderSharedSkills(); },
  });
  function renderSharedProvider() {
    const name = providerNames[sharedProvider], field = sharedFields[sharedProvider];
    root.querySelector('#shared-provider').disabled = sharedBusy;
    root.querySelector('#shared-provider-label').textContent = `Thư mục ${name} dùng chung`;
    const input = root.querySelector('#shared-provider-path');
    input.value = sharedPaths[sharedProvider] || '';
    input.placeholder = library['default' + field[0].toUpperCase() + field.slice(1)] || '';
    const browse = root.querySelector('#browse-shared-provider');
    browse.innerHTML = `${icon('folder', 16)}Chọn thư mục ${name}`; browse.disabled = sharedBusy || browse.getAttribute('aria-busy') === 'true';
    root.querySelector('#clear-shared-provider').disabled = sharedBusy;
    root.querySelector('#shared-provider-help').textContent = ({ codex: 'Dùng chung plugins, rules, skills và hướng dẫn AGENTS.md / RTK.md.', claude: 'Chọn thư mục .claude để dùng chung skills, commands, agents, rules và hướng dẫn CLAUDE.md / RTK.md.', gemini: 'Chọn thư mục .gemini để dùng chung skills, commands và hướng dẫn GEMINI.md / RTK.md.' })[sharedProvider] + ' Xác thực, cấu hình riêng và lịch sử của từng agent được giữ riêng.';
    const button = root.querySelector('#shared-provider-form [type="submit"]');
    const count = library.agents.filter(agent => agent.provider === sharedProvider).length;
    button.textContent = sharedBusy ? 'Đang áp dụng…' : `Áp dụng cho agents ${name} (${count})`;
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
    if (pickerProvider !== sharedProvider || pickerTeam !== selectedTeamId) throw new Error('Đã đổi team hoặc loại agent. Chọn lại thư mục.');
    sharedPaths[sharedProvider] = path; sharedDirty.add(sharedProvider);
  } });
  const sharedBrowse = root.querySelector('#browse-shared-provider'), chooseSharedFolder = sharedBrowse.onclick;
  sharedBrowse.onclick = () => {
    if (sharedBrowse.getAttribute('aria-busy') === 'true') return;
    pickerProvider = sharedProvider; pickerTeam = selectedTeamId; return chooseSharedFolder();
  };
  root.querySelector('#clear-shared-provider').onclick = () => { sharedPaths[sharedProvider] = ''; sharedDirty.add(sharedProvider); renderSharedProvider(); };
  root.querySelector('#shared-provider-form').onsubmit = async event => {
    event.preventDefault();
    const provider = sharedProvider, teamId = selectedTeamId, path = sharedPaths[provider] || '';
    sharedBusy = true; renderSharedProvider();
    root.querySelector('#shared-provider-error').textContent = '';
    try {
      const result = await api(scoped('/agent-library/skills', teamId), { method: 'PUT', body: JSON.stringify({ provider, [sharedFields[provider]]: path }) });
      if (selectedTeamId === teamId) sharedDirty.delete(provider);
      libraryVersion = ''; await refresh();
      toast(`Đã áp dụng thư mục dùng chung cho ${result.updated} agent ${providerNames[provider]}. Mở phiên mới để sử dụng.`);
    } catch (error) { root.querySelector('#shared-provider-error').textContent = error.message; }
    finally { sharedBusy = false; renderSharedProvider(); }
  };
  renderSharedProvider();
  function renderSharedSkills() {
    root.querySelector('#agent-skills-list').innerHTML = selectedSkills.length ? selectedSkills.map((path, index) => `<div class="shared-skill-row"><code>${esc(path)}</code><button type="button" class="secondary" data-remove-skill="${index}" aria-label="Bỏ thư mục ${esc(path)}">Bỏ</button></div>`).join('') : '<p class="directory-help">Chưa chọn thư mục skills.</p>';
    root.querySelectorAll('[data-remove-skill]').forEach(button => { button.onclick = () => { selectedSkills.splice(Number(button.dataset.removeSkill), 1); skillsDirty = true; renderSharedSkills(); }; });
  }
  root.querySelector('#agent-skills-form').onsubmit = async event => {
    event.preventDefault();
    const button = event.currentTarget.querySelector('[type="submit"]'); button.disabled = true;
    try {
      const result = await api(scoped('/agent-library/skills'), { method: 'PUT', body: JSON.stringify({ paths: selectedSkills }) });
      skillsDirty = false; await refresh();
      root.querySelector('#agent-skills-error').textContent = '';
      toast(`Đã cập nhật skills cho ${result.updated} agent.`);
    } catch (error) { root.querySelector('#agent-skills-error').textContent = error.message; }
    finally { button.disabled = library.agents.length === 0; }
  };
  function createTeamFolder() {
    const sources = availableAccounts.filter(account => ['codex', 'claude', 'gemini'].includes(account.provider));
    if (sources.length < 2) { toast('Thêm ít nhất hai tài khoản agent trong Tài khoản agents trước.'); return; }
    openDialog('Tạo folder team', `<p class="dialog-description">Chọn tài khoản Codex, Claude hoặc Gemini và folder trống cho team. Xác thực được sao chép sang hồ sơ riêng của team; model, effort, vai trò và skill hiện có được kế thừa.</p><label>Tên team<input id="new-team-name" name="name" maxlength="80" required></label><label for="new-team-path">Folder team trên máy chủ</label><div class="directory-input"><input id="new-team-path" name="path" readonly placeholder="Chọn hoặc tạo folder mới"><button type="button" id="browse-new-team" class="secondary" aria-expanded="false" aria-controls="new-team-picker">${icon('folder', 16)}Chọn folder</button></div><section id="new-team-picker" class="folder-picker" aria-label="Chọn nơi lưu team" hidden></section><p class="directory-help">Dùng Tạo folder mới trong bộ duyệt để tự đặt tên folder.</p><div class="team-source-accounts">${sources.map(account => `<label class="agent-pick"><input type="checkbox" name="sourceAccount" value="${esc(account.id)}"><span><strong>${esc(account.name)}</strong><small>${esc(account.provider)} · ${esc(account.path)}</small></span></label>`).join('')}</div><p class="directory-help">Chọn 2–6 tài khoản. Team có thể phối hợp Codex, Claude và Gemini. Hồ sơ dùng Keychain có thể cần đăng nhập riêng sau khi sao chép.</p>`, 'Tạo team', async fields => {
      const accountIds = [...document.querySelectorAll('#dialog-form [name="sourceAccount"]:checked')].map(input => input.value);
      const team = await api('/teams', { method: 'POST', body: JSON.stringify({ name: fields.name, path: fields.path, accountIds }) });
      selectedTeamId = team.id; localStorage.setItem(teamStorageKey, team.id); selected.clear(); skillsDirty = false; sharedDirty.clear(); libraryVersion = '';
      await refreshWorkspace(); toast('Đã tạo folder team với hồ sơ xác thực riêng.');
    });
    bindFolderPicker({ api, esc, icon, input: document.querySelector('#new-team-path'), button: document.querySelector('#browse-new-team'), picker: document.querySelector('#new-team-picker'), allowCreate: true, onSelect: path => {
      const name = document.querySelector('#new-team-name'); if (!name.value.trim()) name.value = path.split('/').at(-1);
    } });
  }
  function addTeamMembers() {
    const team = teamFolders.find(row => row.id === selectedTeamId);
    if (!team) return;
    const linked = team.profileLibrary || team.legacy;
    const existing = new Set([...(team.members || []).flatMap(member => [member.accountId, member.sourceAccountId]), ...library.agents.map(agent => agent.accountId), ...(team.additionalAccountIds || [])]);
    const remaining = linked ? 6 : 6 - (team.members || []).length;
    if (remaining <= 0) { toast('Team đã có đủ 6 agent.'); return; }
    const sources = availableAccounts.filter(account => !existing.has(account.id) && ['codex', 'claude', 'gemini'].includes(account.provider));
    if (!sources.length) { toast('Không còn tài khoản phù hợp để thêm. Thêm tài khoản mới trong Tài khoản agents trước.'); return; }
    openDialog(`Thêm agents · ${esc(team.name)}`, `<p class="dialog-description">${linked ? 'Thêm hồ sơ có sẵn vào danh sách folder; đăng nhập và vị trí hồ sơ được giữ nguyên.' : 'Agent mới dùng bản sao xác thực riêng trong folder team. Tài khoản gốc và các thành viên hiện có được giữ nguyên.'} Phiên đang chạy giữ danh sách thành viên cũ. Hồ sơ dùng Keychain có thể cần đăng nhập riêng sau khi thêm.</p><div class="search agent-account-search">${icon('search', 17)}<input id="team-source-search" type="search" aria-label="Tìm tên agent để thêm vào team" placeholder="Tìm tên agent…"></div><div class="team-source-accounts">${sources.map(account => `<label class="agent-pick"><input type="checkbox" name="additionalAccount" value="${esc(account.id)}" ${account.busy ? 'disabled' : ''}><span><strong>${esc(account.name)}</strong><small>${esc(account.provider)} · ${esc(account.path)}${account.busy ? ' · Đang có phiên hoạt động' : ''}</small></span></label>`).join('')}</div><p id="team-source-empty" class="directory-help" role="status" hidden>Không tìm thấy agent phù hợp.</p><p class="directory-help">Chọn từ 1 đến ${remaining} agent để bổ sung.</p>`, 'Thêm agents', async () => {
      const accountIds = [...document.querySelectorAll('#dialog-form [name="additionalAccount"]:checked')].map(input => input.value);
      if (!accountIds.length || accountIds.length > remaining) throw new Error(`Chọn từ 1 đến ${remaining} agent.`);
      await api(`/teams/${encodeURIComponent(team.id)}/members`, { method: 'POST', body: JSON.stringify({ accountIds }) });
      libraryVersion = '';
      await refreshWorkspace(); toast('Đã thêm agents vào team. Các phiên đang chạy giữ cấu hình cũ.');
    });
    const search = document.querySelector('#team-source-search');
    search.oninput = () => {
      const picks = [...document.querySelectorAll('#dialog-form .team-source-accounts .agent-pick')];
      for (const pick of picks) pick.hidden = !matchesAgentName(pick.querySelector('strong').textContent, search.value);
      document.querySelector('#team-source-empty').hidden = picks.some(pick => !pick.hidden);
    };
    search.onkeydown = event => { if (event.key === 'Enter') event.preventDefault(); };
  }
  function openTeamFolder() {
    openDialog('Mở folder agents', `<p class="dialog-description">Chọn folder hồ sơ Codex, Claude, Gemini hoặc folder chứa nhiều hồ sơ. Không cần team.json, agent.md hay config.json có sẵn.</p><label for="import-team-path">Folder trên máy chủ</label><div class="directory-input"><input id="import-team-path" name="path" readonly><button type="button" id="browse-import-team" class="secondary" aria-expanded="false" aria-controls="import-team-picker">${icon('folder', 16)}Chọn folder</button></div><section id="import-team-picker" class="folder-picker" aria-label="Mở folder agents trên máy chủ" hidden></section>`, 'Mở folder', async fields => {
      const team = await api('/teams/import', { method: 'POST', body: JSON.stringify(fields) });
      selectedTeamId = team.id; localStorage.setItem(teamStorageKey, team.id); selected.clear(); skillsDirty = false; sharedDirty.clear(); libraryVersion = '';
      await refreshWorkspace();
    });
    bindFolderPicker({ api, esc, icon, input: document.querySelector('#import-team-path'), button: document.querySelector('#browse-import-team'), picker: document.querySelector('#import-team-picker') });
  }
  function renameTeamFolder() {
    const team = teamFolders.find(row => row.id === selectedTeamId);
    if (!team) return;
    openDialog('Đổi tên team', `<label>Tên team<input name="name" maxlength="80" value="${esc(team.name)}" required></label>`, 'Lưu tên', async fields => {
      await api(`/teams/${encodeURIComponent(team.id)}`, { method: 'PUT', body: JSON.stringify({ name: fields.name }) });
      await refreshWorkspace(); toast('Đã đổi tên team.');
    });
  }
  function deleteTeamFolder() {
    const team = teamFolders.find(row => row.id === selectedTeamId);
    if (!team) return;
    openDialog(`Xóa team · ${esc(team.name)}`, `<p class="dialog-description">Gỡ team này khỏi danh sách quản lý. Tài khoản agent gốc, các hồ sơ riêng của team, folder trên máy chủ và lịch sử đều được giữ. Phiên đang chạy tiếp tục hoạt động; có thể mở lại folder để khôi phục team.</p><p class="directory-help">${esc(team.path)}</p>`, 'Xóa team', async () => {
      await api(`/teams/${encodeURIComponent(team.id)}`, { method: 'DELETE' });
      selectedTeamId = ''; localStorage.removeItem('selected-team');
      selected.clear(); skillsDirty = false; sharedDirty.clear(); libraryVersion = ''; activeRun = null; runVersion = '';
      root.querySelector('#team-run-detail').innerHTML = '<p class="subtle">Chọn một phiên để xem hội thoại và gửi tiếp yêu cầu.</p>';
      await refreshWorkspace(); toast('Đã xóa team khỏi danh sách. Các tài khoản và folder vẫn được giữ.');
    });
  }
  function renderLibrary() {
    root.querySelector('#agent-skills-form [type="submit"]').disabled = library.agents.length === 0;
    root.querySelector('#agent-folders').innerHTML = library.agents.length ? library.agents.map(agent => `<article class="account-card agent-folder ${selected.has(agent.id) ? 'picked' : ''}"><label class="agent-pick"><input type="checkbox" data-agent-pick="${esc(agent.id)}" ${selected.has(agent.id) ? 'checked' : ''}>${badge(agent.provider)}<strong>${esc(agent.name)}</strong></label><div class="agent-folder-info"><dl><dt>Loại agent</dt><dd>${esc(({ codex: 'Codex', claude: 'Claude', gemini: 'Gemini' })[agent.provider] || 'Codex')}${agent.connectionMode === 'api' ? ' · API trực tiếp' : ' · CLI'}</dd><dt>Model</dt><dd>${esc(agent.model)}</dd><dt>Effort</dt><dd>${esc(agent.effort || 'Mặc định')}</dd><dt>Tài khoản</dt><dd>${esc(agent.accountName)}</dd><dt>Skill chung</dt><dd>${(agent.skillsPaths || (agent.skillsPath ? [agent.skillsPath] : [])).map(path => esc(path)).join('<br>') || 'Chưa cấu hình'}</dd><dt>${providerNames[agent.provider]} dùng chung</dt><dd>${esc(agent[sharedFields[agent.provider]] || 'Chưa chọn')}</dd></dl><details><summary>Vai trò · agent.md</summary><pre>${esc(agent.instructions)}</pre></details><p class="directory-help">${esc(agent.path)}</p>${agent.metadataPending ? '<p class="directory-help">Chưa có cấu hình của web; sẽ tạo khi bạn lưu chỉnh sửa.</p>' : ''}</div><div class="agent-folder-controls"><label class="agent-access-select"><span>Quyền</span><select data-agent-access="${esc(agent.id)}" aria-label="Quyền thực thi của ${esc(agent.name)}" title="Full access: toàn quyền công cụ CLI. Ask leader: trưởng nhóm duyệt thao tác cần cấp quyền. Áp dụng từ phiên mới.">${accessOptions(agent.accessMode)}</select></label><button type="button" class="secondary agent-edit-button" data-edit-agent="${esc(agent.id)}">Chỉnh sửa agent</button><button type="button" class="secondary danger-text" data-remove-team-agent="${esc(agent.id)}">Gỡ khỏi team</button></div></article>`).join('') : `<p class="team-empty">${library.path ? 'Team chưa có thành viên hợp lệ. Kiểm tra các file cấu hình hoặc tạo team từ tài khoản.' : 'Bấm Tạo team mới để bắt đầu.'}</p>`;
    root.querySelector('#agent-selected-count').textContent = selected.size ? `Đã chọn ${selected.size} agent · chọn 2–6 để mở phiên` : 'Chọn 2–6 thành viên để mở phiên';
    root.querySelectorAll('[data-agent-pick]').forEach(input => {
      input.onchange = () => {
        if (input.checked && selected.size >= 6) { input.checked = false; toast('Mỗi team tối đa 6 agent.'); return; }
        if (input.checked) selected.add(input.dataset.agentPick); else selected.delete(input.dataset.agentPick);
        renderLibrary();
      };
    });
    root.querySelectorAll('[data-agent-access]').forEach(select => {
      select.onchange = async () => {
        const agent = library.agents.find(row => row.id === select.dataset.agentAccess), teamId = selectedTeamId;
        select.disabled = true;
        try {
          await api(scoped(`/agents/${encodeURIComponent(agent.id)}`, teamId), { method: 'PUT', body: JSON.stringify({ revision: agent.revision, model: agent.model, effort: agent.effort, instructions: agent.instructions, accessMode: select.value }) });
          await refresh(); toast('Đã lưu quyền agent. Mở phiên team mới để áp dụng.');
        } catch (error) { select.value = agent.accessMode || 'default'; toast(error.message); }
        finally { if (select.isConnected) select.disabled = false; }
      };
    });
    root.querySelectorAll('[data-remove-team-agent]').forEach(button => {
      button.onclick = () => {
        const agent = library.agents.find(agent => agent.id === button.dataset.removeTeamAgent), teamId = selectedTeamId;
        openDialog(`Gỡ ${esc(agent.name)} khỏi team?`, `<p class="dialog-description">Agent sẽ được gỡ khỏi danh sách thành viên của team. Tài khoản, thư mục, skills chung và lịch sử phiên được giữ lại.</p><p class="directory-help">Phiên đang chạy vẫn dùng danh sách thành viên lúc tạo. Có thể thêm lại bằng nút Thêm agents.${library.agents.length <= 2 ? ' Cần ít nhất 2 agent để tạo phiên team mới.' : ''}</p>`, 'Gỡ khỏi team', async () => {
          await api(`/teams/${encodeURIComponent(teamId)}/members/${encodeURIComponent(agent.id)}`, { method: 'DELETE' });
          selected.delete(agent.id); libraryVersion = '';
          await refreshWorkspace(); toast('Đã gỡ agent khỏi team. Tài khoản và lịch sử được giữ lại.');
        });
      };
    });
    root.querySelectorAll('[data-edit-agent]').forEach(button => {
      button.onclick = async () => {
        button.disabled = true;
        button.textContent = 'Đang tải model…';
        try { await editAgent(button.dataset.editAgent); }
        catch (error) { toast(error.message); }
        finally { if (button.isConnected) { button.disabled = false; button.textContent = 'Chỉnh sửa agent'; } }
      };
    });
    root.querySelector('#agent-folder-errors').innerHTML = library.errors.map(error => `<p class="team-folder-error"><strong>${esc(error.folder)}</strong>: ${esc(error.error)}</p>`).join('');
  }
  async function editAgent(id) {
    const editingTeamId = selectedTeamId;
    const agent = library.agents.find(row => row.id === id);
    if (!agent) return;
    let models = [], catalogError = '', catalog = {};
    try { catalog = await api(scoped(`/agents/${encodeURIComponent(id)}/models`, editingTeamId)); models = catalog.models; }
    catch (error) { catalogError = error.message; }
    if (!root.isConnected || editingTeamId !== selectedTeamId) return;
    const choices = models.some(model => model.id === agent.model) ? models : [{ id: agent.model, name: `${agent.model} · đang cấu hình`, efforts: agent.effort ? [agent.effort] : [] }, ...models];
    openDialog(`Chỉnh sửa · ${esc(agent.name)}`, `<p class="dialog-description">Lưu model và effort vào config.json, vai trò vào agent.md. Áp dụng cho phiên team mới.</p><div class="form-grid"><label>Model${catalog.custom ? `<input name="model" id="agent-model" value="${esc(agent.model)}" maxlength="100" placeholder="${agent.connectionMode === 'api' ? 'Tên model API cụ thể' : 'default hoặc tên model / alias'}" required>` : `<select name="model" id="agent-model" ${models.length ? '' : 'disabled'}>${choices.map(model => `<option value="${esc(model.id)}" ${model.id === agent.model ? 'selected' : ''}>${esc(model.name)}</option>`).join('')}</select>`}</label><label>Effort<select name="effort" id="agent-effort" ${models.length || catalog.efforts?.length ? '' : 'disabled'}></select></label></div><p class="directory-help">${agent.connectionMode === 'api' ? 'Nhập tên model API cụ thể. API trực tiếp dùng effort mặc định; hỗ trợ công cụ file trong workspace, không chạy shell hoặc plugin CLI.' : catalog.custom ? 'Nhập default để dùng model mặc định của CLI, hoặc nhập model/alias tài khoản hỗ trợ. Gemini dùng thiết lập thinking của CLI; Claude hỗ trợ effort.' : 'Effort được giới hạn theo model đang chọn. Mặc định dùng cấu hình hiện có của Codex.'}</p><label>Quyền thực thi<select name="accessMode">${accessOptions(agent.accessMode)}</select><small>Full access: toàn quyền công cụ CLI. Ask leader: trưởng nhóm duyệt các thao tác cần cấp quyền; trưởng nhóm tự quyết định quyền của mình. API trực tiếp giữ bộ công cụ file hiện có.</small></label>${catalogError ? `<p class="error" role="status">${esc(catalogError)} Bạn vẫn có thể chỉnh agent.md và giữ model/effort hiện tại.</p>` : ''}<label for="agent-instructions">Nội dung agent.md</label><textarea name="instructions" id="agent-instructions" rows="15" maxlength="65536" spellcheck="false" required></textarea><p class="directory-help">${esc(agent.path)}/agent.md · Tối đa 64 KiB UTF-8.</p>`, 'Lưu agent', async fields => {
      await api(scoped(`/agents/${encodeURIComponent(id)}`, editingTeamId), { method: 'PUT', body: JSON.stringify({ revision: agent.revision, model: fields.model ?? agent.model, effort: fields.effort === undefined ? agent.effort : fields.effort || null, instructions: fields.instructions, accessMode: fields.accessMode }) });
      await refresh(); toast('Đã lưu cấu hình và agent.md.');
    });
    document.querySelector('#agent-instructions').value = agent.instructions;
    const modelInput = document.querySelector('#agent-model');
    const effortInput = document.querySelector('#agent-effort');
    function updateEfforts(value) {
      const options = catalog.custom ? catalog.efforts || [] : choices.find(model => model.id === modelInput.value)?.efforts || [];
      effortInput.innerHTML = '<option value="">Mặc định</option>' + options.map(effort => `<option value="${esc(effort)}">${esc(effort)}</option>`).join('');
      if (agent.effort && !options.includes(agent.effort) && modelInput.value === agent.model) effortInput.insertAdjacentHTML('beforeend', `<option value="${esc(agent.effort)}">${esc(agent.effort)} · đang cấu hình</option>`);
      effortInput.value = [...effortInput.options].some(option => option.value === value) ? value : '';
    }
    updateEfforts(agent.effort || '');
    modelInput.onchange = () => updateEfforts(effortInput.value);
  }
  async function showRun(id) {
    activeRun = id; runVersion = ''; flowSelection = { node: 'system:runner', message: null }; updateLive();
    root.querySelectorAll('[data-team-run]').forEach(button => button.classList.toggle('active', button.dataset.teamRun === id));
    try { const run = await api(`/team-runs/${encodeURIComponent(id)}`); if (activeRun === id) renderRun(run); }
    catch (error) { toast(error.message); }
  }
  function updateLive() {
    const desired = visible && activeRun && !(currentRun?.sessionId === activeRun && currentRun.canContinue === false) ? activeRun : null;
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
    badge.textContent = currentRun?.preview ? 'Chưa có phiên đang chạy' : ({ live: 'Trực tiếp · WebSocket', connecting: 'Đang kết nối…', reconnecting: 'Đang kết nối lại · đối chiếu mỗi 2 giây', stale: 'Dữ liệu có thể cũ · đang thử lại', inactive: 'Đang xem dữ liệu đã lưu' })[liveStatus] || 'Đang kết nối…';
  }
  function showFlow(index = null) {
    flowSelection.message = index;
    selectTab('flow');
    if (currentRun) renderFlow(currentRun);

  }
  function renderQuestions(run, turns) {
    const selected = reading.get(run.sessionId)?.question;
    renderRunList();
    root.querySelector('#team-question-list').innerHTML = turns.map((turn, index) => `<button type="button" class="team-question-item ${selected === turn.index ? 'active' : ''}" data-question="${turn.index}" aria-current="${selected === turn.index}"><span>${String(index + 1).padStart(2, '0')}</span><strong>${esc(turn.question || 'Kết quả phiên')}</strong></button>`).join('') || '<p class="chat-empty-note">Chưa có câu hỏi.</p>';
    root.querySelectorAll('[data-question]').forEach(button => { button.onclick = () => {
      const question = Number(button.dataset.question), saved = reading.get(run.sessionId) || {};
      reading.set(run.sessionId, { ...saved, question });
      renderQuestions(run, turns);
      const conversation = root.querySelector('.team-conversation');
      const target = conversation.querySelector(`[data-chat-turn="${question}"]`);
      if (target) conversation.scrollTop = target.offsetTop - 20;
      }; });
  }
  function renderFlow(run) {
    const panel = root.querySelector('#team-flow-overview');
    const focused = panel.contains(document.activeElement) ? document.activeElement.dataset.flowPick : null;
    const scroll = Number.isInteger(flowSelection.message) ? panel.querySelector('.flow-exchange pre')?.scrollTop || 0 : 0;
    stopEdges?.();
    panel.innerHTML = renderTeamFlow(run, runs, flowSelection, esc);
    panel.querySelector('#flow-run-selector').onchange = event => showRun(event.target.value);
    panel.querySelectorAll('[data-flow-pick]').forEach(button => { button.onclick = () => { flowSelection = { node: button.dataset.flowPick, message: null }; renderFlow(run); }; });
    stopEdges = mountFlowEdges(panel, run);
    if (focused) [...panel.querySelectorAll('[data-flow-pick]')].find(button => button.dataset.flowPick === focused)?.focus({ preventScroll: true });
    const exchange = panel.querySelector('.flow-exchange pre'); if (exchange) exchange.scrollTop = scroll;
    renderLiveStatus();
  }
  function renderRun(run) {
    if (currentRun?.sessionId === run.sessionId && (run.revision || 0) < (currentRun.revision || 0)) return;
    const version = JSON.stringify(run);
    if (version === runVersion) { renderQuestions(run, conversationTurns(run)); refreshImageGallery(root.querySelector('.team-image-gallery'), api, run.sessionId); return; }
    const previousId = currentRun?.sessionId;
    const detail = root.querySelector('#team-run-detail');
    const previous = detail.querySelector('.team-conversation');
    if (previousId && previous?.clientHeight) reading.set(previousId, { ...reading.get(previousId), scroll: previous.scrollTop, bottom: previous.scrollHeight - previous.clientHeight - previous.scrollTop < 80 });
    const draft = detail.querySelector('#team-followup-prompt');
    if (draft && previousId) drafts.set(previousId, draft.value);
    const focused = previousId === run.sessionId && draft && document.activeElement === draft;
    const cursor = focused ? [draft.selectionStart, draft.selectionEnd] : null;
    const expanded = new Set([...detail.querySelectorAll('[data-exchanges][open]')].map(item => item.dataset.exchanges));
    runVersion = version; currentRun = run; updateLive();
    if (previousId !== run.sessionId) flowSelection = { node: 'system:runner', message: null };
    renderFlow(run);
    const turns = conversationTurns(run), canPause = run.pauseSupported || run.status === 'idle' && !run.pending, paused = ['paused', 'pausing'].includes(run.status), busy = run.status === 'running' || paused || run.pending;
    const memberName = id => run.members.find(member => member.id === id)?.name || ({ user: 'Bạn', system: 'Hệ thống' })[id] || id;
    const text = value => `<div class="chat-markdown">${renderMarkdown(value)}</div>`;
    detail.innerHTML = `<header class="team-chat-header"><div><h2>${esc(run.name)}</h2><p title="${esc(run.cwd)}">${esc(run.members.map(member => member.name).join(' · '))}</p></div><div><span class="chat-run-state" role="status">${esc(states[run.status] || run.status)}</span>${run.hasTerminal && ['running', 'idle', 'paused', 'pausing'].includes(run.status) ? `<button type="button" class="text-button" id="team-pause" title="${!canPause ? 'Đợi lượt hiện tại của runner cũ hoàn tất để sử dụng tạm dừng' : paused ? 'Tiếp tục công việc đang tạm dừng' : 'Tạm dừng sau lượt agent hiện tại'}" ${pauseBusy.has(run.sessionId) || !canPause ? 'disabled' : ''}>${paused ? 'Tiếp tục' : 'Tạm dừng'}</button>` : ''}<button type="button" class="text-button" id="chat-show-flow">Luồng agent</button><button type="button" id="team-open-terminal" class="icon-button" aria-label="Mở terminal team" title="Mở terminal team">${icon('terminal', 18)}</button><button type="button" class="danger-text" id="chat-end-session" ${run.hasTerminal ? '' : 'disabled'}>Kết thúc phiên</button></div></header><div class="team-conversation" role="region" aria-label="Hội thoại team" tabindex="0">${turns.map((turn, index) => `<article class="chat-turn" data-chat-turn="${turn.index}"><div class="chat-user-message"><span>Bạn</span><div>${text(turn.question)}</div></div>${turn.exchanges.length ? `<details class="chat-agent-exchanges" data-exchanges="${turn.index}" ${expanded.has(String(turn.index)) && previousId === run.sessionId ? 'open' : ''}><summary>${turn.exchanges.length} trao đổi giữa các agent</summary>${turn.exchanges.map(message => `<section><header><strong>${esc(memberName(message.agentId))}${message.target ? ` → ${esc(memberName(message.target))}` : ''}</strong><button type="button" class="text-button" data-flow-message="${message.index}">Xem trên sơ đồ</button></header>${text(message.text)}</section>`).join('')}</details>` : ''}${turn.answers.map(message => `<div class="chat-assistant-message ${message.kind === 'error' ? 'chat-error' : ''}"><header><span class="chat-assistant-mark">${icon('grid', 17)}</span><strong>${message.kind === 'error' ? 'Có lỗi trong lượt này' : 'Agent Harbor'}</strong><span>${message.kind === 'error' ? '' : 'Kết quả của team'}</span></header>${text(message.text)}</div>`).join('')}${index === turns.length - 1 && busy ? `<div class="chat-working" role="status"><span class="flow-working-dot" aria-hidden="true"></span>${esc(paused ? run.status === 'pausing' ? 'Đang chờ lượt agent hiện tại kết thúc để tạm dừng…' : 'Team đã tạm dừng. Bấm Tiếp tục để làm việc tiếp.' : run.activity?.agentId ? memberName(run.activity.agentId) + (run.activity.phase === 'approving' ? ' đang duyệt quyền thao tác…' : ' đang xử lý…') : 'Team đang xử lý yêu cầu…')}</div>` : ''}</article>`).join('') || '<div class="chat-welcome"><h2>Hội thoại đang bắt đầu</h2><p>Phân công và kết quả sẽ xuất hiện tại đây.</p></div>'}${run.error && !turns.some(turn => turn.answers.some(answer => answer.kind === 'error')) ? `<p class="team-folder-error">${esc(run.error)}</p>` : ''}</div><div class="team-chat-bottom"><details class="image-gallery team-image-gallery" hidden></details>${run.canContinue ? `<form id="team-followup-form" class="team-followup chat-composer"><label class="sr-only" for="team-followup-prompt">Yêu cầu tiếp theo trong phiên này</label><div class="team-composer-row"><section class="image-input"></section><textarea id="team-followup-prompt" name="prompt" rows="1" maxlength="6000" placeholder="Nhắn cho team…"></textarea><button class="primary" type="submit" aria-label="Gửi yêu cầu" ${busy || sending.has(run.sessionId) ? 'disabled' : ''}><span aria-hidden="true">↑</span></button></div><p class="chat-composer-hint">${paused ? 'Team đang tạm dừng · bản nháp được giữ lại' : busy ? 'Team đang làm việc · bạn có thể soạn yêu cầu tiếp theo' : 'Enter để gửi · Shift + Enter xuống dòng'}</p><p class="error" id="team-followup-error" role="alert"></p></form>` : '<p class="chat-empty-note">Hội thoại đã lưu. Tạo phiên team mới để tiếp tục làm việc.</p>'}</div>`;
    hydrateImages(detail, api, run.sessionId, run.hasTerminal && run.status !== 'stopped');
    refreshImageGallery(detail.querySelector('.team-image-gallery'), api, run.sessionId);
    renderQuestions(run, turns);
    const conversation = detail.querySelector('.team-conversation'), position = reading.get(run.sessionId);
    conversation.scrollTop = !position || position.bottom ? conversation.scrollHeight : position.scroll || 0;
    conversation.onscroll = () => { if (!conversation.clientHeight) return; reading.set(run.sessionId, { ...reading.get(run.sessionId), scroll: conversation.scrollTop, bottom: conversation.scrollHeight - conversation.clientHeight - conversation.scrollTop < 80 }); };
    const pauseButton = detail.querySelector('#team-pause');
    if (pauseButton) pauseButton.onclick = async () => {
      pauseBusy.add(run.sessionId); pauseButton.disabled = true;
      try {
        await api(`/team-runs/${encodeURIComponent(run.sessionId)}/${paused ? 'continue' : 'pause'}`, { method: 'POST' });
        await refreshWorkspace();
      } catch (error) { toast(error.message); }
      finally { pauseBusy.delete(run.sessionId); const button = detail.querySelector('#team-pause'); if (currentRun?.sessionId === run.sessionId && button) button.disabled = false; }
    };
    detail.querySelector('#chat-show-flow').onclick = () => showFlow();
    detail.querySelector('#chat-end-session').onclick = () => {
      openDialog('Kết thúc phiên team?', '<p class="dialog-description">Dừng agent và lệnh đang chạy trong phiên này. Lịch sử hội thoại được giữ lại.</p>', 'Kết thúc phiên', async () => {
        const result = await api(`/sessions/${encodeURIComponent(run.terminalId || run.sessionId)}`, { method: 'DELETE' });
        for (const scope of result.imageScopeIds || [run.sessionId]) clearImageScope(scope);
        await refreshWorkspace(); toast('Đã kết thúc phiên team.');
      });
    };
    detail.querySelectorAll('[data-flow-message]').forEach(button => { button.onclick = () => showFlow(Number(button.dataset.flowMessage)); });
    detail.querySelector('#team-open-terminal').onclick = async () => {
      try { const { session } = await api(`/team-runs/${encodeURIComponent(run.sessionId)}/resume`, { method: 'POST' }); await openSession(session.id); }
      catch (error) { toast(error.message); }
    };
    if (!run.canContinue) return;
    const form = detail.querySelector('#team-followup-form'), textarea = form.querySelector('textarea');
    images.bind(textarea, form.querySelector('.image-input'), { attachmentMenu: true });
    const resize = () => { textarea.style.height = 'auto'; textarea.style.height = `${Math.min(170, textarea.scrollHeight)}px`; };
    textarea.value = drafts.get(run.sessionId) || ''; resize();
    textarea.oninput = () => { drafts.set(run.sessionId, textarea.value); resize(); };
    textarea.onkeydown = event => {
      if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) { event.preventDefault(); if (!busy && !sending.has(run.sessionId)) form.requestSubmit(); }
    };
    if (focused) { textarea.focus({ preventScroll: true }); textarea.setSelectionRange(...cursor); }
    form.onsubmit = async event => {
      event.preventDefault(); if (busy || sending.has(run.sessionId)) return;
      const draft = textarea.value; if (!draft.trim() && !images.hasImages) return;
      if (images.pending) { detail.querySelector('#team-followup-error').textContent = 'Đợi đính kèm xử lý xong trước khi gửi.'; return; }
      const attached = images.snapshot();
      const button = form.querySelector('[type="submit"]'); sending.add(run.sessionId); button.disabled = true;
      try {
        const prepared = await images.prepare(run.sessionId, attached), prompt = images.prompt(draft, prepared);
        if (prompt.length > 6000) throw new Error('Nội dung kèm đính kèm vượt 6.000 ký tự.');
        await api(`/team-runs/${encodeURIComponent(run.sessionId)}/messages`, { method: 'POST', body: JSON.stringify({ prompt }) });
        images.clear(run.sessionId, attached);
        if (drafts.get(run.sessionId) === draft) drafts.delete(run.sessionId);
        const input = detail.querySelector('#team-followup-prompt'); if (currentRun?.sessionId === run.sessionId && input?.value === draft) input.value = '';
        reading.set(run.sessionId, { ...reading.get(run.sessionId), bottom: true });
        await refreshWorkspace();
      } catch (error) { if (form.isConnected) form.querySelector('#team-followup-error').textContent = error.message; }
      finally { sending.delete(run.sessionId); const inputForm = currentRun?.sessionId === run.sessionId && detail.querySelector('#team-followup-form'); if (inputForm) inputForm.querySelector('[type="submit"]').disabled = ['running', 'paused', 'pausing'].includes(currentRun.status) || currentRun.pending; }
    };
  }
  function renderRunList() {
    root.querySelector('#team-run-list').innerHTML = runs.map(run => `<button type="button" class="team-run-item ${run.sessionId === activeRun ? 'active' : ''}" data-team-run="${esc(run.sessionId)}"><strong>${esc(run.name)}</strong><span>${states[run.status] || run.status} · ${run.members.length} agents</span></button>${run.sessionId === activeRun ? '<div id="team-question-list" class="team-session-questions"></div>' : '' }`).join('') || '<p class="directory-help">Chưa có phiên team.</p>';
    root.querySelectorAll('[data-team-run]').forEach(button => { button.onclick = () => showRun(button.dataset.teamRun); });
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
    selector.innerHTML = teamFolders.map(team => `<option value="${esc(team.id)}">${esc(team.name)}${team.profileLibrary ? ' · hồ sơ CLI' : team.legacy ? ' · thư viện cũ' : ''}${team.path ? ' — ' + esc(team.path) : ''}</option>`).join('') || '<option value="">Chưa có team</option>';
    selector.value = selectedTeamId;
    root.querySelector('#delete-team-folder').disabled = !selectedTeamId;
    root.querySelector('#rename-team-folder').disabled = !selectedTeamId;
    root.querySelector('#add-team-members').disabled = !selectedTeamId;
    const team = teamFolders.find(team => team.id === selectedTeamId);
    root.querySelector('#team-selected-name').textContent = team ? team.name + (team.profileLibrary ? ' · hồ sơ CLI' : team.legacy ? ' · thư viện cũ' : '') : 'Chưa có team';
    const path = root.querySelector('#team-folder-path');
    path.textContent = team?.path || 'Tạo team mới từ các tài khoản trong Tài khoản agents.';
    path.title = team?.path || '';
    const [catalog, history] = await Promise.all([api(scoped('/agents', requestedTeam)), api('/team-runs')]);
    if (requestedTeam !== selectedTeamId) return;
    library = catalog; renderUsage(); runs = history.filter(run => (run.teamId || 'legacy') === selectedTeamId);
    if (activeRun && !runs.some(run => run.sessionId === activeRun)) { activeRun = null; runVersion = ''; root.querySelector('#team-run-detail').innerHTML = '<p class="subtle">Chọn một phiên để xem hội thoại và gửi tiếp yêu cầu.</p>'; }
    for (const id of selected) if (!library.agents.some(agent => agent.id === id)) selected.delete(id);
    const version = JSON.stringify(library);
    if (libraryVersion !== version) {
      libraryVersion = version;
      if (!skillsDirty) {
        selectedSkills = [...(library.skillsPaths || (library.skillsPath ? [library.skillsPath] : []))];
        root.querySelector('#agent-skills-path').value = selectedSkills[0] || '';
        renderSharedSkills();
      }
      for (const [provider, field] of Object.entries(sharedFields)) if (!sharedDirty.has(provider)) sharedPaths[provider] = library[field] || '';
      renderSharedProvider();
      renderLibrary();
    }
    if (!activeRun && runs.length) activeRun = runs.find(run => run.status === 'running')?.sessionId || runs.find(run => run.status === 'idle')?.sessionId || runs[0].sessionId;
    renderRunList();
    updateLive();
    if (activeRun) { const id = activeRun, run = await api(`/team-runs/${encodeURIComponent(id)}`); if (activeRun === id) renderRun(run); }
    else {
      currentRun = { preview: true, members: library.agents, messages: [], status: 'preview' }; renderFlow(currentRun);
    }
  }
  function create() {
    const members = library.agents.filter(agent => selected.has(agent.id));
    if (members.length < 2) { selectTab('settings'); root.querySelector('#agent-folders').scrollIntoView({ block: 'center' }); toast('Chọn ít nhất 2 thành viên của team để mở phiên.'); return; }
    openDialog('Tạo phiên team', `<p class="dialog-description">${members.map(member => esc(member.name)).join(' · ')}. Trưởng nhóm giao việc lần lượt, nhận phản hồi và tổng hợp; tối đa 12 lượt phân công. Phiên tiếp tục chạy khi đóng web.</p><label>Tên phiên<input name="name" maxlength="80" required></label><label for="team-cwd">Thư mục làm việc</label><div class="directory-input"><input id="team-cwd" name="cwd" value="${esc(defaultCwd())}" readonly><button type="button" id="browse-team-cwd" class="secondary" aria-expanded="false" aria-controls="team-cwd-picker">${icon('folder', 16)}Chọn thư mục</button></div><section id="team-cwd-picker" class="folder-picker" aria-label="Chọn thư mục làm việc của team trên máy chủ" hidden></section><label>Trưởng nhóm<select name="leaderId">${members.map(member => `<option value="${esc(member.id)}">${esc(member.name)} · ${esc(member.model)}${member.effort ? ` · ${esc(member.effort)}` : ''}</option>`).join('')}</select></label><label>Prompt điều phối chung<textarea name="coordinationPrompt" rows="4" maxlength="6000" required>${esc(library.coordinationPrompt)}</textarea></label><label>Nhiệm vụ của team<textarea name="prompt" rows="4" maxlength="6000" placeholder="Mô tả kết quả bạn muốn nhận…" required></textarea></label><p class="directory-help">Mỗi thành viên dùng CLI và hồ sơ riêng của mình trong cùng thư mục làm việc. Model và tài khoản lấy từ cấu hình từng agent.</p>`, 'Bắt đầu team', async fields => {
      const result = await api('/team-runs', { method: 'POST', body: JSON.stringify({ ...fields, teamId: selectedTeamId, agentIds: members.map(member => member.id) }) });
      activeRun = result.session.id; runVersion = ''; selectTab('sessions'); await refreshWorkspace(); toast('Đã bắt đầu phiên team.');
    });
    bindFolderPicker({ api, esc, icon, input: document.querySelector('#team-cwd'),
      button: document.querySelector('#browse-team-cwd'), picker: document.querySelector('#team-cwd-picker'),
    });
  }
  return { refresh, create, setVisible(value) { visible = value; updateLive(); if (value) requestAnimationFrame(() => { const conversation = root.querySelector('.team-conversation'), position = reading.get(activeRun); if (conversation) conversation.scrollTop = !position || position.bottom ? conversation.scrollHeight : position.scroll || 0; }); }, dispose() { disposed = true; usageRequest++; images.dispose(); visible = false; stopLive?.(); stopLive = null; watchedRun = null; stopEdges?.(); } };
}
