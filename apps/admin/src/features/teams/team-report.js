import { ui, locale } from '../../app/i18n.js';
import { turnWorkerAcceptanceRequired } from '../../../../../common/team-worker-acceptance.js';
import { layoutHarborResultLinks } from './team-result-links.js';

const providerName = { codex: 'Codex', claude: 'Claude', gemini: 'Antigravity' };
const actor = id => typeof id === 'string' && id && !['system', 'user', 'harbor'].includes(id);
const terminalError = message => message.kind === 'error' && !message.target;
const source = (message, text = message.text) => ({ index: message.index, text, kind: message.kind });
const incompletePrefix = /^Báo cáo của Leader ([^\r\n]{1,160}) \(chưa hoàn tất\):\r?\n/;

function consultationText(value) {
  // Read only fields produced by workerConsultation; never surface raw command/cwd payloads.
  try {
    const data = JSON.parse(value);
    if (data?.action !== 'consult_leader' || typeof data.question !== 'string') return null;
    const reason = typeof data.reason === 'string' ? data.reason.trim() : '';
    const recommendation = typeof data.recommendation === 'string' ? data.recommendation.trim() : '';
    return { text: [data.question, reason, recommendation].filter(part => part.trim()).join('\n\n'), reason: reason || data.question, recommendation };
  } catch { return null; }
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
        if (message) evidence.push({ ...source(row, message.text), consultation: true, reason: message.reason, recommendation: message.recommendation });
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
  // Only the final assignment batch is relevant to the compact final debate.
  // The complete chronological record remains available in Agent Flow.
  let lastBatch = preceding.findLastIndex(row => row.kind === 'assignment' && actor(row.target));
  const batchEnd = lastBatch;
  while (lastBatch > 0 && preceding[lastBatch - 1].kind === 'assignment') lastBatch--;
  const batchIds = new Set(lastBatch < 0 ? [] : preceding.slice(lastBatch, batchEnd + 1).map(row => row.target));
  const boundary = lastBatch < 0 ? Infinity : preceding[lastBatch].index;
  // If a different unreported worker was the cause of failure, retain that
  // worker's latest error as well, not all earlier completed assignments.
  const unresolved = workers.filter(worker => !batchIds.has(worker.id) && worker.evidence.at(-1) && !worker.evidence.at(-1).report)
    .sort((a, b) => b.evidence.at(-1).index - a.evidence.at(-1).index)[0];
  if (unresolved) batchIds.add(unresolved.id);
  const debateWorkers = workers.filter(worker => batchIds.has(worker.id)).map(worker => {
    const recent = worker.id === unresolved?.id ? worker.evidence.slice(-2) : worker.evidence.filter(item => item.index > boundary);

    const latestDenial = worker.evidence.findLast(item => item.kind === 'approval_denied');
    // A denial that prompted reassignment remains relevant even when it
    // predates this batch; never repeat an older unrelated report.
    const evidence = [...new Set([latestDenial, ...recent.slice(-2)].filter(Boolean))].sort((a, b) => a.index - b.index);
    return { ...worker, evidence, hasReport: recent.some(item => item.report) };
  });
  const debateLeader = outcome === 'incomplete' ? leaderQuote : interim ? source(interim) : null;
  const failed = outcome === 'incomplete' || outcome === 'failure' || outcome === 'leader-direct' &&
    workers.some(worker => !worker.hasReport || worker.evidence.some(item => item.diagnostic));
  const debate = failed && debateWorkers.length
    ? { key: 'debate:' + turn.index, workers: debateWorkers, leader: debateLeader } : null;
  const resultContent = outcome === 'failure' || outcome === 'unattributed' ? source(final) : leaderQuote;
  // Results and actionable blockers are composed from actual last-round facts.
  // Do not count a tool failure as a worker report, or repeat a previous turn.
  const facts = { findings: [], blockers: [], options: [] };
  const seen = new Set();
  const compact = value => String(value || '').replace(/\s+/g, ' ').trim();
  const base = compact(resultContent?.text);
  const add = (bucket, value) => {
    value = String(value || '').trim();
    const key = compact(value);
    if (!key || seen.has(key) || base.includes(key)) return;
    seen.add(key);
    // Long source text is retained verbatim in the expandable agent exchange.
    facts[bucket].push(value.length > 2400 ? value.slice(0, 2100) + '…\n' + value.slice(-250) : value);
  };
  if (failed) for (const worker of debateWorkers) for (const item of worker.evidence) {
    if (item.consultation) { add('blockers', item.reason); add('options', item.recommendation); }
    else if (item.permission || item.diagnostic) add('blockers', item.text);
    else if (item.report) add('findings', item.text);
  }

  // The runner writes the task timestamp immediately before execution and the
  // final message when the result/error is emitted. Never count queue time or
  // borrow the timestamps of another request; legacy missing times stay absent.
  const start = typeof turn.at === 'string' ? Date.parse(turn.at) : NaN;
  const end = typeof final.at === 'string' ? Date.parse(final.at) : NaN;
  const durationMs = Number.isFinite(start) && Number.isFinite(end) && end >= start ? end - start : null;
  return {
    durationMs,
    tokenUsage: Number.isInteger(final.index) ? run.requestTokenUsage?.[final.index] || null : null,
    statistics: Number.isInteger(final.index) ? run.requestStatistics?.[final.index] || null : null,
    statisticsKey: Number.isInteger(final.index) ? 'statistics:' + final.index : 'statistics:legacy:' + turn.index,
    leader: { id: knownLeader, name: prefix?.[1] || leaderMeta?.name || knownLeader, provider: leaderMeta?.provider, model: leaderMeta?.model, quote: leaderQuote, interim: leaderQuote?.kind === 'leader_report' },
    workers, outcome, workerAcceptanceRequired: direct && turnWorkerAcceptanceRequired(run, turn.index, final.index), debate, resultContent, facts, system: ['failure', 'unattributed'].includes(outcome) ? source(final) : null,
  };
}

