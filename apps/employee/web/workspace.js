import { storedZip } from './zip-store.js';
import { teamBrowserEnabled } from './team-browser-feature.js';
import { mountTeamBrowserPanel } from './team-browser-panel.js';
import { employeeNeedsUserAcceptance } from './team-request-review.js';
import { bindTeamCommands } from './team-command-input.js';
import { bindMobileSessionSwipe } from './mobile-session-swipe.js';
import { enableDialogLightDismiss } from './dialog-light-dismiss.js';
const $ = (id) => document.querySelector(id);
const mobileWorkspace = matchMedia('(max-width:720px)');
let mobilePanel = null;
const draftImageUrls = new Map();
const agentProbes = new Map();
const teamCommands = bindTeamCommands($('#msg'),{showExact:true});
const esc = (value) =>
  String(value ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );
document.documentElement.dataset.inputModality = 'pointer';
document.addEventListener('pointerdown', () => { document.documentElement.dataset.inputModality = 'pointer'; }, true);
document.addEventListener('keydown', e => {
  if (['Tab','ArrowUp','ArrowDown','ArrowLeft','ArrowRight','Home','End','Enter',' '].includes(e.key))
    document.documentElement.dataset.inputModality = 'keyboard';
}, true);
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
  'needs-review': 'Cần nghiệm thu',
  interrupted: 'Đã ngắt',
};
const sessionLabels = { ...labels, running: 'Đang xử lý', completed: 'Chờ lệnh', failed: 'Lỗi' };
function sessionTone(state) {
  if (state === 'running') return 'processing';
  if (['idle', 'completed', 'accepted'].includes(state)) return 'complete';
  if (['stopped', 'paused', 'pausing', 'hibernated', 'blocked', 'reported', 'incomplete'].includes(state))
    return 'warning';
  if (['failed', 'rejected', 'interrupted'].includes(state)) return 'error';
  return 'neutral';
}
function reportTone(value) {
  if(employeeNeedsUserAcceptance(value))return 'warning';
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
  if(employeeNeedsUserAcceptance(value))return 'Cần nghiệm thu';
  if (value.requestStatus === 'running') return 'Đang xử lý yêu cầu';
  if (value.directResult && value.requestStatus === 'completed') return 'Đã có kết quả trực tiếp';
  if (reportTone(value) === 'error') return 'Có lỗi';
  return labels[value.requestStatus] || 'Chưa bắt đầu';
}
function stepTone(state, requestState) {
  if(state==='needs-review')return 'warning';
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
  replyDrafts = new Map(),
  fileReplyDrafts = new Map();
let anim = true,
  adminView = false,
  sending = false;
const urlId = (v) => encodeURIComponent(v);
let browserPanel = null;
function closeBrowserPanel(){ browserPanel?.dispose(); browserPanel=null; }
if(teamBrowserEnabled){$('#employeeBrowser').hidden=false;$('#employeeBrowser').style.removeProperty('display');}
$('#employeeBrowser').onclick = () => {
  if(!teamBrowserEnabled)return;
  if(browserPanel){closeBrowserPanel();return;}
  if(!selected||!run?.canSend)return;
  setMobilePanel(null,{focus:false});
  browserPanel=mountTeamBrowserPanel($('.workspace-content .grid'),{
    api, endpoint:'/tasks/'+urlId(selected)+'/browser', streamEndpoint:'/api/employee/tasks/'+urlId(selected)+'/browser/stream',
    onClose:()=>{browserPanel=null;$('#employeeBrowser').setAttribute('aria-pressed','false');},
    onAsk:()=>{if(matchMedia('(max-width:900px)').matches)closeBrowserPanel();const input=$('#msg');if(!input.disabled){if(!input.value)input.value='Dùng Browser của task này để ';input.focus();input.dispatchEvent(new Event('input',{bubbles:true}));}}
  });
  $('#employeeBrowser').setAttribute('aria-pressed','true');
};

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
  const t = $('#toast'), drawer = $('#drawer');
  // Keep archive and task errors visible above the new native modal backdrop.
  const owner = drawer.open ? drawer : document.body;
  if (t.parentElement !== owner) owner.append(t);
  t.textContent = text;
  t.classList.add('on');
  clearTimeout(t.timer);
  t.timer = setTimeout(() => t.classList.remove('on'), 2800);
}
function renderLogin() {
  closeBrowserPanel();
  setMobilePanel(null,{focus:false});
  setTaskHeader(null, null);
  closeTaskMenu();
  closeAttachmentMenu();
  taskListSignature = '';
  taskPins.clear();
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
  agentProbes.clear();
  attachmentDrafts.clear();
  releaseDraftImageUrls([]);
  $('#employeeDraftImageDialog')?.close();
  statusSnapshots.clear();
  historyTabs.clear();
  replyDrafts.clear();
  fileReplyDrafts.clear();
  $('#employeeApp').hidden = true;
  $('#authView').hidden = false;
  run = null;
  selected = null;
  resetFlowLayout();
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
  if (t.status === 'running') return ['Đang xử lý', 'working'];
  if (['paused', 'pausing', 'stopped', 'hibernated'].includes(t.status)) return ['Tạm dừng', 'paused'];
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
let employeeTaskMenuAnchor = null, taskListSignature = '', pinStorageKey = '', taskStatusFilter = '';
const taskPins = new Set(), taskActionsInFlight = new Set();
function closeTaskMenu(restore = false) {
  $('#employeeTaskMenu').hidden = true;
  employeeTaskMenuAnchor?.setAttribute('aria-expanded', 'false');
  if (restore && employeeTaskMenuAnchor?.isConnected) employeeTaskMenuAnchor.focus({ preventScroll: true });
  employeeTaskMenuAnchor = null;
}
function positionTaskMenu() {
  const menu = $('#employeeTaskMenu'), anchor = employeeTaskMenuAnchor;
  if (menu.hidden || !anchor?.isConnected) return;
  const r = anchor.getBoundingClientRect();
  menu.style.left = Math.max(8, Math.min(innerWidth - menu.offsetWidth - 8, r.right - menu.offsetWidth)) + 'px';
  menu.style.top = Math.max(8, Math.min(innerHeight - menu.offsetHeight - 8, r.bottom + 5)) + 'px';
}
function keepTaskPins() {
  if (!pinStorageKey) return;
  try { localStorage.setItem(pinStorageKey, JSON.stringify([...taskPins].slice(0, 200))); } catch {}
}
function taskCreatedTime(at) {
  const date = new Date(at);
  if (!at || !Number.isFinite(date.getTime())) return '';
  return date.toLocaleTimeString('vi-VN',{hour:'2-digit',minute:'2-digit',hour12:false}) + ' · ' + date.toLocaleDateString('vi-VN',{day:'2-digit',month:'2-digit'}).replace('/', '-');
}
function taskCreatedMarkup(at) {
  const value=taskCreatedTime(at);
  return value ? '<time class="task-created-time" datetime="'+esc(new Date(at).toISOString())+'" title="Tạo lúc '+esc(value)+'">'+esc(value)+'</time>' : '';
}
function updateTasks() {
  const g = $('#taskGroups'), q = $('#taskSearch').value.toLocaleLowerCase();
  const matching = tasks.filter((t) => t.teamId === $('#team').value && t.name.toLocaleLowerCase().includes(q));
  const counts = {waiting:0,working:0,paused:0};
  for(const task of matching) {
    const state=groupTask(task)[1];
    if(Object.hasOwn(counts,state)) counts[state]++;
  }
  for(const button of $('#taskStatusFilters').querySelectorAll('[data-task-filter]')) {
    const count=button.querySelector('.task-filter-count'), number=counts[button.dataset.taskFilter];
    if(count.textContent!==String(number)) {
      count.textContent=String(number); count.setAttribute('aria-label',number+' task');
    }
  }
  const items=matching.filter(t=>!taskStatusFilter||groupTask(t)[1]===taskStatusFilter);
  const signature = JSON.stringify([items, counts, taskStatusFilter, selected, [...taskPins], [...taskActionsInFlight]]);
  if (signature === taskListSignature) return;
  taskListSignature = signature;
  closeTaskMenu();
  const groups = ['Đã ghim', 'Đang xử lý', 'Chờ lệnh', 'Tạm dừng', 'Đã kết thúc'];
  const rowMarkup = (t) => `<div class="task-row-wrap"><button class="task-row ${selected === t.id ? 'is-active' : ''}" data-task="${esc(t.id)}" data-tone="${sessionTone(t.status)}" title="${esc(t.name)}" aria-current="${selected === t.id}"><span class="task-icon">${icon(taskIcon(t.name))}</span><span class="task-copy"><strong>${esc(t.name)}</strong><span class="task-meta"><small class="task-status-badge"><span class="task-state ${groupTask(t)[1]}" aria-hidden="true"></span>${esc(sessionLabels[t.status] || 'Chờ lệnh')}</small>${taskCreatedMarkup(t.createdAt)}</span></span></button><button type="button" class="task-row-more" data-task-menu="${esc(t.id)}" aria-haspopup="menu" aria-expanded="false" aria-label="Thao tác ${esc(t.name)}" title="Thao tác task" ${taskActionsInFlight.has(t.id) ? 'disabled' : ''}>${icon('more')}</button></div>`;
  g.innerHTML = groups.map((group) => {
    const rows = items.filter((t) => group === 'Đã ghim' ? taskPins.has(t.id) : !taskPins.has(t.id) && groupTask(t)[0] === group);
    return rows.length ? `<section class="task-group"><div class="group-head"><span>${group}</span><span>${rows.length}</span></div>${rows.map(rowMarkup).join('')}</section>` : '';
  }).join('') || '<div class="task-empty">'+(taskStatusFilter || q ? 'Không có task phù hợp' : 'Chưa có task')+'</div>';
  g.querySelectorAll('[data-task]').forEach((b) => (b.onclick = () => selectTask(b.dataset.task)));
  g.querySelectorAll('[data-task-menu]').forEach((b) => (b.onclick = () => openTaskMenu(b)));
}
function openTaskMenu(anchor) {
  if (employeeTaskMenuAnchor === anchor && !$('#employeeTaskMenu').hidden) return closeTaskMenu(true);
  closeTaskMenu();
  const task = tasks.find((t) => t.id === anchor.dataset.taskMenu);
  if (!task) return;
  const resumable = ['paused','stopped','hibernated','failed','completed'].includes(task.status);
  const items = [
    ['pin', taskPins.has(task.id) ? 'unpin' : 'pin', taskPins.has(task.id) ? 'Bỏ ghim' : 'Ghim', false],
    [resumable ? 'resume' : 'pause', resumable ? 'resume' : 'pause', resumable ? 'Tiếp tục' : 'Tạm dừng', resumable ? !task.canResume : !task.canPause],
    ['archive', 'archive', 'Lưu trữ', !task.canArchive],
    ['delete', 'delete', 'Xóa', !task.canManage],
  ];
  const menu = $('#employeeTaskMenu');
  menu.innerHTML = items.map(([action,glyph,label,disabled]) => `<button type="button" role="menuitem" data-action="${action}" ${action === 'delete' ? 'class="task-delete-action"' : ''} ${disabled ? 'disabled' : ''}>${icon(glyph)}<span>${label}</span></button>`).join('');
  employeeTaskMenuAnchor = anchor;
  anchor.setAttribute('aria-expanded', 'true');
  menu.hidden = false;
  positionTaskMenu();
  menu.querySelectorAll('button').forEach((b) => (b.onclick = () => {
    const action = b.dataset.action;
    closeTaskMenu(true);
    handleTaskAction(task.id, action);
  }));
  menu.querySelector('button:not(:disabled)')?.focus({ preventScroll: true });
}
$('#employeeTaskMenu').addEventListener('keydown', (e) => {
  if (e.key === 'Escape') { e.preventDefault(); closeTaskMenu(true); return; }
  if (!['ArrowUp','ArrowDown','Home','End'].includes(e.key)) return;
  e.preventDefault();
  const buttons = [...$('#employeeTaskMenu').querySelectorAll('button:not(:disabled)')];
  const i = buttons.indexOf(document.activeElement);
  buttons[e.key === 'Home' ? 0 : e.key === 'End' ? buttons.length - 1 : (i + (e.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length]?.focus();
});
document.addEventListener('pointerdown', (e) => {
  if (!$('#employeeTaskMenu').hidden && !$('#employeeTaskMenu').contains(e.target) && !employeeTaskMenuAnchor?.contains(e.target)) closeTaskMenu();
});
window.addEventListener('resize', () => closeTaskMenu());
document.addEventListener('scroll', () => {
  if ($('#employeeTaskMenu').hidden || !employeeTaskMenuAnchor?.isConnected) return;
  const box = employeeTaskMenuAnchor.getBoundingClientRect();
  if (box.bottom <= 0 || box.top >= innerHeight || box.right <= 0 || box.left >= innerWidth) closeTaskMenu();
  else positionTaskMenu();
}, true);
async function reloadTaskList() {
  tasks = await api('/tasks');
  updateTasks();
  if (selected && !tasks.some((t) => t.id === selected)) {
    $('#team').dispatchEvent(new Event('change', { bubbles: true }));
  } else await refreshRun();
}
async function handleTaskAction(id, action) {
  const task = tasks.find((t) => t.id === id);
  if (!task || taskActionsInFlight.has(id)) return;
  if (action === 'pin') {
    if (taskPins.has(id)) taskPins.delete(id); else taskPins.add(id);
    keepTaskPins(); updateTasks(); return;
  }
  let confirmName;
  if (action === 'pause' && (!task.canPause || !confirm('Tạm dừng task này? Lịch sử được giữ để tiếp tục.'))) return;
  if (action === 'archive' && (!task.canArchive || !confirm('Lưu trữ task này? Lịch sử và kết quả được giữ lại.'))) return;
  if (action === 'resume' && !task.canResume) return;
  if (action === 'delete') {
    if (!task.canManage) return;
    confirmName = prompt('Xóa vĩnh viễn task, lịch sử và tệp do ứng dụng quản lý. Nhập đúng tên task để xác nhận: ' + task.name);
    if (confirmName === null) return;
    if (confirmName !== task.name) return toast('Tên xác nhận không khớp.');
  }
  taskActionsInFlight.add(id); updateTasks();
  try {
    await api('/tasks/' + urlId(id) + (action === 'delete' ? '' : '/' + action), {
      method: action === 'delete' ? 'DELETE' : 'POST',
      ...(action === 'delete' ? { body: JSON.stringify({ confirmName }) } : {}),
    });
    if (action === 'delete') {
      taskPins.delete(id); keepTaskPins(); taskDrafts.delete(id); attachmentDrafts.delete(id);
      if(selected===id)renderAttachmentDrafts();
    }
    toast({ pause: 'Đã tạm dừng task.', resume: 'Đã yêu cầu tiếp tục task.', archive: 'Đã lưu trữ task.', delete: 'Đã xóa task.' }[action]);
    await reloadTaskList();
  } catch (error) {
    if (action === 'resume' && error.code === 'SUDO_PASSWORD_REQUIRED' && adminView) toast('Xác thực Full access + sudo tại Thông tin máy chủ (Admin).');
    else toast(error.message);
  } finally { taskActionsInFlight.delete(id); updateTasks(); }
}
async function openTaskArchives() {
  if(mobilePanel==='tasks')setMobilePanel(null,{focus:false});
  closeTaskMenu();
  const teamId = $('#team').value;
  $('#dialogTitle').textContent = 'Task lưu trữ';
  $('#dialogSubtitle').textContent = 'Lịch sử task của Team';
  $('#dialogContent').innerHTML = '<p class="small">Đang tải…</p>';
  if (!$('#drawer').open) $('#drawer').showModal();
  try {
    const rows = (await api('/archives')).filter((row) => row.teamId === teamId);
    if ($('#dialogTitle').textContent !== 'Task lưu trữ') return;
    $('#dialogContent').innerHTML = rows.length ? rows.map((row) =>
      `<article class="employee-archive-row"><strong>${esc(row.name)}</strong><small>${esc(new Date(row.archivedAt).toLocaleString('vi-VN'))}</small><div class="employee-archive-actions"><button type="button" data-archive-view="${esc(row.id)}">Xem lịch sử</button><button type="button" data-archive-restore="${esc(row.id)}" ${!row.canManage || (row.requiresAdminRestore && !adminView) ? 'disabled' : ''}>Tiếp tục</button><button type="button" class="task-delete-action" data-archive-delete="${esc(row.id)}" ${!row.canManage ? 'disabled' : ''}>Xóa</button></div>${row.requiresAdminRestore && !adminView ? '<small>Khôi phục từ Admin khi cần cấp quyền.</small>' : ''}</article>`).join('') : '<div class="task-empty">Chưa có task lưu trữ.</div>';
    const content = $('#dialogContent');
    content.querySelectorAll('[data-archive-view]').forEach((button) => (button.onclick = async () => {
      const row = rows.find((r) => r.id === button.dataset.archiveView);
      if (!row) return;
      await showArchivedHistory(row);
    }));
    content.querySelectorAll('[data-archive-restore]').forEach((button) => (button.onclick = async () => {
      button.disabled = true;
      try {
        if(adminView){ await requestAdminArchiveRestore(rows.find(row=>row.id===button.dataset.archiveRestore)); return; }
        await api('/archives/' + urlId(button.dataset.archiveRestore) + '/restore', { method: 'POST' });
        $('#drawer').close();
        tasks = await api('/tasks'); await selectTask(button.dataset.archiveRestore); toast('Đã mở lại task.');
      } catch (error) { toast(error.message); button.disabled = false; }
    }));
    content.querySelectorAll('[data-archive-delete]').forEach((button) => (button.onclick = async () => {
      const row = rows.find((r) => r.id === button.dataset.archiveDelete);
      if (!row || prompt('Xóa vĩnh viễn task lưu trữ. Nhập đúng tên task: ' + row.name) !== row.name) return;
      button.disabled = true;
      try { await api('/archives/' + urlId(row.id), { method: 'DELETE', body: JSON.stringify({ confirmName: row.name }) }); taskPins.delete(row.id); keepTaskPins(); toast('Đã xóa task lưu trữ.'); await openTaskArchives(); }
      catch (error) { toast(error.message); button.disabled = false; }
    }));
  } catch (error) { $('#dialogContent').textContent = error.message; }
}
async function requestAdminArchiveRestore(row){
  if(!adminView||!row)return;
  const endpoint='/api/team-runs/'+urlId(row.id)+'/restore-archive';
  const response=await fetch(endpoint,{cache:'no-store'}),options=await response.json();
  if(!response.ok)throw new Error(options.error||'Không đọc được cấu hình lưu trữ.');
  $('#dialogTitle').textContent='Mở lại task lưu trữ';
  $('#dialogSubtitle').textContent=row.name;
  $('#dialogContent').innerHTML='<form id="archiveRestoreForm"><p class="small">Khôi phục Agent và lịch sử đã lưu.</p>'+
    (options.replacementsRequired||[]).map(slot=>`<label>${esc(slot.name)}<select required name="replacement:${esc(slot.id)}"><option value="">Chọn agent thay thế</option>${slot.options.map(agent=>`<option value="${esc(agent.id)}">${esc(agent.name)}</option>`).join('')}</select></label>`).join('')+
    (options.requiresSudo?'<label>Mật khẩu máy chủ<input type="password" name="sudoPassword" autocomplete="off" required></label>':'')+
    '<button type="submit" class="side-new">Tiếp tục</button><p class="error" role="alert" id="archiveRestoreError"></p></form>';
  $('#archiveRestoreForm').onsubmit=async e=>{
    e.preventDefault();const form=e.currentTarget,button=form.querySelector('button'),fields=new FormData(form);
    button.disabled=true;
    const replacements=Object.fromEntries([...fields].filter(([key])=>key.startsWith('replacement:')).map(([key,value])=>[key.slice(12),value]));
    try{
      const result=await fetch(endpoint,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({replacements,...(options.requiresSudo?{sudoPassword:fields.get('sudoPassword')}:{})}),cache:'no-store'});
      const data=await result.json();if(!result.ok)throw new Error(data.error||'Không thể mở lại task.');
      $('#drawer').close();tasks=await api('/tasks');await selectTask(row.id);toast('Đã mở lại task.');
    }catch(error){$('#archiveRestoreError').textContent=error.message;}
    finally{if(form.elements.sudoPassword)form.elements.sudoPassword.value='';button.disabled=false;}
  };
}
async function showArchivedHistory(row) {
  try {
    const data = await api('/archives/' + urlId(row.id) + '/conversation');
    $('#dialogTitle').textContent = row.name;
    $('#dialogSubtitle').textContent = 'Lịch sử lưu trữ · Chỉ xem';
    $('#dialogContent').innerHTML = '<button type="button" id="archiveBack">← Task lưu trữ</button><div id="archiveMessages"></div><button type="button" id="archiveEarlier" hidden>Xem lịch sử trước</button>';
    $('#archiveBack').onclick = openTaskArchives;
    let before = data.before;
    const markup = (messages) => messages.map((m) => `<article class="employee-archive-row"><strong>${esc(m.author)}</strong><small>${esc(new Date(m.at).toLocaleString('vi-VN'))}</small><p>${esc(m.text)}</p></article>`).join('');
    $('#archiveMessages').innerHTML = markup(data.messages);
    $('#archiveEarlier').hidden = before === null;
    $('#archiveEarlier').onclick = async () => {
      if (before == null) return;
      const earlier = await api('/archives/' + urlId(row.id) + '/conversation?before=' + before);
      before = earlier.before; $('#archiveMessages').insertAdjacentHTML('afterbegin', markup(earlier.messages)); $('#archiveEarlier').hidden = before == null;
    };
  } catch (error) { toast(error.message); }
}
$('#taskArchives').onclick = openTaskArchives;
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
function setTaskHeader(name, state, createdAt = null) {
  const heading = $('#selectedTaskHeading'),
    label = $('#taskState');
  heading.textContent = name || 'Chọn task làm việc';
  heading.title = heading.textContent;
  label.textContent = state ? sessionLabels[state] || 'Chờ lệnh' : 'Chờ chọn task';
  label.parentElement.dataset.tone = state ? sessionTone(state) : 'neutral';
  const stamp = $('#taskCreatedAt'), created = taskCreatedTime(createdAt);
  stamp.hidden = !created;
  stamp.textContent = created ? ' · Tạo lúc ' + created : '';
}
async function selectTask(id) {
  if(selected!==id)closeBrowserPanel();
  if(mobilePanel==='tasks')setMobilePanel(null,{focus:false});
  if (selected) taskDrafts.set(selected, $('#msg').value);
  selected = id;
  $('#msg').value = taskDrafts.get(id) || '';
  showComposerError('');
  renderAttachmentDrafts();
  renderReplyDraft();
  renderFileReplyDrafts();
  resetAssetThumbs();
  const task = tasks.find((t) => t.id === id);
  setTaskHeader(task?.name, task?.status, task?.createdAt);
  tab = 'result';
  $('#assetSearch').value = '';
  run = null;
  updateComposer();
  resetFlowLayout();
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
              questionImages:data.questionImages||[],
              question:data.question,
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
      questionImages:same?run?.questionImages||[]:[],
      ...(same&&run?.questionImages?.length?{question:run.question}:{}),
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
  $('#workspaceHeaderStatus').hidden = !workspace;
  const toggle = $('#workspacePaneTab');
  toggle.setAttribute('aria-pressed', String(workspace));
  toggle.title = workspace ? 'Quay lại Review kết quả gần nhất' : 'Danh sách kết quả';
  toggle.querySelector('use').setAttribute('href', workspace ? '#i-back' : '#i-list');
  toggle.setAttribute('aria-controls', workspace ? 'reviewPane' : 'workspacePane');
  toggle.setAttribute('aria-label', toggle.title);
  if (workspace) setupAssetThumbs();
  else {stopAssetThumbs();if(mobileWorkspace.matches&&mobilePanel==='media'&&!chosen&&run?.files.length)choose(run.files[0].id,false);}
}
$('#workspacePaneTab').onclick = () => setResultPane(resultPane === 'workspace' ? 'review' : 'workspace');
let resultsColumnCollapsed = false, resultsFullscreen = false, previousResultPane = 'review';
const inertForResults = new Map();
try { resultsColumnCollapsed = localStorage.getItem('harbor.employee.resultsCollapsed.v1') === 'true'; } catch {}
function syncResultsColumn(focus = false) {
  $('#workspaceShell').classList.toggle('results-column-collapsed', resultsColumnCollapsed);
  $('#showResultColumn').hidden = !resultsColumnCollapsed;
  $('#showResultColumn').setAttribute('aria-expanded', String(!resultsColumnCollapsed));
  $('#collapseResultColumn').setAttribute('aria-expanded', String(!resultsColumnCollapsed));
  if (resultsColumnCollapsed) {
    $('#screen').querySelectorAll('video,audio').forEach(node => node.pause());
    stopAssetThumbs();
  } else if (run) {
    requestAnimationFrame(() => { if (!resultsColumnCollapsed && run&&!mobileWorkspace.matches) { flowSignature = ''; renderFlow(); if (resultPane === 'workspace') setupAssetThumbs(); } });
  }
  if (focus) (resultsColumnCollapsed ? $('#showResultColumn') : $('#collapseResultColumn')).focus({preventScroll:true});
}
function setResultsColumn(collapsed) {
  if (resultsFullscreen) setResultsFullscreen(false);
  resultsColumnCollapsed = collapsed;
  try { localStorage.setItem('harbor.employee.resultsCollapsed.v1', String(collapsed)); } catch {}
  syncResultsColumn(true);
}
function setResultsFullscreen(value) {
  if (value === resultsFullscreen) return;
  closeAssetDropdown();
  const card = $('#results-card'), button = $('#resultsFullscreen');
  resultsFullscreen = value;
  if (value) {
    previousResultPane = resultPane;
    card.classList.add('results-fullscreen');
    document.body.classList.add('employee-results-fullscreen');
    card.setAttribute('role','dialog'); card.setAttribute('aria-modal','true'); card.setAttribute('aria-labelledby','resultsHeadingTitle');
    for (const node of document.querySelectorAll('.workspace-header,.task-sidebar,#chat-card,#flow-card')) {
      inertForResults.set(node,node.inert); node.inert = true;
    }
    setResultPane('workspace');
  } else {
    card.classList.remove('results-fullscreen'); document.body.classList.remove('employee-results-fullscreen');
    card.removeAttribute('role'); card.removeAttribute('aria-modal'); card.removeAttribute('aria-labelledby');
    for (const [node,previous] of inertForResults) node.inert=previous;
    inertForResults.clear();
    setResultPane(previousResultPane);
  }
  button.innerHTML = icon(value ? 'scale-down' : 'scale-up');
  button.title = value ? 'Thoát toàn màn hình' : 'Mở danh sách kết quả toàn màn hình';
  button.setAttribute('aria-label',button.title);
  button.setAttribute('aria-pressed',String(value));
  $('#workspacePaneTab').hidden=value;
  $('#collapseResultColumn').hidden=value;
  button.focus({preventScroll:true});
}
$('#collapseResultColumn').onclick=()=>setResultsColumn(true);
$('#showResultColumn').onclick=()=>setResultsColumn(false);
$('#resultsFullscreen').onclick=()=>setResultsFullscreen(!resultsFullscreen);
document.addEventListener('keydown',e=>{
  if (!resultsFullscreen || e.defaultPrevented || document.querySelector('dialog[open]')) return;
  if(e.key==='Escape'){e.preventDefault();setResultsFullscreen(false);}
});
// Mobile keeps the chat in one viewport; task and media are mutually exclusive
// off-canvas drawers. The independent desktop collapse preference is untouched.
function setMobilePanel(next,{focus=true}={}){
  const mobile=mobileWorkspace.matches;
  if(!mobile)next=null;
  const previous=mobilePanel;
  if(previous==='tasks'&&next!=='tasks'){closeTaskMenu();setEmployeeAccountMenu(false);}
  if(previous==='media'&&next!=='media'){closeAssetDropdown();stopAssetThumbs();$('#screen').querySelectorAll('video,audio').forEach(n=>n.pause());}
  if(next){hideTeamPicker();closeAttachmentMenu();}
  mobilePanel=next;
  const shell=$('#workspaceShell'),sidebar=$('#taskSidebar'),media=$('#results-card'),header=$('.workspace-header'),chat=$('#chat-card');
  shell.dataset.mobilePanel=next||'';
  $('#mobilePanelBackdrop').hidden=next!=='tasks';
  $('#employeeThemeColor')?.setAttribute('content',mobile&&next==='media'?'#fbefd9':'#f8faf2');
  $('#mobileTaskToggle').setAttribute('aria-expanded',String(next==='tasks'));
  $('#mobileMediaToggle').setAttribute('aria-expanded',String(next==='media'));
  sidebar.inert=mobile&&next!=='tasks';media.inert=mobile&&next!=='media';
  if(!resultsFullscreen){header.inert=mobile&&Boolean(next);chat.inert=mobile&&Boolean(next);$('#flow-card').inert=mobile;}
  for(const [panel,open] of [[sidebar,next==='tasks'],[media,next==='media']]){
    if(open){panel.setAttribute('role','dialog');panel.setAttribute('aria-modal','true');if(panel===media)panel.setAttribute('aria-labelledby','resultsHeadingTitle');}
    else if(panel!==media||!resultsFullscreen){panel.removeAttribute('role');panel.removeAttribute('aria-modal');if(panel===media)panel.removeAttribute('aria-labelledby');}
  }
  if(next==='media'&&previous!=='media'){setResultPane('workspace');if(run)renderAssets();else{$('#assetList').classList.add('is-empty');$('#assetList').innerHTML='<div class="empty-state">Chọn task để xem kết quả.</div>';}requestAnimationFrame(setupAssetThumbs);}
  if(focus&&next!==previous){const target=next==='tasks'?'#mobileTaskClose':next==='media'?'#mobileMediaClose':previous==='tasks'?'#mobileTaskToggle':'#mobileMediaToggle';$(target)?.focus({preventScroll:true});}
}
function syncMobileViewport(){
  if(mobileWorkspace.matches){const viewport=window.visualViewport;document.documentElement.style.setProperty('--employee-mobile-height',Math.round(viewport&&viewport.scale===1?viewport.height:innerHeight)+'px');}
  else document.documentElement.style.removeProperty('--employee-mobile-height');
}
function syncMobileLayout(){
  if(resultsFullscreen&&mobileWorkspace.matches)setResultsFullscreen(false);
  setMobilePanel(null,{focus:false});syncMobileViewport();
  if(mobileWorkspace.matches){stopAssetThumbs();resetFlowLayout();flowSignature='';}
  else {syncResultsColumn();if(run){flowSignature='';renderFlow();if(!chosen&&run.files.length)choose(run.files[0].id,false);if(resultPane==='workspace')setupAssetThumbs();}}
}
$('#mobileTaskToggle').onclick=()=>setMobilePanel('tasks');
$('#mobileMediaToggle').onclick=()=>setMobilePanel('media');
$('#mobileTaskClose').onclick=$('#mobileMediaClose').onclick=$('#mobilePanelBackdrop').onclick=()=>setMobilePanel(null);
mobileWorkspace.addEventListener('change',syncMobileLayout);
window.addEventListener('resize',syncMobileViewport,{passive:true});window.visualViewport?.addEventListener('resize',syncMobileViewport,{passive:true});
document.addEventListener('keydown',e=>{if(e.key==='Escape'&&mobilePanel&&!e.defaultPrevented&&!document.querySelector('dialog[open]')){e.preventDefault();setMobilePanel(null);}});
bindMobileSessionSwipe($('#employeeApp'),{canOpen:()=>mobileWorkspace.matches&&!$('#employeeApp').hidden&&!mobilePanel&&!document.querySelector('dialog[open]')&&$('#teamPickerList').hidden,open:()=>setMobilePanel('tasks')});
// Apply stored state after thumbnail and flow functions have initialized.
requestAnimationFrame(()=>{syncResultsColumn();syncMobileLayout();});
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
// A resolvable, authorized result link is evidence that an artifact exists,
 // not that the whole request passed acceptance. The lightweight live poll
 // does not include file metadata, so derive the title from the retained links.
function viewResultPresentation(view) {
  const result = view.result;
  const hasLink = (view.adminResultParts || []).some(part=>part.fileId) ||
    (view.previewFiles || []).some(file=>file.fileId);
  if (!hasLink || view.requestStatus === 'completed') return result;
  if (view.requestStatus === 'running') return { ...result,
    title: 'Đã có tệp kết quả · Đang xử lý',
    description: 'Tệp đã sẵn sàng xem; Team vẫn đang xử lý yêu cầu.' };
  return { ...result, title: 'Đã có kết quả để xem',
    description: view.error?.agentErrors?.length ? result.description : 'Tệp kết quả đã sẵn sàng xem; lượt làm việc chưa hoàn tất nghiệm thu.' };
}
function reportErrorMarkup(details) {
  if (!details) return '<p>Không có lỗi được báo cáo.</p>';
  if (!details.agentErrors?.length) return `<strong>${esc(details.title)}</strong><p>${esc(details.description)}</p><p>${esc(details.action)}</p>`;
  return details.agentErrors.map(error => `<div class="agent-error-detail"><strong>${esc(error.title)}</strong><p><b>Agent:</b> ${esc(error.agent)} · ${esc(error.provider)}</p><p>${esc(error.description)}</p><p>${esc(error.action)}</p></div>`).join('');
}
function reportCard(view, current = true) {
  const key = view.requestId || 'current';
  const review=employeeNeedsUserAcceptance(view);
  const details=review?(view.review||{title:'Cần người dùng nghiệm thu',description:'Worker đã gửi kết quả; Leader chưa nghiệm thu đầy đủ.',action:'Xem kết quả và phản hồi nếu cần điều chỉnh.'}):view.error;
  const issue = Boolean(review || view.hasError && view.error);
  const steps=review?view.steps.map(step=>step.title==='Thực hiện nhiệm vụ'?{...step,status:'completed'}:step.title==='Leader kiểm tra và tổng hợp'?{...step,status:'needs-review'}:step):view.steps;
  const selectedTab = issue && (current ? tab : historyTabs.get(key)) === 'error' ? 'error' : 'result';
  const completed = steps.filter((s) => s.status === 'completed').length;
  const presentation=viewResultPresentation(view);
  return `<article class="employee-report" data-report-key="${esc(key)}"><div class="report-top"><img src="${logos.harbor}" alt=""><div class="report-owner"><strong>Agent Harbor</strong><span class="report-status" role="status" data-tone="${reportTone(view)}">${esc(reportLabel(view))}</span></div><span class="report-time"><svg class="icon" aria-hidden="true" viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg><strong><span ${current ? 'id="reportTiming"' : ''}>${esc(reportTiming(view))}</span></strong></span></div><div class="overview-heading"><div><strong>Tổng quan</strong></div><strong class="milestone-count">${completed}/${steps.length} mốc đã hoàn tất</strong></div><div class="milestone-bar"><span style="width:${(completed / Math.max(1, steps.length)) * 100}%"></span></div><div class="milestones">${steps.map((s) => `<div data-tone="${stepTone(s.status, view.requestStatus)}"><span class="milestone-status-icon">${toneGlyph(stepTone(s.status, view.requestStatus))}</span><span>${esc(s.title)}</span><small class="milestone-state-label">${esc(labels[s.status] || 'Chưa bắt đầu')}</small></div>`).join('')}</div><div class="report-tabs" role="tablist"><button ${current ? 'id="resultTab"' : ''} data-report-tab="result" role="tab" aria-selected="${selectedTab === 'result'}">Kết quả</button><button ${current ? 'id="errorTab"' : ''} data-report-tab="error" role="tab" aria-selected="${selectedTab === 'error'}" ${issue ? '' : 'disabled aria-disabled="true"'}>${review?'Chi tiết nghiệm thu':'Chi tiết lỗi'} ${issue ? '<span class="error-count">!</span>' : ''}</button></div><div ${current ? 'id="resultPanel"' : ''} data-report-panel="result" class="report-result" ${selectedTab === 'error' ? 'hidden' : ''}><div class="employee-result-meta">${messageTime(view.resultAt)}${view.directResult ? (view.workerAcceptanceRequired === false ? '<span>Leader trả kết quả</span>' : '<span>Leader trả kết quả · Chưa nghiệm thu qua Worker</span>') : ''}</div><div class="result-line"><strong>${esc(presentation.title)}</strong></div>${resultMarkup(view)}<p class="employee-result-summary${view.directResult ? ' direct' : ''}">${esc(presentation.description)}</p>${fallbackResultMarkup(view)}${replyButton(view, 'harbor')}</div><div ${current ? 'id="errorPanel"' : ''} data-report-panel="error" class="report-errors" ${selectedTab === 'result' ? 'hidden' : ''}>${reportErrorMarkup(details)}<div class="error-note">${icon('lock')}Không hiện nhật ký kỹ thuật nội bộ.</div></div></article>`;
}
function questionImagePath(taskId,requestId,imageId) {
  return '/api/employee/tasks/'+urlId(taskId)+'/questions/'+urlId(requestId)+'/images/'+urlId(imageId);
}
function questionImageMarkup(view) {
  const images=view.questionImages||[];
  if(!view.requestId||!images.length||!selected)return '';
  return `<div class="employee-question-images">${images.map(file=>{
    const endpoint=questionImagePath(selected,view.requestId,file.id);
    return `<button type="button" class="employee-question-image" data-question-preview="${esc(endpoint)}" data-question-name="${esc(file.name)}" data-question-size="${esc(file.size)}" title="Xem ảnh" aria-label="Xem ảnh đính kèm"><img src="${esc(endpoint)}/thumbnail" alt="Ảnh đính kèm" loading="lazy" decoding="async"></button>`;
  }).join('')}</div>`;
}
function openQuestionImage(endpoint,name) {
  const dialog=document.createElement('dialog');
  dialog.className='employee-draft-image-dialog';dialog.setAttribute('aria-label','Xem ảnh đính kèm');
  dialog.innerHTML=`<header><strong>${esc(name)}</strong><button type="button" data-close aria-label="Đóng">${icon('close')}</button></header><div class="employee-draft-image-stage"><img alt="${esc(name)}" src="${esc(endpoint)}/stream"><p hidden>Không thể xem ảnh này.</p></div>`;
  const image=dialog.querySelector('img');image.onerror=()=>{image.hidden=true;dialog.querySelector('p').hidden=false;};
  dialog.querySelector('[data-close]').onclick=()=>dialog.close();dialog.addEventListener('close',()=>dialog.remove(),{once:true});document.body.append(dialog);dialog.showModal();
}
function questionBubble(view) {
  const text = view.question || view.text;
  if (!text && !view.questionImages?.length) return '';
  const quote = view.questionReply;
  return (
    '<div class="message user employee-question"><div class="employee-question-meta"><strong>Bạn</strong>' +
    messageTime(view.questionAt || view.at) +
    '</div><div class="bubble">' +
    questionImageMarkup(view) +
    (quote
      ? '<div class="employee-question-quote"><strong>' +
        esc(quote.author === 'user' ? 'Bạn' : 'Agent Harbor') +
        '</strong><span>' +
        esc(quote.excerpt) +
        '</span></div>'
      : '') +
    (text ? `<div class="employee-question-content">${esc(text)}</div>` : '') +
    '</div>' +
    replyButton(view, 'user') +
    '</div>'
  );
}
function renderRun() {
  if (!run) return;
  setTaskHeader(run.name, run.status, run.createdAt);
  $('#liveStatus').textContent = sessionLabels[run.status] || 'Chờ lệnh';
  $('#liveStatus').dataset.tone = sessionTone(run.status);
  const issue = Boolean(employeeNeedsUserAcceptance(run) || run.hasError && run.error);
  if (!issue && tab === 'error') tab = 'result';
  const signature = JSON.stringify([
    run.messages,
    run.question,
    run.questionAt,
    run.questionReply,
    run.questionImages,
    run.resultAt,
    run.history,
    run.requestId,
    run.directPrompt,
    run.awaitingFirstRequest,
    run.steps,
    run.result,
    run.previewFiles,
    run.adminResult,
    run.adminResultParts,
    run.error,
    run.reviewRequired,
    run.review,
    run.members,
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
    chat.innerHTML = run.awaitingFirstRequest ? '<div class="empty-state"><strong>Task đã sẵn sàng</strong><span>Gửi tin nhắn đầu tiên để Team bắt đầu thực hiện.</span></div>' :
      history.map((view) => questionBubble(view) + reportCard(view, false)).join('') +
      (run.question || run.questionImages?.length ? questionBubble(run) : run.messages.map((m) => questionBubble(m)).join('')) +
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
    if ($('#resultTab')) $('#resultTab').onclick = () => setTab('result');
    if ($('#errorTab')) $('#errorTab').onclick = issue ? () => setTab('error') : null;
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
    chat.querySelectorAll('[data-question-preview]').forEach(button=>{
      const image=button.querySelector('img'),endpoint=button.dataset.questionPreview;
      image.onerror=()=>{
        if(!image.dataset.fallback&&Number(button.dataset.questionSize)<=16*1024*1024){
          image.dataset.fallback='true';image.src=endpoint+'/stream';
        }else image.hidden=true;
      };
      button.onclick=()=>openQuestionImage(endpoint,button.dataset.questionName);
    });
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
  const nextFlow = JSON.stringify([run.status, run.members, anim, flowMode]);
  if (!mobileWorkspace.matches&&nextFlow !== flowSignature) {
    flowSignature = nextFlow;
    renderFlow();
  }
  if (chosen && !run.files.some((f) => f.id === chosen)) clearPreview();
  renderAssets();
  if (!chosen && run.files.length && (!mobileWorkspace.matches||mobilePanel==='media'&&resultPane==='review')) choose(run.files[0].id, false);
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
const flowLayoutKey = 'harbor.employee.flowLayouts.v1';
const flowModeKey = 'harbor.employee.flowMode.v1';
let flowMode = 'network';
const flowScrolls = new Map();
const flowScrollKey = (mode, id) => mode + ':' + id;
try { if (localStorage.getItem(flowModeKey) === 'tree') flowMode = 'tree'; } catch {}
function syncFlowMode() {
  const tree = flowMode === 'tree';
  const button = $('#flowMode');
  button.setAttribute('aria-pressed', String(tree));
  button.title = tree ? 'Chuyển sang luồng tự do' : 'Sơ đồ tổ chức';
  button.setAttribute('aria-label', button.title);
  button.innerHTML = icon(tree ? 'flow-network' : 'flow-tree');
  $('#flowSubtitle').textContent = tree ? 'Sơ đồ tổ chức · Realtime flow' : 'Agent ↔ Harness · Realtime flow';
  $('#flow-card').dataset.flowMode = flowMode;
}
syncFlowMode();
$('#flowMode').onclick = () => {
  if (run) {
    flowScrolls.set(flowScrollKey(flowMode, run.id), $('#flow').scrollLeft);
    while (flowScrolls.size > 80) flowScrolls.delete(flowScrolls.keys().next().value);
  }
  flowMode = flowMode === 'tree' ? 'network' : 'tree';
  try { localStorage.setItem(flowModeKey, flowMode); } catch {}
  resetFlowLayout();
  flowSignature = '';
  syncFlowMode();
  if (run) renderFlow();
};
const flowLayouts = new Map();
let flowDrag = null,
  flowResizeObserver = null;
try {
  const saved = JSON.parse(localStorage.getItem(flowLayoutKey) || '[]');
  if (Array.isArray(saved)) {
    for (const [taskId, positions] of saved.slice(-40)) {
      if (typeof taskId !== 'string' || !Array.isArray(positions)) continue;
      flowLayouts.set(taskId, new Map(positions.filter(([key, pos]) =>
        typeof key === 'string' && Number.isFinite(pos?.x) && Number.isFinite(pos?.y) &&
        pos.x >= 0 && pos.x <= 1 && pos.y >= 0 && pos.y <= 1).slice(0, 64)));
    }
  }
} catch {}
function resetFlowLayout() {
  flowDrag = null;
  flowResizeObserver?.disconnect();
  flowResizeObserver = null;
}
function persistFlowLayout(taskId, layout) {
  flowLayouts.delete(taskId);
  flowLayouts.set(taskId, layout);
  while (flowLayouts.size > 40) flowLayouts.delete(flowLayouts.keys().next().value);
  try {
    localStorage.setItem(flowLayoutKey, JSON.stringify([...flowLayouts].map(([id, positions]) => [id, [...positions]])));
  } catch {}
}
function drawFlowEdges(network) {
  const svg = network.querySelector('.flow-lines');
  const bounds = network.getBoundingClientRect();
  if (!network.isConnected || !bounds.width || !bounds.height) return;
  svg.setAttribute('viewBox', `0 0 ${bounds.width} ${bounds.height}`);
  const centers = [...network.querySelectorAll('.flow-node .head')].map((head) => {
    const rect = head.getBoundingClientRect();
    return { x: rect.left + rect.width / 2 - bounds.left, y: rect.top + rect.height / 2 - bounds.top };
  });
  network.querySelectorAll('.edge').forEach((edge, i) => {
    const a = centers[i === 0 ? 0 : 1], b = centers[i + 1];
    if (!a || !b) return;
    const dx = b.x - a.x, dy = b.y - a.y;
    const length = Math.hypot(dx, dy) || 1;
    const bend = Math.min(46, length * 0.27) * (i % 2 === 0 ? -1 : 1);
    const cx = Math.max(3, Math.min(bounds.width - 3, (a.x + b.x) / 2 - dy / length * bend));
    const cy = Math.max(3, Math.min(bounds.height - 3, (a.y + b.y) / 2 + dx / length * bend));
    edge.setAttribute('d', `M${a.x} ${a.y} Q${cx} ${cy} ${b.x} ${b.y}`);
  });
}
function positionFlowNode(network, node, position) {
  const w = network.clientWidth, h = network.clientHeight;
  if (!w || !h) return position;
  const padX = Math.min(0.5, (node.offsetWidth / 2 + 5) / w);
  const padY = Math.min(0.5, (node.offsetHeight / 2 + 5) / h);
  const x = Math.max(padX, Math.min(1 - padX, position.x));
  const y = Math.max(padY, Math.min(1 - padY, position.y));
  node.style.left = `${x * 100}%`;
  node.style.top = `${y * 100}%`;
  return { x, y };
}
function bindFlowNode(network, node, key, defaultPos, taskId, layout) {
  let suppressClick = false;
  const current = () => ({ x: parseFloat(node.style.left) / 100, y: parseFloat(node.style.top) / 100 });
  const save = (position) => {
    layout.set(key, position);
    persistFlowLayout(taskId, layout);
  };
  node.addEventListener('pointerdown', (e) => {
    if (!e.isPrimary || e.button !== 0 || flowDrag) return;
    suppressClick = false;
    node.setPointerCapture(e.pointerId);
    flowDrag = { taskId, node, pointerId: e.pointerId, x: e.clientX, y: e.clientY, origin: current(), moved: false };
  });
  node.addEventListener('pointermove', (e) => {
    const drag = flowDrag;
    if (!drag || drag.node !== node || drag.pointerId !== e.pointerId) return;
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    if (!drag.moved && Math.hypot(dx, dy) < 5) return;
    drag.moved = true;
    suppressClick = true;
    node.classList.add('dragging');
    e.preventDefault();
    positionFlowNode(network, node, { x: drag.origin.x + dx / network.clientWidth, y: drag.origin.y + dy / network.clientHeight });
    drawFlowEdges(network);
  });
  function endDrag(e) {
    const drag = flowDrag;
    if (!drag || drag.node !== node || drag.pointerId !== e.pointerId) return;
    flowDrag = null;
    node.classList.remove('dragging');
    if (drag.moved) save(current());
    if (node.hasPointerCapture(e.pointerId)) node.releasePointerCapture(e.pointerId);
  }
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) node.addEventListener(type, endDrag);
  node.addEventListener('click', (e) => {
    if (suppressClick && e.detail !== 0) {
      suppressClick = false;
      e.preventDefault();
      return;
    }
    if (node.dataset.role) membersDialog(node.dataset.role, { single: true });
  });
  node.addEventListener('keydown', (e) => {
    const delta = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    if (!delta || flowDrag) return;
    e.preventDefault();
    const step = e.shiftKey ? 24 : 8, pos = current();
    save(positionFlowNode(network, node, { x: pos.x + delta[0] * step / network.clientWidth, y: pos.y + delta[1] * step / network.clientHeight }));
    drawFlowEdges(network);
  });
  return () => {
    if (flowDrag?.node !== node) positionFlowNode(network, node, layout.get(key) || defaultPos);
  };
}
function drawTreeEdges(tree) {
  const svg = tree.querySelector('.flow-lines');
  const bounds = tree.getBoundingClientRect();
  if (!bounds.width || !bounds.height) return;
  svg.setAttribute('viewBox', `0 0 ${bounds.width} ${bounds.height}`);
  const nodes = [...tree.querySelectorAll('.flow-tree-node')];
  tree.querySelectorAll('.edge').forEach((edge) => {
    const source = nodes[Number(edge.dataset.from)], target = nodes[Number(edge.dataset.to)];
    if (!source || !target) return;
    const a = source.getBoundingClientRect(), b = target.getBoundingClientRect();
    const x1 = a.left + a.width / 2 - bounds.left, y1 = a.bottom - bounds.top;
    const x2 = b.left + b.width / 2 - bounds.left, y2 = b.top - bounds.top;
    const y = (y1 + y2) / 2;
    edge.setAttribute('d', `M${x1} ${y1} V${y} H${x2} V${y2}`);
  });
}
function renderFlowTree(members) {
  const leader = members.find((member) => member.role === 'leader');
  const workers = members.filter((member) => member.role !== 'leader');
  const levels = [
    [{ name: 'Bạn', provider: 'client', status: 'accepted', title: 'Bạn' }],
    [{ name: 'Harbor', provider: 'harbor', status: run.status, title: 'Harbor' }],
    ...(leader ? [[{ ...leader, title: 'Leader' }]] : []),
    ...(workers.length ? [workers.map((worker, i) => ({ ...worker, title: workers.length === 1 ? 'Worker' : 'Worker ' + (i + 1) }))] : []),
  ];
  let index = 0, parent = 0;
  const edges = [];
  const rows = levels.map((level, depth) => {
    const first = index;
    const html = level.map((node) => {
      const i = index++;
      if (depth) {
        const activity = node.provider === 'harbor' ? run.status === 'running' : ['running', 'reported'].includes(node.status);
        edges.push(`<path class="edge ${anim && activity ? 'active' : ''}" data-from="${parent}" data-to="${i}"/>`);
      }
      const state = node.provider === 'harbor' ? sessionLabels[node.status] || 'Chờ lệnh' : labels[node.status] || 'Chờ lệnh';
      const tag = node.id ? 'button' : 'div';
      return `<${tag} class="flow-tree-node" data-tone="${sessionTone(node.status)}" ${node.id ? 'type="button" data-role="' + esc(node.id) + '"' : ''} title="${esc(node.title + (node.title === node.name ? '' : ' · ' + node.name) + ' · ' + state)}">
        <span class="tree-avatar">${node.provider === 'client' ? icon('user') : `<img src="${logos[node.provider] || logos.harbor}" alt="" draggable="false">`}</span>
        <span class="tree-copy"><strong>${esc(node.title)}</strong>${node.title === node.name ? '' : `<span class="tree-name">${esc(node.name)}</span>`}<small class="tree-state"><i></i>${esc(state)}</small></span>
      </${tag}>`;
    }).join('');
    parent = first;
    return `<div class="flow-tree-level" data-level="${depth}">${html}</div>`;
  }).join('');
  const scene = $('#flow');
  const wasTree = Boolean(scene.querySelector('.flow-tree'));
  const scroll = wasTree ? scene.scrollLeft : flowScrolls.get(flowScrollKey('tree', run.id));
  scene.innerHTML = `<div class="flow-tree" aria-label="Sơ đồ tổ chức Team" style="--tree-columns:${Math.max(1, workers.length)}"><svg class="flow-lines" aria-hidden="true" preserveAspectRatio="none">${edges.join('')}</svg>${rows}</div>`;
  const tree = scene.querySelector('.flow-tree');
  tree.querySelectorAll('button[data-role]').forEach((node) => node.onclick = () => membersDialog(node.dataset.role, { single: true }));
  const redraw = () => drawTreeEdges(tree);
  redraw();
  flowResizeObserver = new ResizeObserver(redraw);
  flowResizeObserver.observe(tree);
  tree.querySelectorAll('.flow-tree-node').forEach((node) => flowResizeObserver.observe(node));
  scene.scrollLeft = scroll ?? Math.max(0, (scene.scrollWidth - scene.clientWidth) / 2);
}
function renderFlow() {
  if(mobileWorkspace.matches||!run)return;
  if (flowDrag?.taskId === run.id) {
    // Realtime updates must not replace a button while it owns the pointer.
    flowSignature = '';
    return;
  }
  resetFlowLayout();
  const members = run.members || [];
  $('#flowStatus').textContent =
    run.status === 'running' ? 'Luồng đang hoạt động' : 'Không có hoạt động hiện tại';
  if (flowMode === 'tree') {
    renderFlowTree(members);
    return;
  }
  const taskId = run.id;
  const nodes = [
    { name: 'Client', provider: 'client', status: 'accepted', key: 'client' },
    { name: 'Harbor Harness', provider: 'harbor', status: run.status, key: 'harbor' },
    ...members.map((member) => ({ ...member, key: 'member:' + member.id })),
  ];
  const n = nodes.length,
    step = 78 / Math.max(1, n - 1),
    x = (i) => 11 + i * step;
  const layout = flowLayouts.get(taskId) || new Map();
  let edges = '';
  for (let i = 1; i < n; i++) {
    const activity = i === 1 ? run.status === 'running' : ['running', 'reported'].includes(nodes[i].status);
    edges += `<path class="edge ${anim && activity ? 'active' : ''}"/>`;
  }
  const scene = $('#flow');
  const scroll = scene.querySelector('.flow-network') ? scene.scrollLeft : flowScrolls.get(flowScrollKey('network', taskId)) || 0;
  $('#flow').innerHTML =
    `<div class="flow-network" style="min-width:${Math.max(320, n * 80)}px"><div class="floor"></div><svg class="flow-lines" aria-hidden="true" preserveAspectRatio="none">${edges}</svg>${nodes.map((m, i) => `<button type="button" class="flow-node ${m.provider === 'harbor' ? 'harbor-node' : m.role === 'leader' ? 'leader' : m.provider === 'gemini' ? 'anti' : m.provider === 'claude' ? 'claude' : 'client-node'}" data-tone="${sessionTone(m.status)}" style="left:${x(i)}%;top:52%;width:${Math.min(100, 600 / n)}px" title="${esc(m.name)} · Kéo để di chuyển${i > 1 ? ' · Nhấn để xem thành viên' : ''}" ${i > 1 ? 'data-role="' + esc(m.id) + '"' : ''}><span class="char"><span class="head">${m.provider === 'client' ? icon('user') : `<img src="${logos[m.provider] || logos.harbor}" alt="" draggable="false">`}</span></span><span class="name">${esc(m.name)}</span><span class="node-state">${esc(m.provider === 'harbor' ? sessionLabels[m.status] || 'Chờ lệnh' : labels[m.status] || 'Chờ lệnh')}</span></button>`).join('')}</div>`;
  $('#flow').scrollLeft = scroll;
  const network = $('#flow .flow-network');
  const reposition = [...network.querySelectorAll('.flow-node')].map((node, i) =>
    bindFlowNode(network, node, nodes[i].key, { x: x(i) / 100, y: 0.52 }, taskId, layout));
  const redraw = () => {
    if (!network.isConnected) return;
    reposition.forEach((fn) => fn());
    drawFlowEdges(network);
  };
  redraw();
  // A mode change also changes the parent grid height. Measure again after the
  // new layout paints, and when node content or container dimensions change.
  requestAnimationFrame(redraw);
  flowResizeObserver = new ResizeObserver(redraw);
  flowResizeObserver.observe(network);
  network.querySelectorAll('.flow-node .head').forEach(head => flowResizeObserver.observe(head));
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
  for (const item of thumbCache.values()) URL.revokeObjectURL(item.url);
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
        const duration=format==='video'&&Number.isFinite(media.duration)&&media.duration>=0?media.duration:null;
        canvas.toBlob((blob) => finish(blob?.size <= 65536 ? {blob,width:w,height:h,duration} : null), 'image/jpeg', 0.72);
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
const thumbKey=file=>JSON.stringify([file.id,file.size,file.updatedAt||0]);
function metadataLabel(file,item){
  if(!item)return '';
  if(file.format==='image'&&item.width>0&&item.height>0)return item.width+' × '+item.height;
  if(file.format==='video'&&Number.isFinite(item.duration)&&item.duration>=0){const seconds=Math.floor(item.duration),hours=Math.floor(seconds/3600),mins=Math.floor(seconds%3600/60),secs=seconds%60;return (hours?String(hours).padStart(2,'0')+':':'')+String(mins).padStart(2,'0')+':'+String(secs).padStart(2,'0');}
  return '';
}
function attachAssetThumb(tile,item,file) {
  if(!tile?.isConnected||!item?.url)return;
  const thumb=tile.querySelector('.thumb');if(!thumb)return;
  if(!thumb.querySelector('img')){const img=new Image();img.alt='';img.className='asset-thumbnail';img.src=item.url;thumb.prepend(img);thumb.classList.add('has-thumbnail');}
  const badge=tile.querySelector('.asset-media-spec'),label=metadataLabel(file,item);
  if(badge){badge.textContent=label;badge.hidden=!label;}
}
function setupAssetThumbs() {
  if (thumbState || (mobileWorkspace.matches?mobilePanel!=='media':resultsColumnCollapsed) || resultPane !== 'workspace' || !run) return;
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
      const key=thumbKey(file);let item=thumbCache.get(key);
      if(!item){
        const decoded=await thumbnailJPEG(fileEndpoint(state.taskId,file.id)+'/stream',file.format,state.controller.signal);
        if(thumbState!==state||!decoded||!tile.isConnected)return;
        item={url:URL.createObjectURL(decoded.blob),width:decoded.width,height:decoded.height,duration:decoded.duration};
        if(thumbCache.size>=64){const first=thumbCache.keys().next().value;URL.revokeObjectURL(thumbCache.get(first).url);thumbCache.delete(first);}
        thumbCache.set(key,item);
      }
      if(thumbState===state)attachAssetThumb(tile,item,file);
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
    const cached = thumbCache.get(thumbKey(file));
    if (cached) {
      attachAssetThumb(tile, cached,file);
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
const assetTypeIcon=f=>({image:'preview',video:'film',audio:'audio',web:'globe'}[assetGroup(f)]||'file');
function openAssetDetails(file,taskId){
  if(!file||run?.id!==taskId)return;
  const details=metadataLabel(file,thumbCache.get(thumbKey(file)));
  const dialog=document.createElement('dialog');dialog.className='employee-media-detail-dialog';dialog.setAttribute('aria-label','Thông tin tệp');
  dialog.innerHTML=`<header><strong>Thông tin tệp</strong><button type="button" data-close aria-label="Đóng">${icon('close')}</button></header><div class="employee-media-detail-body"><strong class="media-detail-filename">${esc(file.name)}</strong><dl><dt>Định dạng</dt><dd>${esc(assetExtension(file).toUpperCase())}</dd><dt>Kích thước tệp</dt><dd>${esc(fileMeta(file))}</dd><dt>Tạo bởi</dt><dd>${(file.origin||'agent')==='agent'?'AI':'Bạn'}</dd>${details?`<dt>${file.format==='video'?'Thời lượng':'Kích thước ảnh'}</dt><dd>${esc(details)}</dd>`:''}</dl></div><footer><button type="button" data-copy>Sao chép tên</button><button type="button" data-view>Xem kết quả</button></footer>`;
  dialog.querySelector('[data-close]').onclick=()=>dialog.close();dialog.querySelector('[data-view]').onclick=()=>{dialog.close();if(run?.id===taskId)openMediaViewer(file.id);};dialog.querySelector('[data-copy]').onclick=async()=>{try{await navigator.clipboard.writeText(file.name);dialog.close();toast('Đã sao chép tên tệp.');}catch{const range=document.createRange();range.selectNodeContents(dialog.querySelector('.media-detail-filename'));getSelection()?.removeAllRanges();getSelection()?.addRange(range);}};
  dialog.addEventListener('close',()=>dialog.remove(),{once:true});document.body.append(dialog);dialog.showModal();
}
// Mirror the server's send permission, including queue pauses, rather than
// inferring readiness from a file's existence. Keep preview/download available.
function canReplyToMedia(taskId = selected) {
  return Boolean(run && run.id === selected && run.id === taskId && run.canSend && !run.composerPaused && !sending);
}
function syncMediaReplyControls() {
  const enabled = canReplyToMedia();
  const title = enabled ? 'Phản hồi cho agent'
    : run?.composerPaused ? 'Tiếp tục phiên để phản hồi cho agent' : 'Chưa thể phản hồi cho agent';
  const buttons = [...$('#assetList').querySelectorAll('[data-action="reply"]'), $('#review'), $('#mediaDialogReply')];
  for (const button of buttons) {
    button.disabled = !enabled || (button.id === 'review' && !chosen);
    button.title = button.disabled ? title : 'Phản hồi cho agent';
  }
}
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
  syncAssetDropdowns();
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
    rows.map((f) => [f.id, f.name, f.size, f.format,f.updatedAt]),
    chosen,
    query,
    filter,
    format,
    creator,
    sort,
  ]);
  if (signature === assetSignature) {
    syncMediaReplyControls();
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
        '" data-file-group="' + esc(assetGroup(a)) + '" data-file="' +
        esc(a.id) +
        '" title="' +
        esc(a.name) +
        '"><div class="gallery-actions">' +
        (a.format === 'web' ? '' : assetAction('download', 'Tải xuống')) +
        assetAction('reply', 'Phản hồi cho agent') +
        assetAction('external', 'Mở trong tab mới') +
        assetAction('more','Thông tin tệp') +
        '</div><button type="button" class="asset-open" aria-label="Xem ' +
        esc(a.name) +
        '"><span class="thumb ' +
        esc(a.format) +
        '"><span class="asset-thumb-icon">' +
        icon(glyph) +
        '</span><span class="asset-media-format">' + icon(assetTypeIcon(a)) + '<span>'+esc(assetExtension(a).toUpperCase())+'</span></span><span class="asset-media-spec" hidden></span></span><span class="asset-meta"><strong class="asset-title"><span class="asset-title-type">'+icon(assetTypeIcon(a))+'</span><span class="asset-title-name">' +
        esc(a.name) + '</span>' +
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
      tile.querySelector('[data-action="more"]').onclick=()=>openAssetDetails(file,run.id);
    });
  syncMediaReplyControls();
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
    applyPlayback(transfer.inline, state, state.playing&&(!mobileWorkspace.matches||mobilePanel==='media'));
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
    $('#review').disabled = !canReplyToMedia();
    $('#openExternal').disabled = false;
    $('#expand').disabled = !['image', 'video', 'audio', 'web'].includes(f.format);
    $('#screen').append(createMedia(f, run.id));
  }
  if (focusPane && !resultsFullscreen) setResultPane('review');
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
  syncMediaReplyControls();
  $('#mediaDialogReply').onclick = () => {
    if (!canReplyToMedia(taskId)) return;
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
const assetDropdowns = new Map();
let openAssetDropdown = null;
const assetOptionList = document.createElement('div');
assetOptionList.id = 'assetOptionList';
assetOptionList.className = 'asset-option-list';
assetOptionList.setAttribute('role', 'listbox');
assetOptionList.hidden = true;
document.body.append(assetOptionList);
function closeAssetDropdown(restore = false) {
  if (!openAssetDropdown) return;
  const { trigger } = openAssetDropdown;
  trigger.setAttribute('aria-expanded', 'false');
  assetOptionList.hidden = true;
  openAssetDropdown = null;
  if (restore && trigger.isConnected) trigger.focus({preventScroll:true});
}
function positionAssetDropdown() {
  if (!openAssetDropdown) return;
  const r = openAssetDropdown.trigger.getBoundingClientRect();
  if (!r.width || !r.height || r.bottom <= 0 || r.top >= innerHeight) { closeAssetDropdown(); return; }
  const width = Math.min(innerWidth - 16, Math.max(r.width, 150));
  assetOptionList.style.width = width + 'px';
  assetOptionList.style.left = Math.max(8, Math.min(innerWidth - width - 8, r.right - width)) + 'px';
  const height = assetOptionList.offsetHeight;
  assetOptionList.style.top = Math.max(8, r.bottom + height + 6 <= innerHeight - 8 ? r.bottom + 5 : r.top - height - 5) + 'px';
}
function syncAssetDropdowns() {
  for (const { select, trigger, text } of assetDropdowns.values()) {
    text.textContent = select.selectedOptions[0]?.textContent || 'Tất cả';
    trigger.title = select.getAttribute('aria-label') + ': ' + text.textContent;
  }
  if (openAssetDropdown && (openAssetDropdown.choices !== JSON.stringify([...openAssetDropdown.select.options].map(o=>[o.value,o.textContent])) ||
    openAssetDropdown.trigger.getBoundingClientRect().width === 0)) closeAssetDropdown();
}
function showAssetDropdown(entry, focusIndex = null) {
  closeAssetDropdown();
  const { select, trigger } = entry;
  const options = [...select.options];
  openAssetDropdown = {...entry, choices: JSON.stringify(options.map(o=>[o.value,o.textContent]))};
  assetOptionList.setAttribute('aria-label', select.getAttribute('aria-label'));
  assetOptionList.innerHTML = options.map((o,i)=>'<button type="button" role="option" data-asset-option="'+i+'" aria-selected="'+String(o.selected)+'"><span>'+esc(o.textContent)+'</span>'+(o.selected?icon('check'):'')+'</button>').join('');
  assetOptionList.hidden = false;
  trigger.setAttribute('aria-expanded', 'true');
  positionAssetDropdown();
  const buttons=[...assetOptionList.querySelectorAll('button')];
  buttons.forEach((button,i)=>button.onclick=()=>{
    select.value=options[i].value;
    closeAssetDropdown(true);
    syncAssetDropdowns();
    select.dispatchEvent(new Event('change',{bubbles:true}));
  });
  (buttons[focusIndex ?? select.selectedIndex] || buttons[0])?.focus({preventScroll:true});
}
for (const id of ['assetFormat', 'assetCreator', 'assetSort']) {
  const select = $('#' + id), trigger = document.createElement('button');
  trigger.type = 'button'; trigger.className = 'asset-option-trigger';
  trigger.setAttribute('aria-label', select.getAttribute('aria-label'));
  trigger.setAttribute('aria-haspopup','listbox');trigger.setAttribute('aria-expanded','false');trigger.setAttribute('aria-controls','assetOptionList');
  const text=document.createElement('span');trigger.append(text);trigger.insertAdjacentHTML('beforeend',icon('chevron'));
  select.hidden=true;select.after(trigger);
  const entry={select,trigger,text};assetDropdowns.set(id,entry);
  trigger.onclick=()=>openAssetDropdown?.trigger===trigger?closeAssetDropdown():showAssetDropdown(entry);
  trigger.onkeydown=e=>{
    if (['ArrowDown','ArrowUp','Home','End'].includes(e.key)) {
      e.preventDefault();showAssetDropdown(entry,e.key==='Home'?0:e.key==='End'?select.options.length-1:null);
    } else if(e.key==='Escape') closeAssetDropdown(true);
  };
  select.onchange=()=>{syncAssetDropdowns();renderAssets();};
}
assetOptionList.onkeydown=e=>{
  const buttons=[...assetOptionList.querySelectorAll('button')],i=buttons.indexOf(document.activeElement);
  if(e.key==='Escape'){e.preventDefault();closeAssetDropdown(true);return;}
  if(e.key==='Tab'){closeAssetDropdown(true);return;}
  if(!['ArrowDown','ArrowUp','Home','End'].includes(e.key)||!buttons.length)return;
  e.preventDefault();
  buttons[e.key==='Home'?0:e.key==='End'?buttons.length-1:(i+(e.key==='ArrowDown'?1:-1)+buttons.length)%buttons.length]?.focus();
};
document.addEventListener('pointerdown',e=>{if(openAssetDropdown&&!assetOptionList.contains(e.target)&&!openAssetDropdown.trigger.contains(e.target))closeAssetDropdown();});
document.addEventListener('scroll',positionAssetDropdown,true);
window.addEventListener('resize',positionAssetDropdown);
syncAssetDropdowns();
function renderFileReplyDrafts() {
  const root = $('#employeeFileReplies'), files = fileReplyDrafts.get(selected) || [];
  root.hidden = !files.length;
  root.innerHTML = files.map((file) => `<div class="employee-file-reply-chip"><span title="${esc(file.name)}">Phản hồi về tệp: ${esc(file.name)}</span><button type="button" aria-label="Bỏ phản hồi tệp" data-remove-reply-file="${esc(file.id)}" ${sending?'disabled':''}>${icon('close')}</button></div>`).join('');
  root.querySelectorAll('[data-remove-reply-file]').forEach(button=>button.onclick=()=>{
    if(sending)return;fileReplyDrafts.set(selected,files.filter(file=>file.id!==button.dataset.removeReplyFile));renderFileReplyDrafts();updateComposer();$('#msg').focus();
  });
}
function replyToAsset(f, taskId) {
  if (!f || !canReplyToMedia(taskId)) return;
  if(mobilePanel==='media')setMobilePanel(null,{focus:false});
  if (resultsFullscreen) setResultsFullscreen(false);
  const files=fileReplyDrafts.get(taskId)||[];
  if(!files.some(file=>file.id===f.id)){
    if(files.length>=12)return toast('Mỗi lượt phản hồi hỗ trợ tối đa 12 tệp.');
    fileReplyDrafts.set(taskId,[...files,{id:f.id,name:f.name}]);
  }
  renderFileReplyDrafts();updateComposer();
  if ($('#msg').disabled) toast('Đã chuẩn bị phản hồi. Tiếp tục phiên để gửi.');
  else $('#msg').focus();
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
  syncAssetDropdowns();
  $('#tabs [data-filter=all]').click();
};

function reportTiming(value) {
  const spent = value.elapsed == null ? '' : ' · Đã chạy: ' + durationLabel(value.elapsed);
  if (value.requestStatus === 'running' && value.status === 'running') {
    let estimate;
    const e = value.eta;
    // New server responses contain the original total estimate. During a
    // rolling deployment, the previous Leader estimate is also a valid total.
    const previous = e?.source === 'leader' || (!e && !Object.hasOwn(value,'timingWaiting')) ? value.initialEstimate : null;
    const lowMs = e?.totalLowMs ?? previous?.lowSeconds * 1000;
    const highMs = e?.totalHighMs ?? previous?.highSeconds * 1000;
    if (Number.isFinite(lowMs) && Number.isFinite(highMs)) {
      const low = Math.floor(lowMs / 1000), high = Math.ceil(highMs / 1000);
      estimate = low === high ? '≈ ' + durationLabel(high) : durationLabel(low) + ' – ' + durationLabel(high);
      if (e?.overdue || value.elapsed >= high) estimate += ' · Quá dự kiến';
    } else if (e?.overdue) estimate = 'Quá dự kiến';
    else estimate = value.totalTasks ? 'Chưa đủ dữ liệu' : 'Đang ước tính…';
    const waiting = value.timingWaiting || value.timingVisible === false;
    return 'EST (tổng thời gian): ' + estimate + spent + (waiting ? ' · Đang chờ' : '');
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
  $("#employeeBrowser").disabled = !selected || !run?.canSend;
  const input = $('#msg'),
    text = input.value.trim(),
    files = draftAttachments(), fileReplies=fileReplyDrafts.get(selected)||[];
  const active = Boolean(run && run.id === selected),
    canSend = Boolean(active && run.canSend);
  const command = /^\/status$/i.test(text);
  input.disabled = Boolean(!active || sending);
  $('#chatForm').dataset.composeState = sending ? 'sending' : canSend ? 'ready' : active ? 'restricted' : 'unavailable';
  input.placeholder =
    !active
      ? 'Chọn task để nhắn…'
      : run?.status === 'running'
      ? '/status để xem tiến độ hoạt động của team'
      : run?.requiresMemberConfiguration
        ? 'Liên hệ quản trị viên cấu hình lại thành viên và Leader.'
        : run?.composerPaused
        ? 'Tiếp tục task trong menu ⋯ để gửi yêu cầu…'
        : canSend ? 'Nhắn cho Team…' : '/status để xem tiến độ';
  $('#employeeReplyCancel').disabled = sending;
  $('#attach').disabled = !active || !run.canAttach || sending || run.composerPaused;
  if($('#attach').disabled)closeAttachmentMenu();
  const stop = active && (run.canCancel || run.canceling) && !text && !files.length && !fileReplies.length;
  $('#stopRequest').hidden = !stop;
  $('#stopRequest').disabled = sending || run?.canceling || !run?.canCancel;
  $('#sendButton').hidden = Boolean(stop);
  $('#sendButton').disabled = !active || sending || (!command && (!canSend || (!text && !files.length && !fileReplies.length)));
  $('#sendButton').title = canSend && !text && !files.length && !fileReplies.length ? 'Nhập tin nhắn hoặc đính kèm tệp để gửi' : 'Gửi';
  const q = $('#employeeQueue');
  q.hidden = !run?.queueCount && !run?.canceling;
  q.textContent = run?.canceling ? 'Đang hủy yêu cầu…' : (run?.queueCount || 0) + ' yêu cầu trong hàng đợi';
  $('#employeeAttachments').querySelectorAll('[data-remove-file]').forEach(button=>button.disabled=sending);
  syncMediaReplyControls();
  teamCommands.update();
}
// Draft thumbnails use browser-owned object URLs; no upload or server access
// happens until the user actually sends the request.
function isDraftImage(file) {
  return file instanceof Blob && !file.host && (file.type.startsWith('image/') ||
    /\.(?:png|jpe?g|gif|webp|bmp|avif|svg|ico|heic|heif|tiff?)$/i.test(file.name||''));
}
function releaseDraftImageUrls(visible) {
  const keep=new Set(visible);
  for(const [file,url] of draftImageUrls)if(!keep.has(file)){
    URL.revokeObjectURL(url);draftImageUrls.delete(file);
  }
}
function draftImageUrl(file) {
  if(!isDraftImage(file))return null;
  if(!draftImageUrls.has(file))draftImageUrls.set(file,URL.createObjectURL(file));
  return draftImageUrls.get(file);
}
function openDraftImage(file) {
  const url=draftImageUrls.get(file);
  if(!url)return;
  $('#employeeDraftImageDialog')?.close();
  const dialog=document.createElement('dialog');
  dialog.id='employeeDraftImageDialog';dialog.className='employee-draft-image-dialog';
  dialog.setAttribute('aria-label','Xem trước ảnh đính kèm');
  dialog.innerHTML=`<header><strong>${esc(file.name)}</strong><button type="button" data-close aria-label="Đóng" title="Đóng">${icon('close')}</button></header><div class="employee-draft-image-stage"><img alt="${esc(file.name)}" src="${esc(url)}"><p hidden>Không thể xem trước định dạng ảnh này.</p></div>`;
  const image=dialog.querySelector('img');
  image.onerror=()=>{image.hidden=true;dialog.querySelector('p').hidden=false;};
  dialog.querySelector('[data-close]').onclick=()=>dialog.close();
  dialog.addEventListener('close',()=>dialog.remove(),{once:true});
  document.body.append(dialog);dialog.showModal();
}
function renderAttachmentDrafts() {
  const files=draftAttachments(),root=$('#employeeAttachments');
  releaseDraftImageUrls(files);
  root.hidden=!files.length;
  root.innerHTML=files.map((file,i)=>{
    const url=draftImageUrl(file);
    const remove=`<button type="button" data-remove-file="${i}" title="Bỏ tệp" aria-label="Bỏ ${esc(file.name)}" ${sending?'disabled':''}>${icon('close')}</button>`;
    if(url)return `<span class="employee-attachment employee-image-attachment"><button type="button" class="employee-image-preview" data-preview-draft="${i}" title="Xem trước ${esc(file.name)}" aria-label="Xem trước ${esc(file.name)}"><span class="employee-draft-thumb"><img src="${esc(url)}" alt="${esc(file.name)}" loading="lazy" decoding="async"><span class="employee-preview-fallback" hidden>${icon('file')}</span></span><span class="employee-draft-caption">${esc(file.name)}</span></button>${remove}</span>`;
    return `<span class="employee-attachment">${icon('file')}<span title="${esc(file.name)}">${esc(file.name)}</span>${remove}</span>`;
  }).join('');
  root.querySelectorAll('[data-preview-draft]').forEach(button=>{
    const image=button.querySelector('img'),fallback=button.querySelector('.employee-preview-fallback');
    const unavailable=()=>{image.hidden=true;fallback.hidden=false;};
    image.addEventListener('error',unavailable,{once:true});
    if(image.complete&&!image.naturalWidth)unavailable();
    button.onclick=()=>openDraftImage(files[Number(button.dataset.previewDraft)]);
  });
  root.querySelectorAll('[data-remove-file]').forEach(button=>button.onclick=()=>{
    if(sending)return;
    const next=draftAttachments().filter((_,i)=>i!==Number(button.dataset.removeFile));
    attachmentDrafts.set(selected,next);renderAttachmentDrafts();updateComposer();
  });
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
let attachmentPickerScope = null;
function closeAttachmentMenu(restore=false) {
  $('#employeeAttachmentMenu').hidden=true; $('#attach').setAttribute('aria-expanded','false');
  if(restore)$('#attach').focus();
}
function openAttachmentMenu(){
  if($('#attach').disabled)return;
  const menu=$('#employeeAttachmentMenu');
  if(!menu.hidden)return closeAttachmentMenu(true);
  const options=[['media','preview','Ảnh và video từ thiết bị này'],['device','folder','Tệp / thư mục từ thiết bị này'],['host','server','Tệp / thư mục từ máy chủ gốc']];
  menu.innerHTML=options.map(([action,glyph,label])=>`<button type="button" role="menuitem" data-attach-choice="${action}">${icon(glyph)}<span>${label}</span></button>`).join('');
  menu.hidden=false;$('#attach').setAttribute('aria-expanded','true');
  const rect=$('#attach').getBoundingClientRect();
  menu.style.left=Math.max(8,Math.min(innerWidth-menu.offsetWidth-8,rect.left))+'px';
  menu.style.top=Math.max(8,rect.top-menu.offsetHeight-6)+'px';
  menu.querySelectorAll('button').forEach(button=>button.onclick=()=>{
    attachmentPickerScope=selected;closeAttachmentMenu();
    if(button.dataset.attachChoice==='media')$('#employeeMediaInput').click();
    else if(button.dataset.attachChoice==='device')chooseDeviceAttachment();
    else openHostAttachmentPicker(selected);
  });
  menu.querySelector('button')?.focus();
}
$('#attach').onclick=openAttachmentMenu;
document.addEventListener('pointerdown',e=>{if(!$('#employeeAttachmentMenu').hidden&&!$('#employeeAttachmentMenu').contains(e.target)&&!$('#attach').contains(e.target))closeAttachmentMenu();});
$('#employeeAttachmentMenu').onkeydown=e=>{
  if(e.key==='Escape'){e.preventDefault();closeAttachmentMenu(true);return;}
  if(!['ArrowDown','ArrowUp'].includes(e.key))return;e.preventDefault();
  const buttons=[...$('#employeeAttachmentMenu').querySelectorAll('button')],i=buttons.indexOf(document.activeElement);
  buttons[(i+(e.key==='ArrowDown'?1:-1)+buttons.length)%buttons.length]?.focus();
};
function chooseDeviceAttachment(){
  const dialog=document.createElement('dialog');
  dialog.className='employee-attachment-dialog employee-device-dialog';
  dialog.setAttribute('aria-labelledby','employee-device-heading');
  dialog.setAttribute('aria-describedby','employee-device-description');
  dialog.innerHTML=`<header class="employee-device-heading"><span class="employee-device-symbol" aria-hidden="true">${icon('file-zip')}</span><div class="employee-device-copy"><h2 id="employee-device-heading">Tệp / thư mục từ thiết bị này</h2><p id="employee-device-description">Thư mục được đóng gói ZIP, tối đa 64 MiB.</p></div><button type="button" data-close aria-label="Đóng" title="Đóng">${icon('close')}</button></header><div class="employee-device-actions"><button type="button" data-device-file autofocus>${icon('upload')}<span>Chọn tệp</span></button><button type="button" data-device-folder>${icon('folder')}<span>Chọn thư mục</span></button></div>`;
  document.body.append(dialog);
  dialog.querySelector('[data-close]').onclick=()=>dialog.close();
  dialog.querySelector('[data-device-file]').onclick=()=>{dialog.close();$('#employeeFileInput').click();};
  dialog.querySelector('[data-device-folder]').onclick=()=>{dialog.close();$('#employeeFolderInput').click();};
  dialog.addEventListener('close',()=>dialog.remove(),{once:true});dialog.showModal();
}
for(const inputId of ['employeeFileInput','employeeMediaInput']){
  $('#'+inputId).onchange=e=>{
    if(selected===attachmentPickerScope)addDraftFiles(e.target.files);e.target.value='';
  };
}
$('#employeeFolderInput').onchange=async e=>{
  const picked=[...e.target.files],scope=attachmentPickerScope;e.target.value='';
  if(!picked.length||scope!==selected)return;
  try{
    const files=picked.filter(f=>!f.webkitRelativePath.split('/').some(part=>part.startsWith('.')||part==='node_modules'));
    if(!files.length||files.length>1000||files.reduce((n,f)=>n+f.size,0)>64*1024*1024)throw new Error('Thư mục tối đa 1.000 tệp và 64 MiB (không gồm tệp ẩn).');
    const entries=[];
    for(const f of files)entries.push({name:f.webkitRelativePath,data:new Uint8Array(await f.arrayBuffer())});
    const zip=storedZip(entries),name=(files[0].webkitRelativePath.split('/')[0]||'folder').slice(0,116)+'.zip';
    if(selected===scope)addDraftFiles([new File([zip],name,{type:'application/zip'})]);
  }catch(error){showComposerError(error.message);}
};
async function openHostAttachmentPicker(taskId){
  if(!taskId||selected!==taskId)return;
  const dialog=document.createElement('dialog');dialog.className='employee-attachment-dialog employee-host-dialog';
  dialog.innerHTML='<header><strong>Tệp / thư mục từ máy chủ gốc</strong><button type="button" data-close>×</button></header><div class="host-picker-toolbar"><button type="button" data-home>Thư mục dự án</button><button type="button" data-parent>Thư mục cha</button></div><p data-path></p><div data-host-rows class="employee-host-rows"></div><p role="alert" data-host-error class="error"></p><button type="button" data-confirm>Thêm mục đã chọn</button>';
  document.body.append(dialog);dialog.showModal();
  const chosen=new Map();let current,loading=false;
  const error=dialog.querySelector('[data-host-error]'),confirmButton=dialog.querySelector('[data-confirm]'),list=dialog.querySelector('[data-host-rows]');
  function render(){
    confirmButton.disabled=loading||!chosen.size;confirmButton.textContent='Thêm mục đã chọn ('+chosen.size+')';
    dialog.querySelector('[data-parent]').disabled=loading||current?.parent==null;
    dialog.querySelector('[data-home]').disabled=loading;
    if(!current)return;
    dialog.querySelector('[data-path]').textContent=current.label;
    const items=[{name:'Chọn thư mục này',path:current.path,folder:true},...current.items];
    list.innerHTML=items.map((item,index)=>`<div class="employee-host-row"><input type="checkbox" data-host-check="${index}" ${chosen.has(item.path)?'checked':''} aria-label="Chọn ${esc(item.name)}"><button type="button" data-host-browse="${index}" ${!item.folder||index===0?'disabled':''}>${icon(item.folder?'folder':'file')}<span>${esc(item.name)}</span></button></div>`).join('');
    list.querySelectorAll('[data-host-check]').forEach(check=>check.onchange=()=>{
      const item=items[Number(check.dataset.hostCheck)];
      if(check.checked&&chosen.size+draftAttachments().length>=10){check.checked=false;error.textContent='Mỗi lượt hỗ trợ tối đa 10 đính kèm.';return;}
      if(check.checked)chosen.set(item.path,item);else chosen.delete(item.path);
      confirmButton.disabled=!chosen.size;confirmButton.textContent='Thêm mục đã chọn ('+chosen.size+')';
    });
    list.querySelectorAll('[data-host-browse]').forEach(button=>button.onclick=()=>browse(items[Number(button.dataset.hostBrowse)].path));
  }
  async function browse(path=''){
    if(loading)return;loading=true;error.textContent='';render();
    try{current=await api('/tasks/'+urlId(taskId)+'/attachment-browser?'+new URLSearchParams({path}));}catch(failure){error.textContent=failure.message;}finally{loading=false;if(dialog.open)render();}
  }
  dialog.querySelector('[data-close]').onclick=()=>dialog.close();dialog.querySelector('[data-home]').onclick=()=>browse();
  dialog.querySelector('[data-parent]').onclick=()=>browse(current.parent);
  confirmButton.onclick=()=>{
    if(selected===taskId)addDraftFiles([...chosen.values()].map(item=>({name:item.folder?(item.name==='Chọn thư mục này'?'Thư mục đã chọn':item.name)+'.zip':item.name,size:0,host:true,path:item.path,folder:item.folder})));
    dialog.close();
  };
  dialog.addEventListener('close',()=>dialog.remove(),{once:true});
  await browse();
}
$('#msg').oninput = () => {
  if (selected) taskDrafts.set(selected, $('#msg').value);
  showComposerError('');
  updateComposer();
};
$('#msg').addEventListener('keydown',event=>teamCommands.keydown(event));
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
  if(file.host){const {id}=await api(path+'/host',{method:'POST',body:JSON.stringify({path:file.path,folder:file.folder})});staged.push(id);return id;}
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
    reply = replyDrafts.get(id), assetReplies=fileReplyDrafts.get(id)||[];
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
  if (!run.canSend || (!text && !files.length && !assetReplies.length)) return;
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
        assetReplyIds: assetReplies.map(file=>file.id),
        ...(reply ? { reply: { requestId: reply.requestId, author: reply.author } } : {}),
      }),
    });
    taskDrafts.delete(id);
    attachmentDrafts.delete(id);
    replyDrafts.delete(id);
    fileReplyDrafts.delete(id);
    if (selected === id) {
      input.value = '';
      renderAttachmentDrafts();
      renderReplyDraft();
      renderFileReplyDrafts();
      await refreshLive().catch(() => {});
      refreshRun();
    }
  } catch (err) {
    for (const stage of staged)
      api('/tasks/' + urlId(id) + '/attachments/' + urlId(stage), { method: 'DELETE' }).catch(() => {});
    if (err.code === 'SUDO_PASSWORD_REQUIRED' && adminView) toast('Xác thực Full access + sudo tại Thông tin máy chủ (Admin).');
    else showComposerError(err.message);
  } finally {
    sending = false;
    updateComposer();
  }
};
// One shared state per selected Team/member, so the creation and MD dialogs
// reflect the same probe without creating a task or launching on render.
const probeKey=(teamId,agentId)=>JSON.stringify([teamId,agentId]);
const probeHeartbeat='<svg class="icon" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M2 12h5l3-8 4 16 3-8h5"/></svg>';
function probePresentation(probe) {
  if(!probe)return {tone:'neutral',label:'Kiểm tra phản hồi agent',short:''};
  if(probe.pending)return {tone:'processing',label:'Đang kiểm tra agent…',short:'Đang kiểm tra…'};
  if(probe.error)return {tone:'warning',label:probe.error,short:probe.error};
  const duration=Number.isFinite(probe.latencyMs)?' · '+new Intl.NumberFormat('vi-VN',{maximumFractionDigits:1}).format(probe.latencyMs/1000)+' giây':'';
  const labels={timeout:'Hết thời gian chờ',cancelled:'Đã hủy kiểm tra',quota:'Hết quota / giới hạn lượt gọi',auth:'Lỗi xác thực',model:'Model không khả dụng',unavailable:'CLI chưa sẵn sàng',empty:'Phản hồi trống',failed:'Agent không phản hồi'};
  const short=probe.status==='responded'?(probe.verified?'Phản hồi OK':'Có phản hồi')+duration:(labels[probe.reason]||labels.failed)+duration;
  return {tone:probe.status==='responded'?(probe.verified?'complete':'warning'):'error',label:short,short};
}
function agentProbeButton(team,member) {
  const allowed=team?.canProbe===true&&member.canProbe!==false;
  const probe=agentProbes.get(probeKey(team?.id,member.id));
  const view=probePresentation(probe),label=allowed?view.label+' · '+member.name:'Chưa được cấp quyền kiểm tra agent';
  return `<button type="button" class="employee-agent-probe" data-probe-team="${esc(team?.id)}" data-probe-agent="${esc(member.id)}" data-probe-name="${esc(member.name)}" data-probe-allowed="${allowed}" data-tone="${view.tone}" aria-label="${esc(label)}" title="${esc(label)}" aria-busy="${Boolean(probe?.pending)}" ${!allowed||probe?.pending?'disabled':''}>${probeHeartbeat}<span>Kiểm tra</span></button>`;
}
function agentProbeResult(team,member){const view=probePresentation(agentProbes.get(probeKey(team?.id,member.id)));return `<span class="employee-agent-probe-result" data-probe-result-team="${esc(team?.id)}" data-probe-result-agent="${esc(member.id)}" data-tone="${view.tone}" role="status" title="${esc(view.short)}" ${view.short?'':'hidden'}>${esc(view.short)}</span>`;}
function paintAgentProbe(teamId,agentId){
  const probe=agentProbes.get(probeKey(teamId,agentId)),view=probePresentation(probe);
  for(const b of document.querySelectorAll('[data-probe-team][data-probe-agent]'))if(b.dataset.probeTeam===teamId&&b.dataset.probeAgent===agentId){
    const allowed=b.dataset.probeAllowed==='true';const label=allowed?view.label+' · '+b.dataset.probeName:'Chưa được cấp quyền kiểm tra agent';
    b.dataset.tone=view.tone;b.title=label;b.setAttribute('aria-label',label);b.setAttribute('aria-busy',String(Boolean(probe?.pending)));b.disabled=!allowed||Boolean(probe?.pending);
  }
  for(const r of document.querySelectorAll('[data-probe-result-team][data-probe-result-agent]'))if(r.dataset.probeResultTeam===teamId&&r.dataset.probeResultAgent===agentId){r.dataset.tone=view.tone;r.textContent=r.title=view.short;r.hidden=!view.short;}
}
document.addEventListener('click',async e=>{
  const b=e.target.closest('.employee-agent-probe');if(!b)return;e.preventDefault();e.stopPropagation();
  const {probeTeam:teamId,probeAgent:agentId}=b.dataset,key=probeKey(teamId,agentId);
  if(b.disabled||agentProbes.get(key)?.pending)return;
  const pending={pending:true};agentProbes.set(key,pending);paintAgentProbe(teamId,agentId);
  let result;
  try{result=(await api('/teams/'+urlId(teamId)+'/agents/'+urlId(agentId)+'/probe',{method:'POST'})).probe;}
  catch(error){result={error:error.message};}
  if(agentProbes.get(key)!==pending)return;
  agentProbes.set(key,result||{error:'Không nhận được kết quả kiểm tra.'});paintAgentProbe(teamId,agentId);
},true);
const memberDialog = $('#teamMembersDialog');
let activeMemberId = null;
function membersDialog(id, { single = false } = {}) {
  const team = selectedTeam();
  const roster = [...(team?.members || [])].sort(
    (a, b) => Number(b.role === 'leader') - Number(a.role === 'leader'),
  );
  const selectedMember = roster.find((m) => m.id === id) || (single ? null : roster[0]);
  activeMemberId = selectedMember?.id || null;
  memberDialog.classList.toggle('single-agent-md', single);
  $('#teamMembersTitle').textContent = single ? 'Preview Agent.md' : 'Thành viên Team';
  $('#teamMembersCount').textContent = single ? 'Chỉ xem · ' + (team?.name || 'Team') : roster.length + ' thành viên · Chỉ xem';
  $('#teamMembersClose').setAttribute('aria-label', single ? 'Đóng preview Agent.md' : 'Đóng thành viên Team');
  const list = $('#teamMembersList');
  list.hidden = single;
  const scrollLeft = list.scrollLeft,
    scrollTop = list.scrollTop;
  list.innerHTML = single ? '' : roster.length
    ? roster
        .map((member) => {
          const role = member.role === 'leader' ? 'Leader' : 'Worker';
          const pressed = member.id === activeMemberId;
          return `<div class="team-member-choice ${pressed?'selected':''}" data-member-row="${esc(member.id)}"><img src="${logos[member.provider]||logos.harbor}" alt=""><span class="team-member-label"><span class="employee-agent-name-row"><button type="button" class="employee-agent-name-select" data-member-id="${esc(member.id)}" aria-pressed="${pressed}"><strong>${esc(member.name)}</strong></button></span><small class="${role==='Leader'?'team-member-role leader':''}">${role}</small></span>${icon('chevron')}</div>`;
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
      '</span>' + agentProbeButton(team,selectedMember) + '</div><div class="team-members-notice">' +
      icon('lock') +
      ' Chỉ đọc</div>' + agentProbeResult(team,selectedMember) + '</div><div class="team-member-role-card"><h4>Vai trò MD</h4><pre>' +
      esc(selectedMember.roleMd || 'Chưa có mô tả vai trò được chia sẻ.') +
      '</pre></div>';
  } else detail.innerHTML = '<div class="team-members-empty">' + (single ? 'Không có Agent.md được chia sẻ cho thành viên này.' : 'Chọn thành viên để xem vai trò.') + '</div>';
  list.querySelectorAll('[data-member-row]').forEach(row=>row.onclick=e=>{if(!e.target.closest('button'))row.querySelector('[data-member-id]').click();});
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
enableDialogLightDismiss(memberDialog);
enableDialogLightDismiss($('#drawer'));
$('#drawer').addEventListener('close', () => {
  if ($('#drawer').open) return;
  const toastNode = $('#toast');
  if (toastNode.parentElement === $('#drawer')) document.body.append(toastNode);
  if (mobileWorkspace.matches && document.activeElement === document.body) $('#mobileTaskToggle').focus({preventScroll:true});
});
$('#closeDrawer').onclick = () => $('#drawer').close();
$('#sideNew').onclick = async () => {
  if(mobilePanel==='tasks')setMobilePanel(null,{focus:false});
  const teamId = $('#team').value;
  const button = $('#sideNew');
  if (!teamId || button.disabled) return;
  button.disabled = true;
  let team;
  try {
    // Refresh the published roster and safe defaults each time the dialog opens.
    teams = await api('/teams');
    if ($('#team').value !== teamId) return;
    team = teams.find(t => t.id === teamId);
    if (!team?.canCreate) return toast('Team chưa được cấp quyền tạo task.');
  } catch (error) { toast(error.message); return; }
  finally { teamHeader(); }
  $('#dialogTitle').textContent = 'Tạo task mới';
  $('#dialogSubtitle').textContent = team.name;
  const members = [...team.members].sort((a,b) => Number(b.role === 'leader') - Number(a.role === 'leader'));
  const workspace = team.workspace || (adminView ? (team.workspaces || [])[0] : null);
  const initialSupport = team.leaderSupport || { enabled: false, maxConcurrent: 3 };
  const roster = members.map(m => `<div class="new-task-member"><div class="new-task-member-preview" data-preview-row="${esc(m.id)}"><span class="new-task-member-avatar"><img src="${logos[m.provider] || logos.harbor}" alt=""></span><span class="new-task-member-name"><span class="employee-agent-name-row"><button type="button" class="employee-agent-name-select" data-preview-member="${esc(m.id)}" title="Xem Agent.md" aria-label="Xem Agent.md · ${esc(m.name)}"><strong>${esc(m.name)}</strong></button></span><small class="${m.role === 'leader' ? 'leader' : ''}">${m.role === 'leader' ? 'Leader · Bắt buộc' : 'Worker'}</small><span class="employee-agent-check-row">${agentProbeButton(team,m)}${agentProbeResult(team,m)}</span></span></div>${m.role === 'leader' ? '<span class="new-task-leader-lock" title="Leader bắt buộc">' + icon('lock') + '</span>' : ''}<input class="new-task-switch" type="checkbox" role="switch" name="employeeMember" value="${esc(m.id)}" aria-label="${esc(m.name)}" checked ${m.role === 'leader' ? 'disabled' : ''}/></div>`).join('');
  $('#dialogContent').innerHTML = `<form id="newTaskForm" class="new-task-form" novalidate>
    <div class="new-task-tabs" role="tablist" aria-label="Cấu hình task">
      <button type="button" role="tab" id="new-task-tab-info" aria-controls="new-task-info" aria-selected="true" data-new-task-tab="info">${icon('briefcase')}<span>Thông tin Task</span></button>
      <button type="button" role="tab" id="new-task-tab-members" aria-controls="new-task-members" aria-selected="false" data-new-task-tab="members">${icon('user')}<span>Nhân viên</span></button>
      <button type="button" role="tab" id="new-task-tab-support" aria-controls="new-task-support" aria-selected="false" data-new-task-tab="support">${icon('flow-tree')}<span>Hỗ trợ Leader</span></button>
    </div>
    <section role="tabpanel" id="new-task-info" aria-labelledby="new-task-tab-info" class="new-task-panel">
      <div class="new-task-card"><label for="new-task-name">Tên task</label><input id="new-task-name" name="name" maxlength="80" placeholder="Nhập tên task" required>
      </div>
    </section>
    <section role="tabpanel" id="new-task-members" aria-labelledby="new-task-tab-members" class="new-task-panel" hidden>
      <div class="new-task-card"><div class="new-task-card-head"><strong>Thành viên tham gia</strong><span id="newTaskMemberCount"></span></div><div class="new-task-roster">${roster}</div></div>
    </section>
    <section role="tabpanel" id="new-task-support" aria-labelledby="new-task-tab-support" class="new-task-panel" hidden>
      <div class="new-task-card"><label class="new-task-member new-task-support-toggle"><span class="new-task-member-avatar">${icon('flow-tree')}</span><span class="new-task-member-name"><strong>Hỗ trợ Leader</strong><small>Cho phép Leader sử dụng subagents</small></span><input type="checkbox" role="switch" class="new-task-switch" name="supportEnabled" aria-label="Bật hỗ trợ Leader"></label>
      <div class="new-task-count"><label for="new-task-limit">Số subagent tối đa</label><div class="new-task-stepper"><button type="button" data-new-step="-1" aria-label="Giảm số subagent">−</button><input type="number" id="new-task-limit" name="maxConcurrent" min="1" max="10" step="1" value="${esc(initialSupport.maxConcurrent)}"><button type="button" data-new-step="1" aria-label="Tăng số subagent">+</button></div></div>
      <p class="small">Model và effort theo cấu hình Team.</p></div>
    </section>
    <p role="alert" class="error" id="taskError"></p>
    <div class="new-task-footer"><button type="button" id="cancelNewTask">Hủy</button><button type="submit" class="side-new">${icon('plus')} Tạo task</button></div>
  </form>`;
  if (!$('#drawer').open) $('#drawer').showModal();
  const form = $('#newTaskForm'), tabs = [...form.querySelectorAll('[data-new-task-tab]')];
  const selectedIds = () => [...form.querySelectorAll('[name="employeeMember"]:checked')].map(input => input.value);
  const updateCount = () => { $('#newTaskMemberCount').textContent = selectedIds().length + '/' + members.length + ' đã chọn'; };
  function activate(key) {
    for (const tab of tabs) { const active = tab.dataset.newTaskTab === key; tab.setAttribute('aria-selected', String(active)); tab.tabIndex = active ? 0 : -1; }
    form.querySelectorAll('[role="tabpanel"]').forEach(panel => panel.hidden = panel.id !== 'new-task-' + key);
  }
  tabs.forEach((tab, i) => {
    tab.onclick = () => activate(tab.dataset.newTaskTab);
    tab.onkeydown = e => { if (!['ArrowLeft','ArrowRight','Home','End'].includes(e.key)) return; e.preventDefault(); const j=e.key==='Home'?0:e.key==='End'?tabs.length-1:(i+(e.key==='ArrowLeft'?-1:1)+tabs.length)%tabs.length; tabs[j].click();tabs[j].focus(); };
  });
  form.querySelectorAll('[name="employeeMember"]').forEach(input => input.onchange = updateCount);
  form.querySelectorAll('[data-preview-row]').forEach(row=>row.onclick=e=>{if(!e.target.closest('button'))row.querySelector('[data-preview-member]').click();});
  form.querySelectorAll('[data-preview-member]').forEach(button => button.onclick = () => membersDialog(button.dataset.previewMember, { single: true }));
  const enabled=form.elements.supportEnabled, limit=form.elements.maxConcurrent, steppers=[...form.querySelectorAll('[data-new-step]')];
  const syncSupport=()=>{limit.disabled=!enabled.checked;steppers.forEach(b=>b.disabled=!enabled.checked||(Number(b.dataset.newStep)<0?Number(limit.value)<=1:Number(limit.value)>=10));};
  enabled.onchange=syncSupport;limit.oninput=syncSupport;
  steppers.forEach(b=>b.onclick=()=>{limit.value=String(Math.min(10,Math.max(1,(Number(limit.value)||3)+Number(b.dataset.newStep))));syncSupport();});
  updateCount();syncSupport();activate('info');form.elements.name.focus();
  $('#cancelNewTask').onclick = () => $('#drawer').close();
  form.onsubmit = async e => {
    e.preventDefault();
    const name=form.elements.name.value.trim(), workspaceId=workspace?.id, ids=selectedIds(), count=Number(limit.value);
    const error=$('#taskError'); error.textContent='';
    if (!name || !workspaceId) {activate('info');error.textContent=!name?'Nhập tên task.':'Team chưa có thư mục làm việc mặc định.';return;}
    if (!ids.length || !ids.includes(members.find(m=>m.role==='leader')?.id)) {activate('members');error.textContent='Leader phải tham gia task.';return;}
    if (!Number.isInteger(count)||count<1||count>10) {activate('support');error.textContent='Số subagent tối đa từ 1 đến 10.';return;}
    const submit=form.querySelector('[type="submit"]'); submit.disabled=true;
    try {
      const result = await api('/tasks', { method: 'POST', body: JSON.stringify({ teamId, name, workspaceId, agentIds: ids, leaderSupport:{enabled:enabled.checked,maxConcurrent:count} }) });
      $('#drawer').close();
      tasks = await api('/tasks');
      await selectTask(result.id);
    } catch(e) {error.textContent=e.message;}
    finally {submit.disabled=false;}
  };
};
$('#taskSearch').oninput = updateTasks;
$('#taskStatusFilters').querySelectorAll('[data-task-filter]').forEach(button => {
  button.onclick = () => {
    taskStatusFilter = taskStatusFilter === button.dataset.taskFilter ? '' : button.dataset.taskFilter;
    $('#taskStatusFilters').querySelectorAll('[data-task-filter]').forEach(item => item.setAttribute('aria-pressed', String(item.dataset.taskFilter === taskStatusFilter)));
    updateTasks();
  };
});
$('#team').onchange = () => {
  closeBrowserPanel();
  teamHeader();
  resetAssetThumbs();
  if (selected) taskDrafts.set(selected, $('#msg').value);
  selected = null;
  $('#msg').value = '';
  renderAttachmentDrafts();
  renderReplyDraft();
  renderFileReplyDrafts();
  run = null;
  clearPreview();
  $('#assetList').innerHTML = '<div class="empty-state">Chưa có tệp.</div>';
  $('#flow').innerHTML = '<div class="empty-state">Chưa có luồng Team.</div>';
  $('#assetCount').textContent = '0 mục';
  $('#assetSummary').textContent = '0 tệp kết quả';
  $('#workspaceTabCount').textContent = '0';
  $('#allAssetCount').textContent = '0';
  resetFlowLayout();
  updateComposer();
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
    await reloadTaskList();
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
  pinStorageKey = 'harbor.employee.pins.' + auth.id;
  taskPins.clear();
  try { const pins = JSON.parse(localStorage.getItem(pinStorageKey) || '[]'); if (Array.isArray(pins)) pins.filter((id) => typeof id === 'string').slice(0,200).forEach((id) => taskPins.add(id)); } catch {}
  taskListSignature = '';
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
    updateComposer();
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
