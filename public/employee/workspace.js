const $ = (id) => document.querySelector(id);
const esc = (value) =>
  String(value ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );
const icon = (name) => `<svg class="icon"><use href="#i-${name}"/></svg>`;
const logos = {
  codex: '/employee/codex.svg',
  claude: '/employee/claude.svg',
  gemini: '/employee/antigravity.png',
  harbor: '/icons/agent-harbor-192.png',
};
// Same status wording and semantic tones as the Admin Team view.
const labels = {
  running: 'Đang làm việc',
  idle: 'Chờ lệnh',
  paused: 'Tạm dừng',
  pausing: 'Đang tạm dừng…',
  stopped: 'Tạm dừng',
  hibernated: 'Tạm dừng',
  completed: 'Đã hoàn tất',
  done: 'Đã hoàn tất',
  accepted: 'Đã nghiệm thu',
  reported: 'Chờ nghiệm thu',
  failed: 'Có lỗi',
  blocked: 'Đang bị chặn',
  rejected: 'Cần sửa lại',
  pending: 'Chưa bắt đầu',
  cancelled: 'Đã hủy yêu cầu',
  incomplete: 'Chưa hoàn tất',
  interrupted: 'Đã ngắt',
};
const sessionLabels = { ...labels, running: 'Đang chạy', completed: 'Chờ lệnh', failed: 'Lỗi' };
function sessionTone(state) {
  if (state === 'running') return 'processing';
  if (['idle', 'completed', 'accepted'].includes(state)) return 'complete';
  if (['stopped', 'paused', 'pausing', 'hibernated', 'blocked', 'reported', 'incomplete'].includes(state))
    return 'warning';
  if (['failed', 'rejected', 'interrupted'].includes(state)) return 'error';
  return 'neutral';
}
function reportTone(value) {
  if (value.requestStatus === 'running') return 'processing';
  if (['completed', 'accepted'].includes(value.requestStatus)) return 'complete';
  if (
    value.requestStatus === 'failed' ||
    (value.requestStatus === 'incomplete' && value.hasError && value.steps.some((s) => s.status === 'failed'))
  )
    return 'error';
  if (value.requestStatus === 'incomplete' || value.requestStatus === 'blocked') return 'warning';
  return 'neutral';
}
function reportLabel(value) {
  if (value.requestStatus === 'running') return 'Đang xử lý yêu cầu';
  if (value.directResult && value.requestStatus === 'completed') return 'Đã có kết quả trực tiếp';
  if (reportTone(value) === 'error') return 'Có lỗi';
  return labels[value.requestStatus] || 'Chưa bắt đầu';
}
function stepTone(state, requestState) {
  if (['completed', 'done', 'accepted'].includes(state)) return 'complete';
  if (['cancelled', 'paused', 'pausing'].includes(requestState))
    return state === 'blocked' ? 'warning' : 'neutral';
  if (['failed', 'rejected', 'interrupted'].includes(state)) return 'error';
  if (
    state === 'blocked' ||
    (['failed', 'incomplete', 'interrupted'].includes(requestState) &&
      ['pending', 'incomplete', 'reported'].includes(state))
  )
    return 'warning';
  return state === 'running' ? 'processing' : 'neutral';
}
const toneGlyph = (tone) =>
  ({ complete: '✓', processing: '●', error: '×', warning: '!', neutral: '○' })[tone] || '○';
function durationLabel(seconds) {
  if (!Number.isFinite(seconds)) return 'Chưa ghi nhận';
  const n = Math.max(0, Math.round(seconds)),
    h = Math.floor(n / 3600),
    m = Math.floor((n % 3600) / 60),
    sec = n % 60;
  return [h ? h + ' giờ' : '', m ? m + ' phút' : '', sec || (!h && !m) ? sec + ' giây' : '']
    .filter(Boolean)
    .join(' ');
}
let teams = [],
  tasks = [],
  run = null,
  selected = null,
  chosen = null,
  filter = 'all',
  timer = null,
  objectUrl = null,
  fetching = false,
  epoch = 0,
  tab = 'result',
  currentSignature = '';
let resultPane = 'review',
  liveTimer = null,
  liveFetching = false,
  liveSequence = 0,
  flowSignature = '';
const taskDrafts = new Map(),
  attachmentDrafts = new Map(),
  statusSnapshots = new Map(),
  historyTabs = new Map(),
  replyDrafts = new Map();
let anim = true,
  adminView = false,
  sending = false;