// The final coordinator answer is already the user-facing synthesis. Harbor
// presents it once, not a second model call or a copy of every agent transcript.
function shortSystemDiagnostic(value) {
  const marker = '\nLỗi điều phối/Leader: ';
  const wrapped = String(value || '').startsWith('Chẩn đoán hệ thống: chưa nhận được báo cáo kết thúc hợp lệ từ Leader ');
  const pos = wrapped ? value.lastIndexOf(marker) : -1;
  return pos >= 0 ? value.slice(pos + marker.length) : value;
}

export function formatTeamReportDuration(ms) {
  if (!Number.isFinite(ms) || ms < 0) return '';
  const unit = (value, name) => new Intl.NumberFormat(locale(), { style:'unit', unit:name, unitDisplay:'long', maximumFractionDigits:2 }).format(value);
  if (ms < 1000) return unit(ms / 1000, 'second');
  const seconds = Math.round(ms / 1000);
  const days = Math.floor(seconds / 86400), hours = Math.floor(seconds % 86400 / 3600), minutes = Math.floor(seconds % 3600 / 60), rest = seconds % 60;
  return [days && unit(days,'day'), hours && unit(hours,'hour'), minutes && unit(minutes,'minute'), (rest || !days && !hours && !minutes) && unit(rest,'second')].filter(Boolean).join(' ');
}

