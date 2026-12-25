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
let resultPane = 'review';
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
  setEmployeeAccountMenu(false);
  if ($('#teamMembersDialog')?.open) $('#teamMembersDialog').close();
  adminView = false;
  sending = false;
  ++epoch;
  clearInterval(timer);
  timer = null;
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
  const railCollapsed = $('#workspaceShell').classList.contains('tasks-collapsed');
  const preferredLeft = railCollapsed ? anchor.right + 7 : anchor.left;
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
function updateTasks() {
  const g = $('#taskGroups'),
    q = $('#taskSearch').value.toLocaleLowerCase();
  const items = tasks.filter((t) => t.teamId === $('#team').value && t.name.toLocaleLowerCase().includes(q));
  g.innerHTML =
    ['Đang làm việc', 'Chờ lệnh', 'Đã kết thúc']
      .map((group) => {
        const rows = items.filter((t) => groupTask(t)[0] === group);
        return rows.length
          ? `<section class="task-group"><div class="group-head"><span>${group}</span><span>${rows.length}</span></div>${rows.map((t) => `<button class="task-row ${selected === t.id ? 'is-active' : ''}" data-task="${esc(t.id)}" data-tone="${sessionTone(t.status)}" title="${esc(t.name)}" aria-current="${selected === t.id}"><span class="task-icon">${icon('chat')}</span><span class="task-state ${groupTask(t)[1]}"></span><span class="task-copy"><strong>${esc(t.name)}</strong><small>${esc(sessionLabels[t.status] || 'Chờ lệnh')}</small></span></button>`).join('')}</section>`
          : '';
      })
      .join('') || '<div class="task-empty">Chưa có task</div>';
  g.querySelectorAll('[data-task]').forEach((b) => (b.onclick = () => selectTask(b.dataset.task)));
}
function teamHeader() {
  const t = selectedTeam();
  $('#memberCount').textContent = (t?.members.length || 0) + ' thành viên';
  $('.avatars').innerHTML = (t?.members || [])
    .slice(0, 3)
    .map((m) => `<span><img src="${logos[m.provider] || logos.harbor}" alt=""></span>`)
    .join('');
  $('.side-title-text p').textContent = t?.name || 'Chưa có Team';
  $('#taskBreadcrumb').textContent = t ? 'Task đang chọn · ' + t.name : 'Chưa được cấp Team';
  $('#sideNew').disabled = !t?.canCreate;
}
async function selectTask(id) {
  selected = id;
  tab = 'result';
  $('#assetSearch').value = '';
  run = null;
  chosen = null;
  currentSignature = '';
  ++epoch;
  $('#chat').innerHTML = '<div class="empty-state">Đang tải task…</div>';
  clearPreview();
  updateTasks();
  await refreshRun();
}
async function refreshRun() {
  if (!selected) return;
  const id = selected,
    version = epoch;
  try {
    const data = await api('/tasks/' + urlId(id));
    if (id !== selected || version !== epoch) return;
    run = data;
    renderRun();
  } catch (e) {
    if (version === epoch) $('#chat').innerHTML = `<div class="empty-state">${esc(e.message)}</div>`;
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
  $('#resultsHeadingTitle').textContent = workspace ? 'Workspace kết quả' : 'Review kết quả gần nhất';
  $('#resultsHeadingSubtitle').textContent = workspace
    ? 'Tất cả sản phẩm của phiên'
    : 'Media · Code · Web preview';
  $('#reviewHeaderStatus').hidden = workspace;
  $('#workspaceHeaderStatus').hidden = !workspace;
  const toggle = $('#workspacePaneTab');
  toggle.setAttribute('aria-pressed', String(workspace));
  toggle.title = workspace ? 'Về Review kết quả' : 'Workspace kết quả';
  toggle.setAttribute('aria-label', toggle.title);
}
$('#workspacePaneTab').onclick = () => setResultPane(resultPane === 'workspace' ? 'review' : 'workspace');
function resultMarkup() {
  const parts = run.adminResultParts || [];
  if (!parts.length)
    return run.adminResult ? '<div class="admin-result-text">' + esc(run.adminResult) + '</div>' : '';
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
function renderRun() {
  if (!run) return;
  $('#selectedTaskHeading').textContent = run.name;
  $('#taskState').textContent = sessionLabels[run.status] || 'Chờ lệnh';
  $('#taskState').parentElement.dataset.tone = sessionTone(run.status);
  $('#liveStatus').textContent = sessionLabels[run.status] || 'Chờ lệnh';
  $('#liveStatus').dataset.tone = sessionTone(run.status);
  const issue = Boolean(run.hasError && run.error);
  if (!issue && tab === 'error') tab = 'result';
  const signature = JSON.stringify([
    run.messages,
    run.steps,
    run.result,
    run.adminResult,
    run.adminResultParts,
    run.error,
    run.requestStatus,
    run.status,
    issue,
    run.elapsed,
    run.files,
  ]);
  if (signature !== currentSignature) {
    currentSignature = signature;
    const chat = $('#chat'),
      wasBottom = chat.scrollTop + chat.clientHeight >= chat.scrollHeight - 24;
    const completed = run.steps.filter((s) => s.status === 'completed').length;
    chat.innerHTML =
      run.messages
        .map((m) => `<div class="message user"><div class="bubble">${esc(m.text)}</div></div>`)
        .join('') +
      `<article class="employee-report"><div class="report-top"><img src="${logos.harbor}" alt=""><div class="report-owner"><strong>Agent Harbor</strong><span class="report-status" role="status" data-tone="${reportTone(run)}">${esc(reportLabel(run))}</span></div><span class="report-time"><svg class="icon" aria-hidden="true" viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg><strong>Thống kê: ${esc(durationLabel(run.elapsed))}</strong></span></div><div class="overview-heading"><div><strong>Tổng quan</strong></div><strong class="milestone-count">${completed}/${run.steps.length} mốc đã hoàn tất</strong></div><div class="milestone-bar"><span style="width:${(completed / Math.max(1, run.steps.length)) * 100}%"></span></div><div class="milestones">${run.steps.map((s) => `<div data-tone="${stepTone(s.status, run.requestStatus)}"><span class="milestone-status-icon">${toneGlyph(stepTone(s.status, run.requestStatus))}</span><span>${esc(s.title)}</span><small class="milestone-state-label">${esc(labels[s.status] || 'Chưa bắt đầu')}</small></div>`).join('')}</div><div class="report-tabs" role="tablist"><button id="resultTab" role="tab" aria-selected="${tab === 'result'}">Kết quả</button><button id="errorTab" role="tab" aria-selected="${tab === 'error'}" ${issue ? '' : 'disabled aria-disabled="true"'}>Chi tiết lỗi ${issue ? '<span class="error-count">!</span>' : ''}</button></div><div id="resultPanel" class="report-result" ${tab === 'error' ? 'hidden' : ''}><div class="result-line"><strong>${esc(run.result.title)}</strong></div><p>${esc(run.result.description)}</p>${resultMarkup()}${run.files.length && !(run.adminResultParts || []).some((p) => p.fileId) ? '<button class="result-open" id="openLatest">' + icon('play') + ' Xem kết quả</button>' : ''}</div><div id="errorPanel" class="report-errors" ${tab === 'result' ? 'hidden' : ''}>${run.error ? `<strong>${esc(run.error.title)}</strong><p>${esc(run.error.description)}</p><p>${esc(run.error.action)}</p>` : '<p>Không có lỗi được báo cáo.</p>'}<div class="error-note">${icon('lock')}Không hiện nhật ký kỹ thuật nội bộ.</div></div></article>`;
    $('#resultTab').onclick = () => setTab('result');
    $('#errorTab').onclick = issue ? () => setTab('error') : null;
    if ($('#openLatest'))
      $('#openLatest').onclick = () => {
        const id = run.files[0]?.id;
        choose(id);
        openMediaViewer(id);
      };
    chat.querySelectorAll('[data-result-file]').forEach(
      (b) =>
        (b.onclick = () => {
          choose(b.dataset.resultFile);
          openMediaViewer(b.dataset.resultFile);
        }),
    );
    if (wasBottom) chat.scrollTop = chat.scrollHeight;
  }
  renderFlow();
  if (chosen && chosen !== 'code-summary' && !run.files.some((f) => f.id === chosen)) clearPreview();
  renderAssets();
  if (!chosen && run.files.length) choose(run.files[0].id, false);
  $('#msg').disabled = sending || !run.canSend || ['running', 'paused', 'pausing'].includes(run.status);
  $('#resumeTask').hidden = !run.canResume;
  $('.send').disabled = $('#msg').disabled;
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
function renderAssets() {
  if (!run) return;
  let files = run.files || [];
  const normalized = (v) =>
    String(v || '')
      .normalize('NFD')
      .replace(/\p{Diacritic}/gu, '')
      .toLocaleLowerCase();
  const query = normalized($('#assetSearch').value.trim());
  const match = (f) => normalized(f.name).includes(query);
  const rows = files.filter(
    (f) =>
      match(f) &&
      (filter === 'all' ||
        (filter === 'media' && f.format !== 'web') ||
        (filter === 'web' && f.format === 'web')),
  );
  const filtering = query || filter !== 'all';
  $('#workspaceTabCount').textContent = files.length;
  $('#allAssetCount').textContent = files.length;
  $('#assetCount').textContent = (filtering ? rows.length + '/' + files.length : files.length) + ' mục';
  $('#assetSummary').textContent = filtering
    ? 'Tìm thấy ' + rows.length + '/' + files.length + ' tệp'
    : files.length + ' tệp kết quả';
  $('#assetList').innerHTML = rows
    .map(
      (a) =>
        `<button class="asset ${a.id === chosen ? 'selected' : ''}" data-file="${esc(a.id)}"><span class="thumb ${esc(a.format)}">${icon(a.format === 'video' ? 'play' : 'preview')}</span><span class="asset-meta"><span class="asset-title" style="display:block">${esc(a.name)}</span><span class="asset-sub" style="display:block">${esc(a.format.toUpperCase())} · ${Math.round(a.size / 1024)} KB</span></span></button>`,
    )
    .join('');
  if (
    (filter === 'code' || filter === 'all') &&
    (!query || normalized('Thay đổi mã nguồn code changes').includes(query)) &&
    Number.isInteger(run.changeCount) &&
    run.changeCount > 0
  )
    $('#assetList').insertAdjacentHTML(
      'beforeend',
      `<button class="asset" id="codeSummary"><span class="thumb code">${icon('code')}</span><span class="asset-meta"><span class="asset-title">Thay đổi mã nguồn</span><span class="asset-sub">${run.changeCount} tệp thay đổi · chỉ tóm tắt</span></span></button>`,
    );
  $('#assetList').classList.toggle('is-empty', !$('#assetList').children.length);
  if (!$('#assetList').children.length) {
    const emptyTitle = query
      ? 'Không tìm thấy tệp'
      : filter === 'web'
        ? 'Chưa có web preview'
        : filter === 'media'
          ? 'Chưa có media'
          : filter === 'code'
            ? 'Chưa có thay đổi mã nguồn'
            : 'Chưa có kết quả';
    const emptyHelp = query
      ? 'Thử tìm với từ khóa khác.'
      : filter !== 'all'
        ? 'Thử chọn loại kết quả khác.'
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
    .forEach((b) => {
      b.onclick = (e) => {
        choose(b.dataset.file);
        if (e.target.closest('.thumb.video,.thumb.audio')) openMediaViewer(b.dataset.file);
      };
      b.ondblclick = () => {
        choose(b.dataset.file);
        openMediaViewer(b.dataset.file);
      };
    });
  if ($('#codeSummary'))
    $('#codeSummary').onclick = () => {
      clearPreview();
      chosen = 'code-summary';
      setResultPane('review');
      $('#typeLabel').textContent = 'CODE';
      $('#previewKindIcon').innerHTML = icon('code');
      $('#previewName').textContent = 'Tóm tắt thay đổi';
      $('#previewTitle').textContent = `${run.changeCount} tệp có thay đổi`;
      $('#previewMeta').textContent = 'Không hiển thị mã nguồn, đường dẫn hay lệnh nội bộ.';
      $('#screen').innerHTML =
        `<div class="filtered-preview"><strong>${run.changeCount} tệp thay đổi</strong><p>Chỉ tóm tắt thay đổi được phép.</p></div>`;
    };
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
    $('#expand').disabled = !['image', 'video', 'audio', 'web'].includes(f.format);
    $('#screen').append(createMedia(f, run.id));
  }
  if (focusPane) setResultPane('review');
  renderAssets();
}
function openMediaViewer(id = chosen, preservePlayback = false) {
  const f = run?.files.find((x) => x.id === id);
  if (!f || !['image', 'video', 'audio', 'web'].includes(f.format)) return;
  const taskId = run.id;
  const inline = chosen === id ? $('#screen').querySelector('video,audio') : null;
  const saved = playbackState(inline);
  inline?.pause();
  viewerTransfer = inline ? { taskId, fileId: id, inline, saved } : null;
  releaseMedia($('#mediaDialogStage'));
  if (!mediaDialog.open) mediaDialog.showModal();
  $('#mediaDialogTitle').textContent = f.name;
  $('#mediaDialogMeta').textContent = fileMeta(f);
  $('#mediaDialogDownload').hidden = f.format === 'web';
  $('#mediaDialogDownload').onclick = () => downloadAsset(f, taskId);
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
$('#review').onclick = () => {
  $('#msg').focus();
};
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
  $('#tabs [data-filter=all]').click();
};
$('#history').onclick = () => $('#chat').scrollTo({ top: 0, behavior: 'smooth' });
$('#attach').hidden = true;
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
$('#chatForm').onsubmit = async (e) => {
  e.preventDefault();
  const input = $('#msg'),
    text = input.value.trim();
  if (!selected || !text || !run?.canSend || sending) return;
  const id = selected;
  sending = true;
  input.disabled = true;
  $('.send').disabled = true;
  try {
    await api('/tasks/' + urlId(id) + '/messages', {
      method: 'POST',
      body: JSON.stringify({ prompt: text }),
    });
    if (selected === id) input.value = '';
    await refreshRun();
  } catch (e) {
    if (e.code === 'SUDO_PASSWORD_REQUIRED' && adminView) requestAdminResume(id);
    else toast(e.message);
  } finally {
    sending = false;
    if (run) renderRun();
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
            '</strong><small>' +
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
      '<div class="team-member-detail-head"><div class="team-member-detail-name"><h3>' +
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
function collapse() {
  const hidden = shell.classList.contains('tasks-collapsed');
  $('#collapseTasks').setAttribute('aria-expanded', String(!hidden));
  $('#collapseTasks').title = hidden ? 'Mở danh sách task' : 'Thu gọn';
}
$('#collapseTasks').onclick = () => {
  shell.classList.toggle('tasks-collapsed');
  collapse();
};
if (innerWidth <= 720) shell.classList.add('tasks-collapsed');
collapse();
$('#taskSearch').oninput = updateTasks;
$('#team').onchange = () => {
  teamHeader();
  selected = null;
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
  $('.send').disabled = true;
  $('#chat').innerHTML = '<div class="empty-state">Chọn task để bắt đầu.</div>';
  $('#selectedTaskHeading').textContent = 'Chọn task làm việc';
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
  timer = setInterval(refresh, 2500);
}
initialize().catch((e) => {
  renderLogin();
  $('#loginError').textContent = e.message;
});
