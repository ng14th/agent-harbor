import { closeRowActions, openRowActions, rowActionsTrigger } from '../../components/session-row-actions.js';
import { locale, ui, localizeError } from '../../app/i18n.js';
import { createSessionPins } from '../../components/session-pins.js';
import { renderSessionFolderSummary, sessionFolderName } from '../../components/session-folders.js';
import { bindSessionListResize } from '../../components/session-list-resize.js';
import { createSessionTools } from '../workspace/session-tools.js';

export function mountSessionArchives(host, { api, esc, icon, badge, names = {}, back, restore, remove, toast, widthKey, kind = 'terminal', teamId, serverId = 'local', provider = 'all' }) {
  const team = kind === 'team', pins = createSessionPins(serverId, kind);
  const tools = createSessionTools({ api, serverId, kind });
  const title = ui(team ? 'Phiên team đã lưu trữ' : 'Phiên terminal đã lưu trữ');
  const logLabel = ui(team ? 'Hội thoại đã lưu' : 'Lịch sử dòng lệnh');
  const getPath = id => team ? `/session-archives/teams/${encodeURIComponent(id)}/conversation` : `/session-archives/${encodeURIComponent(id)}/output`;
  const lifetime = new AbortController();
  const signal = lifetime.signal;
  let rows = [], selected, before = null, request, reloading = false;
  const page = document.createElement('section');
  page.className = 'terminal-archive-workspace' + (team ? ' team-archive-workspace' : '');
  page.setAttribute('aria-label', title);
  page.innerHTML = ui`<div class="archive-workspace-toolbar">
    <button type="button" class="secondary" data-archive-back>‹ <span>${ui(team ? "Về Team" : "Về Terminal")}</span></button>
    <strong>${title}</strong>
  </div><div class="archive-workspace-layout">
    <div class="session-list-resize archive-session-resize" role="separator" tabindex="0" aria-orientation="vertical" aria-controls="terminal-archive-list" aria-label="Đổi chiều rộng danh sách phiên" title="Kéo để đổi chiều rộng; nhấp đúp để đặt lại"></div>
    <aside id="terminal-archive-list" class="archive-workspace-sidebar">
      <div class="panel-heading"><span>PHIÊN ĐÃ LƯU TRỮ</span><button type="button" class="icon-button" data-archive-refresh aria-label="Làm mới danh sách phiên" title="Làm mới danh sách phiên">${icon('refresh', 16)}</button></div>
      <div class="session-list" data-archive-rows aria-label="Phiên đã lưu trữ"></div>
    </aside>
    <section class="archive-workspace-detail">
      <header class="terminal-heading archive-workspace-header" data-archive-heading></header>
      <div class="archive-workspace-screen" data-archive-screen>
        <button type="button" class="secondary" data-archive-earlier hidden>Xem phần lịch sử trước</button>
        <p data-archive-note role="status"></p>
        ${team ? `<div class="archive-team-conversation" data-archive-output tabindex="0" aria-label="${esc(logLabel)}" hidden></div>` : `<pre data-archive-output tabindex="0" aria-label="${esc(logLabel)}" hidden></pre>`}
      </div>
    </section>
  </div>`;
  const get = selector => page.querySelector(selector);
  const list = get('[data-archive-rows]'), heading = get('[data-archive-heading]'), screen = get('[data-archive-screen]');
  const pre = get('[data-archive-output]'), note = get('[data-archive-note]'), earlier = get('[data-archive-earlier]');
  const refresh = get('[data-archive-refresh]');
  const noteText = text => { note.textContent = text; };
  const active = () => !signal.aborted;
  const viewDate = value => value && Number.isFinite(Date.parse(value))
    ? new Date(value).toLocaleString(locale(), { dateStyle: 'short', timeStyle: 'short' }) : '';
  const rowBadge = row => team ? `<span class="agent-mark">${icon('message', 18)}</span>` : badge(row.provider);
  const rowLabel = row => team ? (row.teamName || 'Agent Teams') : (names[row.provider] || row.provider);
  function renderMessages(messages, row) {
    const members = new Map((row.members || []).map(member => [member.id, member.name]));
    const label = id => id === 'user' ? ui('Bạn') : (members.get(id) || 'Agent Harbor');
    return messages.map(message => {
      const direct = message.kind === 'leader_result';
      const author = direct ? (members.get(message.agentId) || 'Leader') : message.kind === 'result' ? 'Agent Harbor' : label(message.agentId);
      const target = members.get(message.target);
      return `<article class="archive-team-message${message.agentId === 'user' ? ' is-user' : ''}${message.kind === 'error' ? ' is-error' : ''}"><header><strong>${esc(author)}${target && target !== author ? ' → ' + esc(target) : ''}</strong><small>${esc(viewDate(message.at))}</small></header>${direct ? ui(message.workerAcceptanceRequired === false ? '<p class="team-report-note">Leader trả kết quả</p>' : '<p class="team-report-note">Leader trả kết quả · Chưa nghiệm thu qua Worker</p>') : ''}<div class="archive-message-body">${esc(message.text)}</div></article>`;
    }).join('');
  }
  function renderList() {
    const collapsed = new Set([...list.querySelectorAll('details:not([open])')].map(node => node.dataset.cwd));
    const groups = new Map();
    for (const row of rows) {
      const path = row.cwd || '';
      if (!groups.has(path)) groups.set(path, []);
      groups.get(path).push(row);
    }
    list.innerHTML = pins.order(groups, 'folder', ([path]) => path).map(([path, items]) => ui`<details class="session-folder" data-cwd="${esc(path)}" ${collapsed.has(path) ? '' : 'open'}>
      ${renderSessionFolderSummary(path, { esc, icon, ...pins.folderSummary(path, sessionFolderName(path), esc) })}
      <div class="session-folder-runs">${pins.order(items, 'session', row => row.id).map(row => ui`<div class="terminal-run-row"><button type="button" class="session-card ${row.id === selected?.id ? 'selected' : ''}" data-archive-id="${esc(row.id)}" aria-current="${row.id === selected?.id}">
        <span class="session-card-top">${rowBadge(row)}<span class="session-name">${esc(row.name || row.id)}</span>${pins.marker('session', row.id)}</span>
        <span class="session-meta"><span>${esc(rowLabel(row))}</span><span>${esc(viewDate(row.archivedAt || row.createdAt))}</span></span>
      </button>${rowActionsTrigger('archive:' + kind + ':' + row.id, row.name || row.id, `data-archive-row-actions="${esc(row.id)}"`, esc)}</div>`).join('')}</div>
    </details>`).join('') || ui('<p class="subtle empty-list">Chưa có phiên lưu trữ.</p>');
    pins.bindFolders(list, renderList, toast);
  }
  function renderHeading() {
    if (!selected) { heading.textContent = logLabel; return; }
    const row = selected;
    heading.innerHTML = ui`<div class="terminal-title terminal-title-name">${rowBadge(row)}<strong title="${esc(row.name || row.id)}">${esc(row.name || row.id)}</strong></div>`;
    if (row.status !== 'archiving') {
      const media = document.createElement('button');
      media.type = 'button'; media.className = 'secondary';
      media.textContent = ui('Tệp phương tiện');
      media.onclick = () => tools.showMedia({ id: row.id, name: row.name || row.id, cwd: row.cwd, canMediaReply: false, archived: true });
      heading.append(media);
    }
  }
  function openActions(anchor, row) {
    const pin = pins.action('session', row.id, renderList);
    if (row.status === 'archiving') {
      openRowActions(anchor, [pin, { id: 'retry', label: 'Kiểm tra lại', run: async () => {
        await api(`/sessions/${encodeURIComponent(row.id)}/archive`, { method: 'POST' });
        if (active()) await reload(row.id);
      } }], toast);
      return;
    }
    openRowActions(anchor, [
      pin,
      { id: 'restore', label: 'Bỏ lưu trữ', run: () => restore(row) },
      { id: 'delete', label: 'Xóa', tone: 'danger-text', run: () => remove(row, () => reload()) },
    ], toast);
  }
  async function load(older = false) {
    if (!selected || selected.status === 'archiving' || (older && !before)) return;
    const row = selected, end = older ? before : null;
    const controller = new AbortController();
    request?.abort(); request = controller;
    const timeout = setTimeout(() => controller.abort(), 20_000);
    if (!older) noteText(ui(team ? 'Đang tải hội thoại đã lưu…' : 'Đang tải lịch sử dòng lệnh…'));
    earlier.disabled = true;
    try {
      const result = await api(`${getPath(row.id)}${end !== null ? `?before=${end}` : ''}`, { signal: controller.signal, cache: 'no-store' });
      if (!active() || request !== controller) return;
      const priorHeight = screen.scrollHeight, priorOffset = screen.scrollTop;
      if (team) {
        const markup = renderMessages(Array.isArray(result.messages) ? result.messages : [], row);
        if (older) pre.insertAdjacentHTML('afterbegin', markup);
        else pre.innerHTML = markup;
        pre.hidden = !pre.childElementCount;
      } else {
        pre.textContent = String(result.output || '') + (older ? pre.textContent : '');
        pre.hidden = !pre.textContent;
      }
      before = Number.isSafeInteger(result.before) && result.before > 0 ? result.before : null;
      earlier.hidden = before === null;
      noteText(pre.hidden ? ui(team ? 'Phiên này chưa có hội thoại.' : 'Phiên này chưa có lịch sử dòng lệnh.') : '');
      if (older) screen.scrollTop = priorOffset + screen.scrollHeight - priorHeight;
      else screen.scrollTop = screen.scrollHeight;
    } catch (error) {
      if (active() && request === controller) noteText(error.name === 'AbortError' ? ui(team ? 'Không tải được hội thoại. Hãy làm mới.' : 'Không tải được lịch sử dòng lệnh. Hãy làm mới.') : localizeError(error.message));
    } finally {
      clearTimeout(timeout);
      if (active() && request === controller) earlier.disabled = false;
    }
  }
  function select(row) {
    tools.close(); request?.abort(); request = null; selected = row;
    before = null; earlier.hidden = pre.hidden = true; pre.textContent = '';
    renderHeading(); renderList();
    if (!row) noteText(ui('Chưa có phiên lưu trữ.'));
    else if (row.status === 'archiving') noteText(ui('Đang chờ tiến trình dừng'));
    else void load();
  }
  async function reload(id = selected?.id) {
    if (!active() || reloading) return;
    reloading = true; refresh.disabled = true;
    if (!rows.length) noteText(ui('Đang tải danh sách lưu trữ…'));
    try {
      const data = await api('/session-archives', { cache: 'no-store' });
      if (!active()) return;
      const prefer = selected?.id ?? id;
      rows = (team ? (data.teams || [])
        .filter(row => !teamId || (row.teamId || 'legacy') === teamId)
        .map(row => ({ ...row, id: row.sessionId })) : (data.terminals || []))
        .filter(row => row.id && (team || provider === 'all' || row.provider === provider)).sort((a, b) => Date.parse(b.archivedAt || b.createdAt) - Date.parse(a.archivedAt || a.createdAt));
      select(rows.find(row => row.id === prefer) || rows[0]);
    } catch (error) {
      if (active()) noteText(localizeError(error.message));
    } finally { reloading = false; if (active()) refresh.disabled = false; }
  }
  list.onclick = event => {
    const actions = event.target.closest('[data-archive-row-actions]');
    if (actions) {
      const row = rows.find(item => item.id === actions.dataset.archiveRowActions);
      if (row) openActions(actions, row);
      return;
    }
    const button = event.target.closest('[data-archive-id]');
    const row = button && rows.find(item => item.id === button.dataset.archiveId);
    if (!row) return;
    select(row);
    [...list.querySelectorAll('[data-archive-id]')].find(item => item.dataset.archiveId === row.id)?.focus();
  };
  refresh.onclick = () => reload();
  earlier.onclick = () => load(true);
  get('[data-archive-back]').onclick = back;
  renderHeading();
  host.append(page);
  const stopResize = bindSessionListResize(get('.archive-workspace-layout'), get('.archive-session-resize'), widthKey);
  void reload();
  return () => { tools.dispose(); closeRowActions(); lifetime.abort(); request?.abort(); stopResize(); page.remove(); };
}
