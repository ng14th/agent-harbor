import { ui } from '../../app/i18n.js';

const providerName = { codex: 'Codex', claude: 'Claude', gemini: 'Antigravity' };
const actor = id => typeof id === 'string' && id && !['system', 'user', 'harbor'].includes(id);
const terminalError = message => message.kind === 'error' && !message.target;
const source = (message, text = message.text) => ({ index: message.index, text, kind: message.kind });
const incompletePrefix = /^Báo cáo của Leader ([^\r\n]{1,160}) \(chưa hoàn tất\):\r?\n/;

function consultationText(value) {
  // Read only fields produced by workerConsultation; never surface raw command/cwd payloads.
  try {
    const data = JSON.parse(value);
    if (data?.action !== 'consult_leader' || typeof data.question !== 'string') return '';
    return [data.question, data.reason, data.recommendation].filter(part => typeof part === 'string' && part.trim()).join('\n\n');
  } catch { return ''; }
}

function privilegedReason(value) {
  try {
    const data = JSON.parse(value);
    if (data?.action !== 'request_privileged' || typeof data.reason !== 'string') return '';
    let reason = data.reason.trim();
    for (const raw of [data.command, data.cwd]) if (typeof raw === 'string' && raw.trim().length > 1) reason = reason.split(raw).join('…');
    return reason;
  } catch { return ''; }
}

// The caller passes one complete conversation turn; never inspect a later turn or infer
// who said something from wording alone, even when a legacy result mentions a name.
export function teamReport(run, turn, final) {
  const direct = final.kind === 'leader_result';
  const result = final.kind === 'result' || direct;
  if (!result && !terminalError(final)) return null;
  const preceding = [...turn.exchanges, ...turn.answers].filter(row => Number.isInteger(row.index) && (!Number.isInteger(final.index) || row.index < final.index)).sort((a, b) => a.index - b.index);
  const assignments = preceding.filter(row => row.kind === 'assignment' && actor(row.target));
  const prefix = final.kind === 'error' && actor(final.agentId) ? incompletePrefix.exec(final.text) : null;
  const assignmentLeader = assignments.findLast(row => actor(row.agentId))?.agentId;
  const interim = preceding.findLast(row => row.kind === 'leader_report' && actor(row.agentId));
  const leaderId = (result || prefix) && actor(final.agentId) ? final.agentId : direct ? null : interim?.agentId || assignmentLeader;
  const knownLeader = leaderId || null;
  const members = Array.isArray(run.members) ? run.members : [];
  const member = id => members.find(item => item.id === id);
  const leaderMeta = member(knownLeader);
  const leaderQuote = prefix ? source(final, final.text.slice(prefix[0].length)) : (direct || result && actor(final.agentId)) ? source(final) : interim ? source(interim) : null;
  const workerIds = [...new Set(assignments.map(row => row.target))].filter(id => id !== leaderId);
  const workers = workerIds.map(id => {
    const evidence = [];
    for (const row of preceding) {
      if (row.agentId === id && row.kind === 'reply' && typeof row.text === 'string' && row.text.trim()) evidence.push({ ...source(row), report: true });
      else if (row.agentId === id && row.kind === 'consultation_request') {
        const message = consultationText(row.text);
        if (message) evidence.push({ ...source(row, message), consultation: true });
      } else if (row.agentId === id && row.kind === 'privileged_request') {
        const reason = privilegedReason(row.text);
        if (reason) evidence.push({ ...source(row, reason), permission: true });
      } else if (row.agentId === id && row.kind === 'error' && row.text) evidence.push({ ...source(row), diagnostic: true });
      else if (row.kind === 'approval_denied' && row.agentId === 'system' && row.target === id && row.text) evidence.push({ ...source(row), diagnostic: true });
    }
    const info = member(id);
    return { id, name: info?.name || id, provider: info?.provider, model: info?.model, evidence, hasReport: evidence.some(item => item.report) };
  });
  const outcome = direct ? 'leader-direct' : result ? (actor(final.agentId) ? 'complete' : 'unattributed') : prefix ? 'incomplete' : 'failure';
  return {
    leader: { id: knownLeader, name: prefix?.[1] || leaderMeta?.name || knownLeader, provider: leaderMeta?.provider, model: leaderMeta?.model, quote: leaderQuote, interim: leaderQuote?.kind === 'leader_report' },
    workers, outcome, system: ['failure', 'unattributed'].includes(outcome) ? source(final) : null,
  };
}

