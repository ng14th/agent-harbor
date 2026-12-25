import { ui } from '../app/i18n.js';
import { teamSessionTitle } from '../../../../common/team-session-title.js';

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

// Keep all four badges inside the visible safe viewport, not only the workspace.
export function activityViewportBounds({ left = 0, top = 0, width, height, size = 45, safe = {} }) {
  const inset = 17, screenRight = left + width, screenBottom = top + height;
  const padding = edge => inset + Math.max(0, Number(safe[edge]) || 0);
  const x = left + padding('left'), y = top + padding('top');
  return { x, y, right: Math.max(x, screenRight - size - padding('right')), bottom: Math.max(y, screenBottom - size - padding('bottom')), screenRight, screenBottom, size, screenLeft: left, screenTop: top };
}
export function activityPositionFraction(x, y, b, previous) {
  return { x: b.right > b.x ? finiteFraction((x - b.x) / (b.right - b.x)) : previous.x, y: b.bottom > b.y ? finiteFraction((y - b.y) / (b.bottom - b.y)) : previous.y };
}

const keyFor = (kind, phase) => kind + '-' + phase;
const states = ['working', 'idle'];
const kinds = ['terminal', 'team'];
const phaseLabel = phase => ui(phase === 'working' ? 'Đang làm việc' : phase === 'idle' ? 'Đã xong / Chờ lệnh' : 'Chưa rõ trạng thái làm việc');
const phases = kind => kind === 'terminal' ? [...states, 'unknown'] : states;
const kindLabel = kind => kind === 'terminal' ? 'Terminal' : 'Team';
const logo = `<img src="/icons/agent-harbor-192.png" alt="" draggable="false" width="43" height="43">`;

