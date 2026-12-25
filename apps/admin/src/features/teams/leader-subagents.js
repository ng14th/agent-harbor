import { ui } from '../../app/i18n.js';

export function renderLeaderSubagents(run, esc, open = false) {
  const state = run.leaderSubagents || {}, enabled = run.leaderSubagentsEnabled ?? state.enabled;
  const agents = (state.agents || []).filter(agent => agent.delegated || enabled && agent.status === 'queued').slice(-20);
  if (!enabled && !agents.length) return '';
  const labels = { queued: ui('Chờ xử lý'), planning: ui('Đang phân công'), running: ui('Đang làm việc'), completed: ui('Hoàn tất'), rejected: ui('Cần sửa lại'), failed: ui('Có lỗi'), cancelled: ui('Đã dừng') };
  const summary = ui`Subagents: ${state.running || 0} đang chạy · ${state.queued || 0} chờ${enabled ? '' : ui(' · đã tắt')}`;
  const policy = ui`Leader tự phân công đánh giá; tối đa ${state.limit || run.leaderSubagentSettings?.maxConcurrent || 3} subagents cùng lúc.`;
  return ui`<details class="leader-subagents" data-exchanges="leader-subagents" ${open ? 'open' : ''}><summary>${summary}</summary><p>${policy}</p>${agents.length ? `<ul>${agents.map(agent => `<li><strong>${esc(agent.task)}</strong><small>${esc(agent.worker)} · ${esc(agent.model || ui('Đang chọn model'))}${agent.effort ? ` · ${esc(agent.effort)}` : ''} · ${esc(labels[agent.status] || agent.status)}</small>${agent.result ? `<pre>${esc(agent.result)}</pre>` : ''}${agent.note ? `<p>${esc(agent.note)}</p>` : ''}</li>`).join('')}</ul>` : ui('<p>Chưa cần khởi tạo subagent.</p>')}</details>`;
}
