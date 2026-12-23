import { ui, locale } from '../../app/i18n.js';
import { sanitizeTeamEstimate } from '../../../shared/team-estimate.js';

const terminal = new Set(['completed', 'incomplete', 'cancelled', 'failed', 'interrupted']);
const pausedStates = new Set(['paused', 'pausing', 'hibernated', 'stopped']);
const taskLabels = {
  accepted: 'Đã nghiệm thu', reported: 'Chờ nghiệm thu', running: 'Đang làm việc',
  rejected: 'Cần sửa lại', failed: 'Có lỗi', interrupted: 'Đã ngắt', blocked: 'Đang bị chặn',
  paused: 'Tạm dừng', pausing: 'Đang tạm dừng…', cancelled: 'Đã hủy yêu cầu',
  pending: 'Chưa bắt đầu', done: 'Đã hoàn tất', completed: 'Đã hoàn tất', incomplete: 'Chưa hoàn tất',
};
const membership = request => JSON.stringify((request?.tasks || []).map(task => task.memberId).sort());
const elapsed = request => {
  const start = Date.parse(request?.startedAt), finish = Date.parse(request?.finishedAt);
  return Number.isFinite(start) && Number.isFinite(finish) && finish > start ? finish - start : null;
};
const directResult = request => request?.resultVerification === 'leader-unverified' || request?.stopReason === 'leader_result_unverified';

// Harbor uses real elapsed wall-clock time, first choosing comparable accepted
// history; otherwise use a valid estimate for the current Leader plan only.
const elapsedSinceStart = (request, now) => {
  const start = Date.parse(request?.startedAt);
  return Number.isFinite(start) && Number.isFinite(now) && now >= start ? now-start : null;
};
const isApproving = run => run.activity?.phase==='approving' || run.leaderSubagents?.agents?.some(row=>row.kind==='approval' && ['queued','planning','running'].includes(row.status));
const awaiting = (run,request) => run.pending || isApproving(run) ||
  request?.tasks?.some(task=>task.status==='blocked');
const serverTime = run => Number.isFinite(run?.serverNow) ? run.serverNow : Date.now();

export function estimateTeamRemaining(harness, request, now = Date.now()) {
  if (!request || request.status !== 'running' || !request.tasks?.length || request.tasks.some(task=>['failed','rejected','blocked','interrupted'].includes(task.status))) return null;
  const spent=elapsedSinceStart(request,now);
  if(spent===null)return null;
  const start=Date.parse(request.startedAt);
  let source, low, high, count=0;
  if (!request.estimateScopeChanged && request.tasks.every(task=>task.attempts?.length===1)) {
    const samples = (harness?.requests || []).filter(item => item.id !== request.id &&
      item.status === 'completed' && !directResult(item) && !item.estimateScopeChanged &&
      item.tasks?.length === request.tasks.length && membership(item) === membership(request) &&
      item.tasks.every(task => task.status === 'accepted' && task.attempts?.length === 1) &&
      Date.parse(item.finishedAt) <= start).map(elapsed).filter(ms => ms !== null);
    if(samples.length>=3){source='history';count=samples.length;low=Math.min(...samples);high=Math.max(...samples);}
  }
  if(!source){
    const stored=request.estimate, estimate=sanitizeTeamEstimate(stored);
    if(!estimate || stored.source!=='leader' || typeof stored.planSignature!=='string' || !stored.planSignature ||
       !Number.isFinite(Date.parse(stored.estimatedAt)) || Date.parse(stored.estimatedAt)<start || Date.parse(stored.estimatedAt)>now)return null;
    source='leader';low=estimate.lowSeconds*1000;high=estimate.highSeconds*1000;
  }
  if(spent>=high)return {source,samples:count,elapsedMs:spent,overdue:true};
  return {source,samples:count,elapsedMs:spent,lowMs:Math.max(0,low-spent),highMs:high-spent,overdue:false};
}

function taskState(task, status) {
  if (task.status !== 'running') return Object.hasOwn(taskLabels, task.status) ? task.status : 'pending';
  if (status === 'paused' || status === 'pausing') return status;
  if (status === 'cancelled') return 'cancelled';
  if (terminal.has(status)) return 'interrupted';
  return 'running';
}