const urlId = (v) => encodeURIComponent(v);
async function api(path, options = {}) {
  const r = await fetch('/api/employee' + path, {
    ...options,
    headers: { 'Content-Type': 'application/json', ...options.headers },
    cache: 'no-store',
  });
  if (r.status === 401 && path !== '/login' && path !== '/auth') {
    renderLogin();
    throw new Error('Phiên đăng nhập hết hạn.');
  }
  const data = await r.json();
  if (!r.ok)
    throw Object.assign(new Error(data.error || 'Không thực hiện được thao tác.'), { code: data.code });
  return data;
}
function toast(text) {
  const t = $('#toast');
  t.textContent = text;
  t.classList.add('on');
  clearTimeout(t.timer);
  t.timer = setTimeout(() => t.classList.remove('on'), 2800);
}
function renderLogin() {
  setTaskHeader(null, null);
  resetAssetThumbs();
  setEmployeeAccountMenu(false);
  hideTeamPicker();
  if ($('#teamMembersDialog')?.open) $('#teamMembersDialog').close();
  adminView = false;
  sending = false;
  ++epoch;
  clearInterval(timer);
  clearInterval(liveTimer);
  timer = liveTimer = null;
  taskDrafts.clear();
  attachmentDrafts.clear();
  statusSnapshots.clear();
  historyTabs.clear();
  replyDrafts.clear();
  $('#employeeApp').hidden = true;
  $('#authView').hidden = false;
  run = null;
  selected = null;
  chosen = null;
  teams = [];
  tasks = [];
  clearPreview();
}
$('#employeeLogin').onsubmit = async (e) => {
  e.preventDefault();
  const f = e.currentTarget,
    b = f.querySelector('button');
  b.disabled = true;
  $('#loginError').textContent = '';
  try {
    await api('/login', { method: 'POST', body: JSON.stringify(Object.fromEntries(new FormData(f))) });
    f.reset();
    await initialize();
  } catch (e) {
    $('#loginError').textContent = e.message;
  } finally {
    b.disabled = false;
  }
};
function positionEmployeeAccountMenu() {
  const menu = $('#employeeAccountMenu'),
    button = $('#employeeAccountButton');
  if (menu.hidden) return;
  const anchor = button.getBoundingClientRect();
  const preferredLeft = anchor.left;
  const top = anchor.top - menu.offsetHeight - 7;
  menu.style.left = Math.max(8, Math.min(preferredLeft, innerWidth - menu.offsetWidth - 8)) + 'px';
  menu.style.top =
    Math.max(8, Math.min(top >= 8 ? top : anchor.bottom + 7, innerHeight - menu.offsetHeight - 8)) + 'px';
}
function setEmployeeAccountMenu(open, restoreFocus = false) {
  const menu = $('#employeeAccountMenu'),
    button = $('#employeeAccountButton');
  menu.hidden = !open;
  button.setAttribute('aria-expanded', String(open));
  if (open) positionEmployeeAccountMenu();
  if (!open && restoreFocus) button.focus();
}
$('#employeeAccountButton').onclick = () => setEmployeeAccountMenu($('#employeeAccountMenu').hidden);
$('#employeeAccountButton').onkeydown = (e) => {
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    setEmployeeAccountMenu(true);
    const buttons = [...$('#employeeAccountMenu').querySelectorAll('button:not([hidden])')];
    buttons.at(e.key === 'ArrowUp' ? -1 : 0)?.focus();
  }
};
$('#employeeAccountMenu').onkeydown = (e) => {
  if (e.key === 'Escape') {
    e.preventDefault();
    setEmployeeAccountMenu(false, true);
    return;
  }
  if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return;
  e.preventDefault();
  const buttons = [...$('#employeeAccountMenu').querySelectorAll('button:not([hidden])')],
    i = buttons.indexOf(document.activeElement);
  const next =
    e.key === 'Home'
      ? 0
      : e.key === 'End'
        ? buttons.length - 1
        : (i + (e.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length;
  buttons[next]?.focus();
};
document.addEventListener('pointerdown', (e) => {
  if (
    !$('#employeeAccountMenu').hidden &&
    !$('#employeeAccountMenu').contains(e.target) &&
    !$('#employeeAccountButton').contains(e.target)
  )
    setEmployeeAccountMenu(false);
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !$('#employeeAccountMenu').hidden) setEmployeeAccountMenu(false, true);
});
window.addEventListener('resize', positionEmployeeAccountMenu);
window.addEventListener('scroll', positionEmployeeAccountMenu, { passive: true });
$('#employeeLogout').onclick = async () => {
  setEmployeeAccountMenu(false);
  await api('/logout', { method: 'POST' });
  renderLogin();
};
const selectedTeam = () => teams.find((t) => t.id === $('#team').value);
function groupTask(t) {
  if (['running', 'pausing'].includes(t.status)) return ['Đang làm việc', 'working'];
  if (['failed', 'cancelled', 'incomplete', 'interrupted'].includes(t.status))
    return ['Đã kết thúc', 'error'];
  return ['Chờ lệnh', 'waiting'];
}
function taskIcon(name) {
  return /video|clip|phim/i.test(name)
    ? 'film'
    : /ảnh|hình|image/i.test(name)
      ? 'preview'
      : /code|source|lập trình/i.test(name)
        ? 'code'
        : 'briefcase';
}
function updateTasks() {
  const g = $('#taskGroups'),
    q = $('#taskSearch').value.toLocaleLowerCase();
  const items = tasks.filter((t) => t.teamId === $('#team').value && t.name.toLocaleLowerCase().includes(q));
  g.innerHTML =
    ['Đang làm việc', 'Chờ lệnh', 'Đã kết thúc']
      .map((group) => {
        const rows = items.filter((t) => groupTask(t)[0] === group);
        return rows.length
          ? `<section class="task-group"><div class="group-head"><span>${group}</span><span>${rows.length}</span></div>${rows.map((t) => `<button class="task-row ${selected === t.id ? 'is-active' : ''}" data-task="${esc(t.id)}" data-tone="${sessionTone(t.status)}" title="${esc(t.name)}" aria-current="${selected === t.id}"><span class="task-icon">${icon(taskIcon(t.name))}</span><span class="task-copy"><strong>${esc(t.name)}</strong><small class="task-status-badge"><span class="task-state ${groupTask(t)[1]}" aria-hidden="true"></span>${esc(sessionLabels[t.status] || 'Chờ lệnh')}</small></span></button>`).join('')}</section>`
          : '';
      })
      .join('') || '<div class="task-empty">Chưa có task</div>';
  g.querySelectorAll('[data-task]').forEach((b) => (b.onclick = () => selectTask(b.dataset.task)));
}
function hideTeamPicker(restore = false) {
  $('#teamPickerList').hidden = true;
  $('#teamPickerButton').setAttribute('aria-expanded', 'false');
  if (restore) $('#teamPickerButton').focus({ preventScroll: true });
}
function chooseTeamOption(id) {
  if (!teams.some((t) => t.id === id)) return;
  const select = $('#team');
  hideTeamPicker(true);
  if (select.value === id) return;
  select.value = id;
  select.dispatchEvent(new Event('change', { bubbles: true }));
}
function showTeamPicker(focus = true) {
  if (!teams.length) return;
  const list = $('#teamPickerList'),
    value = $('#team').value;
  list.innerHTML = teams
    .map(
      (t) =>
        '<button type="button" role="option" class="team-picker-option' +
        (t.id === value ? ' selected' : '') +
        '" aria-selected="' +
        String(t.id === value) +
        '" data-team-option="' +
        esc(t.id) +
        '"><span class="team-picker-option-icon">' +
        icon('team') +
        '</span><span class="team-picker-option-name">' +
        esc(t.name) +
        '</span>' +
        (t.id === value ? icon('check') : '') +
        '</button>',
    )
    .join('');
  list.hidden = false;
  $('#teamPickerButton').setAttribute('aria-expanded', 'true');
  list
    .querySelectorAll('[data-team-option]')
    .forEach((button) => (button.onclick = () => chooseTeamOption(button.dataset.teamOption)));
  if (focus)
    (list.querySelector('[aria-selected="true"]') || list.firstElementChild)?.focus({ preventScroll: true });
}
$('#teamPickerButton').onclick = () => ($('#teamPickerList').hidden ? showTeamPicker() : hideTeamPicker());
$('#teamPickerButton').onkeydown = (e) => {
  if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) {
    e.preventDefault();
    showTeamPicker();
    if (e.key === 'Home' || e.key === 'End')
      $('#teamPickerList')
        .querySelectorAll('[data-team-option]')
        .item(e.key === 'Home' ? 0 : teams.length - 1)
        ?.focus();
  } else if (e.key === 'Escape') hideTeamPicker(true);
};
$('#teamPickerList').onkeydown = (e) => {
  const buttons = [...$('#teamPickerList').querySelectorAll('[data-team-option]')],
    i = buttons.indexOf(document.activeElement);
  if (e.key === 'Escape') {
    e.preventDefault();
    hideTeamPicker(true);
    return;
  }
  if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return;
  e.preventDefault();
  const next =
    e.key === 'Home'
      ? 0
      : e.key === 'End'
        ? buttons.length - 1
        : (i + (e.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length;
  buttons[next]?.focus();
};
document.addEventListener('pointerdown', (e) => {
  if (!$('#teamPickerList').hidden && !$('#employeeTeamPicker').contains(e.target)) hideTeamPicker();
});
$('#employeeTeamPicker').addEventListener('focusout', (e) => {
  if (e.relatedTarget && !$('#employeeTeamPicker').contains(e.relatedTarget)) hideTeamPicker();
});
function teamHeader() {
  const t = selectedTeam();
  $('#teamPickerName').textContent = t?.name || 'Chưa có Team';
  $('#teamPickerButton').title = t?.name || 'Chưa có Team';
  $('#teamPickerButton').setAttribute('aria-label', 'Chọn Team: ' + (t?.name || 'Chưa có Team'));
  $('#teamPickerButton').disabled = !teams.length;
  $('#memberCount').textContent = (t?.members.length || 0) + ' thành viên';
  $('.avatars').innerHTML = (t?.members || [])
    .slice(0, 3)
    .map((m) => `<span><img src="${logos[m.provider] || logos.harbor}" alt=""></span>`)
    .join('');
  $('.side-title-text p').textContent = t?.name || 'Chưa có Team';
  $('#sideNew').disabled = !t?.canCreate;
}
function setTaskHeader(name, state) {
  const heading = $('#selectedTaskHeading'),
    label = $('#taskState');
  heading.textContent = name || 'Chọn task làm việc';
  heading.title = heading.textContent;
  label.textContent = state ? sessionLabels[state] || 'Chờ lệnh' : 'Chờ chọn task';
  label.parentElement.dataset.tone = state ? sessionTone(state) : 'neutral';
}
async function selectTask(id) {
  if (selected) taskDrafts.set(selected, $('#msg').value);
  selected = id;
  $('#msg').value = taskDrafts.get(id) || '';
  showComposerError('');
  renderAttachmentDrafts();
  renderReplyDraft();
  resetAssetThumbs();
  const task = tasks.find((t) => t.id === id);
  setTaskHeader(task?.name, task?.status);
  tab = 'result';
  $('#assetSearch').value = '';
  run = null;
  chosen = null;
  currentSignature = '';
  flowSignature = '';
  ++epoch;
  $('#chat').innerHTML = '<div class="empty-state">Đang tải task…</div>';
  clearPreview();
  updateTasks();
  await refreshRun();
}
async function refreshRun() {
  if (!selected) return;
  const id = selected,
    version = epoch,
    sequence = liveSequence;
  try {
    const data = await api('/tasks/' + urlId(id));
    if (id !== selected || version !== epoch) return;
    // Keep fresher lightweight runtime state when a media scan spans a transition.
    if (
      run?.id === id &&
      (data.revision < run.revision ||
        (sequence !== liveSequence && data.requestId === run.requestId && data.revision === run.revision))
    ) {
      const same = data.requestId === run.requestId;
      run = {
        ...data,
        ...run,
        files: data.files,
        history: data.history || [],
        ...(same
          ? {
              adminResultParts: data.adminResultParts,
              adminResult: data.adminResult,
              previewFiles: data.previewFiles || [],
              result: data.result,
            }
          : {}),
      };
    } else run = data;
    renderRun();
  } catch (e) {
    if (version === epoch && !run)
      $('#chat').innerHTML = '<div class="empty-state">' + esc(e.message) + '</div>';
  }
}
async function refreshLive(force = false) {
  if (!selected || $('#employeeApp').hidden || (liveFetching && !force)) return;
  const id = selected,
    version = epoch;
  liveFetching = true;
  try {
    const data = await api('/tasks/' + urlId(id) + '/live');
    if (id !== selected || version !== epoch) return;
    if (run?.id === id && data.revision < run.revision) return data;
    liveSequence++;
    const same = data.requestId === run?.requestId;
    const finished = data.requestStatus !== 'running' && run?.requestStatus === 'running';
    run = {
      ...data,
      files: run?.files || [],
      history: run?.history || [],
      previewFiles: same ? run?.previewFiles || [] : [],
      result:
        same && data.requestStatus === 'completed' && run?.requestStatus === 'completed'
          ? run.result || data.result
          : data.result,
      adminResultParts: same ? run?.adminResultParts : [],
      adminResult: same ? run?.adminResult : '',
    };
    const task = tasks.find((t) => t.id === id);
    if (task && task.status !== data.status) {
      task.status = data.status;
      updateTasks();
    }
    renderRun();
    if (finished || !same) refreshRun();
    return data;
  } catch (e) {
    if (force) throw e;
  } finally {
    liveFetching = false;
  }
}
function setResultPane(value) {
  if (value !== 'review')
    $('#screen')
      .querySelectorAll('video,audio')
      .forEach((node) => node.pause());
  resultPane = value;
  $('#reviewPane').hidden = value !== 'review';
  $('#workspacePane').hidden = value !== 'workspace';
  const workspace = value === 'workspace';
  $('#resultsHeadingTitle').textContent = workspace ? 'Danh sách kết quả' : 'Review kết quả gần nhất';
  $('#resultsHeadingSubtitle').hidden = workspace;
  $('#resultsHeadingSubtitle').textContent = 'Media · Web preview';
  $('#reviewHeaderStatus').hidden = workspace;
  $('#workspaceHeaderStatus').hidden = !workspace;
  const toggle = $('#workspacePaneTab');
  toggle.setAttribute('aria-pressed', String(workspace));
  toggle.title = workspace ? 'Quay lại Review kết quả gần nhất' : 'Danh sách kết quả';
  toggle.querySelector('use').setAttribute('href', workspace ? '#i-back' : '#i-list');
  toggle.setAttribute('aria-controls', workspace ? 'reviewPane' : 'workspacePane');
  toggle.setAttribute('aria-label', toggle.title);
  if (workspace) setupAssetThumbs();
  else stopAssetThumbs();
}
$('#workspacePaneTab').onclick = () => setResultPane(resultPane === 'workspace' ? 'review' : 'workspace');
function resultMarkup(view = run) {
  const parts = view.adminResultParts || [];
  if (!parts.length)
    return view.adminResult ? '<div class="admin-result-text">' + esc(view.adminResult) + '</div>' : '';
  return (
    '<div class="admin-result-text">' +
    parts
      .map((p) =>
        p.fileId
          ? '<button type="button" class="result-open inline-result" data-result-file="' +
            esc(p.fileId) +
            '" title="' +
            esc(p.name) +
            '">' +
            icon('play') +
            ' Xem kết quả</button>'
          : esc(p.text || ''),
      )
      .join('') +
    '</div>'
  );
}
function messageTime(at) {
  const d = new Date(at);
  if (!at || !Number.isFinite(d.getTime())) return '';
  const time = d.toLocaleTimeString('vi-VN', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
  const date = d.toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit' }).replace('/', '-');
  return '<time datetime="' + esc(d.toISOString()) + '">' + esc(time + ' · ' + date) + '</time>';
}
function replyButton(view, author) {
  if (
    !view.requestId ||
    view.requestId.startsWith('earlier-') ||
    (author === 'harbor' &&
      !['completed', 'failed', 'incomplete', 'cancelled', 'interrupted'].includes(view.requestStatus))
  )
    return '';
  return (
    '<button type="button" class="employee-message-reply" data-reply-id="' +
    esc(view.requestId) +
    '" data-reply-author="' +
    author +
    '">' +
    icon('reply') +
    ' Trả lời tin nhắn</button>'
  );
}
function renderReplyDraft() {
  const quote = replyDrafts.get(selected),
    root = $('#employeeReplyDraft');
  root.hidden = !quote;
  if (quote) {
    $('#employeeReplyAuthor').textContent = quote.author === 'user' ? 'Trả lời bạn' : 'Trả lời Agent Harbor';
    $('#employeeReplyExcerpt').textContent = quote.excerpt;
  }
}
$('#employeeReplyCancel').onclick = () => {
  replyDrafts.delete(selected);
  renderReplyDraft();
  $('#msg').focus();
};
function setMessageReply(id, author) {
  const view = [...(run?.history || []), run].find((x) => x?.requestId === id);
  if (!view) return;
  const result = (view.adminResultParts || [])
    .map((p) => p.text || p.name || '')
    .join(' ')
    .trim();
  const excerpt =
    author === 'user' ? view.question : result || view.result.description + ' · ' + view.question;
  replyDrafts.set(selected, {
    requestId: id,
    author,
    excerpt: String(excerpt || '')
      .replace(/\s+/g, ' ')
      .slice(0, 360),
  });
  renderReplyDraft();
  $('#msg').focus();
}
function fallbackResultMarkup(view) {
  if ((view.adminResultParts || []).some((p) => p.fileId)) return '';
  const files = view.previewFiles || [];
  if (!files.length) return '';
  return (
    '<div class="employee-result-files">' +
    files
      .map(
        (f) =>
          '<button type="button" class="result-open" data-result-file="' +
          esc(f.fileId) +
          '" title="' +
          esc(f.name) +
          '">' +
          icon('play') +
          ' Xem kết quả' +
          (files.length > 1 ? ' · ' + esc(f.name) : '') +
          '</button>',
      )
      .join('') +
    '</div>'
  );
}
function reportCard(view, current = true) {
  const key = view.requestId || 'current';
  const issue = Boolean(view.hasError && view.error);
  const selectedTab = issue && (current ? tab : historyTabs.get(key)) === 'error' ? 'error' : 'result';
  const completed = view.steps.filter((s) => s.status === 'completed').length;
  return `<article class="employee-report" data-report-key="${esc(key)}"><div class="report-top"><img src="${logos.harbor}" alt=""><div class="report-owner"><strong>Agent Harbor</strong><span class="report-status" role="status" data-tone="${reportTone(view)}">${esc(reportLabel(view))}</span></div><span class="report-time"><svg class="icon" aria-hidden="true" viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg><strong><span ${current ? 'id="reportTiming"' : ''}>${esc(reportTiming(view))}</span></strong></span></div><div class="overview-heading"><div><strong>Tổng quan</strong></div><strong class="milestone-count">${completed}/${view.steps.length} mốc đã hoàn tất</strong></div><div class="milestone-bar"><span style="width:${(completed / Math.max(1, view.steps.length)) * 100}%"></span></div><div class="milestones">${view.steps.map((s) => `<div data-tone="${stepTone(s.status, view.requestStatus)}"><span class="milestone-status-icon">${toneGlyph(stepTone(s.status, view.requestStatus))}</span><span>${esc(s.title)}</span><small class="milestone-state-label">${esc(labels[s.status] || 'Chưa bắt đầu')}</small></div>`).join('')}</div><div class="report-tabs" role="tablist"><button ${current ? 'id="resultTab"' : ''} data-report-tab="result" role="tab" aria-selected="${selectedTab === 'result'}">Kết quả</button><button ${current ? 'id="errorTab"' : ''} data-report-tab="error" role="tab" aria-selected="${selectedTab === 'error'}" ${issue ? '' : 'disabled aria-disabled="true"'}>Chi tiết lỗi ${issue ? '<span class="error-count">!</span>' : ''}</button></div><div ${current ? 'id="resultPanel"' : ''} data-report-panel="result" class="report-result" ${selectedTab === 'error' ? 'hidden' : ''}><div class="employee-result-meta">${messageTime(view.resultAt)}${view.directResult ? (view.workerAcceptanceRequired === false ? '<span>Leader trả kết quả</span>' : '<span>Leader trả kết quả · Chưa nghiệm thu qua Worker</span>') : ''}</div><div class="result-line"><strong>${esc(view.result.title)}</strong></div>${resultMarkup(view)}<p class="employee-result-summary${view.directResult ? ' direct' : ''}">${esc(view.result.description)}</p>${fallbackResultMarkup(view)}${replyButton(view, 'harbor')}</div><div ${current ? 'id="errorPanel"' : ''} data-report-panel="error" class="report-errors" ${selectedTab === 'result' ? 'hidden' : ''}>${view.error ? `<strong>${esc(view.error.title)}</strong><p>${esc(view.error.description)}</p><p>${esc(view.error.action)}</p>` : '<p>Không có lỗi được báo cáo.</p>'}<div class="error-note">${icon('lock')}Không hiện nhật ký kỹ thuật nội bộ.</div></div></article>`;
}
function questionBubble(view) {
  const text = view.question || view.text;
  if (!text) return '';
  const quote = view.questionReply;
  return (
    '<div class="message user employee-question"><div class="employee-question-meta"><strong>Bạn</strong>' +
    messageTime(view.questionAt || view.at) +
    '</div><div class="bubble">' +
    (quote
      ? '<div class="employee-question-quote"><strong>' +
        esc(quote.author === 'user' ? 'Bạn' : 'Agent Harbor') +
        '</strong><span>' +
        esc(quote.excerpt) +
        '</span></div>'
      : '') +
    esc(text) +
    '</div>' +
    replyButton(view, 'user') +
    '</div>'
  );
}
function renderRun() {
  if (!run) return;
  setTaskHeader(run.name, run.status);
  $('#liveStatus').textContent = sessionLabels[run.status] || 'Chờ lệnh';
  $('#liveStatus').dataset.tone = sessionTone(run.status);
  const issue = Boolean(run.hasError && run.error);
  if (!issue && tab === 'error') tab = 'result';
  const signature = JSON.stringify([
    run.messages,
    run.question,
    run.questionAt,
    run.questionReply,
    run.resultAt,
    run.history,
    run.requestId,
    run.directPrompt,
    run.steps,
    run.result,
    run.previewFiles,
    run.adminResult,
    run.adminResultParts,
    run.error,
    run.requestStatus,
    run.status,
    issue,
    statusSnapshots.get(run.id)?.at,
    run.files,
  ]);
  if (signature !== currentSignature) {
    currentSignature = signature;
    const chat = $('#chat'),
      wasBottom = chat.scrollTop + chat.clientHeight >= chat.scrollHeight - 24;
    const history = run.history || [];
    chat.innerHTML =
      history.map((view) => questionBubble(view) + reportCard(view, false)).join('') +
      (run.question ? questionBubble(run) : run.messages.map((m) => questionBubble(m)).join('')) +
      reportCard(run, true) + (run.directPrompt?questionBubble({question:run.directPrompt.text,questionAt:run.directPrompt.at}):'');
    const snapshot = statusSnapshots.get(run.id);
    if (snapshot)
      chat.insertAdjacentHTML(
        'beforeend',
        '<article class="employee-report status-snapshot"><strong>Tiến độ hiện tại · /status</strong><p>' +
          esc(snapshot.text) +
          '</p><small>' +
          esc(new Date(snapshot.at).toLocaleTimeString('vi-VN')) +
          ' · Không gửi tới agent</small></article>',
      );
    $('#resultTab').onclick = () => setTab('result');
    $('#errorTab').onclick = issue ? () => setTab('error') : null;
    chat.querySelectorAll('[data-report-key]').forEach((card) => {
      if (card.querySelector('#resultTab')) return;
      card.querySelectorAll('[data-report-tab]').forEach(
        (button) =>
          (button.onclick = () => {
            if (button.disabled) return;
            const value = button.dataset.reportTab;
            historyTabs.set(card.dataset.reportKey, value);
            card
              .querySelectorAll('[data-report-tab]')
              .forEach((b) => b.setAttribute('aria-selected', String(b === button)));
            card
              .querySelectorAll('[data-report-panel]')
              .forEach((panel) => (panel.hidden = panel.dataset.reportPanel !== value));
          }),
      );
    });

    chat
      .querySelectorAll('[data-reply-id]')
      .forEach(
        (button) =>
          (button.onclick = () => setMessageReply(button.dataset.replyId, button.dataset.replyAuthor)),
      );
    chat.querySelectorAll('[data-result-file]').forEach(
      (b) =>
        (b.onclick = () => {
          choose(b.dataset.resultFile);
          openMediaViewer(b.dataset.resultFile);
        }),
    );
    if (wasBottom) chat.scrollTop = chat.scrollHeight;
  }
  if ($('#reportTiming')) $('#reportTiming').textContent = reportTiming(run);
  const nextFlow = JSON.stringify([run.status, run.members, anim]);
  if (nextFlow !== flowSignature) {
    flowSignature = nextFlow;
    renderFlow();
  }
  if (chosen && !run.files.some((f) => f.id === chosen)) clearPreview();
  renderAssets();
  if (!chosen && run.files.length) choose(run.files[0].id, false);
  $('#resumeTask').hidden = !run.canResume;
  updateComposer();
}
function setTab(v) {
  if (v === 'error' && (!run?.hasError || !run?.error)) return;
  tab = v;
  $('#resultTab').setAttribute('aria-selected', String(v === 'result'));
  $('#errorTab').setAttribute('aria-selected', String(v === 'error'));
  $('#resultPanel').hidden = v !== 'result';
  $('#errorPanel').hidden = v !== 'error';
}
function renderFlow() {
  const members = run.members || [];
  const nodes = [
    { name: 'Client', provider: 'client', status: 'accepted' },
    { name: 'Harbor Harness', provider: 'harbor', status: run.status },
    ...members,
  ];
  const n = nodes.length,
    step = 78 / Math.max(1, n - 1),
    x = (i) => 11 + i * step;
  let edges = '';
  for (let i = 1; i < n; i++) {
    const from = i === 1 ? 0 : 1;
    const activity = i === 1 ? run.status === 'running' : ['running', 'reported'].includes(nodes[i].status);
    edges += `<path class="edge ${anim && activity ? 'active' : ''}" d="M${x(from) * 6} 120 Q${(x(from) + x(i)) * 3} ${i % 2 ? 35 : 205} ${x(i) * 6} 120"/>`;
  }
  const scroll = $('#flow').scrollLeft;
  $('#flow').innerHTML =
    `<div class="flow-network" style="min-width:${Math.max(320, n * 80)}px"><div class="floor"></div><svg class="flow-lines" viewBox="0 0 600 240" preserveAspectRatio="none">${edges}</svg>${nodes.map((m, i) => `<button class="flow-node ${m.provider === 'harbor' ? 'harbor-node' : m.role === 'leader' ? 'leader' : m.provider === 'gemini' ? 'anti' : m.provider === 'claude' ? 'claude' : 'client-node'}" data-tone="${sessionTone(m.status)}" style="left:${x(i)}%;top:52%;width:${Math.min(100, 600 / n)}px" ${i > 1 ? 'data-role="' + esc(m.id) + '"' : ''}><span class="char"><span class="head">${m.provider === 'client' ? icon('user') : `<img src="${logos[m.provider] || logos.harbor}" alt="">`}</span></span><span class="name">${esc(m.name)}</span><span class="node-state">${esc(m.provider === 'harbor' ? sessionLabels[m.status] || 'Chờ lệnh' : labels[m.status] || 'Chờ lệnh')}</span></button>`).join('')}</div>`;
  $('#flow').scrollLeft = scroll;
  $('#flow')
    .querySelectorAll('[data-role]')
    .forEach((b) => (b.onclick = () => membersDialog(b.dataset.role)));
  $('#flowStatus').textContent =
    run.status === 'running' ? 'Luồng đang hoạt động' : 'Không có hoạt động hiện tại';
}
// Browser-decoded thumbnails use only the existing authenticated Range endpoint.
// Decode visible media in at most three jobs; retain bounded JPEGs by opaque file ID.
let assetSignature = '',
  gallerySelection = null,
  thumbState = null;
const thumbCache = new Map();
function stopAssetThumbs() {
  thumbState?.controller.abort();
  thumbState?.observer?.disconnect();
  thumbState = null;
}
function resetAssetThumbs() {
  stopAssetThumbs();
  assetSignature = '';
  gallerySelection = null;
  for (const url of thumbCache.values()) URL.revokeObjectURL(url);
  thumbCache.clear();
}
function thumbnailJPEG(source, format, signal) {
  return new Promise((resolve) => {
    if (signal.aborted) {
      resolve(null);
      return;
    }
    const media = document.createElement(format === 'video' ? 'video' : 'img');
    let finished = false,
      capturing = false,
      blobUrl = null;
    const finish = (result) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      signal.removeEventListener('abort', cancel);
      media.onloadedmetadata = media.onloadeddata = media.onseeked = media.onerror = media.onload = null;
      if (format === 'video') {
        media.pause();
        media.removeAttribute('src');
        media.load();
      } else media.removeAttribute('src');
      if (blobUrl) URL.revokeObjectURL(blobUrl);
      resolve(result);
    };
    const cancel = () => finish(null),
      timer = setTimeout(cancel, 7000);
    const capture = () => {
      if (finished || capturing || (format === 'video' && (media.seeking || media.readyState < 2))) return;
      const w = format === 'video' ? media.videoWidth : media.naturalWidth,
        h = format === 'video' ? media.videoHeight : media.naturalHeight;
      if (!w || !h) return;
      if (w * h > 32000000) {
        cancel();
        return;
      }
      capturing = true;
      try {
        const canvas = document.createElement('canvas'),
          scale = Math.min(1, 256 / Math.max(w, h));
        canvas.width = Math.max(1, Math.round(w * scale));
        canvas.height = Math.max(1, Math.round(h * scale));
        canvas.getContext('2d').drawImage(media, 0, 0, canvas.width, canvas.height);
        canvas.toBlob((blob) => finish(blob?.size <= 65536 ? blob : null), 'image/jpeg', 0.72);
      } catch {
        cancel();
      }
    };
    signal.addEventListener('abort', cancel, { once: true });
    media.onerror = cancel;
    if (format === 'video') {
      media.muted = true;
      media.playsInline = true;
      media.preload = 'auto';
      media.onloadedmetadata = () => {
        if (Number.isFinite(media.duration) && media.duration > 0.2)
          try {
            media.currentTime = Math.min(0.5, media.duration * 0.25);
          } catch {
            capture();
          }
      };
      media.onloadeddata = media.onseeked = capture;
      media.src = source;
    } else {
      fetch(source, { signal, cache: 'no-store' })
        .then((r) => {
          if (!r.ok || !r.headers.get('content-type')?.startsWith('image/')) throw new Error();
          return r.blob();
        })
        .then((blob) => {
          if (finished) return;
          if (!blob.size || blob.size > 16 * 1024 * 1024) {
            cancel();
            return;
          }
          blobUrl = URL.createObjectURL(blob);
          media.onload = capture;
          media.src = blobUrl;
        })
        .catch(cancel);
    }
  });
}
function attachAssetThumb(tile, url) {
  if (!tile?.isConnected || !url) return;
  const thumb = tile.querySelector('.thumb');
  if (!thumb || thumb.querySelector('img')) return;
  const img = new Image();
  img.alt = '';
  img.className = 'asset-thumbnail';
  img.src = url;
  thumb.prepend(img);
  thumb.classList.add('has-thumbnail');
}
function setupAssetThumbs() {
  if (thumbState || resultPane !== 'workspace' || !run) return;
  const state = {
    controller: new AbortController(),
    pending: [],
    working: 0,
    observer: null,
    taskId: run.id,
  };
  thumbState = state;
  const next = async () => {
    if (thumbState !== state || state.working >= 3 || !state.pending.length) return;
    const [tile, file] = state.pending.shift();
    if (!tile.isConnected) return next();
    state.working++;
    try {
      let url = thumbCache.get(file.id);
      if (!url) {
        const blob = await thumbnailJPEG(
          fileEndpoint(state.taskId, file.id) + '/stream',
          file.format,
          state.controller.signal,
        );
        if (thumbState !== state || !blob || !tile.isConnected) return;
        url = URL.createObjectURL(blob);
        if (thumbCache.size >= 64) {
          const first = thumbCache.keys().next().value;
          URL.revokeObjectURL(thumbCache.get(first));
          thumbCache.delete(first);
        }
        thumbCache.set(file.id, url);
      }
      if (thumbState === state) attachAssetThumb(tile, url);
    } finally {
      state.working--;
      void next();
    }
  };
  const tiles = [...$('#assetList').querySelectorAll('[data-file]')];
  const byTile = new Map();
  for (const tile of tiles) {
    const file = run.files.find((f) => f.id === tile.dataset.file);
    if (
      !file ||
      !['video', 'image'].includes(file.format) ||
      !file.size ||
      file.size > (file.format === 'image' ? 16 : 64) * 1024 * 1024
    )
      continue;
    const cached = thumbCache.get(file.id);
    if (cached) {
      attachAssetThumb(tile, cached);
      continue;
    }
    byTile.set(tile, file);
  }
  if (globalThis.IntersectionObserver) {
    state.observer = new IntersectionObserver(
      (entries) => {
        for (const e of entries)
          if (e.isIntersecting) {
            state.observer.unobserve(e.target);
            const f = byTile.get(e.target);
            if (f) state.pending.push([e.target, f]);
          }
        for (let i = 0; i < 3; i++) void next();
      },
      { root: $('#assetList'), rootMargin: '120px' },
    );
    for (const tile of byTile.keys()) state.observer.observe(tile);
  } else {
    state.pending = [...byTile.entries()];
    for (let i = 0; i < 3; i++) void next();
  }
}
const assetExtension = (f) => (f.name.match(/\.([a-z0-9]{1,8})$/i)?.[1] || f.format).toLowerCase();
const assetGroup = (f) => (['image', 'video', 'audio', 'web'].includes(f.format) ? f.format : 'other');
function assetAction(action, label) {
  return (
    '<button type="button" class="media-action" data-action="' +
    action +
    '" title="' +
    esc(label) +
    '" aria-label="' +
    esc(label) +
    '">' +
    icon(action) +
    '</button>'
  );
}
function renderAssets() {
  if (!run) return;
  const files = run.files || [],
    normalized = (v) =>
      String(v || '')
        .normalize('NFD')
        .replace(/\p{Diacritic}/gu, '')
        .toLocaleLowerCase();
  const query = normalized($('#assetSearch').value.trim());
  const formatMenu = $('#assetFormat'),
    creator = $('#assetCreator').value,
    sort = $('#assetSort').value;
  const groupFiles = files.filter((f) => filter === 'all' || assetGroup(f) === filter);
  const formats = [...new Set(groupFiles.map(assetExtension))].sort();
  const previousFormat = formatMenu.value;
  const choices = JSON.stringify(formats);
  if (formatMenu.dataset.options !== choices) {
    formatMenu.dataset.options = choices;
    formatMenu.replaceChildren(new Option('Tất cả', ''), ...formats.map((ext) => new Option('.' + ext, ext)));
    formatMenu.value = formats.includes(previousFormat) ? previousFormat : '';
  }
  const format = formatMenu.value;
  const rows = groupFiles.filter(
    (f) =>
      normalized(f.name).includes(query) &&
      (!format || assetExtension(f) === format) &&
      (!creator || (f.origin || 'agent') === creator),
  );
  rows.sort((a, b) => {
    if (sort === 'oldest') return (a.updatedAt || 0) - (b.updatedAt || 0);
    if (sort === 'name') return a.name.localeCompare(b.name, 'vi');
    if (sort === 'name-desc') return b.name.localeCompare(a.name, 'vi');
    return (b.updatedAt || 0) - (a.updatedAt || 0);
  });
  if (gallerySelection && !files.some((f) => f.id === gallerySelection)) gallerySelection = null;
  const filtering = query || filter !== 'all' || format || creator;
  $('#workspaceTabCount').textContent = files.length;
  $('#allAssetCount').textContent = files.length;
  for (const badge of document.querySelectorAll('[data-count]')) {
    const k = badge.dataset.count;
    badge.textContent = files.filter((f) => assetGroup(f) === k).length;
  }
  $('#assetCount').textContent = (filtering ? rows.length + '/' + files.length : files.length) + ' mục';
  $('#assetSummary').textContent = filtering
    ? 'Tìm thấy ' + rows.length + '/' + files.length + ' tệp'
    : files.length + ' tệp kết quả';
  const signature = JSON.stringify([
    run.id,
    rows.map((f) => [f.id, f.name, f.size, f.format]),
    chosen,
    query,
    filter,
    format,
    creator,
    sort,
  ]);
  if (signature === assetSignature) {
    if (resultPane === 'workspace') setupAssetThumbs();
    return;
  }
  assetSignature = signature;
  stopAssetThumbs();
  $('#assetList').innerHTML = rows
    .map((a) => {
      const glyph =
        a.format === 'video'
          ? 'play'
          : a.format === 'audio'
            ? 'play'
            : a.format === 'image'
              ? 'preview'
              : a.format === 'web'
                ? 'browser'
                : 'file';
      return (
        '<div class="asset gallery-asset ' +
        (a.id === (gallerySelection || chosen) ? 'selected' : '') +
        '" data-file="' +
        esc(a.id) +
        '" title="' +
        esc(a.name) +
        '"><div class="gallery-actions">' +
        (a.format === 'web' ? '' : assetAction('download', 'Tải xuống')) +
        assetAction('reply', 'Phản hồi cho agent') +
        assetAction('external', 'Mở trong tab mới') +
        '</div><button type="button" class="asset-open" aria-label="Xem ' +
        esc(a.name) +
        '"><span class="thumb ' +
        esc(a.format) +
        '"><span class="asset-thumb-icon">' +
        icon(glyph) +
        '</span></span><span class="asset-meta"><strong class="asset-title">' +
        esc(a.name) +
        '</strong><span class="asset-sub"><span class="asset-file-detail">.' +
        esc(assetExtension(a)) +
        ' · ' +
        Math.max(1, Math.round(a.size / 1024)) +
        ' KB</span><span class="asset-origin">' +
        ((a.origin || 'agent') === 'agent' ? 'AI' : 'Bạn') +
        '</span></span></span></button></div>'
      );
    })
    .join('');
  $('#assetList').classList.toggle('is-empty', !$('#assetList').children.length);
  if (!$('#assetList').children.length) {
    const emptyTitle = query
      ? 'Không tìm thấy tệp'
      : {
          web: 'Chưa có web preview',
          image: 'Chưa có hình ảnh',
          video: 'Chưa có video',
          audio: 'Chưa có audio',
          other: 'Chưa có tệp khác',
        }[filter] || 'Chưa có kết quả';
    const emptyHelp = query
      ? 'Thử tìm với từ khóa khác.'
      : filtering
        ? 'Thử chọn bộ lọc khác.'
        : 'Kết quả mới của Team sẽ xuất hiện ở đây.';
    $('#assetList').innerHTML =
      '<div class="asset-empty-state"><svg class="asset-empty-icon" viewBox="0 0 64 64" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 18V13a5 5 0 0 1 5-5h16l7 7h18a5 5 0 0 1 5 5v8M7 23h51M7 23v28a5 5 0 0 0 5 5h26"/><circle cx="47" cy="43" r="11"/><path d="m55 51 8 8"/></svg><strong>' +
      emptyTitle +
      '</strong><p>' +
      emptyHelp +
      '</p>' +
      (files.length && filtering
        ? '<button type="button" id="emptyViewAll">Xem tất cả ' + files.length + ' mục</button>'
        : '') +
      '</div>';
    if ($('#emptyViewAll')) $('#emptyViewAll').onclick = () => $('#viewAll').click();
  }
  $('#assetList')
    .querySelectorAll('[data-file]')
    .forEach((tile) => {
      const file = files.find((f) => f.id === tile.dataset.file);
      tile.querySelector('.asset-open').onclick = () => openMediaViewer(file.id);
      tile
        .querySelector('[data-action="download"]')
        ?.addEventListener('click', () => downloadAsset(file, run.id));
      tile.querySelector('[data-action="reply"]').onclick = () => replyToAsset(file, run.id);
      tile.querySelector('[data-action="external"]').onclick = () => openAssetTab(file, run.id);
    });
  if (resultPane === 'workspace') setupAssetThumbs();
}
function releaseMedia(container) {
  container.querySelectorAll('video,audio').forEach((node) => {
    node.pause();
    node.removeAttribute('src');
    node.load();
  });
  container.querySelectorAll('iframe').forEach((node) => node.removeAttribute('src'));
  container.replaceChildren();
}
const mediaDialog = $('#mediaDialog');
let viewerTransfer = null;
function playbackState(node) {
  return node
    ? {
        time: node.currentTime || 0,
        playing: !node.paused && !node.ended,
        muted: node.muted,
        volume: node.volume,
        rate: node.playbackRate,
      }
    : null;
}
function applyPlayback(node, state, play) {
  if (!node) return;
  if (state) {
    node.muted = state.muted;
    try {
      node.volume = state.volume;
      node.playbackRate = state.rate;
    } catch {}
  }
  const seek = () => {
    if (state?.time > 0)
      try {
        node.currentTime = Number.isFinite(node.duration) ? Math.min(state.time, node.duration) : state.time;
      } catch {}
    if (play) node.play().catch(() => {});
  };
  if (node.readyState >= 1) seek();
  else {
    node.addEventListener('loadedmetadata', seek, { once: true });
    if (play) node.play().catch(() => {});
  }
}
mediaDialog.addEventListener('close', () => {
  if (mediaDialog.open) return;
  const stage = $('#mediaDialogStage'),
    media = stage.querySelector('video,audio'),
    transfer = viewerTransfer;
  viewerTransfer = null;
  const state = media?.readyState >= 1 ? playbackState(media) : transfer?.saved;
  releaseMedia(stage);
  if (
    transfer &&
    state &&
    run?.id === transfer.taskId &&
    chosen === transfer.fileId &&
    transfer.inline?.isConnected
  )
    applyPlayback(transfer.inline, state, state.playing);
});
$('#mediaDialogClose').onclick = () => mediaDialog.close();
function clearPreview() {
  viewerTransfer = null;
  if (mediaDialog.open) {
    releaseMedia($('#mediaDialogStage'));
    mediaDialog.close();
  }
  if (objectUrl) URL.revokeObjectURL(objectUrl);
  objectUrl = null;
  chosen = null;
  $('#download').disabled = true;
  $('#review').disabled = true;
  $('#openExternal').disabled = true;
  $('#expand').disabled = true;
  releaseMedia($('#screen'));
  $('#previewName').textContent = 'Chưa chọn tệp';
  $('#previewTitle').textContent = 'Chưa có kết quả';
  $('#previewMeta').textContent = 'Chọn tệp được chia sẻ.';
  $('#typeLabel').textContent = 'KẾT QUẢ';
  $('#previewKindIcon').innerHTML = icon('preview');
}
const fileEndpoint = (taskId, fileId) => '/api/employee/tasks/' + urlId(taskId) + '/files/' + urlId(fileId);
const fileMeta = (f) =>
  (f.name.match(/\.([a-z0-9]{1,8})$/i)?.[1] || f.format).toUpperCase() +
  ' · ' +
  Math.max(1, Math.round(f.size / 1024)) +
  ' KB';
function updateVideoMeta(node, target, f) {
  if (node.videoWidth && node.videoHeight)
    target.textContent =
      fileMeta(f) +
      ' · ' +
      node.videoWidth +
      ' × ' +
      node.videoHeight +
      ' px' +
      (Number.isFinite(node.duration) ? ' · ' + Math.round(node.duration * 10) / 10 + ' giây' : '');
}
function createMedia(f, taskId, { modal = false } = {}) {
  const path = fileEndpoint(taskId, f.id),
    container = document.createElement('div');
  container.className = modal ? 'media-full-frame' : 'inline-frame';
  if (f.format === 'web') {
    const frame = document.createElement('iframe');
    frame.setAttribute('sandbox', '');
    frame.title = f.name;
    frame.src = path + '/web';
    container.append(frame);
  } else if (f.format === 'image') {
    const img = new Image();
    img.alt = f.name;
    img.src = path + '/stream';
    container.append(img);
  } else if (f.format === 'video' || f.format === 'audio') {
    const node = document.createElement(f.format);
    node.controls = true;
    node.preload = !modal && f.format === 'video' ? 'auto' : 'metadata';
    node.playsInline = true;
    node.src = path + '/stream';
    node.className = 'native-media';
    node.addEventListener('loadedmetadata', () =>
      updateVideoMeta(node, modal ? $('#mediaDialogMeta') : $('#previewMeta'), f),
    );
    node.addEventListener('error', () => {
      const note = document.createElement('div');
      note.className = 'media-error';
      note.textContent = 'Trình duyệt không phát được tệp này. Thử tải xuống để mở.';
      container.append(note);
    });
    container.append(node);
  } else {
    container.textContent = 'Tải xuống để mở tài liệu.';
    container.classList.add('empty-state');
  }
  if (!modal && ['video', 'image'].includes(f.format)) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = f.format === 'video' ? 'media-inline-play' : 'media-open-overlay';
    button.setAttribute('aria-label', f.format === 'video' ? 'Phát video' : 'Mở ảnh ' + f.name);
    button.innerHTML =
      '<span class="media-open-pill">' +
      icon(f.format === 'video' ? 'play' : 'expand') +
      (f.format === 'image' ? ' Xem ảnh' : '') +
      '</span>';
    if (f.format === 'video') {
      const video = container.querySelector('video');
      button.onclick = () => video.play().catch(() => {});
      video.addEventListener('play', () => (button.hidden = true));
      video.addEventListener('ended', () => (button.hidden = false));
    } else button.onclick = () => openMediaViewer(f.id);
    container.append(button);
  }
  return container;
}
function choose(id, focusPane = true) {
  if (!run) return;
  const f = run.files.find((x) => x.id === id);
  if (!f) return;
  if (chosen !== id) {
    clearPreview();
    chosen = id;
    $('#typeLabel').textContent = f.format.toUpperCase();
    $('#previewKindIcon').innerHTML = icon(
      f.format === 'video'
        ? 'video'
        : f.format === 'web'
          ? 'preview'
          : f.format === 'audio'
            ? 'play'
            : 'preview',
    );
    $('#previewName').textContent = f.name;
    $('#previewTitle').textContent = f.name;
    $('#previewMeta').textContent = fileMeta(f);
    $('#download').disabled = f.format === 'web';
    $('#review').disabled = false;
    $('#openExternal').disabled = false;
    $('#expand').disabled = !['image', 'video', 'audio', 'web'].includes(f.format);
    $('#screen').append(createMedia(f, run.id));
  }
  if (focusPane) setResultPane('review');
  renderAssets();
}
function openMediaViewer(id = chosen, preservePlayback = false) {
  const f = run?.files.find((x) => x.id === id);
  if (!f) return;
  const taskId = run.id;
  if (resultPane === 'workspace') {
    gallerySelection = id;
    $('#assetList')
      .querySelectorAll('[data-file]')
      .forEach((tile) => tile.classList.toggle('selected', tile.dataset.file === id));
  }
  const inline = resultPane === 'review' && chosen === id ? $('#screen').querySelector('video,audio') : null;
  const saved = playbackState(inline);
  inline?.pause();
  viewerTransfer = inline ? { taskId, fileId: id, inline, saved } : null;
  releaseMedia($('#mediaDialogStage'));
  if (!mediaDialog.open) mediaDialog.showModal();
  $('#mediaDialogTitle').textContent = f.name;
  $('#mediaDialogMeta').textContent = fileMeta(f);
  $('#mediaDialogDownload').disabled = f.format === 'web';
  $('#mediaDialogDownload').onclick = () => downloadAsset(f, taskId);
  $('#mediaDialogReply').onclick = () => {
    mediaDialog.close();
    replyToAsset(f, taskId);
  };
  $('#mediaDialogExternal').onclick = () => openAssetTab(f, taskId);
  const stage = $('#mediaDialogStage');
  stage.append(createMedia(f, taskId, { modal: true }));
  const media = stage.querySelector('video,audio');
  if (media) applyPlayback(media, saved, preservePlayback ? Boolean(saved?.playing) : f.format === 'video');
}
async function downloadAsset(f, id) {
  if (!f || f.format === 'web') return;
  try {
    const parts = [];
    let offset = 0;
    do {
      const p = await api('/tasks/' + urlId(id) + '/files/' + urlId(f.id) + '/chunk?offset=' + offset);
      parts.push(Uint8Array.from(atob(p.data), (c) => c.charCodeAt(0)));
      offset = p.next;
    } while (offset !== null);
    const blob = new Blob(parts, { type: f.mime || 'application/octet-stream' }),
      u = URL.createObjectURL(blob),
      a = document.createElement('a');
    a.href = u;
    a.download = f.name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(u), 1000);
  } catch (e) {
    toast(e.message);
  }
}
$('#download').onclick = () =>
  downloadAsset(
    run?.files.find((x) => x.id === chosen),
    run?.id,
  );
