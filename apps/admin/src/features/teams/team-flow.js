import { workerAcceptanceRequired, turnWorkerAcceptanceRequired } from '../../../../../common/team-worker-acceptance.js';
import { isDirectLeaderRequest } from './team-harness.js';
import { teamSessionTitle } from '../../../../../common/team-session-title.js';
import { ui, locale } from '../../app/i18n.js';
const providers = { codex: 'Codex', claude: 'Claude', gemini: 'Antigravity' };
const statuses = () => ({ running: ui('Đang làm việc'), ready: ui('Đang chờ · giữ kết nối'), saved: ui('Đã lưu phiên'), stopped: ui('Đã ngắt kết nối'), 'not-started': ui('Chưa nhận nhiệm vụ') });
const kinds = () => ({ task: ui('Yêu cầu'), assignment: ui('Giao việc'), reply: ui('Phản hồi'), result: ui('Tổng hợp'), leader_result: ui('Leader trả kết quả · Chưa nghiệm thu qua Worker'), leader_report: ui('Báo cáo của trưởng nhóm'), coordinator_validation: ui('Kiểm tra điều phối'), error: ui('Lỗi'), privileged_request: ui('Nhờ trưởng nhóm thực thi'), consultation_request: ui('Tham khảo leader'), approval_request: ui('Xin phê duyệt'), approval_decision: ui('Quyết định phê duyệt'), approval_denied: ui('Leader đã từ chối thao tác') });
const hasSessionHarness = run => run.harness?.version === 1 || Boolean(run.preview);
export function flowState(run) {
  const members = run.members || [], sessions = new Map((run.agentSessions || []).map(session => [session.id, session]));
  const activeId = run.status === 'running' ? run.activity?.agentId || members.find(member => sessions.get(member.id)?.status === 'running')?.id : null;
  const messages = run.messages || [];
  const currentTask = messages.findLastIndex(message => message.kind === 'task');
  const recent = messages.slice(Math.max(0, currentTask));
  const last = activeId === run.leaderId ? recent.findLast(message => ['reply', 'privileged_request', 'consultation_request'].includes(message.kind) && message.target === activeId) || recent.findLast(message => message.kind === 'task') : recent.findLast(message => message.kind === 'assignment' && message.target === activeId);
  return { members, sessions, activeId, traffic: activeId && last ? { from: last.agentId, to: last.target || run.leaderId, kind: last.kind } : null };
}

export function flowLinks(run) {
  const { members, traffic } = flowState(run), harness = hasSessionHarness(run);
  const links = members.map(member => {
    const leader = member.id === run.leaderId;
    let from = leader ? `agent:${member.id}` : 'system:runner';
    let to = leader ? harness ? 'system:harness' : 'system:runner' : `agent:${member.id}`;
    const active = Boolean(traffic && [traffic.from, traffic.to].includes(member.id));
    if (active && (leader ? traffic.to === member.id : traffic.from === member.id)) [from, to] = [to, from];
    return { from, to, active };
  });
  if (harness) {
    const active = Boolean(traffic && traffic.from !== 'user');
    const reverse = active && traffic.to === run.leaderId;
    links.push({ from: reverse ? 'system:runner' : 'system:harness', to: reverse ? 'system:harness' : 'system:runner', active });
  }
  return links;
}