export function teamRequestOverview({ run, request, questionReceived, final, current, working, cancelled = false, now = serverTime(run) }) {
  const direct = final?.kind === 'leader_result' || directResult(request);
  const hasResult = final && ['result', 'leader_result'].includes(final.kind);
  const requestFinished = request?.status === 'completed' && typeof request.result === 'string' && request.result.trim();
  let status = cancelled || request?.status === 'cancelled' ? 'cancelled'
    : final?.kind === 'error' ? (final.report?.outcome === 'incomplete' ? 'incomplete' : 'failed')
    : hasResult || requestFinished ? 'completed'
    : terminal.has(request?.status) && request.status !== 'completed' ? request.status
    : current && pausedStates.has(run.status) ? (run.status === 'stopped' ? 'interrupted' : run.status === 'pausing' ? 'pausing' : 'paused')
    : current && run.status === 'running' ? 'running'
    : current && (run.status === 'failed' || run.lastStatus === 'failed') ? 'failed'
    : 'pending';
  const tasks = Array.isArray(request?.tasks) ? request.tasks : [];
  const steps = [];
  if (questionReceived) steps.push({ label: 'Đã tiếp nhận yêu cầu', state: 'done' });
  if (tasks.length) {
    steps.push({ label: 'Đã phân công nhiệm vụ', state: 'done' });
    for (const task of tasks) steps.push({ label: String(task.task || task.id || ''), literal: true, state: taskState(task, status),
      attempts: task.attempts?.length || 0 });
    const allAccepted = tasks.every(task => task.status === 'accepted');
    const phase = status === 'completed' ? 'done' : status === 'running' && allAccepted ? 'running' : terminal.has(status) ? status === 'cancelled' ? 'cancelled' : 'incomplete' : 'pending';
    steps.push({ label: direct && status === 'completed' ? 'Kết quả trực tiếp (chưa nghiệm thu qua Worker)' : 'Tổng hợp kết quả', state: phase });
  } else {
    steps.push({ label: status === 'completed' && direct ? 'Kết quả trực tiếp (chưa nghiệm thu qua Worker)' : status === 'completed' ? 'Kết quả đã được ghi nhận' : 'Xử lý yêu cầu',
      state: status === 'completed' ? 'done' : status });
  }
  // Counts reflect observed milestones and accepted work, never agent events
  // or speculative future steps.
  const completed = steps.filter(step => ['done', 'accepted'].includes(step.state)).length;
  const timingVisible = status==='running' && current && run.status==='running' && !awaiting(run,request);
  const eta = timingVisible ? estimateTeamRemaining(run.harness,request,now) : null;
  return { status, direct, steps, completed, total: steps.length, eta, timingVisible, elapsedMs:timingVisible?elapsedSinceStart(request,now):null,
    planKnown: tasks.length > 0, hasLedger: Boolean(request), accepted: tasks.filter(task => task.status === 'accepted').length, totalTasks: tasks.length,
    approving: current && status === 'running' && Boolean(isApproving(run)) };
}

// The timeline intentionally keeps snapshots, steering, denial, and answers in
// order. Aggregate only exchange fragments belonging to an observed user turn;
// all task/message identifiers are request-scoped. Legacy rows without an ID
// may use the current checkpoint only if the saved prompt matches exactly.
export function teamProgressCards(run, timeline) {
  const groups = new Map();
  for (const item of timeline) {
    if (item.type !== 'turn') continue;
    if (!groups.has(item.index)) groups.set(item.index, { fragments: [], exchanges: [], answers: [] });
    const group = groups.get(item.index);
    group.fragments.push(item);
    group.exchanges.push(...item.exchanges);
    group.answers.push(...item.answers);
  }
  const values = [...groups.entries()];
  const cards = new Map();
  const requests = run.harness?.requests || [];
  const currentId = run.harness?.currentRequestId || run.requestId;
  for (const [index, group] of values) {
    const marker = run.messages?.[index], explicitId = marker?.kind === 'task' ? marker.requestId : null;
    const current = values.at(-1)?.[0] === index && (!explicitId || !currentId || explicitId === currentId);
    const final = group.answers.findLast(message => message.report || ['result','leader_result'].includes(message.kind) || message.kind === 'error' && !message.target);
    const working = group.fragments.some(fragment => fragment.working);
    const reused = explicitId && values.some(([later]) => later > index && run.messages?.[later]?.requestId === explicitId);
    let request = !reused && explicitId ? requests.find(item => item.id === explicitId) : null;
    if (!request && current && !explicitId) {
      const possible = requests.find(item => item.id === currentId);
      const question = group.fragments.find(item => item.question !== null)?.question;
      if (possible && typeof question === 'string' && [possible.prompt, possible.userText].includes(question)) request = possible;
    }
    const cancel = (run.messages || []).slice(Math.max(0, index + 1), values.find(([later]) => later > index)?.[0] ?? undefined)
      .some(message => message.kind === 'cancelled' && (!explicitId || message.requestId === explicitId));
    if (index < 0 && !working && !group.exchanges.length && !final) continue;
    const anchor = group.fragments.at(-1);
    cards.set(anchor.key, { key: 'request-progress:' + index, group, request, current, working, requestId: current ? explicitId || request?.id || currentId : null,
      overview: teamRequestOverview({ run, request, questionReceived: marker?.kind === 'task', final, current, working, cancelled: cancel }) });
  }
  return cards;
}