export function renderTeamReportStatistics(report, { esc, badge, expanded = new Set() }) {
  const tokenNumber = value => Number.isSafeInteger(value) && value >= 0 ? value.toLocaleString(locale()) : null;
  const tokenRows = Array.isArray(report.tokenUsage) ? report.tokenUsage.filter(row => row && typeof row.name === 'string' && Object.hasOwn(providerName,row.provider)) : [];
  const isLeader = row => row?.leader === true || Boolean(report.leader?.id && row?.id === report.leader.id) ||
    tokenRows.some(token => token.category === 'agent' && token.leader === true && token.id === row?.id);
  const leaderTag = '<small class="team-report-leader-tag">Leader</small>';
  const tokenRow = row => {
    const total=tokenNumber(row.totalTokens),input=tokenNumber(row.inputTokens),output=tokenNumber(row.outputTokens);
    const knownLeader=row.category==='agent'&&isLeader(row);
    const name=row.name;
    const unavailable=ui('Chưa ghi nhận');
    const breakdown=ui('Input')+': '+(input??unavailable)+' · '+ui('Output')+': '+(output??unavailable);
    return `<div class="team-report-time-row team-report-token-row"><span>${row.provider?badge(row.provider):''}<span title="${esc(name)}">${esc(name)}</span>${knownLeader?leaderTag:''}</span><strong>${total===null?unavailable:esc(total)+' token'}<small class="team-report-token-breakdown">${esc(breakdown)}</small>${row.partial?` <small>${ui('Dữ liệu chưa đầy đủ')}</small>`:''}</strong></div>`;
  };
  const duration = formatTeamReportDuration(report.durationMs);
  const statistics=report.statistics;
  const displayTime = ms => formatTeamReportDuration(ms) || ui('Chưa ghi nhận');
  const timeRows=Array.isArray(statistics?.agentTimes)?statistics.agentTimes.filter(row=>row&&typeof row.name==='string'&&Object.hasOwn(providerName,row.provider)):[];
  const timeRow=(name,value,mark='',partial=false,leader=false)=>`<div class="team-report-time-row"><span>${mark}<span>${esc(name)}</span>${leader?leaderTag:''}</span><strong>${esc(displayTime(value))}${partial?` <small>${ui('Dữ liệu chưa đầy đủ')}</small>`:''}</strong></div>`;
  const agentTokens=tokenRows.filter(row=>row.category==='agent').sort((a,b)=>Number(isLeader(b))-Number(isLeader(a))), unclassified=tokenRows.filter(row=>row.category!=='agent'&&row.category!=='harness');
  const statsKey=report.statisticsKey||'statistics';
  return `<details class="team-report-statistics" data-exchanges="${esc(statsKey)}" ${expanded.has(statsKey)?'open':''}><summary><svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg><span>${ui('Thống kê')}: <strong>${esc(duration||ui('Chưa ghi nhận'))}</strong></span></summary><div class="team-report-statistics-body">
    <section><h4>${ui('Thời gian')}</h4><div class="team-report-time-list">${timeRow(ui('Tổng thời gian'),report.durationMs)}${[...timeRows].sort((a,b)=>Number(isLeader(b))-Number(isLeader(a))).map(row=>timeRow(row.name,row.durationMs,badge(row.provider),row.partial,isLeader(row))).join('')}${timeRow(ui('Harbor (ngoài lượt gọi agent)'),statistics?.harborMs,'<img class="harbor-app-logo" src="/icons/agent-harbor-192.png" alt="" width="16" height="16">')}</div><p class="team-report-token-note">${ui('Harbor là thời gian còn lại ngoài các lượt gọi agent; các lượt song song không được cộng chồng.')}</p></section>
    <section class="team-report-tokens"><h4>Token</h4><div class="team-report-time-list team-report-token-list">${agentTokens.map(row=>tokenRow(row)).join('')}${unclassified.map(row=>tokenRow({...row,name:row.name+' · '+ui('Chưa phân loại')})).join('')}${!agentTokens.length&&!unclassified.length?`<p class="team-report-token-note">${ui('Chưa ghi nhận token riêng của agent.')}</p>`:''}</div></section>
    </div></details>`;
}

