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
const labels = {
  running: 'Đang làm việc',
  idle: 'Chờ lệnh',
  paused: 'Tạm dừng',
  pausing: 'Đang tạm dừng',
  stopped: 'Đã dừng',
  completed: 'Hoàn tất',
  accepted: 'Đã nghiệm thu',
  reported: 'Chờ nghiệm thu',
  failed: 'Có lỗi',
  blocked: 'Bị chặn',
  rejected: 'Cần xử lý lại',
  pending: 'Chờ lệnh',
  cancelled: 'Đã hủy',
  incomplete: 'Chưa hoàn tất',
  interrupted: 'Đã gián đoạn',
};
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
$('#employeeLogout').onclick = async () => {
  await api('/logout', { method: 'POST' });
  renderLogin();
};
const selectedTeam = () => teams.find((t) => t.id === $('#team').value);
function groupTask(t) {
  if (['running', 'pausing'].includes(t.status)) return ['Đang làm việc', 'working'];
  if (['completed', 'failed', 'cancelled', 'stopped', 'incomplete'].includes(t.status))
    return ['Đã kết thúc', t.status === 'completed' ? 'done' : 'error'];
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
          ? `<section class="task-group"><div class="group-head"><span>${group}</span><span>${rows.length}</span></div>${rows.map((t) => `<button class="task-row ${selected === t.id ? 'is-active' : ''}" data-task="${esc(t.id)}" title="${esc(t.name)}" aria-current="${selected === t.id}"><span class="task-icon">${icon('chat')}</span><span class="task-state ${groupTask(t)[1]}"></span><span class="task-copy"><strong>${esc(t.name)}</strong><small>${esc(labels[t.status] || 'Chờ lệnh')}</small></span></button>`).join('')}</section>`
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
function renderRun() {
  if (!run) return;
  $('#selectedTaskHeading').textContent = run.name;
  $('#taskState') && ($('#taskState').textContent = labels[run.status] || 'Chờ lệnh');
  $('#taskState').textContent = labels[run.status] || 'Chờ lệnh';
  $('#liveStatus').textContent = run.status === 'running' ? 'LIVE' : 'Chờ lệnh';
  const signature = JSON.stringify([
    run.messages,
    run.steps,
    run.result,
    run.adminResult,
    run.error,
    run.requestStatus,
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
      `<article class="employee-report"><div class="report-top"><img src="${logos.harbor}" alt=""><div class="report-owner"><strong>Agent Harbor</strong><span class="report-status">${esc(labels[run.requestStatus] || labels[run.status] || 'Chờ lệnh')}</span></div><span class="report-time">${run.elapsed === null ? '' : '◷ ' + esc(run.elapsed) + ' giây đã chạy'}</span></div><div class="overview-heading"><div><strong>Tổng quan</strong><span class="view-only">Thông tin cần thiết</span></div><span>${completed}/${run.steps.length} mốc hoàn tất</span></div><div class="milestone-bar"><span style="width:${(completed / Math.max(1, run.steps.length)) * 100}%"></span></div><div class="milestones">${run.steps.map((s) => `<div><span class="${s.status === 'completed' ? 'milestone-check' : 'milestone-wait'}">${s.status === 'completed' ? '✓' : '●'}</span><span>${esc(s.title)}</span><small class="${s.status === 'completed' ? 'done' : 'ongoing'}">${esc(labels[s.status] || 'Chờ lệnh')}</small></div>`).join('')}</div><div class="report-tabs" role="tablist"><button id="resultTab" role="tab" aria-selected="${tab === 'result'}">Kết quả</button><button id="errorTab" role="tab" aria-selected="${tab === 'error'}">Chi tiết lỗi ${run.hasError ? '<span class="error-count">!</span>' : ''}</button></div><div id="resultPanel" class="report-result" ${tab === 'error' ? 'hidden' : ''}><div class="result-line"><strong>${esc(run.result.title)}</strong></div><p>${esc(run.result.description)}</p>${run.adminResult ? '<div class="admin-result-text">' + esc(run.adminResult) + '</div>' : ''}${run.files.length ? '<button class="result-open" id="openLatest">' + icon('play') + ' Xem kết quả</button>' : ''}</div><div id="errorPanel" class="report-errors" ${tab === 'result' ? 'hidden' : ''}>${run.error ? `<strong>${esc(run.error.title)}</strong><p>${esc(run.error.description)}</p><p>${esc(run.error.action)}</p>` : '<p>Không có lỗi được báo cáo.</p>'}<div class="error-note">${icon('lock')}Không hiện nhật ký kỹ thuật nội bộ.</div></div></article>`;
    $('#resultTab').onclick = () => setTab('result');
    $('#errorTab').onclick = () => setTab('error');
    if ($('#openLatest')) $('#openLatest').onclick = () => choose(run.files[0]?.id);
    if (wasBottom) chat.scrollTop = chat.scrollHeight;
  }
  renderFlow();
  if (chosen && !run.files.some((f) => f.id === chosen)) clearPreview();
  renderAssets();
  if (!chosen && run.files.length) choose(run.files[0].id);
  $('#msg').disabled = sending || !run.canSend || ['running', 'paused', 'pausing'].includes(run.status);
  $('#resumeTask').hidden = !run.canResume;
  $('.send').disabled = $('#msg').disabled;
}
function setTab(v) {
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
    step = 84 / Math.max(1, n - 1),
    x = (i) => 8 + i * step;
  let edges = '';
  for (let i = 1; i < n; i++) {
    const from = i === 1 ? 0 : 1;
    const activity = i === 1 ? run.status === 'running' : ['running', 'reported'].includes(nodes[i].status);
    edges += `<path class="edge ${anim && activity ? 'active' : ''}" d="M${x(from) * 6} 120 Q${(x(from) + x(i)) * 3} ${i % 2 ? 35 : 205} ${x(i) * 6} 120"/>`;
  }
  $('#flow').innerHTML =
    `<div class="floor"></div><svg class="flow-lines" viewBox="0 0 600 240" preserveAspectRatio="none">${edges}</svg>${nodes.map((m, i) => `<button class="flow-node ${m.provider === 'harbor' ? 'harbor-node' : m.role === 'leader' ? 'leader' : m.provider === 'gemini' ? 'anti' : m.provider === 'claude' ? 'claude' : 'client-node'}" style="left:${x(i)}%;top:52%;width:${Math.min(100, 600 / n)}px" ${i > 1 ? 'data-role="' + esc(m.id) + '"' : ''}><span class="char"><span class="head">${m.provider === 'client' ? icon('user') : `<img src="${logos[m.provider] || logos.harbor}" alt="">`}</span></span><span class="name">${esc(m.name)}</span><span class="node-state">${esc(labels[m.status] || 'Chờ lệnh')}</span></button>`).join('')}`;
  $('#flow')
    .querySelectorAll('[data-role]')
    .forEach((b) => (b.onclick = () => membersDialog(b.dataset.role)));
  $('#flowStatus').textContent =
    run.status === 'running' ? 'Luồng đang hoạt động' : 'Không có hoạt động hiện tại';
}
function renderAssets() {
  if (!run) return;
  let files = run.files || [];
  $('#assetCount').textContent = files.length + ' mục';
  $('#assetSummary').textContent = files.length + ' tệp kết quả';
  const rows = files.filter(
    (f) =>
      filter === 'all' ||
      (filter === 'media' && f.format !== 'web') ||
      (filter === 'web' && f.format === 'web'),
  );
  $('#assetList').innerHTML = rows
    .map(
      (a) =>
        `<button class="asset ${a.id === chosen ? 'selected' : ''}" data-file="${esc(a.id)}"><span class="thumb ${esc(a.format)}">${icon(a.format === 'video' ? 'play' : 'preview')}</span><span class="asset-meta"><span class="asset-title" style="display:block">${esc(a.name)}</span><span class="asset-sub" style="display:block">${esc(a.format.toUpperCase())} · ${Math.round(a.size / 1024)} KB</span></span></button>`,
    )
    .join('');
  if ((filter === 'code' || filter === 'all') && Number.isInteger(run.changeCount) && run.changeCount > 0)
    $('#assetList').insertAdjacentHTML(
      'beforeend',
      `<button class="asset" id="codeSummary"><span class="thumb code">${icon('code')}</span><span class="asset-meta"><span class="asset-title">Thay đổi mã nguồn</span><span class="asset-sub">${run.changeCount} tệp thay đổi · chỉ tóm tắt</span></span></button>`,
    );
  if (!$('#assetList').children.length)
    $('#assetList').innerHTML = '<div class="empty-state">Chưa có kết quả thuộc nhóm này.</div>';
  $('#assetList')
    .querySelectorAll('[data-file]')
    .forEach((b) => (b.onclick = () => choose(b.dataset.file)));
  if ($('#codeSummary'))
    $('#codeSummary').onclick = () => {
      clearPreview();
      $('#typeLabel').textContent = 'CODE';
      $('#previewName').textContent = 'Tóm tắt thay đổi';
      $('#previewTitle').textContent = `${run.changeCount} tệp có thay đổi`;
      $('#previewMeta').textContent = 'Không hiển thị mã nguồn, đường dẫn hay lệnh nội bộ.';
      $('#screen').innerHTML =
        `<div class="filtered-preview"><strong>${run.changeCount} tệp thay đổi</strong><p>Chỉ tóm tắt thay đổi được phép.</p></div>`;
    };
}
function clearPreview() {
  if (objectUrl) URL.revokeObjectURL(objectUrl);
  objectUrl = null;
  chosen = null;
  $('#download').disabled = true;
  $('#screen').replaceChildren();
  $('#previewName').textContent = 'Chưa chọn tệp';
  $('#previewTitle').textContent = 'Chưa có kết quả';
  $('#previewMeta').textContent = 'Chọn tệp được chia sẻ.';
  $('#typeLabel').textContent = 'KẾT QUẢ';
}
async function choose(id) {
  if (!run) return;
  const f = run.files.find((x) => x.id === id);
  if (!f) return;
  clearPreview();
  chosen = id;
  const path = '/api/employee/tasks/' + urlId(run.id) + '/files/' + urlId(id),
    screen = $('#screen');
  $('#typeLabel').textContent = f.format.toUpperCase();
  $('#previewName').textContent = f.name;
  $('#previewTitle').textContent = f.name;
  $('#previewMeta').textContent = f.format.toUpperCase() + ' · ' + Math.round(f.size / 1024) + ' KB';
  $('#download').disabled = f.format === 'web';
  if (f.format === 'web') {
    const frame = document.createElement('iframe');
    frame.setAttribute('sandbox', '');
    frame.title = f.name;
    frame.src = path + '/web';
    screen.append(frame);
  } else if (f.format === 'video' || f.format === 'audio') {
    const node = document.createElement(f.format);
    node.controls = true;
    node.preload = 'metadata';
    node.src = path + '/stream';
    screen.append(node);
  } else if (f.format === 'image') {
    const img = new Image();
    img.alt = f.name;
    img.src = path + '/stream';
    screen.append(img);
  } else {
    screen.innerHTML = '<div class="empty-state">Tải xuống để mở tài liệu.</div>';
  }
  renderAssets();
}
$('#download').onclick = async () => {
  const f = run?.files.find((x) => x.id === chosen);
  if (!f || f.format === 'web') return;
  const id = run.id;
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
};
$('#review').onclick = () => {
  $('#msg').focus();
};
$('#expand').onclick = () =>
  $('#screen')
    .requestFullscreen?.()
    .catch(() => {});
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
$('#viewAll').onclick = () => $('#tabs [data-filter=all]').click();
$('#history').onclick = () => $('#chat').scrollTo({ top: 0, behavior: 'smooth' });
$('#attach').hidden = true;
function requestAdminResume(taskId) {
  if (!adminView) return;
  $('#dialogTitle').textContent = 'Xác thực để tiếp tục';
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
function membersDialog(id) {
  const t = selectedTeam(),
    m = t?.members.find((m) => m.id === id) || t?.members[0];
  $('#dialogTitle').textContent = 'Thành viên Team';
  $('#dialogContent').innerHTML =
    `<div class="readonly">${icon('lock')} Chỉ xem vai trò được quản trị viên chia sẻ</div><div class="members-list">${(t?.members || []).map((a) => `<div class="member-row"><img src="${logos[a.provider] || logos.harbor}"><div class="member-text"><strong>${esc(a.name)}</strong><p>${a.role === 'leader' ? 'Leader' : 'Worker'}</p></div><button data-md="${esc(a.id)}">Vai trò MD</button></div>`).join('')}</div>${m ? `<div class="role-panel"><strong>Vai trò MD</strong><pre>${esc(m.roleMd)}</pre></div>` : ''}`;
  $('#dialogContent')
    .querySelectorAll('[data-md]')
    .forEach((b) => (b.onclick = () => membersDialog(b.dataset.md)));
  $('#drawer').classList.add('open');
}
$('#memberButton').onclick = () => membersDialog();
$('#closeDrawer').onclick = () => $('#drawer').classList.remove('open');
$('#drawer').onclick = (e) => {
  if (e.target.id === 'drawer') e.currentTarget.classList.remove('open');
};
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') $('#drawer').classList.remove('open');
});
$('#sideNew').onclick = () => {
  $('#dialogTitle').textContent = 'Tạo task mới';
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
    $('#adminReturn').onclick = () => location.assign('/');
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