function formatRange({ lowMs, highMs }) {
  const useMinutes = lowMs >= 60000 || lowMs === 0 && highMs >= 60000, unit = useMinutes ? 'minute' : 'second', scale = useMinutes ? 60000 : 1000;
  const format = value => new Intl.NumberFormat(locale(), { style: 'unit', unit, unitDisplay: 'short', maximumFractionDigits: 0 }).format(value);
  const low = Math.floor(lowMs / scale), high = Math.ceil(highMs / scale);
  return low === 0 ? '≤ ' + format(high) : low === high ? '≈ ' + format(high) : format(low) + ' – ' + format(high);
}
function formatSpent(ms) {
  const useMinutes=ms>=60000, scale=useMinutes?60000:1000;
  return new Intl.NumberFormat(locale(),{style:'unit',unit:useMinutes?'minute':'second',unitDisplay:'short',maximumFractionDigits:0}).format(Math.floor(ms/scale));
}
const timingSource = eta => eta?.source==='leader' ? 'Leader ước tính' : eta?.source==='history' ? 'Lịch sử' : '';
const timingNote = eta => eta?.source==='leader'
  ? 'Leader ước tính cho kế hoạch hiện tại; Harbor cập nhật theo thời gian thực tế, có thể thay đổi khi giao thêm việc.'
  : eta?.source==='history' ? 'Ước tính theo lịch sử cho phạm vi đã biết; có thể thay đổi nếu giao thêm việc.' : 'Chưa có ước tính đáng tin cậy.';
function timingDisplay(o) {
  const source=timingSource(o.eta);
  return {
    label:ui('Thời gian còn lại (ước tính)')+(source?' · '+ui(source):''),
    value:o.eta?(o.eta.overdue?ui('Quá dự kiến'):formatRange(o.eta)):ui(o.planKnown?'Chưa đủ dữ liệu':'Đang ước tính…'),
    elapsed:o.elapsedMs===null||o.elapsedMs===undefined?'':'· '+ui('Đã xử lý')+' '+formatSpent(o.elapsedMs),
    note:ui(timingNote(o.eta)),
  };
}
function statusTone(overview) {
  if (overview.status === 'running') return 'processing';
  if (overview.status === 'completed') return 'complete';
  if (overview.status === 'failed' || overview.status === 'incomplete' && overview.steps.some(step => teamProgressStepKind(step.state, overview.status) === 'error')) return 'error';
  if (overview.status === 'incomplete') return 'warning';
  return 'neutral';
}
const statusLabel = overview => overview.approving ? 'Đang duyệt quyền thao tác…' : overview.status === 'running' ? 'Đang xử lý yêu cầu'
  : statusTone(overview) === 'error' ? 'Có lỗi'
  : overview.status === 'completed' && overview.direct ? 'Đã có kết quả trực tiếp' : taskLabels[overview.status] || 'Chưa bắt đầu';

export function teamProgressStepKind(state, requestStatus) {
  if (['done', 'accepted'].includes(state)) return 'complete';
  // Cancellation/pause may mark a running task interrupted without an
  // operation failure. Never turn those lifecycle events into a red error.
  if (['cancelled','paused','pausing'].includes(requestStatus)) return state === 'blocked' ? 'warning' : 'neutral';
  if (['failed','rejected','interrupted'].includes(state)) return 'error';
  if (state === 'blocked' || ['failed','incomplete','interrupted'].includes(requestStatus) && ['pending','incomplete','reported'].includes(state)) return 'warning';
  return state === 'running' ? 'running' : 'neutral';
}