$('#assetSearch').oninput = renderAssets;
['assetFormat', 'assetCreator', 'assetSort'].forEach((id) => ($('#' + id).onchange = renderAssets));
function replyToAsset(f, taskId) {
  if (!f || run?.id !== taskId) return;
  const input = $('#msg');
  const prefix = 'Phản hồi về tệp "' + f.name.replace(/[\r\n]+/g, ' ') + '": ';
  if (!input.value.includes(prefix)) input.value = (input.value ? input.value + ' ' : '') + prefix;
  if (input.disabled) toast('Đã chuẩn bị phản hồi. Tiếp tục phiên để gửi.');
  else {
    input.focus();
    input.setSelectionRange(input.value.length, input.value.length);
  }
}
function openAssetTab(f, taskId) {
  if (!f || run?.id !== taskId) return;
  const tab = window.open('about:blank', '_blank');
  if (!tab) {
    toast('Trình duyệt đã chặn tab mới.');
    return;
  }
  tab.opener = null;
  const doc = tab.document;
  doc.title = f.name;
  doc.body.style.cssText =
    'margin:0;background:#111915;color:#fff;font:14px system-ui;display:grid;place-items:center;min-height:100vh';
  const path = new URL(fileEndpoint(taskId, f.id), location.origin).href;
  let node;
  if (f.format === 'web') {
    node = doc.createElement('iframe');
    node.setAttribute('sandbox', '');
    node.title = f.name;
    node.src = path + '/web';
    node.style.cssText = 'width:100vw;height:100vh;border:0;background:white';
  } else if (['image', 'video', 'audio'].includes(f.format)) {
    node = doc.createElement(f.format === 'image' ? 'img' : f.format);
    node.src = path + '/stream';
    if (f.format === 'image') node.alt = f.name;
    else {
      node.controls = true;
      node.playsInline = true;
      node.preload = 'metadata';
    }
    node.style.cssText = 'max-width:100vw;max-height:100vh;object-fit:contain';
  } else {
    node = doc.createElement('button');
    node.textContent = 'Tải xuống ' + f.name;
    node.onclick = () => downloadAsset(f, taskId);
  }
  doc.body.append(node);
}
$('#review').onclick = () =>
  replyToAsset(
    run?.files.find((f) => f.id === chosen),
    run?.id,
  );
