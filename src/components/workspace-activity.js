import { ui } from '../app/i18n.js';
import { teamSessionTitle } from '../../shared/team-session-title.js';

export function groupWorkspaceActivity(terminals = [], teams = []) {
  const groups = { terminal: { working: [], idle: [], unknown: [] }, team: { working: [], idle: [] } };
  for (const row of terminals) {
    if (!row.id || row.kind !== 'agent' || row.status !== 'running' || row.paused || row.archivedAt || row.statusKnown === false) continue;
    const phase = row.workState === 'working' || row.workState === 'idle' ? row.workState : 'unknown';
    groups.terminal[phase].push(row);
  }
  for (const row of teams) {
    if (!row.sessionId || row.archivedAt || row.statusKnown === false || row.pauseRequested || row.hasTerminal === false) continue;
    if (row.status === 'running' || row.status === 'idle') groups.team[row.status === 'running' ? 'working' : 'idle'].push(row);
  }
  return groups;
}

const storageKey = 'workspace-activity-widget:v1';
const finiteFraction = n => Number.isFinite(n) ? Math.max(0, Math.min(1, n)) : 1;
const keyFor = (kind, phase) => kind + '-' + phase;
const states = ['working', 'idle'];
const kinds = ['terminal', 'team'];
const phaseLabel = phase => ui(phase === 'working' ? 'Đang làm việc' : phase === 'idle' ? 'Đã xong / Chờ lệnh' : 'Chưa rõ trạng thái làm việc');
const phases = kind => kind === 'terminal' ? [...states, 'unknown'] : states;
const kindLabel = kind => kind === 'terminal' ? 'Terminal' : 'Team';
const logo = `<img src="/icons/agent-harbor-192.png" alt="" draggable="false" width="54" height="54">`;