export function renderTeamFlow(run, runs, selection, esc) {
  const { members, sessions, activeId, traffic } = flowState(run);
  const disconnected = ['stopped', 'hibernated'].includes(run.status);
  const name = id => id === 'user' ? ui('Bạn') : id === 'system' ? ui('Hệ thống') : members.find(member => member.id === id)?.name || id;
  const leader = members.find(member => member.id === run.leaderId);
  const workers = members.filter(member => member.id !== run.leaderId);
  const selectedMember = members.find(member => `agent:${member.id}` === selection.node);
  const messages = run.messages || [];
  const selectedMessage = Number.isInteger(selection.message) ? messages[selection.message] : selectedMember ? messages.findLast(message => message.agentId === selectedMember.id || message.target === selectedMember.id) : messages.findLast(message => ['assignment', 'reply', 'privileged_request', 'consultation_request', 'approval_denied'].includes(message.kind)) || messages.at(-1);
  const session = selectedMember && sessions.get(selectedMember.id);
  const selectedPid = selectedMember ? session?.pid : run.runnerPid;
  const apiSession = session?.transport === 'HTTPS JSON';
  const showHarness = hasSessionHarness(run), selectedHarness = showHarness && selection.node === 'system:harness';
  const request = run.harness?.requests?.find(item => item.id === run.harness.currentRequestId);
  const direct = isDirectLeaderRequest(request);
  const needsAcceptance = workerAcceptanceRequired(request);
  const directLabel = needsAcceptance ? 'Leader trả kết quả · Chưa nghiệm thu qua Worker' : 'Leader trả kết quả';
  const messageIndex = messages.indexOf(selectedMessage);
  const messageStart = messages.slice(0, messageIndex).findLastIndex(row => row.kind === 'task');
  const selectedKind = selectedMessage?.kind === 'leader_result' && !turnWorkerAcceptanceRequired(run, messageStart, messageIndex) ? ui('Leader trả kết quả') : kinds()[selectedMessage?.kind] || selectedMessage?.kind;
  const accepted = request?.tasks.filter(task => task.status === 'accepted').length || 0;
  const harnessNode = ui`<button type="button" class="flow-node flow-harness ${selectedHarness ? 'selected' : ''}" data-flow-node="system:harness" data-flow-pick="system:harness" aria-pressed="${selectedHarness}"><span class="flow-node-role">KIỂM SOÁT PHIÊN TEAM</span><strong>Session Harness</strong><span>Kiểm tra phân công → checkpoint → nghiệm thu</span><span class="flow-node-meta">${direct ? ui(directLabel) : request ? ui`${accepted}/${request.tasks.length} nhiệm vụ đã nghiệm thu` : ui('Đang chờ yêu cầu')}</span>${request ? `<span class="flow-node-meta">${ui`${request.rounds}/12 lượt phân công`}</span>` : ''}</button>`;
  const harnessInspector = ui`<section><h3>Session Harness</h3><dl><dt>Vị trí</dt><dd>Bên trong Team Runner, bao quanh vòng điều phối của phiên.</dd><dt>Vai trò</dt><dd>Kiểm tra phân công, lưu checkpoint và chỉ ghi nghiệm thu Worker khi đủ điều kiện.</dd><dt>Nhiệm vụ</dt><dd>${direct ? ui(directLabel) : request ? ui`${accepted}/${request.tasks.length} nhiệm vụ đã nghiệm thu` : ui('Đang chờ yêu cầu')}</dd></dl><p class="subtle">Trưởng nhóm quyết định; harness kiểm soát trạng thái và điều kiện hoàn thành.</p></section>`;
  function node(member) {
    const native = sessions.get(member.id), key = `agent:${member.id}`;
    const status = disconnected && native ? 'stopped' : activeId === member.id ? 'running' : native?.status || 'not-started';
    return `<button type="button" class="flow-node ${status === 'running' ? 'working' : ''} ${selection.node === key ? 'selected' : ''}" data-flow-node="${esc(key)}" data-flow-pick="${esc(key)}" aria-pressed="${selection.node === key}"><span class="flow-node-role">${esc(providers[member.provider] || 'Codex')} · ${run.preview ? ui('Chưa phân vai') : member.id === run.leaderId ? ui('Trưởng nhóm') : ui('Thành viên')}</span><strong>${esc(member.name)}</strong><span class="flow-node-state"><i aria-hidden="true"></i>${esc(statuses()[status] || status)}</span><code>${native?.command ? esc(native.command) : ui('Chưa ghi nhận lệnh khởi chạy')}</code><span class="flow-node-meta">${native?.pid && !disconnected ? `PID ${esc(native.pid)} · ` : ''}${esc(member.model || 'default')}</span>${native?.sessionId ? `<span class="flow-thread" title="${esc(native.sessionId)}">Thread/session · ${esc(native.sessionId)}</span>` : ''}</button>`;
  }
  const runner = ui`<button type="button" class="flow-node flow-runner ${selection.node === 'system:runner' ? 'selected' : ''}" data-flow-node="system:runner" data-flow-pick="system:runner" aria-pressed="${selection.node === 'system:runner'}"><span class="flow-node-role">BỘ ĐIỀU PHỐI</span><strong>Agent Harbor</strong><span>Team Runner · Node.js / tmux</span><code>JSON-RPC / stdin / stdout</code><span class="flow-node-meta">${run.runnerPid && !disconnected ? `PID ${esc(run.runnerPid)}` : ui('Chuyển phân công và phản hồi')}</span></button>`;
  const connectionInspector = ui`<section><h3>${selectedMember ? esc(selectedMember.name) : ui('Kết nối điều phối')}</h3><dl><dt>Lệnh khởi chạy</dt><dd><code>${session?.command ? esc(session.command) : selectedMember ? ui('Chưa ghi nhận; mở terminal team hoặc gửi tiếp để cập nhật.') : 'Node.js team-runner'}</code></dd><dt>Giao tiếp</dt><dd>${esc(session?.transport || ui('Runner chuyển thông điệp đến đúng agent'))}</dd><dt>PID</dt><dd>${selectedPid && !disconnected ? esc(selectedPid) : apiSession ? ui('API trực tiếp · không có tiến trình CLI') : ui('Chưa có tiến trình đang kết nối')}</dd><dt>Thread / session</dt><dd><code>${esc(session?.sessionId || ui('Chọn agent để xem mã phiên'))}</code></dd></dl></section>`;
  const receiver = selectedMessage?.target || (selectedMessage?.kind === 'task' ? run.leaderId : ['result', 'leader_result', 'leader_report'].includes(selectedMessage?.kind) ? 'user' : null);
  return ui`<div class="flow-heading"><div><span class="eyebrow">ĐIỀU PHỐI TRÊN MAC</span><h2>Sơ đồ luồng làm việc</h2></div><span id="team-live-status" class="flow-live" role="status">Đang kết nối…</span></div><label class="flow-session-label" for="flow-run-selector"><span class="flow-session-title">Phiên team</span><select id="flow-run-selector" data-option-icon="session" aria-label="Phiên team" ${runs.length ? '' : 'disabled'}>${runs.length ? runs.map(item => `<option value="${esc(item.sessionId)}" ${item.sessionId === run.sessionId ? 'selected' : ''}>${esc(teamSessionTitle(item))}</option>`).join('') : ui('<option>Chưa có phiên team</option>')}</select></label><div class="flow-activity" role="status">${traffic ? `<span class="flow-working-dot" aria-hidden="true"></span><strong>${esc(name(traffic.from))} → ${esc(name(traffic.to))}</strong><span>${esc(kinds()[traffic.kind])} ${ui('qua Team Runner')}</span>` : `<strong>${run.preview ? ui('Chọn thành viên và tạo phiên team để bắt đầu') : activeId ? ui`${esc(name(activeId))} đang xử lý` : run.status === 'paused' ? ui('Team đã tạm dừng') : run.status === 'pausing' ? ui('Đang chờ lượt hiện tại kết thúc để tạm dừng') : ['idle', 'completed'].includes(run.status) ? ui('Team đang chờ yêu cầu tiếp theo') : run.status === 'hibernated' ? ui('Tạm dừng') : run.status === 'stopped' ? ui('Tạm dừng') : run.status === 'failed' ? ui('Phiên có lỗi') : ui('Chờ dữ liệu điều phối')}</strong>`}</div><div class="team-flow-map" role="group" aria-label="Các agent trao đổi qua Team Runner"><svg class="flow-edges" aria-hidden="true"></svg><div class="flow-leader">${leader ? node(leader) : ui('<div class="flow-user-node"><strong>Bạn</strong><span>Gửi nhiệm vụ chung</span></div>')}</div>${showHarness ? ui`<div class="flow-harness-scope"><small>SESSION HARNESS · TEAM RUNNER</small>${harnessNode}${runner}</div>` : runner}<div class="flow-workers">${workers.length ? workers.map(node).join('') : ui('<p class="subtle">Chưa có thành viên</p>')}</div></div><p class="flow-explainer">Mỗi agent giữ một phiên riêng. Agent CLI dùng stdio; API trực tiếp dùng HTTPS và giữ hội thoại. Codex CLI chạy App Server bằng <code>codex app-server --stdio</code>. Chọn một agent để xem kết nối và nội dung trao đổi.</p><div class="flow-inspector">${selectedHarness ? harnessInspector : connectionInspector}<section class="flow-exchange"><h3>Nội dung trao đổi</h3>${selectedMessage ? `<p><strong>${esc(name(selectedMessage.agentId))}${receiver ? ` → ${esc(name(receiver))}` : ''}</strong><span>${esc(selectedKind)}${selectedMessage.at ? ` · ${esc(new Date(selectedMessage.at).toLocaleTimeString(locale()))}` : ''}</span></p><pre tabindex="0">${esc(selectedMessage.text)}</pre>` : ui('<p class="subtle">Chưa có phân công hoặc phản hồi. Nội dung sẽ hiện khi agent gửi xong lượt.</p>')}</section></div>`;
}