export function renderTeamReport(report, { esc, text, badge }) {
  const renderSource = citation => Number.isInteger(citation.index)
    ? ui`<button type="button" class="text-button team-report-source" data-flow-message="${citation.index}">Xem nguồn</button>` : '';
  const identity = actorInfo => `${actorInfo.provider ? badge(actorInfo.provider) : ''}<span>${esc(actorInfo.name || ui('Không rõ tên'))}${[providerName[actorInfo.provider] || actorInfo.provider, actorInfo.model].filter(Boolean).map(value => ' · ' + esc(value)).join('')}</span>`;
  const missing = report.workers.filter(worker => !worker.hasReport).length;
  const outcomes = {
    complete: 'Leader báo đã hoàn tất yêu cầu.',
    'leader-direct': 'Leader trực tiếp trả kết quả; chưa nghiệm thu qua Worker. Bạn quyết định có dùng kết quả này hay tiếp tục kiểm tra.',
    incomplete: 'Leader báo yêu cầu chưa hoàn tất.',
    failure: 'Hệ thống ghi nhận lỗi; chưa có báo cáo kết thúc hợp lệ từ Leader.',
    unattributed: 'Có kết quả đã lưu nhưng không xác định được người gửi.',
  };
  const part = (title, content) => `<section class="team-report-part"><h3>${title}</h3>${content}</section>`;
  const speaker = (label, actorInfo) => `<span class="team-report-speaker">${ui(label)}:${identity(actorInfo)}</span>`;
  const quote = (citation, plain) => `<div class="team-report-evidence">${text(citation.text, plain)}${(citation.permission ? '' : renderSource(citation))}</div>`;
  return `<div class="team-report">${part(speaker(report.leader.quote ? 'Theo Leader' : 'Leader', report.leader), report.leader.quote
    ? `${report.leader.interim ? ui('<p class="team-report-note">Báo cáo giữa lượt, chưa phải kết quả cuối.</p>') : ''}${quote(report.leader.quote, false)}`
    : ui('<p class="team-report-note">Không có báo cáo cuối được xác định là của Leader.</p>'))}
  ${report.workers.map(worker => part(speaker(worker.evidence.some(item => !item.diagnostic) ? 'Theo Worker' : 'Worker', worker), worker.evidence.map(item => `${item.diagnostic ? ui('<p class="team-report-note">Chẩn đoán, không phải báo cáo của Worker.</p>') : item.consultation ? ui('<p class="team-report-note">Trao đổi với Leader, chưa phải báo cáo kết quả.</p>') : item.permission ? ui('<p class="team-report-note">Lý do xin quyền, chưa phải báo cáo kết quả.</p>') : ''}${quote(item, item.diagnostic)}`).join('') + (worker.hasReport ? '' : ui('<p class="team-report-note">Chưa có báo cáo kết quả từ Worker này.</p>')))).join('')}
  ${report.system ? part(ui(report.outcome === 'failure' ? 'Chẩn đoán hệ thống' : 'Kết quả đã lưu'), quote(report.system, report.outcome === 'failure')) : ''}
  ${part(ui('Tổng kết của Harbor'), `<p>${ui(outcomes[report.outcome])} ${report.workers.length ? ui`Có báo cáo từ ${report.workers.length - missing}/${report.workers.length} Worker được giao việc trong lượt này.` : ui('Không ghi nhận giao việc cho Worker trong lượt này.')}</p>${ui('<p class="team-report-note">Tổng hợp từ hội thoại; Harbor không xác minh độc lập.</p>')}${report.leader.model || report.workers.some(worker => worker.model) ? ui('<p class="team-report-note">Model hiển thị theo cấu hình phiên, không phải nhật ký của từng lần gọi.</p>') : ''}`)}</div>`;
}