$('#openExternal').onclick = () =>
  openAssetTab(
    run?.files.find((f) => f.id === chosen),
    run?.id,
  );
$('#expand').onclick = () => openMediaViewer(chosen, true);
$('#motion').onclick = () => {
  anim = !anim;
  if (run) renderFlow();
  $('#motion').innerHTML = icon(anim ? 'pause' : 'play');
};
$('#tabs')
  .querySelectorAll('[data-filter]')
  .forEach((b) => {
    b.querySelector('.count')?.remove();
    b.onclick = () => {
      filter = b.dataset.filter;
      $('#tabs')
        .querySelectorAll('[data-filter]')
        .forEach((x) => x.classList.toggle('active', x === b));
      renderAssets();
    };
  });
$('#viewAll').onclick = () => {
  $('#assetSearch').value = '';
  $('#assetFormat').value = '';
  $('#assetCreator').value = '';
  $('#assetSort').value = 'newest';
  $('#tabs [data-filter=all]').click();
};
$('#history').onclick = () => $('#chat').scrollTo({ top: 0, behavior: 'smooth' });

function requestAdminResume(taskId) {
  if (!adminView) return;
  $('#dialogTitle').textContent = 'Xác thực để tiếp tục';
  $('#dialogSubtitle').textContent = 'Xác thực quyền của phiên Team';
  $('#dialogContent').innerHTML =
    '<form id="resumeAuthForm"><p class="small">Phiên này cần xác thực lại quyền quản trị. Yêu cầu đang soạn sẽ được giữ nguyên.</p><label>Mật khẩu máy chủ<input name="password" type="password" autocomplete="off" maxlength="1024" required></label><button class="side-new" type="submit">Tiếp tục phiên</button><p id="resumeError" role="alert" class="error"></p></form>';
  $('#drawer').classList.add('open');
  $('#resumeAuthForm').onsubmit = async (e) => {
    e.preventDefault();
    const f = e.currentTarget,
      b = f.querySelector('button'),
      password = f.elements.password;
    b.disabled = true;
    try {
      const res = await fetch('/api/team-runs/' + urlId(taskId) + '/resume', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sudoPassword: password.value }),
        cache: 'no-store',
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Không thể xác thực.');
      $('#drawer').classList.remove('open');
      toast('Đã tiếp tục phiên. Bạn có thể gửi yêu cầu khi Team sẵn sàng.');
      await refreshRun();
    } catch (err) {
      $('#resumeError').textContent = err.message;
    } finally {
      password.value = '';
      b.disabled = false;
    }
  };
}
$('#resumeTask').onclick = async () => {
  if (!selected || !run?.canResume) return;
  const id = selected;
  try {
    await api('/tasks/' + urlId(id) + '/resume', { method: 'POST' });
    toast('Đã yêu cầu tiếp tục phiên.');
    await refreshRun();
  } catch (e) {
    if (e.code === 'SUDO_PASSWORD_REQUIRED' && adminView) requestAdminResume(id);
    else toast(e.message);
  }
};
function reportTiming(value) {
  const spent = value.elapsed == null ? '' : ' · Đã chạy: ' + durationLabel(value.elapsed);
  if (value.requestStatus === 'running' && value.status === 'running') {
    let estimate;
    const e = value.eta;
    if (value.timingVisible === false) estimate = 'Đang chờ';
    else if (!e) estimate = value.totalTasks ? 'Chưa đủ dữ liệu' : 'Đang ước tính…';
    else if (e.overdue) estimate = 'Quá dự kiến';
    else {
      const low = Math.floor(e.lowMs / 1000),
        high = Math.ceil(e.highMs / 1000);
      estimate =
        low === 0
          ? '≤ ' + durationLabel(high)
          : low === high
            ? '≈ ' + durationLabel(high)
            : durationLabel(low) + ' – ' + durationLabel(high);
    }
    return 'EST (ước tính): ' + estimate + spent;
  }
  if (
    ['paused', 'pausing', 'stopped', 'hibernated'].includes(value.status) &&
    value.requestStatus === 'running'
  )
    return 'EST: Tạm dừng';
  return 'Thống kê: ' + durationLabel(value.elapsed);
}
function showComposerError(message) {
  const node = $('#composerError');
  node.textContent = message;
  node.hidden = !message;
}
const draftAttachments = () => attachmentDrafts.get(selected) || [];
function updateComposer() {
  const input = $('#msg'),
    text = input.value.trim(),
    files = draftAttachments();
  const active = Boolean(run && run.id === selected),
    canSend = Boolean(active && run.canSend);
  const command = /^\/status$/i.test(text);
  input.disabled = Boolean(!active || sending);
  input.placeholder =
    run?.status === 'running'
      ? '/status để xem tiến độ hoạt động của team'
      : run?.composerPaused
        ? 'Tiếp tục phiên để gửi yêu cầu…'
        : 'Nhắn cho Team…';
  $('#employeeReplyCancel').disabled = sending;
  $('#attach').disabled = !active || !run.canAttach || sending || run.composerPaused;
  const stop = active && (run.canCancel || run.canceling) && !text && !files.length;
  $('#stopRequest').hidden = !stop;
  $('#stopRequest').disabled = sending || run?.canceling || !run?.canCancel;
  $('#sendButton').hidden = Boolean(stop);
  $('#sendButton').disabled = !active || sending || (!command && (!canSend || (!text && !files.length)));
  const q = $('#employeeQueue');
  q.hidden = !run?.queueCount && !run?.canceling;
  q.textContent = run?.canceling ? 'Đang hủy yêu cầu…' : (run?.queueCount || 0) + ' yêu cầu trong hàng đợi';
}
function renderAttachmentDrafts() {
  const files = draftAttachments(),
    root = $('#employeeAttachments');
  root.hidden = !files.length;
  root.innerHTML = files
    .map(
      (file, i) =>
        '<span class="employee-attachment">' +
        icon('file') +
        '<span title="' +
        esc(file.name) +
        '">' +
        esc(file.name) +
        '</span><button type="button" data-remove-file="' +
        i +
        '" title="Bỏ tệp" aria-label="Bỏ tệp">' +
        icon('close') +
        '</button></span>',
    )
    .join('');
  root.querySelectorAll('[data-remove-file]').forEach(
    (button) =>
      (button.onclick = () => {
        if (sending) return;
        const next = draftAttachments().filter((_, i) => i !== Number(button.dataset.removeFile));
        attachmentDrafts.set(selected, next);
        renderAttachmentDrafts();
        updateComposer();
      }),
  );
}
function addDraftFiles(list) {
  if (!selected || sending || !run?.canAttach) return;
  const current = draftAttachments(),
    incoming = [...list];
  if (current.length + incoming.length > 10 || incoming.some((f) => f.size > 64 * 1024 * 1024)) {
    showComposerError('Tối đa 10 tệp, mỗi tệp không quá 64 MiB.');
    return;
  }
  attachmentDrafts.set(selected, [...current, ...incoming]);
  showComposerError('');
  renderAttachmentDrafts();
  updateComposer();
}
$('#attach').onclick = () => $('#employeeFileInput').click();
$('#employeeFileInput').onchange = (e) => {
  addDraftFiles(e.target.files);
  e.target.value = '';
};
$('#msg').oninput = () => {
  if (selected) taskDrafts.set(selected, $('#msg').value);
  showComposerError('');
  updateComposer();
};
$('#msg').addEventListener('paste', (e) => {
  if (e.clipboardData?.files?.length) {
    e.preventDefault();
    addDraftFiles(e.clipboardData.files);
  }
});
$('#stopRequest').onclick = async () => {
  if (!run?.canCancel || sending) return;
  const id = selected,
    expectedId = run.queueActiveId;
  if (!confirm('Hủy yêu cầu đang xử lý? Phiên Team và lịch sử vẫn được giữ.')) return;
  sending = true;
  updateComposer();
  try {
    await api('/tasks/' + urlId(id) + '/cancel', { method: 'POST', body: JSON.stringify({ expectedId }) });
    await refreshLive(true);
  } catch (e) {
    showComposerError(e.message);
  } finally {
    sending = false;
    updateComposer();
  }
};
async function uploadDraftFile(taskId, file, staged) {
  const path = '/tasks/' + urlId(taskId) + '/attachments';
  const { id, chunkSize } = await api(path, {
    method: 'POST',
    body: JSON.stringify({ name: file.name, size: file.size }),
  });
  staged.push(id);
  for (let offset = 0; offset < file.size || offset === 0; offset += chunkSize) {
    const end = Math.min(file.size, offset + chunkSize);
    await api(path + '/' + urlId(id) + '?offset=' + offset + '&last=' + (end === file.size ? '1' : '0'), {
      method: 'PUT',
      headers: { 'Content-Type': 'application/octet-stream' },
      body: file.slice(offset, end),
    });
    if (end === file.size) break;
  }
  return id;
}
$('#chatForm').onsubmit = async (e) => {
  e.preventDefault();
  const input = $('#msg'),
    text = input.value.trim(),
    files = [...draftAttachments()],
    id = selected,
    reply = replyDrafts.get(id);
  if (!id || !run || sending) return;
  if (/^\/status$/i.test(text)) {
    sending = true;
    updateComposer();
    try {
      const data = await refreshLive(true);
      if (data && selected === id) {
        const done = data.steps.filter((s) => s.status === 'completed').length;
        statusSnapshots.set(id, {
          at: Date.now(),
          text:
            (sessionLabels[data.status] || data.status) +
            ' · ' +
            done +
            '/' +
            data.steps.length +
            ' mốc hoàn tất · ' +
            reportTiming(data),
        });
        input.value = '';
        taskDrafts.delete(id);
        currentSignature = '';
        renderRun();
        $('#chat').scrollTop = $('#chat').scrollHeight;
      }
    } catch (err) {
      showComposerError(err.message);
    } finally {
      sending = false;
      updateComposer();
    }
    return;
  }
  if (!run.canSend || (!text && !files.length)) return;
  sending = true;
  showComposerError('');
  updateComposer();
  const staged = [];
  try {
    for (const file of files) await uploadDraftFile(id, file, staged);
    await api('/tasks/' + urlId(id) + '/messages', {
      method: 'POST',
      body: JSON.stringify({
        prompt: text,
        attachmentIds: staged,
        ...(reply ? { reply: { requestId: reply.requestId, author: reply.author } } : {}),
      }),
    });
    taskDrafts.delete(id);
    attachmentDrafts.delete(id);
    replyDrafts.delete(id);
    if (selected === id) {
      input.value = '';
      renderAttachmentDrafts();
      renderReplyDraft();
      await refreshLive().catch(() => {});
      refreshRun();
    }
  } catch (err) {
    for (const stage of staged)
      api('/tasks/' + urlId(id) + '/attachments/' + urlId(stage), { method: 'DELETE' }).catch(() => {});
    if (err.code === 'SUDO_PASSWORD_REQUIRED' && adminView) requestAdminResume(id);
    else showComposerError(err.message);
  } finally {
    sending = false;
    updateComposer();
  }
};
const memberDialog = $('#teamMembersDialog');
let activeMemberId = null;
function membersDialog(id) {
  const team = selectedTeam();
  const roster = [...(team?.members || [])].sort(
    (a, b) => Number(b.role === 'leader') - Number(a.role === 'leader'),
  );
  const selectedMember = roster.find((m) => m.id === id) || roster[0];
  activeMemberId = selectedMember?.id || null;
  $('#teamMembersCount').textContent = roster.length + ' thành viên · Chỉ xem';
  const list = $('#teamMembersList');
  const scrollLeft = list.scrollLeft,
    scrollTop = list.scrollTop;
  list.innerHTML = roster.length
    ? roster
        .map((member) => {
          const role = member.role === 'leader' ? 'Leader' : 'Worker';
          const pressed = member.id === activeMemberId;
          return (
            '<button type="button" class="team-member-choice ' +
            (pressed ? 'selected' : '') +
            '" data-member-id="' +
            esc(member.id) +
            '" aria-pressed="' +
            pressed +
            '"><img src="' +
            (logos[member.provider] || logos.harbor) +
            '" alt=""><span class="team-member-label"><strong>' +
            esc(member.name) +
            '</strong><small class="' +
            (role === 'Leader' ? 'team-member-role leader' : '') +
            '">' +
            role +
            '</small></span>' +
            icon('chevron') +
            '</button>'
          );
        })
        .join('')
    : '<p class="team-members-empty">Chưa có thành viên được chia sẻ.</p>';
  list.scrollLeft = scrollLeft;
  list.scrollTop = scrollTop;
  const detail = $('#teamMemberDetail');
  if (selectedMember) {
    const isLeader = selectedMember.role === 'leader';
    detail.innerHTML =
      '<div class="team-member-detail-head"><div class="team-member-detail-name"><img class="member-detail-logo" src="' +
      (logos[selectedMember.provider] || logos.harbor) +
      '" alt=""><h3>' +
      esc(selectedMember.name) +
      '</h3><span class="team-member-role ' +
      (isLeader ? 'leader' : 'worker') +
      '">' +
      (isLeader ? 'Leader' : 'Worker') +
      '</span></div><div class="team-members-notice">' +
      icon('lock') +
      ' Chỉ đọc</div></div><div class="team-member-role-card"><h4>Vai trò MD</h4><pre>' +
      esc(selectedMember.roleMd || 'Chưa có mô tả vai trò được chia sẻ.') +
      '</pre></div>';
  } else detail.innerHTML = '<div class="team-members-empty">Chọn thành viên để xem vai trò.</div>';
  list.querySelectorAll('[data-member-id]').forEach((b) => {
    b.onclick = () => {
      membersDialog(b.dataset.memberId);
      [...list.querySelectorAll('[data-member-id]')]
        .find((x) => x.dataset.memberId === activeMemberId)
        ?.focus({ preventScroll: true });
    };
    b.onkeydown = (e) => {
      if (!['ArrowDown', 'ArrowUp', 'ArrowRight', 'ArrowLeft', 'Home', 'End'].includes(e.key)) return;
      e.preventDefault();
      const current = roster.findIndex((m) => m.id === b.dataset.memberId),
        delta = ['ArrowDown', 'ArrowRight'].includes(e.key) ? 1 : -1;
      const index =
        e.key === 'Home'
          ? 0
          : e.key === 'End'
            ? roster.length - 1
            : (current + delta + roster.length) % roster.length;
      membersDialog(roster[index].id);
      [...list.querySelectorAll('[data-member-id]')]
        .find((x) => x.dataset.memberId === activeMemberId)
        ?.focus({ preventScroll: true });
    };
  });
  if (!memberDialog.open) memberDialog.showModal();
}
$('#memberButton').onclick = () => membersDialog();
$('#teamMembersClose').onclick = () => memberDialog.close();
memberDialog.addEventListener('click', (e) => {
  if (e.target === memberDialog) {
    const r = memberDialog.getBoundingClientRect();
    if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom)
      memberDialog.close();
  }
});
$('#closeDrawer').onclick = () => $('#drawer').classList.remove('open');
$('#drawer').onclick = (e) => {
  if (e.target.id === 'drawer') e.currentTarget.classList.remove('open');
};
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') $('#drawer').classList.remove('open');
});
$('#sideNew').onclick = () => {
  $('#dialogTitle').textContent = 'Tạo task mới';
  $('#dialogSubtitle').textContent = 'Gửi yêu cầu mới tới Team';
  const team = selectedTeam(),
    choices = adminView
      ? '<label>Dự án làm việc<select name="workspaceId" required>' +
        (team?.workspaces || [])
          .map((w) => '<option value="' + esc(w.id) + '">' + esc(w.name) + '</option>')
          .join('') +
        '</select></label>'
      : '';
  $('#dialogContent').innerHTML =
    '<form id="newTaskForm"><label>Tên task<input name="name" maxlength="80" required></label>' +
    choices +
    '<label>Yêu cầu<textarea name="prompt" maxlength="6000" rows="5" required></textarea></label><p class="small">Task chạy trong Team và dự án được cấp, không cần nhập đường dẫn.</p><button type="submit" class="side-new" style="margin-top:12px">Tạo task</button><p role="alert" class="error" id="taskError"></p></form>';
  $('#drawer').classList.add('open');
  $('#newTaskForm').onsubmit = async (e) => {
    e.preventDefault();
    const f = e.currentTarget,
      b = f.querySelector('button');
    b.disabled = true;
    try {
      const result = await api('/tasks', {
        method: 'POST',
        body: JSON.stringify({ teamId: $('#team').value, ...Object.fromEntries(new FormData(f)) }),
      });
      $('#drawer').classList.remove('open');
      tasks = await api('/tasks');
      await selectTask(result.id);
    } catch (e) {
      $('#taskError').textContent = e.message;
    } finally {
      b.disabled = false;
    }
  };
};
const shell = $('#workspaceShell');
const resizeHandle = $('#taskSidebarResize');
const sidebarWidthKey = 'harbor.employee.taskSidebarWidth';
const sidebarMin = 230,
  sidebarDefault = 230;