export function createWorkspaceActivity({ workspace, icon, badge, esc, serverId, onNavigate }) {
  let preferences;
  try { preferences = JSON.parse(localStorage.getItem(storageKey)); } catch {}
  let enabled = preferences?.enabled !== false;
  let fraction = { x: finiteFraction(preferences?.x), y: finiteFraction(preferences?.y ?? 0) };
  let legacyPosition = preferences?.coordinateSpace !== 'viewport';
  let groups = groupWorkspaceActivity();
  let open = false, signature = '', drag = null, skipClick = false, frame = 0;
  const sections = new Map(kinds.flatMap(kind => phases(kind).map(phase => [keyFor(kind, phase), phase === 'working'])));
  const toggle = document.createElement('button');
  toggle.type = 'button'; toggle.className = 'secondary activity-widget-toggle';
  toggle.innerHTML = `<img src="/icons/agent-harbor-32.png" alt="" width="20" height="20">`;
  const host = document.createElement('div');
  host.className = 'activity-widget';
  host.innerHTML = `<button type="button" class="activity-widget-launcher" aria-expanded="false" aria-controls="workspace-activity-panel" aria-describedby="workspace-activity-hint">${logo}${kinds.flatMap(kind => states.map(phase => `<span aria-hidden="true" class="activity-widget-badge" data-activity-count="${keyFor(kind, phase)}">0</span>`)).join('')}</button><span class="sr-only" id="workspace-activity-hint">${ui('Kéo để di chuyển, hoặc dùng các phím mũi tên.')}</span><section class="activity-widget-panel" id="workspace-activity-panel" role="region" aria-label="${ui('Hoạt động phiên')}" hidden><header><span class="activity-widget-heading-mark">${icon('activity',18)}</span><strong>${ui('Hoạt động phiên')}</strong><button type="button" class="icon-button" data-activity-close aria-label="${ui('Đóng')}">${icon('close', 16)}</button></header><div data-activity-list></div></section>`;
  const launcher = host.querySelector('.activity-widget-launcher');
  const panel = host.querySelector('.activity-widget-panel');
  const list = panel.querySelector('[data-activity-list]');
  const close = panel.querySelector('[data-activity-close]');
  const counters = new Map([...host.querySelectorAll('[data-activity-count]')].map(el => [el.dataset.activityCount, el]));
  workspace.append(host);

  function save() {
    try { localStorage.setItem(storageKey, JSON.stringify({ enabled, ...fraction, coordinateSpace: legacyPosition ? 'workspace' : 'viewport' })); } catch {}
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
    const style = getComputedStyle(host);
    const safe = Object.fromEntries(['left', 'top', 'right', 'bottom'].map(edge => [edge, parseFloat(style.getPropertyValue('--activity-safe-' + edge)) || 0]));
    return activityViewportBounds({ left: viewport?.offsetLeft || 0, top: viewport?.offsetTop || 0, width: viewport?.width || document.documentElement.clientWidth, height: viewport?.height || document.documentElement.clientHeight, size: launcher.offsetWidth || 45, safe });
  }
  // v1 preferences were relative to the main workspace (below the header and
  // outside the sidebar/composer). Preserve the existing visual placement
  // once when migrating; subsequent moves can use the entire viewport.
  function migratePosition(b) {
    if (!legacyPosition) return;
    const main = workspace.querySelector('.main')?.getBoundingClientRect();
    const header = workspace.querySelector('.topbar')?.getBoundingClientRect();
    const mobileTeamNav = workspace.querySelector('.main[data-view="teams"] .team-tab-sidebar')?.getBoundingClientRect();
    const terminalInput = workspace.querySelector('.main[data-view="terminals"] #terminal-input:not([hidden])')?.getBoundingClientRect();
    const lower = [mobileTeamNav, terminalInput].filter(r => r?.height && r.top > b.screenTop + 120 && r.top < b.screenBottom).map(r => r.top);
    const x = Math.max(b.screenLeft, main?.left || 0) + 17;
    const y = Math.max(b.screenTop, header?.bottom || 0) + 17;
    const right = Math.max(x, b.screenRight - b.size - 17);
    const bottom = Math.max(y, Math.min(b.screenBottom, ...lower) - b.size - 17);
    fraction = activityPositionFraction(x + fraction.x * (right - x), y + fraction.y * (bottom - y), b, fraction);
    legacyPosition = false; save();
  }
  function position() {
    if (host.hidden) return;
    const b = bounds();
    migratePosition(b);
    const x = b.x + fraction.x * (b.right - b.x), y = b.y + fraction.y * (b.bottom - b.y);
    launcher.style.left = x + 'px'; launcher.style.top = y + 'px';
    if (!open) return;
    const margin = 10, gap = 12;
    const width = Math.min(340, Math.max(120, b.screenRight - (window.visualViewport?.offsetLeft || 0) - 2 * margin));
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
    legacyPosition = false;
    fraction = activityPositionFraction(x, y, b, fraction);
    position();
  }

  function renderList() {
    const current = document.activeElement?.dataset;
    const focusKey = current?.activitySession;
    const focusKind = current?.activityKind;
    const focusedSummary = document.activeElement?.parentElement?.dataset?.activityCategory;
    list.innerHTML = kinds.map(kind => {
      const total = phases(kind).reduce((sum, phase) => sum + groups[kind][phase].length, 0);
      return `<section class="activity-widget-section" aria-label="${kindLabel(kind)}"><h3><i class="activity-widget-section-mark" aria-hidden="true">${icon(kind === 'terminal' ? 'terminal' : 'users',17)}</i>${kindLabel(kind)} <span class="activity-widget-total" data-active="${total > 0}">${total}</span></h3>${phases(kind).filter(phase => phase !== 'unknown' || groups[kind][phase].length).map(phase => {
      const key = keyFor(kind, phase), rows = groups[kind][phase];
      return `<details data-activity-category="${key}" ${sections.get(key) ? 'open' : ''}><summary><i class="activity-widget-chevron" aria-hidden="true"></i><i class="activity-widget-dot ${phase}" aria-hidden="true"></i><span class="activity-widget-label">${phaseLabel(phase)}</span><span class="activity-widget-count">${rows.length}</span></summary><div>${rows.map(row => {
        const isTeam = kind === 'team', id = isTeam ? row.sessionId : row.id;
        const name = (isTeam ? teamSessionTitle(row) : row.name) || id;
        const leader = isTeam ? row.members?.find(member => member.id === row.leaderId) : row;
        return `<button type="button" class="activity-widget-session" data-activity-kind="${kind}" data-activity-session="${esc(id)}" title="${esc(name)}">${leader?.provider ? badge(leader.provider) : icon(isTeam ? 'users' : 'terminal', 16)}<span class="activity-widget-session-name">${esc(name)}</span><i class="activity-widget-session-arrow" aria-hidden="true">›</i></button>`;
      }).join('') || `<p class="activity-widget-empty">${icon('archive',14)}<span>${ui('Không có phiên')}</span></p>`}</div></details>`;
    }).join('')}</section>`; }).join('');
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