// Retain the native select and its enhanced menu while live flow state changes.
export function updateTeamFlowPanel(panel, html) {
  const previous = panel.querySelector('.flow-session-label');
  if (!previous) { panel.innerHTML = html; return; }
  const template = panel.ownerDocument.createElement('template');
  template.innerHTML = html;
  const next = template.content.querySelector('.flow-session-label');
  const oldSelect = previous.querySelector('select'), newSelect = next?.querySelector('select');
  if (!newSelect || oldSelect.getAttribute('aria-label') !== newSelect.getAttribute('aria-label') ||
      oldSelect.disabled !== newSelect.disabled || oldSelect.value !== newSelect.value ||
      oldSelect.innerHTML !== newSelect.innerHTML) {
    panel.replaceChildren(template.content); return;
  }
  // Leave the picker connected (including its open popover and keyboard focus).
  while (previous.previousSibling) previous.previousSibling.remove();
  while (previous.nextSibling) previous.nextSibling.remove();
  const children = [...template.content.childNodes], index = children.indexOf(next);
  previous.before(...children.slice(0, index));
  previous.after(...children.slice(index + 1));
}

export function mountFlowEdges(element, run) {
  const map = element.querySelector('.team-flow-map'), svg = map?.querySelector('svg');
  if (!svg) return () => {};
  const links = flowLinks(run);
  const nodeElements = [...map.querySelectorAll('[data-flow-node]')];
  function draw() {
    const bounds = svg.getBoundingClientRect();
    if (!bounds.width || !bounds.height) return;
    const nodes = new Map(nodeElements.map(node => [node.dataset.flowNode, node.getBoundingClientRect()]));
    const verticalLayout = getComputedStyle(map).getPropertyValue('--flow-axis').trim() === 'vertical';
    const workers = (run.members || []).filter(member => member.id !== run.leaderId).map(member => nodes.get(`agent:${member.id}`)).filter(Boolean);
    // Shared rails must keep the active path above inactive strokes.
    const paths = [...links].sort((a, b) => Number(a.active) - Number(b.active)).map(({ from: sourceId, to: targetId, active }) => {
      const hub = nodes.get(sourceId), target = nodes.get(targetId); if (!hub || !target) return '';
      const vertical = verticalLayout || Math.abs(hub.left + hub.width / 2 - target.left - target.width / 2) < 1;
      const workerId = sourceId === 'system:runner' ? targetId : targetId === 'system:runner' ? sourceId : null;
      const workerBranch = verticalLayout && workers.length > 1 && workerId?.startsWith('agent:') && workerId !== `agent:${run.leaderId}`;
      let points;
      if (workerBranch) {
        const runner = nodes.get('system:runner'), worker = sourceId === 'system:runner' ? target : hub;
        const centerX = runner.left + runner.width / 2;
        const branchY = runner.bottom + Math.min(20, (Math.min(...workers.map(node => node.top)) - runner.bottom) / 2);
        const railX = Math.min(runner.left, ...workers.map(node => node.left)) - 20;
        const workerY = worker.top + worker.height / 2;
        points = [[centerX, runner.bottom + 6], [centerX, branchY], [railX, branchY], [railX, workerY], [worker.left - 6, workerY]];
        if (sourceId !== 'system:runner') points.reverse();
      } else if (vertical) {
        const below = target.top >= hub.bottom;
        const from = [hub.left + hub.width / 2, below ? hub.bottom + 6 : hub.top - 6];
        const to = [target.left + target.width / 2, below ? target.top - 6 : target.bottom + 6];
        const middle = (from[1] + to[1]) / 2;
        points = from[0] === to[0] ? [from, to] : [from, [from[0], middle], [to[0], middle], to];
      } else {
        const right = target.left >= hub.right;
        const from = [right ? hub.right + 6 : hub.left - 6, hub.top + hub.height / 2];
        const to = [right ? target.left - 6 : target.right + 6, target.top + target.height / 2];
        const middle = (from[0] + to[0]) / 2;
        points = from[1] === to[1] ? [from, to] : [from, [middle, from[1]], [middle, to[1]], to];
      }
      const path = points.map(([x, y], index) => `${index ? 'L' : 'M'} ${x - bounds.left} ${y - bounds.top}`).join(' ');
      return `<path class="flow-edge ${active ? 'active' : ''}" d="${path}" marker-end="url(#flow-arrow)" ${active ? '' : 'marker-start="url(#flow-arrow)"'}/>`;
    }).join('');
    svg.setAttribute('viewBox', `0 0 ${bounds.width} ${bounds.height}`);
    svg.setAttribute('preserveAspectRatio', 'none');
    svg.innerHTML = `<defs><marker id="flow-arrow" viewBox="0 0 10 10" refX="10" refY="5" markerWidth="8" markerHeight="8" markerUnits="userSpaceOnUse" orient="auto-start-reverse"><path d="M0 0 L10 5 L0 10 Z" fill="context-stroke"/></marker></defs>${paths}`;
  }
  const observer = new ResizeObserver(draw); observer.observe(map);
  for (const node of nodeElements) observer.observe(node);
  const frame = requestAnimationFrame(draw);
  return () => { observer.disconnect(); cancelAnimationFrame(frame); };
}