let preferredSidebarWidth = sidebarDefault,
  sidebarDrag = null;
try {
  const stored = Number(localStorage.getItem(sidebarWidthKey));
  if (Number.isFinite(stored) && stored > 0)
    preferredSidebarWidth = Math.max(sidebarMin, Math.min(480, stored));
} catch {}
const sidebarMax = () => Math.min(480, Math.max(sidebarMin, innerWidth - 530));
function applySidebarWidth(width, persist = false) {
  const value = Math.round(Math.max(sidebarMin, Math.min(sidebarMax(), width)));
  shell.style.setProperty('--sidebar-preferred-width', value + 'px');
  resizeHandle.setAttribute('aria-valuemax', String(sidebarMax()));
  resizeHandle.setAttribute('aria-valuenow', String(value));
  if (persist) {
    preferredSidebarWidth = value;
    try {
      localStorage.setItem(sidebarWidthKey, String(value));
    } catch {}
  }
  return value;
}
const canResizeSidebar = () => innerWidth > 720;
applySidebarWidth(preferredSidebarWidth);
resizeHandle.addEventListener('pointerdown', (e) => {
  if (!canResizeSidebar() || e.button !== 0) return;
  e.preventDefault();
  resizeHandle.setPointerCapture(e.pointerId);
  sidebarDrag = {
    pointerId: e.pointerId,
    x: e.clientX,
    width: $('#taskSidebar').getBoundingClientRect().width,
    last: $('#taskSidebar').getBoundingClientRect().width,
  };
  shell.classList.add('sidebar-resizing');
});
resizeHandle.addEventListener('pointermove', (e) => {
  if (!sidebarDrag || sidebarDrag.pointerId !== e.pointerId) return;
  sidebarDrag.last = applySidebarWidth(sidebarDrag.width + e.clientX - sidebarDrag.x);
});
function finishSidebarDrag(e) {
  if (!sidebarDrag || sidebarDrag.pointerId !== e.pointerId) return;
  applySidebarWidth(sidebarDrag.last, true);
  sidebarDrag = null;
  shell.classList.remove('sidebar-resizing');
  if (resizeHandle.hasPointerCapture(e.pointerId)) resizeHandle.releasePointerCapture(e.pointerId);
}
resizeHandle.addEventListener('pointerup', finishSidebarDrag);
resizeHandle.addEventListener('pointercancel', finishSidebarDrag);
resizeHandle.addEventListener('lostpointercapture', finishSidebarDrag);
resizeHandle.addEventListener('dblclick', () => {
  if (canResizeSidebar()) applySidebarWidth(sidebarDefault, true);
});
resizeHandle.addEventListener('keydown', (e) => {
  if (!canResizeSidebar() || !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return;
  e.preventDefault();
  const width = parseInt(resizeHandle.getAttribute('aria-valuenow'), 10) || sidebarDefault;
  applySidebarWidth(
    e.key === 'Home'
      ? sidebarMin
      : e.key === 'End'
        ? sidebarMax()
        : width + (e.key === 'ArrowRight' ? 16 : -16),
    true,
  );
});
window.addEventListener('resize', () => {
  if (!sidebarDrag) applySidebarWidth(preferredSidebarWidth);
  resizeHandle.tabIndex = canResizeSidebar() ? 0 : -1;
});

resizeHandle.tabIndex = canResizeSidebar() ? 0 : -1;
$('#taskSearch').oninput = updateTasks;
$('#team').onchange = () => {
  teamHeader();
  resetAssetThumbs();
  if (selected) taskDrafts.set(selected, $('#msg').value);
  selected = null;
  $('#msg').value = '';
  renderAttachmentDrafts();
  renderReplyDraft();
  run = null;
  clearPreview();
  $('#assetList').innerHTML = '<div class="empty-state">Chưa có tệp.</div>';
  $('#flow').innerHTML = '<div class="empty-state">Chưa có luồng Team.</div>';
  $('#assetCount').textContent = '0 mục';
  $('#assetSummary').textContent = '0 tệp kết quả';
  $('#workspaceTabCount').textContent = '0';
  $('#allAssetCount').textContent = '0';
  $('#resumeTask').hidden = true;
  $('#msg').disabled = true;
  $('#sendButton').disabled = true;
  $('#stopRequest').hidden = true;
  $('#chat').innerHTML = '<div class="empty-state">Chọn task để bắt đầu.</div>';
  setTaskHeader(null, null);
  updateTasks();
  const t = tasks.find((t) => t.teamId === $('#team').value);
  if (t) selectTask(t.id);
};
async function refresh() {
  if (fetching || $('#employeeApp').hidden) return;
  fetching = true;
  try {
    tasks = await api('/tasks');
    updateTasks();
    await refreshRun();
  } catch (e) {
    if (!$('#employeeApp').hidden) toast(e.message);
  } finally {
    fetching = false;
  }
}
async function initialize() {
  const auth = await api('/auth');
  if (!auth.authenticated) {
    renderLogin();
    return;
  }
  adminView = auth.adminView === true;
  $('#authView').hidden = true;
  $('#employeeApp').hidden = false;
  if ($('#adminReturn')) {
    $('#adminReturn').hidden = !auth.adminView;
    $('#adminReturn').onclick = () => {
      setEmployeeAccountMenu(false);
      location.assign('/');
    };
  }
  $('#employeeName').textContent = auth.username + (auth.adminView ? ' · Admin' : '');
  $('#employeeInitial').textContent = auth.username.charAt(0).toUpperCase();
  teams = await api('/teams');
  $('#team').innerHTML = teams.map((t) => `<option value="${esc(t.id)}">${esc(t.name)}</option>`).join('');
  teamHeader();
  tasks = await api('/tasks');
  updateTasks();
  const t = tasks.find((t) => t.teamId === $('#team').value);
  if (t) await selectTask(t.id);
  else {
    clearPreview();
    $('#msg').disabled = true;
    $('.send').disabled = true;
  }
  clearInterval(timer);
  timer = setInterval(refresh, 4000);
  clearInterval(liveTimer);
  liveTimer = setInterval(refreshLive, 1000);
}
initialize().catch((e) => {
  renderLogin();
  $('#loginError').textContent = e.message;
});
