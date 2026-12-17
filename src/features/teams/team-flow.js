import { teamSessionTitle } from '../../../shared/team-session-title.js';
import { ui, locale } from '../../app/i18n.js';
const providers = { codex: 'Codex', claude: 'Claude', gemini: 'Antigravity' };
const statuses = () => ({ running: ui('Đang làm việc'), ready: ui('Đang chờ · giữ kết nối'), saved: ui('Đã lưu phiên'), stopped: ui('Đã ngắt kết nối'), 'not-started': ui('Chưa nhận nhiệm vụ') });
const kinds = () => ({ task: ui('Yêu cầu'), assignment: ui('Giao việc'), reply: ui('Phản hồi'), result: ui('Tổng hợp'), error: ui('Lỗi'), privileged_request: ui('Nhờ trưởng nhóm thực thi'), approval_request: ui('Xin phê duyệt'), approval_decision: ui('Quyết định phê duyệt') });
export function flowState(run) {
  const members = run.members || [], sessions = new Map((run.agentSessions || []).map(session => [session.id, session]));
  const activeId = run.status === 'running' ? run.activity?.agentId || members.find(member => sessions.get(member.id)?.status === 'running')?.id : null;
  const messages = run.messages || [];
  const currentTask = messages.findLastIndex(message => message.kind === 'task');
  const recent = messages.slice(Math.max(0, currentTask));
  const last = activeId === run.leaderId ? recent.findLast(message => ['reply', 'privileged_request'].includes(message.kind) && message.target === activeId) || recent.findLast(message => message.kind === 'task') : recent.findLast(message => message.kind === 'assignment' && message.target === activeId);
  return { members, sessions, activeId, traffic: activeId && last ? { from: last.agentId, to: last.target || run.leaderId, kind: last.kind } : null };
}

export function renderTeamFlow(run, runs, selection, esc) {
  const { members, sessions, activeId, traffic } = flowState(run);
  const disconnected = ['stopped', 'hibernated'].includes(run.status);
  const name = id => id === 'user' ? ui('Bạn') : id === 'system' ? ui('Hệ thống') : members.find(member => member.id === id)?.name || id;
  const leader = members.find(member => member.id === run.leaderId);
  const workers = members.filter(member => member.id !== run.leaderId);
  const selectedMember = members.find(member => `agent:${member.id}` === selection.node);
  const messages = run.messages || [];
  const selectedMessage = Number.isInteger(selection.message) ? messages[selection.message] : selectedMember ? messages.findLast(message => message.agentId === selectedMember.id || message.target === selectedMember.id) : messages.findLast(message => ['assignment', 'reply', 'privileged_request'].includes(message.kind)) || messages.at(-1);
  const session = selectedMember && sessions.get(selectedMember.id);
  const selectedPid = selectedMember ? session?.pid : run.runnerPid;
  const apiSession = session?.transport === 'HTTPS JSON';
  function node(member) {
    const native = sessions.get(member.id), key = `agent:${member.id}`;
    const status = disconnected && native ? 'stopped' : activeId === member.id ? 'running' : native?.status || 'not-started';
    return `<button type="button" class="flow-node ${status === 'running' ? 'working' : ''} ${selection.node === key ? 'selected' : ''}" data-flow-node="${esc(key)}" data-flow-pick="${esc(key)}" aria-pressed="${selection.node === key}"><span class="flow-node-role">${esc(providers[member.provider] || 'Codex')} · ${run.preview ? ui('Chưa phân vai') : member.id === run.leaderId ? ui('Trưởng nhóm') : ui('Thành viên')}</span><strong>${esc(member.name)}</strong><span class="flow-node-state"><i aria-hidden="true"></i>${esc(statuses()[status] || status)}</span><code>${native?.command ? esc(native.command) : ui('Chưa ghi nhận lệnh khởi chạy')}</code><span class="flow-node-meta">${native?.pid && !disconnected ? `PID ${esc(native.pid)} · ` : ''}${esc(member.model || 'default')}</span>${native?.sessionId ? `<span class="flow-thread" title="${esc(native.sessionId)}">Thread/session · ${esc(native.sessionId)}</span>` : ''}</button>`;
  }
  const receiver = selectedMessage?.target || (selectedMessage?.kind === 'task' ? run.leaderId : selectedMessage?.kind === 'result' ? 'user' : null);
  return ui`<div class="flow-heading"><div><span class="eyebrow">ĐIỀU PHỐI TRÊN MAC</span><h2>Sơ đồ luồng làm việc</h2></div><span id="team-live-status" class="flow-live" role="status">Đang kết nối…</span></div><label class="flow-session-label" for="flow-run-selector">Phiên team<select id="flow-run-selector" ${runs.length ? '' : 'disabled'}>${runs.length ? runs.map(item => `<option value="${esc(item.sessionId)}" ${item.sessionId === run.sessionId ? 'selected' : ''}>${esc(teamSessionTitle(item))}</option>`).join('') : ui('<option>Chưa có phiên team</option>')}</select></label><div class="flow-activity" role="status">${traffic ? `<span class="flow-working-dot" aria-hidden="true"></span><strong>${esc(name(traffic.from))} → ${esc(name(traffic.to))}</strong><span>${esc(kinds()[traffic.kind])} ${ui('qua Team Runner')}</span>` : `<strong>${run.preview ? ui('Chọn thành viên và tạo phiên team để bắt đầu') : activeId ? ui`${esc(name(activeId))} đang xử lý` : run.status === 'paused' ? ui('Team đã tạm dừng') : run.status === 'pausing' ? ui('Đang chờ lượt hiện tại kết thúc để tạm dừng') : ['idle', 'completed'].includes(run.status) ? ui('Team đang chờ yêu cầu tiếp theo') : run.status === 'hibernated' ? ui('Tạm dừng') : run.status === 'stopped' ? ui('Tạm dừng') : run.status === 'failed' ? ui('Phiên có lỗi') : ui('Chờ dữ liệu điều phối')}</strong>`}</div><div class="team-flow-map" role="group" aria-label="Các agent trao đổi qua Team Runner"><svg class="flow-edges" aria-hidden="true"></svg><div class="flow-leader">${leader ? node(leader) : ui('<div class="flow-user-node"><strong>Bạn</strong><span>Gửi nhiệm vụ chung</span></div>')}</div><button type="button" class="flow-node flow-runner ${selection.node === 'system:runner' ? 'selected' : ''}" data-flow-node="system:runner" data-flow-pick="system:runner" aria-pressed="${selection.node === 'system:runner'}"><span class="flow-node-role">BỘ ĐIỀU PHỐI</span><strong>Agent Harbor</strong><span>Team Runner · Node.js / tmux</span><code>JSON-RPC / stdin / stdout</code><span class="flow-node-meta">${run.runnerPid && !disconnected ? `PID ${esc(run.runnerPid)}` : ui('Chuyển phân công và phản hồi')}</span></button><div class="flow-workers">${workers.length ? workers.map(node).join('') : ui('<p class="subtle">Chưa có thành viên</p>')}</div></div><p class="flow-explainer">Mỗi agent giữ một phiên riêng. Agent CLI dùng stdio; API trực tiếp dùng HTTPS và giữ hội thoại. Codex CLI chạy App Server bằng <code>codex app-server --stdio</code>. Chọn một agent để xem kết nối và nội dung trao đổi.</p><div class="flow-inspector"><section><h3>${selectedMember ? esc(selectedMember.name) : ui('Kết nối điều phối')}</h3><dl><dt>Lệnh khởi chạy</dt><dd><code>${session?.command ? esc(session.command) : selectedMember ? ui('Chưa ghi nhận; mở terminal team hoặc gửi tiếp để cập nhật.') : 'Node.js team-runner'}</code></dd><dt>Giao tiếp</dt><dd>${esc(session?.transport || ui('Runner chuyển thông điệp đến đúng agent'))}</dd><dt>PID</dt><dd>${selectedPid && !disconnected ? esc(selectedPid) : apiSession ? ui('API trực tiếp · không có tiến trình CLI') : ui('Chưa có tiến trình đang kết nối')}</dd><dt>Thread / session</dt><dd><code>${esc(session?.sessionId || ui('Chọn agent để xem mã phiên'))}</code></dd></dl></section><section class="flow-exchange"><h3>Nội dung trao đổi</h3>${selectedMessage ? `<p><strong>${esc(name(selectedMessage.agentId))}${receiver ? ` → ${esc(name(receiver))}` : ''}</strong><span>${esc(kinds()[selectedMessage.kind] || selectedMessage.kind)}${selectedMessage.at ? ` · ${esc(new Date(selectedMessage.at).toLocaleTimeString(locale()))}` : ''}</span></p><pre tabindex="0">${esc(selectedMessage.text)}</pre>` : ui('<p class="subtle">Chưa có phân công hoặc phản hồi. Nội dung sẽ hiện khi agent gửi xong lượt.</p>')}</section></div>`;
}