function renderTeamReportContent(report, { esc, text, badge, expanded = new Set(), includeStatistics = true, reviewRequired = false }, split) {
  const renderSource = citation => Number.isInteger(citation.index)
    ? ui`<button type="button" class="text-button team-report-source" data-flow-message="${citation.index}">Xem nguồn</button>` : '';
  const identity = actorInfo => `${actorInfo.provider ? badge(actorInfo.provider) : ''}<span>${esc(actorInfo.name || ui('Không rõ tên'))}${[providerName[actorInfo.provider] || actorInfo.provider, actorInfo.model].filter(Boolean).map(value => ' · ' + esc(value)).join('')}</span>`;
  const missing = report.workers.filter(worker => !worker.hasReport).length;
  const outcomes = {
    complete: 'Đã hoàn thành yêu cầu theo báo cáo của team.',
    'leader-direct': 'Leader trực tiếp trả kết quả; chưa nghiệm thu qua Worker. Bạn quyết định có dùng kết quả này hay tiếp tục kiểm tra.',
    incomplete: 'Yêu cầu chưa hoàn tất.',
    failure: 'Hệ thống ghi nhận lỗi; chưa có báo cáo kết thúc hợp lệ từ Leader.',
    unattributed: 'Có kết quả đã lưu nhưng không xác định được người gửi.',
  };
  const quote = (citation, plain) => `<div class="team-report-evidence">${text(citation.text, plain)}${citation.permission ? '' : renderSource(citation)}</div>`;
  const statsMarkup = includeStatistics ? renderTeamReportStatistics(report, { esc, badge, expanded }) : '';
  const result = report.resultContent;
  const main = result ? text(report.outcome === 'failure' ? shortSystemDiagnostic(result.text) : layoutHarborResultLinks(result.text), report.outcome === 'failure') : '';
  const debate = report.debate;
  const oneLine = value => {
    const clean = String(value || '').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/[#*_`]/g, '').replace(/\s+/g, ' ').trim();
    if (clean.length <= 140) return clean;
    const stop = clean.lastIndexOf(' ', 137);
    return clean.slice(0, stop > 85 ? stop : 137) + '…';
  };
  const entry = (key, label, actorInfo, preview, body) => ui`<details class="team-report-debate-entry" data-exchanges="${esc(key)}" ${expanded.has(key) ? 'open' : ''}><summary><span class="team-report-speaker">${ui(label)}: ${esc(actorInfo.name || ui('Không rõ tên'))}</span><span class="team-report-debate-line" title="${esc(oneLine(preview))}">${esc(oneLine(preview))}</span></summary><div class="team-report-entry-body"><div class="team-report-identity">${identity(actorInfo)}</div>${body}</div></details>`;
  const factSection = (title, items) => items?.length ? `<section class="team-report-facts"><h4>${ui(title)}</h4>${items.map(value => text(value)).join('')}</section>` : '';
  const debateMarkup = debate ? ui`<section class="team-report-debate"><h3>${ui(reviewRequired?'Trao đổi khi cần nghiệm thu':'Trao đổi cuối khi có lỗi')}</h3>
  ${debate.leader ? entry(debate.key + ':leader', 'Theo Leader', report.leader, debate.leader.text, (debate.leader.kind === 'leader_report' ? ui('<p class="team-report-note">Báo cáo giữa lượt, chưa phải kết quả cuối.</p>') : '') + quote(debate.leader, false)) : ''}
  ${debate.workers.map(worker => entry(debate.key + ':worker:' + worker.id, worker.evidence.some(item => !item.diagnostic) ? 'Theo Worker' : 'Worker', worker, worker.evidence.at(-1)?.text || ui('Chưa có báo cáo kết quả từ Worker này.'), worker.evidence.map(item => `${item.diagnostic ? ui('<p class="team-report-note">Chẩn đoán, không phải báo cáo của Worker.</p>') : item.consultation ? ui('<p class="team-report-note">Trao đổi với Leader, chưa phải báo cáo kết quả.</p>') : item.permission ? ui('<p class="team-report-note">Lý do xin quyền, chưa phải báo cáo kết quả.</p>') : ''}${quote(item, item.diagnostic)}`).join('') + (worker.hasReport ? '' : ui('<p class="team-report-note">Chưa có báo cáo kết quả từ Worker này.</p>')))).join('')}
  </section>` : '';
  const findings = factSection('Thông tin đã ghi nhận', report.facts?.findings);
  const blockers = factSection('Nguyên nhân và vấn đề còn lại', report.facts?.blockers);
  const options = factSection('Phương án tiếp theo', report.facts?.options);
  const supporting = findings + blockers + options;
  const hasIssues = Boolean(debateMarkup || blockers);
  const renderMain = evidence => `<section class="team-report-main"><header class="team-report-heading"><h3>${ui('Tổng kết của Harbor')}</h3>${statsMarkup}</header>
  ${main}
  ${evidence}
  <p class="team-report-conclusion${report.outcome === 'leader-direct' ? ' team-report-conclusion-direct' : ''}"><strong>${ui(reviewRequired?'Cần người dùng xem và nghiệm thu kết quả.':report.outcome === 'leader-direct' && report.workerAcceptanceRequired === false ? 'Leader trực tiếp trả kết quả.' : outcomes[report.outcome])}</strong>${report.workers.length ? ' ' + ui`Có báo cáo từ ${report.workers.length - missing}/${report.workers.length} Worker được giao việc trong lượt này.` : ''}</p>
  ${result ? renderSource(result) : ''}
  </section>`;
  // Team request results keep the conclusion and its citations in the result
  // panel; the error panel contains only actual supporting diagnostic evidence.
  if (split) return {
    summary: `<div class="team-report">${renderMain(hasIssues ? '' : supporting)}</div>`,
    issues: hasIssues ? `<div class="team-report team-report-issue-body">${debateMarkup}${supporting}</div>` : '',
  };
  return `<div class="team-report">${debateMarkup}${renderMain(supporting)}</div>`;
}

// Standalone reports keep their previous rendering order. The Team request
// card explicitly takes the two independently rendered panels.
export function renderTeamReport(report, options) {
  return renderTeamReportContent(report, options, false);
}
export function renderTeamReportParts(report, options) {
  return renderTeamReportContent(report, options, true);
}
