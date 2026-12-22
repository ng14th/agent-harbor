import { ui, locale } from '../../app/i18n.js';
import { responseEntryMatches, responseText } from './team-response-link.js';

// Roles are recorded with each prompt, independent of the team's current leader.
export const promptLeaderBadge = entry => entry.role === 'leader' ? `<span class="prompt-log-leader">Leader</span>` : '';

const UNKNOWN_REQUEST = 'legacy';
export const promptRequestKey = entry => typeof entry.requestId === 'string' && entry.requestId.length ? 'request:' + entry.requestId : UNKNOWN_REQUEST;

export function promptRequestGroups(entries, run = {}) {
  const groups = new Map(), context = new Map();
  const userTasks = (Array.isArray(run.messages) ? run.messages : []).filter(message => message.kind === 'task' && message.agentId === 'user' && !message.requestContinuation);
  const savedRequests = Array.isArray(run.harness?.requests) ? run.harness.requests : [];
  const remember = (id, text, at) => {
    if (typeof id === 'string' && id.length && typeof text === 'string' && text.trim() && !context.has(id)) context.set(id, { text, at });
  };
  // Modern request snapshots keep the original user text even after steering
  // or continuation. Older task messages and harness prompts are used only
  // when explicitly linked to that same request ID, never by time/order.
  for (const request of savedRequests) remember(request.id, request.userText, request.startedAt);
  for (const message of userTasks) remember(message.requestId, message.requestText || message.text, message.at);
  for (const request of savedRequests) remember(request.id, request.prompt, request.startedAt);
  // The initial question uses job.id as its queue request ID. Only the
  // first genuine user task can fill that exact historical ID.
  const first = userTasks[0];
  if (first && (!first.requestId || first.requestId === run.id)) remember(run.id, first.requestText || first.text, first.at);
  // The persisted taskPrompt belongs to the explicitly named current request.
  // Do not borrow a current task for an unrelated historical request.
  remember(run.requestId, run.taskPrompt, undefined);
  for (const entry of entries) {
    const key = promptRequestKey(entry);
    if (!groups.has(key)) {
      const requestId = key === UNKNOWN_REQUEST ? null : entry.requestId;
      const match = requestId && context.get(requestId), text = match?.text || '';
      const preview = Array.from(text.replace(/\s+/g, ' ').trim());
      const at = match?.at || entry.at;
      groups.set(key, { key, requestId, at, count: 0, text, excerpt: preview.slice(0, 180).join('') + (preview.length > 180 ? '…' : '') });
    }
    groups.get(key).count++;
  }
  let order = 0;
  return [...groups.values()].map(group => ({ ...group, number: group.requestId ? ++order : null }));
}

export function promptEntryMatches(entry, agent, request) {
  return (!agent || entry.agentId === agent || entry.ownerId === agent) && (!request || promptRequestKey(entry) === request);
}