export function mountFlowEdges(element, run) {
  const map = element.querySelector('.team-flow-map'), svg = map?.querySelector('svg');
  if (!svg) return () => {};
  const { members, traffic } = flowState(run);
  function draw() {
    const bounds = map.getBoundingClientRect();
    if (!bounds.width || !bounds.height) return;
    const nodes = new Map([...map.querySelectorAll('[data-flow-node]')].map(node => [node.dataset.flowNode, node.getBoundingClientRect()]));
    const hub = nodes.get('system:runner'); if (!hub) return;
    const vertical = getComputedStyle(map).getPropertyValue('--flow-axis').trim() === 'vertical';
    const paths = members.map(member => {
      const target = nodes.get(`agent:${member.id}`); if (!target) return '';
      const active = traffic && [traffic.from, traffic.to].includes(member.id);
      let from, to;
      if (vertical) {
        const below = target.top >= hub.bottom;
        from = [hub.left + hub.width / 2 - bounds.left, (below ? hub.bottom : hub.top) - bounds.top];
        to = [target.left + target.width / 2 - bounds.left, (below ? target.top : target.bottom) - bounds.top];
      } else {
        const right = target.left >= hub.right;
        from = [(right ? hub.right : hub.left) - bounds.left, hub.top + hub.height / 2 - bounds.top];
        to = [(right ? target.left : target.right) - bounds.left, target.top + target.height / 2 - bounds.top];
      }
      if (active && traffic.from === member.id) [from, to] = [to, from];
      const midX = (from[0] + to[0]) / 2, midY = (from[1] + to[1]) / 2;
      const curve = vertical ? `${from[0]} ${midY} ${to[0]} ${midY}` : `${midX} ${from[1]} ${midX} ${to[1]}`;
      return `<path class="flow-edge ${active ? 'active' : ''}" d="M ${from.join(' ')} C ${curve} ${to.join(' ')}" marker-end="url(#flow-arrow)" ${active ? '' : 'marker-start="url(#flow-arrow)"'}/>`;
    }).join('');
    svg.setAttribute('viewBox', `0 0 ${bounds.width} ${bounds.height}`);
    svg.innerHTML = `<defs><marker id="flow-arrow" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0 L8 4 L0 8 Z" fill="context-stroke"/></marker></defs>${paths}`;
  }
  const observer = new ResizeObserver(draw); observer.observe(map);
  const frame = requestAnimationFrame(draw);
  return () => { observer.disconnect(); cancelAnimationFrame(frame); };
}