export function renderRequestProgress(card, { esc, detailMarkup = '', resultMarkup = '', issueMarkup = '', statisticsMarkup = '', open = false, selectedTab, selectedResultTab } = {}) {
  const { overview: o, key } = card;
  const id = 'team-' + key.replace(/[^a-z0-9-]/g, '-');
  const tabs = [{id:'overview', label:'Tổng quan'}, {id:'detail', label:'Chi tiết'}];
  const chosen = tabs.find(tab => tab.id === (selectedTab ?? (open ? 'detail' : 'overview')))?.id || 'overview';
  const resultChoice = issueMarkup && selectedResultTab === 'issues' ? 'issues' : 'result';
  const stateIcon = kind => kind === 'complete'
    ? '<svg viewBox="0 0 20 20" width="15" height="15" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8"><path d="m4 10 4 4 8-8" stroke-linecap="round" stroke-linejoin="round"/></svg>'
    : kind === 'error' ? '<svg viewBox="0 0 20 20" width="15" height="15" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8"><path d="m5 5 10 10M15 5 5 15" stroke-linecap="round"/></svg>'
    : kind === 'warning' ? '<svg viewBox="0 0 20 20" width="15" height="15" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M10 4v8m0 4h.01" stroke-linecap="round"/></svg>'
    : '<span class="team-progress-step-dot" aria-hidden="true"></span>';
  const estimate = timingDisplay(o);
  return ui`<section class="team-request-progress" data-request-progress="${esc(key)}" data-detail-open="${chosen === 'detail'}" data-selected-tab="${chosen}" data-progress-state="${esc(o.status)}"${card.current && card.request?.id ? ` data-estimate-request="${esc(card.request.id)}"` : ''}>
    <header class="team-request-progress-heading">
      <span class="team-request-brand"><img class="harbor-app-logo" src="/icons/agent-harbor-192.png" alt="" width="29" height="29"><strong>Agent Harbor</strong></span>
      <span class="team-request-progress-status" role="status" data-status-tone="${statusTone(o)}">${o.status === 'running' ? '<span class="team-request-spinner" aria-hidden="true"></span>' : ''}${esc(ui(statusLabel(o)))}</span>
      ${resultMarkup ? statisticsMarkup || ui('<span class="team-request-statistics-unavailable">Thống kê: <strong>Chưa ghi nhận</strong></span>') : ui`<span class="team-request-progress-right"><span class="team-request-estimate" title="${esc(estimate.note)}" ${o.timingVisible?'':'hidden'}><span data-eta-label>${esc(estimate.label)}</span><strong data-eta-value>${esc(estimate.value)}</strong><span data-eta-elapsed ${estimate.elapsed?'':'hidden'}>${esc(estimate.elapsed)}</span></span>
      ${card.current && card.requestId && o.status === 'running' ? `<span class="team-request-cancel-slot composer-queue-current-actions" data-team-cancel-slot="${esc(card.requestId)}" hidden></span>` : ''}</span>`}
    </header>
    <div class="team-request-tabs" role="tablist" aria-label="Tiến độ yêu cầu">
      ${tabs.map(tab => `<button type="button" id="${id}-${tab.id}-tab" role="tab" data-progress-tab="${tab.id}" aria-selected="${chosen === tab.id}" aria-controls="${id}-${tab.id}" tabindex="${chosen === tab.id ? 0 : -1}">${ui(tab.label)}</button>`).join('')}
    </div>
    <div id="${id}-overview" role="tabpanel" aria-labelledby="${id}-overview-tab" class="team-request-overview" ${chosen !== 'overview' ? 'hidden' : ''}>
      <div class="team-request-count"><strong>${o.completed}/${o.total} mốc đã hoàn tất</strong>${o.planKnown ? ui`<span>${o.accepted}/${o.totalTasks} nhiệm vụ đã nghiệm thu</span>` : ''}</div>
      <ol class="team-request-checklist">${o.steps.map(step => ui`<li data-step-state="${esc(step.state)}" data-step-kind="${teamProgressStepKind(step.state, o.status)}"><span class="team-request-step-icon">${stateIcon(teamProgressStepKind(step.state, o.status))}</span><span class="team-request-step-label" title="${esc(step.literal ? step.label : ui(step.label))}">${esc(step.literal ? step.label : ui(step.label))}</span><span class="team-request-step-status">${esc(ui(taskLabels[step.state] || 'Chưa bắt đầu'))}${step.attempts > 1 ? ui` · ${step.attempts} lần thực hiện` : ''}</span></li>`).join('')}</ol>
      ${!o.planKnown && o.status === 'running' ? ui('<p class="team-request-note">Chưa có danh sách nhiệm vụ trong checkpoint.</p>') : ''}
      <p data-eta-note class="team-request-note" ${o.eta ? '' : 'hidden'}>${esc(estimate.note)}</p>
    </div>
    <div id="${id}-detail" role="tabpanel" aria-labelledby="${id}-detail-tab" class="team-request-detail" ${chosen !== 'detail' ? 'hidden' : ''}>${detailMarkup || ui('<p class="team-request-note">Chưa có hoạt động chi tiết được ghi nhận.</p>')}</div>
  </section>
  ${resultMarkup ? ui`<section id="${id}-result" aria-labelledby="${id}-result-heading" class="team-request-result" data-request-result="${esc(key)}" data-selected-result-tab="${resultChoice}"><div class="team-request-result-tabs" role="tablist" aria-label="Kết quả">
    <button type="button" id="${id}-result-heading" role="tab" data-result-tab="result" aria-selected="${resultChoice === 'result'}" aria-controls="${id}-result-main" tabindex="${resultChoice === 'result' ? 0 : -1}">Kết quả</button>
    <button type="button" id="${id}-issues-tab" role="tab" data-result-tab="issues" aria-selected="${resultChoice === 'issues'}" ${issueMarkup ? `aria-controls="${id}-result-issues"` : 'disabled aria-disabled="true"'} tabindex="${resultChoice === 'issues' ? 0 : -1}">Chi tiết lỗi</button>
  </div><div id="${id}-result-main" role="tabpanel" aria-labelledby="${id}-result-heading" ${resultChoice !== 'result' ? 'hidden' : ''}>${resultMarkup}</div>${issueMarkup ? `<div id="${id}-result-issues" role="tabpanel" aria-labelledby="${id}-issues-tab" ${resultChoice !== 'issues' ? 'hidden' : ''}>${issueMarkup}</div>` : ''}</section>` : ''}`;
}