export function createWorkspaceActivity({ workspace, icon, badge, esc, serverId, onNavigate }) {
  let preferences;
  try { preferences = JSON.parse(localStorage.getItem(storageKey)); } catch {}
  let enabled = preferences?.enabled !== false;
  let fraction = { x: finiteFraction(preferences?.x), y: finiteFraction(preferences?.y ?? 0) };
  let groups = groupWorkspaceActivity();
  let open = false, signature = '', drag = null, skipClick = false, frame = 0;
  const sections = new Map(kinds.flatMap(kind => phases(kind).map(phase => [keyFor(kind, phase), phase === 'working'])));
  const toggle = document.createElement('button');
  toggle.type = 'button'; toggle.className = 'secondary activity-widget-toggle';
  toggle.innerHTML = `<img src="/icons/agent-harbor-32.png" alt="" width="20" height="20">`;
  const host = document.createElement('div');
  host.className = 'activity-widget';
  host.innerHTML = `<button type="button" class="activity-widget-launcher" aria-expanded="false" aria-controls="workspace-activity-panel" aria-describedby="workspace-activity-hint">${logo}${kinds.flatMap(kind => states.map(phase => `<span aria-hidden="true" class="activity-widget-badge" data-activity-count="${keyFor(kind, phase)}">0</span>`)).join('')}</button><span class="sr-only" id="workspace-activity-hint">${ui('Kéo để di chuyển, hoặc dùng các phím mũi tên.')}</span><section class="activity-widget-panel" id="workspace-activity-panel" role="region" aria-label="${ui('Hoạt động phiên')}" hidden><header><strong>${ui('Hoạt động phiên')}</strong><button type="button" class="icon-button" data-activity-close aria-label="${ui('Đóng')}">${icon('close', 16)}</button></header><div data-activity-list></div></section>`;
  const launcher = host.querySelector('.activity-widget-launcher');
  const panel = host.querySelector('.activity-widget-panel');
  const list = panel.querySelector('[data-activity-list]');
  const close = panel.querySelector('[data-activity-close]');
  const counters = new Map([...host.querySelectorAll('[data-activity-count]')].map(el => [el.dataset.activityCount, el]));
  workspace.append(host);

  function save() {
    try { localStorage.setItem(storageKey, JSON.stringify({ enabled, ...fraction })); } catch {}
  }
  function labelledCounts() {
    return [ui('Hoạt động phiên'), ...kinds.map(kind => `${kindLabel(kind)}: ${phases(kind).filter(phase => phase !== 'unknown' || groups[kind][phase].length).map(phase => `${groups[kind][phase].length} ${phaseLabel(phase)}`).join(', ')}`)].join(' · ');
  }
  function setOpen(next, focus = false) {
    open = next && enabled && !host.hidden;
    panel.hidden = !open;
    launcher.setAttribute('aria-expanded', String(open));
    if (open) { renderList(); position(); if (focus) close.focus({ preventScroll: true }); }
    else if (focus && !host.hidden) launcher.focus({ preventScroll: true });
  }
  function syncVisibility() {
    host.hidden = !enabled || !serverId();
    toggle.title = ui(enabled ? 'Ẩn biểu tượng hoạt động' : 'Hiện biểu tượng hoạt động');
    toggle.setAttribute('aria-label', ui('Biểu tượng hoạt động'));
    toggle.setAttribute('aria-pressed', String(enabled));
    if (host.hidden) setOpen(false);
    else schedulePosition();
  }

  function bounds() {
    const viewport = window.visualViewport;
    const left = viewport?.offsetLeft || 0, top = viewport?.offsetTop || 0;
    const screenRight = left + (viewport?.width || document.documentElement.clientWidth);
    const screenBottom = top + (viewport?.height || document.documentElement.clientHeight);
    const main = workspace.querySelector('.main')?.getBoundingClientRect();
    const header = workspace.querySelector('.topbar')?.getBoundingClientRect();
    const mobileTeamNav = workspace.querySelector('.main[data-view="teams"] .team-tab-sidebar')?.getBoundingClientRect();
    const terminalInput = workspace.querySelector('.main[data-view="terminals"] #terminal-input:not([hidden])')?.getBoundingClientRect();
    const lower = [mobileTeamNav, terminalInput].filter(r => r?.height && r.top > top + 120 && r.top < screenBottom).map(r => r.top);
    const launcherSize = launcher.offsetWidth || 56;
    const inset = 17;
    const x = Math.max(left, main?.left || 0) + inset, y = Math.max(top, header?.bottom || 0) + inset;
    return { x, y, right: Math.max(x, screenRight - launcherSize - inset), bottom: Math.max(y, Math.min(screenBottom, ...lower) - launcherSize - inset), screenRight, screenBottom, size: launcherSize };
  }
  function position() {
    if (host.hidden) return;
    const b = bounds();
    const x = b.x + fraction.x * (b.right - b.x), y = b.y + fraction.y * (b.bottom - b.y);
    launcher.style.left = x + 'px'; launcher.style.top = y + 'px';
    if (!open) return;
    const margin = 10, gap = 12;
    const width = Math.min(300, Math.max(120, b.screenRight - (window.visualViewport?.offsetLeft || 0) - 2 * margin));
    panel.style.width = width + 'px';
    const minLeft = (window.visualViewport?.offsetLeft || 0) + margin;
    const minTop = (window.visualViewport?.offsetTop || 0) + margin;
    const availableAbove = y - gap - minTop, availableBelow = b.screenBottom - (y + b.size + gap) - margin;
    const above = availableAbove > availableBelow;
    panel.style.maxHeight = Math.max(75, above ? availableAbove : availableBelow) + 'px';
    panel.style.left = Math.max(minLeft, Math.min(x + b.size - width, b.screenRight - width - margin)) + 'px';
    panel.style.top = Math.max(minTop, above ? y - gap - panel.offsetHeight : y + b.size + gap) + 'px';
  }
  function schedulePosition() {
    if (!frame) frame = requestAnimationFrame(() => { frame = 0; position(); });
  }
  function move(x, y) {
    const b = bounds();
    fraction = { x: b.right > b.x ? finiteFraction((x - b.x) / (b.right - b.x)) : fraction.x, y: b.bottom > b.y ? finiteFraction((y - b.y) / (b.bottom - b.y)) : fraction.y };
    position();
  }

  function renderList() {
    const current = document.activeElement?.dataset;
    const focusKey = current?.activitySession;
    const focusKind = current?.activityKind;
    const focusedSummary = document.activeElement?.parentElement?.dataset?.activityCategory;
    list.innerHTML = kinds.map(kind => `<section class="activity-widget-section" aria-label="${kindLabel(kind)}"><h3>${kindLabel(kind)} <span>${phases(kind).reduce((sum, phase) => sum + groups[kind][phase].length, 0)}</span></h3>${phases(kind).filter(phase => phase !== 'unknown' || groups[kind][phase].length).map(phase => {
      const key = keyFor(kind, phase), rows = groups[kind][phase];
      return `<details data-activity-category="${key}" ${sections.get(key) ? 'open' : ''}><summary><i class="activity-widget-dot ${phase}" aria-hidden="true"></i>${phaseLabel(phase)} <span>${rows.length}</span></summary><div>${rows.map(row => {
        const isTeam = kind === 'team', id = isTeam ? row.sessionId : row.id;
        const name = (isTeam ? teamSessionTitle(row) : row.name) || id;
        const leader = isTeam ? row.members?.find(member => member.id === row.leaderId) : row;
        return `<button type="button" class="activity-widget-session" data-activity-kind="${kind}" data-activity-session="${esc(id)}" title="${esc(name)}">${leader?.provider ? badge(leader.provider) : icon(isTeam ? 'users' : 'terminal', 16)}<span>${esc(name)}</span></button>`;
      }).join('') || `<p>${ui('Không có phiên')}</p>`}</div></details>`;
    }).join('')}</section>`).join('');
    for (const details of list.querySelectorAll('[data-activity-category]')) details.ontoggle = () => {
      if (!details.isConnected) return;
      sections.set(details.dataset.activityCategory, details.open);
      schedulePosition();
    };
    if (focusKey !== undefined) ([...list.querySelectorAll('[data-activity-session]')].find(el => el.dataset.activitySession === focusKey && el.dataset.activityKind === focusKind) || close).focus({ preventScroll: true });
    else if (focusedSummary !== undefined) list.querySelector(`[data-activity-category="${focusedSummary}"] summary`)?.focus({ preventScroll: true });
  }
  function update(terminals, teams) {
    groups = groupWorkspaceActivity(terminals, teams);
    const next = JSON.stringify(kinds.flatMap(kind => phases(kind).map(phase => groups[kind][phase].map(row => [row.id || row.sessionId, row.name || row.firstQuestion, kind === 'team' ? row.members?.find(member => member.id === row.leaderId)?.provider : row.provider]))));
    if (next !== signature) {
      signature = next;
      for (const kind of kinds) for (const phase of states) {
        const count = groups[kind][phase].length;
        const element = counters.get(keyFor(kind, phase));
        element.textContent = count > 99 ? '99+' : count;
        element.dataset.active = String(count > 0);
      }
      launcher.setAttribute('aria-label', labelledCounts());
      if (open) { renderList(); schedulePosition(); }
    }
    syncVisibility();
  }

  toggle.onclick = () => { enabled = !enabled; save(); syncVisibility(); };
  launcher.onclick = event => {
    if (skipClick) { skipClick = false; return; }
    setOpen(!open, !open && event.detail === 0);
  };
  launcher.onpointerdown = event => {
    if (!event.isPrimary || event.button !== 0) return;
    skipClick = false;
    const r = launcher.getBoundingClientRect();
    drag = { id: event.pointerId, x: event.clientX, y: event.clientY, left: r.left, top: r.top, moved: false };
    launcher.setPointerCapture?.(event.pointerId);
  };
  launcher.onpointermove = event => {
    if (!drag || event.pointerId !== drag.id) return;
    const dx = event.clientX - drag.x, dy = event.clientY - drag.y;
    if (!drag.moved && Math.hypot(dx, dy) < 7) return;
    if (!drag.moved) setOpen(false);
    drag.moved = true; launcher.classList.add('is-dragging');
    move(drag.left + dx, drag.top + dy);
  };
  function endDrag(event) {
    if (!drag || event.pointerId !== drag.id) return;
    if (drag.moved) { save(); skipClick = event.type === 'pointerup'; setTimeout(() => { skipClick = false; }, 250); }
    drag = null; launcher.classList.remove('is-dragging');
  }
  launcher.onpointerup = launcher.onpointercancel = launcher.onlostpointercapture = endDrag;
  launcher.onkeydown = event => {
    const dirs = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
    if (!dirs[event.key]) return;
    event.preventDefault();
    const [x, y] = dirs[event.key], r = launcher.getBoundingClientRect(), step = event.shiftKey ? 40 : 12;
    setOpen(false); move(r.left + x * step, r.top + y * step); save();
  };
  close.onclick = () => setOpen(false, true);
  list.onclick = event => {
    const button = event.target.closest('[data-activity-session]');
    if (!button) return;
    const { activityKind, activitySession } = button.dataset;
    setOpen(false, true);
    onNavigate(activityKind, activitySession);
  };
  function escape(event) {
    if (open && event.key === 'Escape') { event.preventDefault(); setOpen(false, host.contains(document.activeElement)); }
  }
  function outside(event) { if (open && !host.contains(event.target) && !toggle.contains(event.target)) setOpen(false); }
  document.addEventListener('keydown', escape);
  document.addEventListener('pointerdown', outside);
  window.addEventListener('resize', schedulePosition);
  window.visualViewport?.addEventListener('resize', schedulePosition);
  window.visualViewport?.addEventListener('scroll', schedulePosition);
  update([], []);
  return { toggle, update, reposition: schedulePosition, dispose() {
    cancelAnimationFrame(frame);
    window.removeEventListener('resize', schedulePosition);
    window.visualViewport?.removeEventListener('resize', schedulePosition);
    window.visualViewport?.removeEventListener('scroll', schedulePosition);
    document.removeEventListener('keydown', escape); document.removeEventListener('pointerdown', outside);
    host.remove(); toggle.remove();
  } };
}