export function createTeamPromptLog({ api, esc, badge, isVisible }) {
  const root = document.createElement('section'); root.className = 'team-prompt-log';
  root.innerHTML = ui`<header><div><h3>Nhật ký raw prompt</h3><p>Theo thứ tự gửi thực tế, không theo thứ tự agent trả lời.</p></div><button type="button" class="secondary prompt-log-refresh">Làm mới</button></header><details class="prompt-token-help"><summary>Input token được hình thành như thế nào?</summary><ol><li>Harbor ghép vai trò, điều phối, nhiệm vụ, tin nhắn mới, checkpoint và phân công. Các phần đã được agent ghi nhận có thể dùng lại hoặc tham chiếu.</li><li>CLI/API bổ sung system prompt, định nghĩa công cụ, cấu hình dự án và lịch sử riêng của agent.</li><li>Nội dung file, skill, kết quả công cụ và ảnh chỉ thành input khi thực sự được đưa vào context; có trên ổ đĩa không đồng nghĩa đã tốn token.</li><li>Nhà cung cấp xác định phần cache được tái sử dụng và phần input mới. Cache read vẫn thuộc tổng input; không cộng cache thêm lần nữa.</li><li>Mỗi vòng gọi công cụ có thể tạo thêm một lượt model với lịch sử và kết quả mới. Output của lượt trước có thể thành input của lượt sau.</li></ol><p>Prompt Harbor ghi lại không chứa toàn bộ context nội bộ CLI. Với API trực tiếp, các lần gọi HTTP có thêm bản JSON gửi đi; dữ liệu ảnh base64 được lược khỏi log. Số ký tự không phải số token.</p></details><div class="prompt-log-filter"><label class="prompt-log-request-label"><span>Yêu cầu</span><select class="prompt-log-request" data-option-icon="request" aria-label="Lọc nhật ký theo yêu cầu"><option value="">Tất cả yêu cầu</option></select></label><span>Agent</span><details class="prompt-log-agent-picker"><summary><span class="sr-only">Lọc nhật ký theo agent</span><span class="prompt-log-agent-value"></span></summary><div class="prompt-log-agent-options"></div></details></div><details class="prompt-log-request-detail" hidden><summary></summary><pre></pre></details><p class="prompt-log-status" role="status"></p><div class="prompt-log-layout"><ol class="prompt-log-timeline" aria-label="Timeline prompt đã gửi"></ol><section class="prompt-log-detail"><p class="prompt-log-meta"></p><div class="prompt-log-content-grid"><section class="prompt-log-content-panel"><h4>Raw prompt</h4><pre class="prompt-log-raw" tabindex="0" aria-label="Raw prompt"></pre></section><section class="prompt-log-content-panel prompt-log-response-panel"><h4>Raw response</h4><pre class="prompt-log-response" tabindex="0" aria-label="Raw response"></pre></section></div><details class="prompt-log-usage" hidden><summary>Usage do API báo</summary><pre tabindex="0"></pre></details><details class="prompt-log-payload" hidden><summary>Schema gửi kèm</summary><pre tabindex="0"></pre></details></section></div>`;
  const picker = root.querySelector('.prompt-log-agent-picker'), trigger = picker.querySelector('summary'), filterValue = picker.querySelector('.prompt-log-agent-value'), options = picker.querySelector('.prompt-log-agent-options');
  const requestSelect = root.querySelector('.prompt-log-request'), requestDetail = root.querySelector('.prompt-log-request-detail');
  let requestGroups = [];
  const list = root.querySelector('ol.prompt-log-timeline'), status = root.querySelector('.prompt-log-status'), meta = root.querySelector('.prompt-log-meta'), raw = root.querySelector('.prompt-log-raw'), response = root.querySelector('.prompt-log-response'), payload = root.querySelector('.prompt-log-payload'), usage = root.querySelector('.prompt-log-usage'), reload = root.querySelector('.prompt-log-refresh');
  let sessionId, node, entries = [], agents = [], agentSignature = '', filterAgent = '', filterRequest = '', requestSignature = '', requestContext = {}, selectedId = null, epoch = 0, detailEpoch = 0, loading = false, fingerprint = '', disposed = false, pendingTarget = null, sourceUnavailable = false;
  const labels = () => ({ turn: ui('Lượt agent'), steer: 'Steer', 'api-call': ui('Gọi API'), 'review-plan': ui('Lập kế hoạch review'), review: ui('Kiểm chứng'), approval: ui('Duyệt quyền'), dispatched: ui('Đã gửi · chưa ghi nhận kết thúc'), completed: ui('Hoàn tất'), accepted: ui('Đã nhận'), responded: ui('Đã nhận phản hồi API'), failed: ui('Thất bại'), interrupted: ui('Đã ngắt') });
  const endpoint = () => '/team-runs/' + encodeURIComponent(sessionId) + '/prompt-log';
  const matches = entry => promptEntryMatches(entry, filterAgent, filterRequest);
  const requestTime = group => {
    const timestamp = new Date(group.at);
    return Number.isFinite(timestamp.getTime()) ? timestamp.toLocaleString(locale()) : '—';
  };
  function updateRequestDetail() {
    const selected = requestGroups.find(group => group.key === filterRequest);
    requestSelect.title = requestSelect.selectedOptions[0]?.title || requestSelect.selectedOptions[0]?.text || '';
    requestDetail.hidden = !selected?.text;
    if (!selected?.text) { requestDetail.open = false; requestDetail.querySelector('summary').textContent = ''; requestDetail.querySelector('pre').textContent = ''; return; }
    requestDetail.querySelector('summary').textContent = ui('Xem toàn bộ yêu cầu') + ' · ' + requestTime(selected);
    requestDetail.querySelector('pre').textContent = selected.text;
  }
  function updateRequests() {
    const groups = promptRequestGroups(entries, requestContext), signature = JSON.stringify(groups);
    if (requestSignature === signature) return;
    requestSignature = signature; requestGroups = groups;
    requestSelect.replaceChildren(new Option(ui('Tất cả yêu cầu'), ''), ...groups.map(group => {
      const at = requestTime(group);
      const label = group.excerpt || (group.requestId ? ui('Không có nội dung yêu cầu đã lưu') : ui('Không rõ yêu cầu (log cũ)'));
      // Text first: the user should identify a request from its content,
      // with timestamp only as secondary context. Use DOM APIs for all text.
      const option = new Option(group.requestId ? label + ' · ' + at : label, group.key);
      option.title = (group.text || label) + (group.requestId ? '\n' + at : '');
      return option;
    }));
    if (filterRequest && !groups.some(group => group.key === filterRequest)) filterRequest = '';
    requestSelect.value = filterRequest;
    updateRequestDetail();
  }
  function updateStatus() {
    if (sourceUnavailable) { status.textContent = ui('Không tìm thấy bản ghi phản hồi được liên kết.'); return; }
    status.textContent = !entries.length ? ui('Chưa có log prompt. Bản ghi bắt đầu từ lượt chạy sau khi cập nhật; không dựng lại prompt cũ.')
      : entries.some(matches) ? ui('Chọn một lượt để xem toàn bộ prompt đã gửi.') : ui('Không có lượt prompt phù hợp với bộ lọc.');
  }
  function applyFilters() {
    pendingTarget = null; sourceUnavailable = false;
    updateStatus();
    if (entries.some(entry => entry.id === selectedId && matches(entry))) { renderList(); return; }
    void select(entries.findLast(matches)?.id);
  }
  requestSelect.onchange = () => {
    filterRequest = requestSelect.value;
    requestDetail.open = false; updateRequestDetail();
    applyFilters();
  };
  const agentLabel = agent => agent ? `${badge(agent.provider)}<span>${esc(agent.name)}</span>` : `<span>${ui('Tất cả agent')}</span>`;
  function updateFilter() {
    filterValue.innerHTML = agentLabel(agents.find(agent => agent.id === filterAgent));
    options.querySelectorAll('button').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.agent === filterAgent)));
  }
  function filterBy(id) {
    filterAgent = id; updateFilter();
    applyFilters();
  }
  const dismissPicker = event => { if (!picker.contains(event.target)) picker.open = false; };
  document.addEventListener('pointerdown', dismissPicker);
  picker.onfocusout = event => { if (event.relatedTarget && !picker.contains(event.relatedTarget)) picker.open = false; };
  picker.onkeydown = event => {
    if (event.key === 'Escape' && picker.open) {
      event.preventDefault(); picker.open = false; trigger.focus();
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault(); picker.open = true;
      const choices = [...options.querySelectorAll('button')], current = choices.indexOf(document.activeElement);
      const next = current < 0 ? choices.find(button => button.dataset.agent === filterAgent) : choices[(current + (event.key === 'ArrowDown' ? 1 : -1) + choices.length) % choices.length];
      next?.focus();
    }
  };
  options.onclick = event => {
    const button = event.target.closest('button[data-agent]');
    if (!button) return;
    picker.open = false; trigger.focus({ preventScroll: true }); filterBy(button.dataset.agent);
  };
  function renderMeta(entry) {
    usage.hidden = !entry.usage; usage.querySelector('pre').textContent = entry.usage ? JSON.stringify(entry.usage, null, 2) : '';
    const role = entry.role === 'leader' ? 'Leader' : entry.role === 'leader-helper' ? ui('Trợ lý review của leader') : 'Worker';
    meta.textContent = `${entry.agentName} · ${role} · ${entry.provider} · ${entry.model} · ${entry.effort || ui('Mặc định')} · ${entry.accessMode}${entry.readOnly ? ' · read-only' : ''}\n${new Date(entry.at).toLocaleString(locale())} · ${labels()[entry.status] || entry.status} · ${entry.characters.toLocaleString(locale())} ${ui('ký tự')}\nThread/session: ${entry.sessionId || '—'} · Request: ${entry.requestId || '—'}\n${entry.format === 'provider-json' ? ui('JSON gửi tới API; dữ liệu ảnh đã lược bỏ.') : ui('Nguyên văn prompt Harbor gửi; context CLI tự nạp không nằm trong bản ghi này.')}`;
    const notes = [entry.responseRedacted === true ? ui('Đã ẩn thông tin xác thực trong phản hồi.') : '', entry.responseTruncated === true ? ui('Phản hồi dài đã được rút gọn.') : ''].filter(Boolean);
    if (notes.length) meta.textContent += '\n' + notes.join(' · ');
  }
  async function select(id, {focusResponse = false} = {}) {
    payload.hidden = usage.hidden = true; selectedId = id; const ticket = ++detailEpoch, scope = epoch;
    const entry = entries.find(entry => entry.id === id);
    renderList();
    if (!entry) { meta.textContent = raw.textContent = response.textContent = ''; return; }
    renderMeta(entry); raw.textContent = ui('Đang tải prompt…'); response.textContent = ui('Đang tải phản hồi…');
    try {
      const result = await api(endpoint() + '/' + encodeURIComponent(id));
      if (disposed || scope !== epoch || ticket !== detailEpoch) return;
      if (result.id !== entry.id || result.agentId !== entry.agentId || result.requestId !== entry.requestId) {
        raw.textContent = response.textContent = ui('Không tìm thấy bản ghi phản hồi được liên kết.'); return;
      }
      raw.textContent = result.prompt;
      const text = responseText(result);
      response.textContent = text === null ? ui('Chưa có phản hồi được ghi lại cho lượt này.') : text || ui('Phản hồi trống.');
      response.scrollTop = response.scrollLeft = 0;
      if (focusResponse && isVisible()) { response.focus({preventScroll:true}); response.scrollIntoView({block:'start',inline:'nearest'}); }
      payload.hidden = !result.payload; payload.querySelector('pre').textContent = result.payload ? JSON.stringify(result.payload, null, 2) : ''; raw.scrollTop = 0; raw.scrollLeft = 0;
      renderMeta(result);
    } catch (error) { if (!disposed && scope === epoch && ticket === detailEpoch) raw.textContent = response.textContent = error.message; }
  }
  function renderList() {
    const scroll = list.scrollTop, focused = list.contains(document.activeElement) ? document.activeElement.dataset.promptId : null;
    const visible = entries.filter(matches);
    list.innerHTML = visible.map(entry => `<li><button type="button" data-prompt-id="${esc(entry.id)}" aria-pressed="${entry.id === selectedId}" class="${entry.parentId ? 'prompt-log-child' : ''}"><span class="prompt-log-identity">${badge(entry.provider)}<strong>${esc(entry.agentName)}</strong>${promptLeaderBadge(entry)}<time>${esc(new Date(entry.at).toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false, fractionalSecondDigits: 3 }))}</time></span><span>#${entry.sequence + 1} · ${esc(labels()[entry.purpose] || entry.purpose)} · ${esc(entry.model)}</span><small>${esc(labels()[entry.status] || entry.status)} · ${entry.characters.toLocaleString(locale())} ${ui('ký tự')}</small></button></li>`).join('');
    list.querySelectorAll('[data-prompt-id]').forEach(button => { button.onclick = () => { pendingTarget = null; sourceUnavailable = false; updateStatus(); void select(button.dataset.promptId); }; });
    list.scrollTop = scroll;
    if (focused) [...list.querySelectorAll('[data-prompt-id]')].find(button => button.dataset.promptId === focused)?.focus({ preventScroll: true });
  }
  async function selectSource(target) {
    const entry = entries.find(row => responseEntryMatches(row, target));
    if (!entry) {
      sourceUnavailable = true; selectedId = null; detailEpoch++;
      meta.textContent = raw.textContent = ''; response.textContent = ui('Không tìm thấy bản ghi phản hồi được liên kết.');
      payload.hidden = usage.hidden = true; updateStatus(); renderList(); return;
    }
    sourceUnavailable = false;
    filterRequest = promptRequestKey(entry); requestSelect.value = filterRequest; requestDetail.open = false; updateRequestDetail();
    filterAgent = agents.some(agent => agent.id === entry.agentId) ? entry.agentId : '';
    updateFilter(); updateStatus();
    await select(entry.id, {focusResponse:true});
  }
  async function refresh() {
    if (disposed || loading || !sessionId || !isVisible() || !root.isConnected) return;
    const scope = epoch; loading = true; reload.disabled = true;
    try {
      const result = await api(endpoint());
      if (disposed || scope !== epoch) return;
      const next = JSON.stringify(result.entries), previousEntry = entries.find(entry => entry.id === selectedId);
      const changed = next !== fingerprint;
      if (changed) { fingerprint = next; entries = result.entries; }
      updateRequests(); updateStatus();
      if (pendingTarget) {
        const target = pendingTarget; pendingTarget = null; await selectSource(target); return;
      }
      if (sourceUnavailable || !changed) return;
      renderList();
      const entry = entries.find(entry => entry.id === selectedId && matches(entry));
      if (!entry) await select(entries.findLast(matches)?.id);
      // The selected turn can finish while its prompt is open. Refresh its
      // exact detail when the recorded response availability/count changes.
      else if (previousEntry?.responseAvailable !== entry.responseAvailable || previousEntry?.responseCharacters !== entry.responseCharacters || previousEntry?.status !== entry.status) await select(entry.id);
      else renderMeta(entry);
    } catch (error) {
      if (!disposed && scope === epoch) {
        if (pendingTarget) { pendingTarget = null; sourceUnavailable = true; response.textContent = ui('Không tìm thấy bản ghi phản hồi được liên kết.'); }
        status.textContent = error.message;
      }
    } finally {
      if (scope === epoch) {
        loading = false; reload.disabled = false;
        if (pendingTarget && !disposed && isVisible()) void refresh();
      }
    }
  }
  reload.onclick = refresh;
  const timer = setInterval(refresh, 1500);
  return {
    mount(container, run, selectedAgent = '') {
      root.hidden = !run.sessionId;
      if (sessionId !== run.sessionId) {
        sessionId = run.sessionId; epoch++; detailEpoch++; loading = false; fingerprint = ''; entries = []; selectedId = null; filterRequest = ''; requestSignature = ''; requestSelect.value = ''; requestDetail.open = false; meta.textContent = raw.textContent = response.textContent = ''; pendingTarget = null; sourceUnavailable = false; status.textContent = ui('Đang tải prompt…'); list.replaceChildren(); node = null; picker.open = false;
      }
      requestContext = { id: run.id, requestId: run.requestId, taskPrompt: run.taskPrompt, messages: run.messages, harness: run.harness };
      updateRequests();
      const members = (run.members || []).map(({ id, name, provider }) => ({ id, name, provider })), signature = JSON.stringify(members);
      const agentsChanged = signature !== agentSignature;
      if (agentsChanged) {
        agents = members; agentSignature = signature;
        options.innerHTML = [null, ...agents].map(agent => `<button type="button" data-agent="${esc(agent?.id || '')}">${agentLabel(agent)}</button>`).join('');
      }
      if (node !== selectedAgent || filterAgent && !agents.some(agent => agent.id === filterAgent)) {
        node = selectedAgent; filterBy(agents.some(agent => agent.id === selectedAgent) ? selectedAgent : '');
      } else if (agentsChanged) {
        updateFilter();
      }
      if (root.parentElement !== container) container.append(root);
      void refresh();
    },
    openResponse(target) {
      if (disposed || target.sessionId !== sessionId || !isVisible()) return;
      detailEpoch++; selectedId = null; pendingTarget = target; sourceUnavailable = false;
      raw.textContent = ''; response.textContent = ui('Đang tải phản hồi…');
      void refresh();
    },
    dispose() { disposed = true; epoch++; detailEpoch++; clearInterval(timer); document.removeEventListener('pointerdown', dismissPicker); root.remove(); },
  };
}