function bindCardTabs(card, selector, onSelect) {
  const tabs = [...card.querySelectorAll(selector)].filter(tab => !tab.disabled && tab.getAttribute('aria-disabled') !== 'true');
  const select = button => {
    onSelect(button);
    for (const tab of tabs) {
      const active = tab === button;
      tab.setAttribute('aria-selected', String(active));
      tab.tabIndex = active ? 0 : -1;
      card.querySelector('#' + tab.getAttribute('aria-controls')).hidden = !active;
    }
  };
  tabs.forEach((tab, index) => {
    tab.onclick = () => select(tab);
    tab.onkeydown = event => {
      const target = { ArrowRight: tabs[(index+1)%tabs.length], ArrowLeft: tabs[(index+tabs.length-1)%tabs.length], Home: tabs[0], End: tabs.at(-1) }[event.key];
      if (!target) return;
      event.preventDefault(); select(target); target.focus();
    };
  });
}

export function bindRequestProgress(root) {
  for (const card of root.querySelectorAll('[data-request-progress]')) {
    bindCardTabs(card, '[data-progress-tab]', button => {
      card.dataset.detailOpen = String(button.dataset.progressTab === 'detail');
      card.dataset.selectedTab = button.dataset.progressTab;
    });
  }
  for (const card of root.querySelectorAll('[data-request-result]')) {
    bindCardTabs(card, '[data-result-tab]', button => { card.dataset.selectedResultTab = button.dataset.resultTab; });
  }
}

// Update only timing on the existing poll, even if the ledger is unchanged.
export function updateRequestProgressEstimate(root, run) {
  if (run.status !== 'running') return;
  const card=root.querySelector('[data-estimate-request][data-progress-state="running"]');
  if (!card || !card.dataset.estimateRequest) return;
  const id=run.harness?.currentRequestId||run.requestId;
  if(card.dataset.estimateRequest!==id)return;
  const request=run.harness?.requests?.find(item=>item.id===id), now=serverTime(run);
  const visible=!awaiting(run,request);
  const eta=visible?estimateTeamRemaining(run.harness,request,now):null;
  const field=card.querySelector('.team-request-estimate');
  if(!field)return;
  const display=timingDisplay({eta,planKnown:!!request?.tasks?.length,elapsedMs:visible?elapsedSinceStart(request,now):null});
  field.hidden=!visible;
  for(const [selector,value] of [['[data-eta-label]',display.label],['[data-eta-value]',display.value],['[data-eta-elapsed]',display.elapsed]]){
    const element=field.querySelector(selector);if(element&&element.textContent!==value)element.textContent=value;
    if(element&&selector==='[data-eta-elapsed]')element.hidden=!value;
  }
  field.title=display.note;
  const note=card.querySelector('[data-eta-note]');
  if(note){note.hidden=!eta;note.textContent=display.note;}
}

// Header controls belong to the one active, running request. The queue's
// active item ID is distinct from a continued request's logical ID.
export function teamRequestCancelSlot(root, run, scope, state) {
  if (!run || run.sessionId !== scope || run.status !== 'running' || !state?.processing || !state.active || state.paused || state.pausing) return null;
  const logicalId = state.active.continuationOf || state.active.id;
  const requestId = run.harness?.currentRequestId || run.requestId;
  if (!logicalId || logicalId !== requestId) return null;
  return Array.from(root.querySelectorAll('[data-team-cancel-slot]')).find(slot => slot.dataset.teamCancelSlot === logicalId) || null;
}
