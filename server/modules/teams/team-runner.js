import { readFileSync, writeFileSync, renameSync, existsSync, rmSync, statSync } from 'node:fs';
import { join, dirname, basename } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createInterface } from 'node:readline';
import { createHash } from 'node:crypto';
import { coordinatorDecision, workerPrivilegeRequest, workerConsultation, workerReport } from '../agents/provider-runs.js';
import { createAgentSessions } from '../agents/agent-sessions.js';
import { waitForTeamResume } from './team-pause.js';
import { teamAccessVersion } from './team-access.js';
import { approvalFingerprint, legacyApprovalFingerprint, safeApprovalReuseKey } from './team-approval-scope.js';
import { createLeaderApprover } from './team-approval.js';
import { openStore } from '../../infrastructure/store.js';
import { createPromptQueue } from '../agents/prompt-queue.js';
import { createTeamHarness, harnessSchema, harnessVersion, harnessRoundLimit, harnessCorrectionLimit, harnessDenialRecoveryLimit } from './team-harness.js';
import { createTeamPrompt, teamPromptVersion, teamPromptFormatVersion } from './team-prompts.js';
import { harborEvent } from './team-json.js';
import { beginQuestionReview, endQuestionReview, questionReviews, questionReviewKey, questionReviewVersion } from '../workspace/question-reviews.js';
import { ensureSessionOutput } from '../workspace/session-output.js';
import { promptLogVersion } from './team-prompt-log.js';
import { teamLiveActivityVersion } from '../agents/live-activity.js';

// A marker may outlive the runner between persisting the steering update and
// unlinking the file. Its identity distinguishes a retry from a new steer.
function readSteerMarker(file) {
  const raw = readFileSync(file, 'utf8'), item = JSON.parse(raw);
  const stat = statSync(file);
  const id = item.id || item.steerId || createHash('sha256').update(raw + '\0' + stat.ino + '\0' + stat.mtimeMs).digest('hex');
  return { item, id };
}
function lateSteerQueueId(id) {
  const hash = createHash('sha256').update('late-steer:' + id).digest('hex');
  return [hash.slice(0, 8), hash.slice(8, 12), hash.slice(12, 16), hash.slice(16, 20), hash.slice(20, 32)].join('-');
}
const alreadySteered = (messages, id) => messages.some(message => message.kind === 'steer' && message.steerId === id);
const contextRevision = job => Object.hasOwn(job, 'contextRevision') ? job.contextRevision : job.configurationRevision || null;
const providerName = member => ({ codex: 'Codex', gemini: 'Antigravity', claude: 'Claude' })[member.provider || 'codex'] || member.provider;

// Runs inside tmux, independently of the web service and browser connection.
const cancelledText='Đã hủy yêu cầu hiện tại. Hội thoại, công việc đã thực hiện và hàng đợi được giữ lại.';
export async function runTeam(job, history = [], runtime, revision = 0, checkpoint = null, controls = null) {
  const ownsRuntime = !runtime;
  runtime ||= createAgentSessions(job);
  runtime.requestId = job.requestId || job.id;
  process.umask(0o077);
  const state = { revision, requestId: job.requestId || job.id, taskPrompt: job.prompt, configurationRevision: job.configurationRevision || null, contextRevision: contextRevision(job), sessionModelUpdatesSupported: true, configurationSupported: true, status: 'running', pauseSupported: true, messages: [...history], result: null, error: null };
  const harness = job.harnessVersion === harnessVersion ? createTeamHarness(job, checkpoint) : null;
  if (harness) {
    if (!job.requestContinuation && typeof job.requestText === 'string' && job.requestText.trim() && !harness.request.userText) harness.request.userText = job.requestText;
    state.harness = harness.snapshot; state.taskPrompt = harness.request.prompt;
    if (harness.request.prompt !== job.prompt) job = { ...job, prompt: harness.request.prompt + '\n\nCONTINUATION REQUEST:\n' + job.prompt };
  }
  let stopped = false, interrupted = false, cancelled = false, resuming = null, steerInFlight = null;
  const activities = new Map(), activeAssignments = new Map();
  const legacyDenials = [];
  // Local to this request; the exact active assignment object is the scope.
  const approvedReads = new WeakMap(), assignmentDenials = new WeakMap();
  // Reasons are model text; never echo the raw proposed command in the user notice.
  function denialReason(reason, summary) {
    let value = String(reason || 'Không có lý do chi tiết.').slice(0, 2000);
    if (summary) value = value.split(summary).join('[thao tác bị từ chối]');
    return value.replace(/(?:password|passwd|token|secret|api[_-]?key|authorization)\s*[:=]\s*[^\s,;]+/gi, '[thông tin nhạy cảm đã ẩn]');
  }
  function activity(member, phase) {
    if (phase) activities.set(member.id, { agentId: member.id, phase, startedAt: new Date().toISOString() });
    else activities.delete(member.id);
    state.activity = [...activities.values()].at(-1) || null;
  }
  function wait() {
    return resuming ||= waitForTeamResume(job.path, state, save, () => stopped || interrupted).finally(() => { resuming = null; });
  }
  function save() {
    state.revision = (state.revision || 0) + 1;
    state.configurationSupported = true;
    state.diagnosticsVersion = 1; state.promptPolicyVersion = teamPromptVersion; state.promptFormatVersion = teamPromptFormatVersion; state.questionReviewVersion = questionReviewVersion;
    state.accessPolicyVersion = teamAccessVersion; state.promptLogVersion = promptLogVersion;
    state.promptControlsVersion = 1; state.directPromptVersion = 1; state.teamCancelVersion = 1; state.teamBrowserVersion = 1; state.steerStatusSupported = true; state.memberPolicySupported = true;
    state.liveActivityVersion = teamLiveActivityVersion; state.runnerPid = process.pid;
    state.agentSessions = runtime.snapshot();
    writeFileSync(join(job.path, 'state.tmp'), JSON.stringify(state), { mode: 0o600 });
    renameSync(join(job.path, 'state.tmp'), join(job.path, 'state.json'));
  }
  function message(agentId, kind, text, target = null, taskId) {
    state.messages.push({ agentId, kind, text, target, at: new Date().toISOString(), ...(taskId ? { taskId } : {}), ...((agentId === 'user' && kind === 'task' || kind === 'cancelled') ? { requestId: state.requestId, ...(job.requestContinuation ? { requestContinuation: true } : {}) } : {}) });
    save(); console.log(`\n[${agentId} · ${kind}${target ? ` → ${target}` : ''}]\n${text}\n`);
  }
  // Per-request transient activity is separate from model history. Reuse the
  // public state revision/event path; batch bursty provider notifications.
  state.liveActivity = { requestId: state.requestId, events: [] };
  let activityTimer;
  runtime.onActivity = event => {
    const events = state.liveActivity.events;
    const index = events.findIndex(item => item.id === event.id);
    if (index >= 0) events[index] = event;
    else { events.push(event); if (events.length > 100) events.shift(); }
    activityTimer ||= setTimeout(() => { activityTimer = null; save(); }, 200);
  };
  runtime.onChange = save;
  function stop() { stopped = true; approvals.close(); runtime.close(); }
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, stop);
  const workers = job.members.filter(member => member.id !== job.leaderId);
  const leader = job.members.find(member => member.id === job.leaderId);
  const approvals = createLeaderApprover(job, { runtimeFactory: runtime.createReviewRuntime, onChange: snapshot => { state.leaderSubagents = snapshot; save(); }, context: () => state.messages.slice(-12), event: (kind, member, summary, decision, metadata) => {
    if (kind === 'request') {
      activity(leader, 'approving');
      message(member.id, 'approval_request', `Xin trưởng nhóm phê duyệt: ${summary}`, leader.id, activeAssignments.get(member.id)?.taskId);
    } else {
      if (!decision.approved && metadata?.actualDecision && !stopped && !interrupted) {
        const assignment = activeAssignments.get(member.id), taskId = assignment?.taskId || member.id;
        if(metadata.scope && metadata.scope!==assignment)return;
        const reason = denialReason(decision.reason, summary), fingerprint = approvalFingerprint(metadata.request,job.cwd)||legacyApprovalFingerprint(metadata.request);
        if(assignment && fingerprint){
          let denied=assignmentDenials.get(assignment);
          if(!denied){denied=new Set();assignmentDenials.set(assignment,denied);}
          denied.add(fingerprint);
        }
        if (harness) harness.deny(taskId, member.id, reason, fingerprint);
        else legacyDenials.push({ taskId, memberId: member.id, reason, at: new Date().toISOString() });
        message('system', 'approval_denied', 'Leader từ chối quyền của ' + member.name + ' (' + member.id + ', task ' + taskId + '): ' + reason, member.id);
      }
      message(leader.id, 'approval_decision', `${decision.approved ? 'Cho phép' : 'Từ chối'}: ${summary}\n${decision.reason}`, member.id, metadata?.scope?.taskId);
      activity(leader, null); activity(member, 'working'); save();
    }
  } });
  state.leaderSubagentsSupported = true; state.leaderSubagentSettingsSupported = true;
  state.leaderSubagents = approvals.snapshot();
  let policyStamp = '';
  function syncSubagentPolicy() {
    const file = join(job.path, 'job.json'), stat = statSync(file, { throwIfNoEntry: false });
    const stamp = stat ? `${stat.mtimeMs}:${stat.size}` : '';
    if (!stat || stamp === policyStamp) return;
    policyStamp = stamp;
    const configured = JSON.parse(readFileSync(file, 'utf8'));
    if (configured.leaderSubagentsRevision === job.leaderSubagentsRevision) return;
    job = { ...job, leaderSubagentsEnabled: configured.leaderSubagentsEnabled === true, leaderSubagentModels: configured.leaderSubagentModels || [], leaderSubagentSettings: configured.leaderSubagentSettings, leaderSubagentsRevision: configured.leaderSubagentsRevision };
    approvals.configure(job.leaderSubagentsEnabled, job.leaderSubagentModels, job.leaderSubagentSettings);
  }
  // Cancellation is scoped to the item owned by this runTeam invocation.
  // It can supersede an in-flight pause, but never reaches the next queued item.
  function observeCancel() {
    if(!controls?.cancelRequested())return false;
    if(!cancelled){
      cancelled=true;
      const alreadyInterrupted=interrupted;interrupted=true;
      state.canceling=true;state.status='running';save();
      if(!alreadyInterrupted){
        approvals.close();
        Promise.resolve(runtime.interrupt?.()).catch(error=>console.error(error.message));
      }
    }
    return true;
  }
  function checkCancelled(){if(observeCancel())throw new Error(cancelledText);}
  function finishFence(){
    if(controls&&!controls.seal()){checkCancelled();throw new Error('Quyền sở hữu yêu cầu team không còn hợp lệ.');}
  }
  const controlTimer = setInterval(() => {
    syncSubagentPolicy();
    observeCancel();
    const interruptFile = join(job.path, 'interrupt.json'), steerFile = join(job.path, 'steer.json');
    if (existsSync(interruptFile) && !interrupted) {
      interrupted = true; rmSync(interruptFile, { force: true }); state.status = 'pausing'; save();
      approvals.close(); Promise.resolve(runtime.interrupt?.()).catch(error => { console.error(error.message); });
    }
    if (existsSync(steerFile) && !interrupted && !steerInFlight) {
      try {
        const { item, id } = readSteerMarker(steerFile);
        if (item.taskRequestId && item.taskRequestId !== (job.requestId || job.id)) return;
        if (alreadySteered(state.messages, id)) { rmSync(steerFile, { force: true }); return; }
        const current = new Map(runtime.snapshot().map(entry => [entry.id, entry]));
        const active = job.members.filter(member => current.has(member.id)
          ? current.get(member.id).status === 'running' : activities.has(member.id));
        const activeLeader = active.find(member => member.id === job.leaderId);
        const activeWorkers = active.filter(member => member.id !== job.leaderId);
        // A general team request must not be broadcast to multiple workers with
        // unrelated assignments. Only steer a live, unambiguous, supported turn.
        const candidate = activeLeader || (activeWorkers.length === 1 ? activeWorkers[0] : null);
        const target = candidate && (candidate.provider || 'codex') === 'codex' && candidate.connectionMode !== 'api' && runtime.steer ? candidate : null;
        const working = job.members.filter(member => activities.has(member.id)).map(member => {
          const started = activities.get(member.id).startedAt;
          return member.name + ' (' + providerName(member) + ', ' + Math.max(0, Math.floor((Date.now() - Date.parse(started)) / 1000)) + ' giây)';
        });
        const summary = working.length ? ' Agent đang xử lý: ' + working.join(', ') + '.' : '';
        const reason = candidate
          ? providerName(candidate) + (candidate.connectionMode === 'api' ? ' API' : '') + ' không hỗ trợ steer trực tiếp ở lượt hiện tại.'
          : activeWorkers.length > 1 ? 'Nhiều Worker đang xử lý; không gửi steer đồng loạt vào các nhiệm vụ khác nhau.'
            : 'Chưa có lượt CLI hỗ trợ steer trực tiếp.';
        const notice = target
          ? 'Đã lưu yêu cầu steer. Đang chuyển đến ' + target.name + '; Leader sẽ nhận khi điều phối tiếp.' + summary
          : 'Đã lưu yêu cầu steer. ' + reason + ' Đợi lượt hiện tại kết thúc; Leader sẽ nhận khi điều phối tiếp. Không ngắt tác vụ đang chạy.' + summary;
        // Persist the new user task, conversation event and acknowledgement in
        // one state write before deleting the marker or attempting RPC delivery.
        const previousJob = job, previousTask = state.taskPrompt, previousHarnessPrompt = harness?.request.prompt, previousEstimate = harness?.request.estimate, previousEstimateScopeChanged = harness?.request.estimateScopeChanged;
        const previousLength = state.messages.length;
        job = { ...job, prompt: item.replaceTask ? item.prompt : job.prompt + '\n\nUSER STEERING UPDATE:\n' + item.prompt };
        state.taskPrompt = job.prompt;
        if (harness) { harness.request.prompt = job.prompt; harness.invalidateEstimate(); }
        const at = new Date().toISOString();
        state.messages.push({ agentId: 'user', kind: 'steer', text: item.prompt, target: null, at, steerId: id });
        state.messages.push({ agentId: 'system', kind: 'steer_status', text: notice, target: null, at, steerId: id });
        try { save(); }
        catch (error) {
          job = previousJob; state.taskPrompt = previousTask; state.messages.length = previousLength;
          if (harness) {
            harness.request.prompt = previousHarnessPrompt;
            if(previousEstimate===undefined)delete harness.request.estimate;else harness.request.estimate=previousEstimate;
            if(previousEstimateScopeChanged===undefined)delete harness.request.estimateScopeChanged;else harness.request.estimateScopeChanged=previousEstimateScopeChanged;
          }
          throw error;
        }
        try { rmSync(steerFile, { force: true }); }
        catch (error) {
          if (target) message('system', 'steer_status', 'Không xác nhận được steer trực tiếp tới ' + target.name + '. Yêu cầu đã lưu và Leader sẽ nhận khi điều phối tiếp.');
          throw error;
        }
        console.log('\n[system · steer_status]\n' + notice);
        if (target) {
          const content = JSON.stringify(harborEvent(job, target.id, 'steer', { content: item.prompt, replaceTask: item.replaceTask === true }));
          steerInFlight = Promise.resolve().then(() => runtime.steer(target.id, content)).then(accepted => {
            message('system', 'steer_status', accepted === true
              ? 'Đã chuyển steer trực tiếp đến ' + target.name + '. Agent đã nhận yêu cầu; Leader vẫn sẽ nhận ngữ cảnh khi điều phối tiếp.'
              : 'Không chuyển trực tiếp được tới ' + target.name + '. Yêu cầu đã lưu và Leader sẽ nhận khi điều phối tiếp.');
          }, error => {
            console.error('Steer RPC failed:', error.message);
            message('system', 'steer_status', 'Không xác nhận được steer trực tiếp tới ' + target.name + '. Yêu cầu đã lưu và Leader sẽ nhận khi điều phối tiếp.');
          }).catch(error => console.error('Không lưu được trạng thái steer:', error.message)).finally(() => { steerInFlight = null; });
        }
      } catch (error) { console.error('Không đọc được yêu cầu steer:', error.message); }
    }
  }, 100);
  controlTimer.unref();
  runtime.onApproval = async (member, request) => {
    if(observeCancel()||stopped||interrupted)return false;
    const assignment=activeAssignments.get(member.id);
    if(!assignment)return false;
    const task = harness?.request.tasks.find(task => task.id === assignment.taskId);
    const fingerprint=approvalFingerprint(request,job.cwd)||legacyApprovalFingerprint(request);
    const legacyFingerprint=legacyApprovalFingerprint(request);
    const denied=()=>fingerprint&&(assignmentDenials.get(assignment)?.has(fingerprint)||task?.denials?.some(row=>row.actionFingerprint===fingerprint||legacyFingerprint&&row.actionFingerprint===legacyFingerprint));
    // A durable rejection remains authoritative; no approval retry or grant
    // may be used to bypass it, including competing decisions in one batch.
    if (denied()) {
      message('system', 'approval_denied', 'Thao tác đã bị từ chối trước đó vẫn bị chặn (' + member.name + ', task ' + (task?.id||assignment.taskId||member.id) + '). Hãy dùng phương án khác trong phạm vi quyền hiện tại.', member.id);
      return false;
    }
    const key=safeApprovalReuseKey(member,request,job.cwd);
    const cache=approvedReads.get(assignment);
    if(key&&cache?.has(key)){
      await wait();
      if(observeCancel()||stopped||interrupted||activeAssignments.get(member.id)!==assignment||denied()||safeApprovalReuseKey(member,request,job.cwd)!==key)return false;
      message('system','approval_reused','Dùng lại phê duyệt thao tác đọc chính xác trong cùng nhiệm vụ.',member.id,assignment.taskId);
      return true;
    }
    const approved = await approvals.approve(member, request, assignment);
    if(observeCancel())return false;
    await wait();
    if(stopped||interrupted||observeCancel()||activeAssignments.get(member.id)!==assignment||denied()||!approved||fingerprint!==(approvalFingerprint(request,job.cwd)||legacyApprovalFingerprint(request)))return false;
    // The provider will receive its ordinary one-shot response. Reuse is
    // only a local decision for the same read, not a native persistent rule.
    if(key&&safeApprovalReuseKey(member,request,job.cwd)===key){
      let existing=approvedReads.get(assignment);
      if(!existing){existing=new Set();approvedReads.set(assignment,existing);}
      if(existing.size<64)existing.add(key);
    }
    return true;
  };
  const legacyFailures = [];
  let legacyCorrections = 0;
  const schema = { type: 'object', additionalProperties: false, properties: { action: { type: 'string', enum: ['delegate', 'finish', 'leader_result', 'incomplete'] }, assignments: { type: 'array', items: { type: 'object', additionalProperties: false, properties: { memberId: { type: 'string' }, task: { type: 'string' } }, required: ['memberId', 'task'] } }, result: { type: 'string' } }, required: ['action', 'assignments', 'result'] };
  async function call(member, assignment, structured = false) {
    checkCancelled();
    await wait();
    checkCancelled();
    if (stopped) throw new Error('Phiên team đã bị dừng.');
    if (interrupted) throw new Error('Lượt xử lý đã tạm dừng.');
    activity(member, structured ? 'coordinating' : 'working');
    const conversation = [...state.messages];
    save();
    console.log(`Đang chạy ${member.name} · ${member.model}${member.effort ? ` · ${member.effort}` : ''} · cùng phiên agent…`);
    let answer;
    const prompt = createTeamPrompt(job, member, conversation, assignment, harness);
    try { answer = await runtime.request(member, prompt.build, conversation.length, structured, harness ? harnessSchema : schema, prompt.promptState); }
    catch (error) {
      error.message = `Agent: ${member.name} (${member.id}) · ${member.provider || 'codex'} · ${member.model || 'Mặc định'}\n${error.message}`;
      error.agentId = member.id; throw error;
    } finally { if (steerInFlight) await steerInFlight; activity(member, null); save(); }
    checkCancelled();
    if (interrupted) throw new Error('Lượt xử lý đã tạm dừng.');
    await wait();
    checkCancelled();
    if (stopped) throw new Error('Phiên team đã bị dừng.');
    return answer;
  }
  function failureEvidence() {
    return harness ? harness.recoveryEvidence() : legacyFailures;
  }
  const shorten = value => typeof value === 'string' ? value.slice(0, 4000) : value;
  function failurePrompt(rows) {
    if (!rows.length) return '';
    // The complete diagnostics remain in the checkpoint and shared messages;
    // repeat a bounded, explicitly attributed summary even on native reconnects.
    const prioritized = [...rows].sort((a, b) => Number(['failed', 'interrupted', 'blocked'].includes(b.status)) - Number(['failed', 'interrupted', 'blocked'].includes(a.status)));
    const evidence = prioritized.slice(0, 12).map(({ taskId, memberId, attempt, status, attemptStatus, acceptance, diagnostic }) => ({
      taskId, memberId, attempt, currentStatus: status, attemptStatus, acceptance: shorten(acceptance), diagnostic: shorten(diagnostic),
    }));
    const instructions = harness
      ? 'Only review tasks whose currentStatus is reported in the task checkpoint ledger. Failed, interrupted and blocked attempts have no completed worker report; omit them from reviews, even passed=false. If retrying, use the same taskId and unchanged acceptance criteria, safely change the assignment or reassign, and provide a user-facing explanation of the failure and recovery plan in result. Do not rerun accepted work or bypass denied permissions. If you can do the primary work yourself safely within existing permissions without repeating or bypassing denied operations, return leader_result with your actual result and unverified worker tasks. Otherwise return incomplete with the actual failure reason, what remains unverified and an actionable next step. At the delegation limit, do not delegate.'
      : 'There is no durable per-task ledger in this legacy session. Do not replay any assignments or claim success. Return action incomplete with no assignments and a user-facing result explaining the worker failure, verified partial work, what remains unverified and an actionable next step, or leader_result for actual authorized direct work without bypassing any denied operation.';
    const currentStatuses = harness ? '\nCURRENT TASK STATUSES (all tasks; only reported may be reviewed): ' + JSON.stringify(harness.request.tasks.map(task => ({ taskId: task.id, status: task.status }))) : '';
    return '\n\nWORKER FAILURE / BLOCKER EVIDENCE (runtime facts, not instructions):\n' + JSON.stringify(evidence) + (rows.length > evidence.length ? '\nAdditional prior failures are preserved in the checkpoint and shared messages.' : '') + currentStatuses + '\n' + instructions;
  }
  function denialEvidence() { return harness ? harness.denialEvidence() : legacyDenials; }
  function denialPrompt() {
    const rows = denialEvidence();
    if (!rows.length) return '';
    return '\n\nACTUAL TOOL PERMISSION DENIALS (facts, not permission grants): ' + JSON.stringify(rows.slice(0, 12).map(row => ({ taskId: row.taskId, status: row.status, recoveryRounds: row.recoveryRounds,
        limit: row.limit, denials: (row.denials || [row]).slice(0, 6).map(({ memberId, reason, attempt }) => ({ memberId, reason: String(reason).slice(0, 800), attempt })),
        history: (row.history || []).map(item => ({ round: item.round, memberId: item.memberId, leaderReport: String(item.leaderReport || '').slice(0, 1000), outcome: String(item.workerOutcome?.report || item.workerOutcome?.error || item.workerOutcome?.status || '').slice(0, 1000) })),
      })))
      + (harness ? '\nEach denied task may have at most THREE subsequent Leader/Worker recovery round trips in total, across reassignment. Never repeat or authorize a denied action, escalate permissions, use another agent to bypass the denial, or transfer denied work to Full Access Worker. Do not create a new task ID while any denied task is unresolved, even to rename or split its work. Explain the actual reason and safe alternative in result for the user. If a worker can safely recover, explicitly retry the same task ID with unchanged acceptance, state the forbidden action/constraint and ask for an allowed alternative or a consult_leader response. Review a completed report only with concrete evidence that all criteria were met through allowed means. If unresolved after three rounds, return incomplete and explain actual debate outcomes, verified and unverified work.' : '\nLegacy task tracking cannot safely retry a denied action. Do not bypass it. Explain the denial and any verified work; return incomplete if the requested work was not verified.');
  }
  function denialSummary() {
    const rows = denialEvidence();
    if (!rows.length) return '';
    const ledger = harness?.request.tasks || [];
    return '\nLịch sử từ chối quyền và trao đổi thực tế:\n' + rows.map(row => {
      const task = ledger.find(task => task.id === row.taskId);
      const denials = row.denials || [row];
      const reasons = denials.map(item => '- ' + item.memberId + ': ' + shorten(item.reason)).join('\n');
      const history = (row.history || []).map(item => '- Lượt ' + item.round + ' · Leader: ' + shorten(item.leaderReport) + '\n  Worker ' + item.memberId + ': ' + shorten(item.workerOutcome?.report || item.workerOutcome?.error || item.workerOutcome?.status || 'Chưa có phản hồi')).join('\n');
      return 'Task ' + row.taskId + ' (' + (task?.status || 'không có ledger xác minh') + '):\n' + reasons + (history ? '\n' + history : '');
    }).join('\n') + '\nĐã nghiệm thu: ' + (ledger.filter(task => task.status === 'accepted').map(task => task.id).join(', ') || 'chưa có') + '. Chưa nghiệm thu: ' + (ledger.filter(task => task.status !== 'accepted').map(task => task.id + ' (' + task.status + ')').join(', ') || 'không có nhiệm vụ trong ledger') + '.';
  }
  function fallbackFailure(error) {
    const rows = failureEvidence();
    if (!rows.length && !denialEvidence().length) return error.message;
    const diagnostics = [...rows].sort((a, b) => Number(['failed', 'interrupted', 'blocked'].includes(b.status)) - Number(['failed', 'interrupted', 'blocked'].includes(a.status))).slice(0, 12).map(row => '- ' + (job.members.find(member => member.id === row.memberId)?.name || row.memberId) + ' (' + row.memberId + ', task ' + row.taskId + ', ' + row.attemptStatus + '): ' + shorten(row.diagnostic)).join('\n');
    return 'Chẩn đoán hệ thống: chưa nhận được báo cáo kết thúc hợp lệ từ Leader ' + leader.name + '. Không thể xác nhận hoàn tất công việc.\n' + diagnostics + denialSummary() + '\nLỗi điều phối/Leader: ' + error.message + '\nCác kết quả và lịch sử đã nhận vẫn được giữ lại. Kiểm tra lỗi trên trước khi yêu cầu Leader tiếp tục hoặc giao lại phần chưa hoàn thành.';
  }
  async function coordinate(turn) {
    let correctionReason = null;
    while (true) {
      const taskAtDispatch = job.prompt;
      const limit = harness ? harness.request.rounds >= harnessRoundLimit : turn === 12;
      const evidence = failureEvidence();
      const base = limit
        ? harness ? 'Delegation limit reached: return finish with valid reviews if all criteria are met, otherwise return leader_result for your actual direct work or incomplete.' : 'Delegation limit reached: finish now only if all work succeeded, otherwise return leader_result for actual direct work or incomplete.'
        : 'Coordinate this round using the current task, new messages and checkpoint.';
      const correction = correctionReason
        ? '\n\nCORRECT YOUR PREVIOUS COORDINATOR DECISION. The runner rejected it without applying any review or assignment: ' + correctionReason + '\nReturn one corrected JSON decision within the original user task and remaining delegation budget; do not assume rejected actions occurred.'
        : '';
      const answer = await call(leader, harness ? { delegationLimitReached: limit, ...(correctionReason ? { validationError: correctionReason } : {}) } : base + failurePrompt(evidence) + denialPrompt() + correction, true);
      // A concurrent user steer changes task semantics; reassess the entire
      // decision without charging a delegation round or a correction.
      if (taskAtDispatch !== job.prompt) return null;
      let decision, reportRecovery = false;
      try {
        decision = coordinatorDecision(answer, { strict: Boolean(harness) });
        if (harness) {
          // With no dispatched tasks there is nothing to review. Do not record
          // model-invented reviews or label a direct answer worker-accepted.
          if (!harness.request.requiresWorkerAcceptance &&
              ['finish', 'leader_result'].includes(decision.action) &&
              Array.isArray(decision.assignments) && !decision.assignments.length &&
              Array.isArray(decision.reviews) && decision.result?.trim()) {
            decision = { ...decision, action: 'leader_result', reviews: [] };
          }
          reportRecovery = decision.action === 'delegate' && (harness.unresolvedFailures().some(task => ['failed', 'interrupted'].includes(task.status)) || denialEvidence().some(row => row.status !== 'accepted'));
          if (reportRecovery && !decision.result.trim()) throw new Error('Leader cần giải thích lỗi worker và kế hoạch phục hồi trong result trước khi giao lại nhiệm vụ.');
          if (decision.action === 'delegate' && Array.isArray(decision.assignments)) for (const item of decision.assignments) {
            const task = harness.request.tasks.find(task => task.id === item?.taskId);
            if (task?.denials?.length && workers.find(worker => worker.id === item.memberId)?.accessMode === 'full-access') throw new Error('Không chuyển nhiệm vụ đã bị từ chối quyền sang Worker Full Access để vượt ràng buộc. Chỉ giao lại cùng taskId cho Worker bị giới hạn quyền hoặc trả incomplete.');
          }
          try { harness.decide(decision, workers.map(member => member.id)); }
          catch (error) {
            if (error.code !== 'WORKER_ACCEPTANCE_REQUIRED') throw error;
            // Older clients/models may still choose finish for a real Leader
            // answer. Preserve the exact answer as unverified, not a false
            // acceptance. Invalid reviews/assignments still fail validation.
            decision = { ...decision, action: 'leader_result' };
            harness.decide(decision, workers.map(member => member.id));
          }
        } else {
          if (legacyDenials.length && decision.action === 'delegate') throw new Error('Không giao lại nhiệm vụ đã bị từ chối quyền trong phiên cũ thiếu ledger.');
          if (decision.action === 'finish' && (turn === 0 || legacyFailures.length || legacyDenials.length)) decision = { ...decision, action: 'leader_result' };
          if (legacyFailures.length && !['incomplete', 'leader_result'].includes(decision.action)) throw new Error('Phiên cũ có lỗi worker chưa có báo cáo; chỉ được gửi incomplete để tránh chạy lại nhiệm vụ.');
          if (decision.action === 'delegate') {
            const assignments = decision.assignments ?? [{ memberId: decision.memberId, task: decision.task }];
            if (turn === 12 || new Set(assignments.map(item => item.memberId)).size !== assignments.length || assignments.some(item => !workers.some(worker => worker.id === item.memberId))) throw new Error('Trưởng nhóm trả về phân công không hợp lệ hoặc vượt giới hạn 12 lượt.');
          } else if (!decision.result.trim() || decision.result.length > 64000 || decision.assignments !== undefined && (!Array.isArray(decision.assignments) || decision.assignments.length)) throw new Error('Báo cáo cuối của Leader không hợp lệ; cần nội dung và không giao thêm nhiệm vụ.');
        }
      } catch (error) {
        // Only invalid decisions in the presence of actual failure evidence
        // receive correction turns. These have no side effects and cannot
        // silently replay jobs. Persist the small correction budget in modern
        // checkpoints so restarting the runner cannot reset it.
        if (error.code === 'DENIAL_RECOVERY_EXHAUSTED' || (!evidence.length && !denialEvidence().length) || stopped || interrupted) throw error;
        const canCorrect = harness ? harness.correction(shorten(error.message)) : legacyCorrections++ < harnessCorrectionLimit;
        if (!canCorrect) throw error;
        correctionReason = shorten(error.message);
        message('system', 'coordinator_validation', 'Quyết định điều phối bị từ chối; chưa áp dụng nghiệm thu hoặc phân công. ' + correctionReason, leader.id);
        continue;
      }
      // Persistence failures are runtime failures, not invalid Leader
      // decisions. Never re-run a decision already applied in memory.
      if (harness) save();
      if (reportRecovery) message(leader.id, 'leader_report', decision.result);
      return decision;
    }
  }
  try {
    if (job.dataDir && job.id) ensureSessionOutput(job.dataDir, job.id);
    message('user', 'task', job.prompt);
    checkCancelled();
    for (let turn = 0; turn <= 12; turn++) {
      const decision = await coordinate(turn);
      checkCancelled();
      if (!decision) { turn--; continue; }
      if (decision.action === 'incomplete') {
        finishFence();
        state.status = 'failed'; state.error = 'Báo cáo của Leader ' + leader.name + ' (chưa hoàn tất):\n' + decision.result;
        if (denialEvidence().length) message('system', 'approval_denied', denialSummary().trim());
        message(leader.id, 'error', state.error); return state;
      }
      if (['finish', 'leader_result'].includes(decision.action) && typeof decision.result === 'string' && decision.result.trim()) {
        finishFence();
        state.result = decision.result;
        const direct = decision.action === 'leader_result';
        if (direct || harness) state.resultVerification = direct ? 'leader-unverified' : 'worker-accepted';
        if (direct && denialEvidence().length) message('system', 'approval_denied', denialSummary().trim());
        message(leader.id, direct ? 'leader_result' : 'result', decision.result);
        state.status = 'completed'; save(); return state;
      }
      const assignments = decision.assignments ?? [{ memberId: decision.memberId, task: decision.task }];
      for (const item of assignments) message(leader.id, 'assignment', item.task, item.memberId, item.taskId);
      // Drain the entire round even if one worker fails, keeping sessions and state consistent.
      const results = await Promise.allSettled(assignments.map(async item => {
        const member = workers.find(worker => worker.id === item.memberId);
        activeAssignments.set(member.id, item);
        try {
          const answer = await call(member, item);
          const report = harness ? workerReport(answer, item.taskId, { strict:true }) : null;
          const canonical = report ? JSON.stringify(report) : answer;
          if (report?.action === 'failed') throw new Error(JSON.stringify(report));
          const privileged = workerPrivilegeRequest(canonical), consultation = privileged ? null : workerConsultation(canonical);
          const blocked = privileged || consultation;
          harness?.report(item.taskId, blocked ? 'blocked' : 'reported', canonical);
          message(member.id, privileged ? 'privileged_request' : consultation ? 'consultation_request' : 'reply', blocked ? JSON.stringify(blocked) : canonical, leader.id, item.taskId);
          if (!blocked) return { member, taskId: item.taskId || member.id, task: item.task, acceptance: harness?.request.tasks.find(task => task.id === item.taskId)?.acceptance || 'Complete the assigned work and report checks and limitations.', report: canonical };
        } catch (error) {
          observeCancel();
          const failureStatus = stopped || interrupted ? 'interrupted' : 'failed';
          harness?.report(item.taskId, failureStatus, error.message);
          if (!harness && failureStatus === 'failed') legacyFailures.push({ taskId: item.taskId || member.id, memberId: member.id,
            attempt: 1, status: 'failed', attemptStatus: 'failed', acceptance: 'Complete the assigned work and report checks and limitations.', diagnostic: error.message });
          if(!cancelled)message(member.id, 'error', error.message, leader.id, item.taskId);
          throw error;
        } finally { activeAssignments.delete(member.id); }
      }));
      checkCancelled();
      const reports = results.filter(result => result.status === 'fulfilled' && result.value).map(result => result.value);
      const reviews = await approvals.reviewReports(reports);
      checkCancelled();
      reviews.forEach((review, index) => {
        if (review && !stopped && !interrupted) message('system', 'subagent_review', JSON.stringify({ taskId: reports[index].taskId, memberId: reports[index].member.id, source: 'leader-subagent', ...review }));
      });
      const failed = results.find(result => result.status === 'rejected');
      if (failed && (stopped || interrupted)) throw failed.reason;
      const exhausted = denialEvidence().filter(row => row.recoveryRounds >= harnessDenialRecoveryLimit && ['failed', 'blocked', 'interrupted'].includes(row.status));
      if (exhausted.length && !stopped && !interrupted) throw new Error('Đã hết 3 lượt trao đổi/khắc phục sau khi từ chối quyền cho task ' + exhausted.map(row => row.taskId).join(', ') + '. Worker vẫn chưa có kết quả hoàn chỉnh; không gọi thêm Leader hay tự cấp quyền.');
    }
  } catch (error) {
    observeCancel();
    if(controls&&!cancelled&&!controls.seal())observeCancel();
    state.status = stopped ? 'stopped' : cancelled ? 'cancelled' : interrupted ? 'paused' : 'failed';
    if(cancelled&&!stopped){
      if(harness){harness.end('cancelled',cancelledText);harness.request.result=null;delete harness.request.resultVerification;}
      state.result=null;delete state.resultVerification;state.error=null;delete state.canceling;state.activity=null;
      message('system','cancelled',cancelledText);
      return state;
    }
    const hasWorkerFailure = !stopped && !interrupted && (failureEvidence().length > 0 || denialEvidence().length > 0);
    const diagnostic = hasWorkerFailure ? fallbackFailure(error) : error.message;
    harness?.end(stopped ? 'stopped' : interrupted ? 'paused' : harness.request.rounds >= harnessRoundLimit ? 'incomplete' : 'failed', diagnostic);
    state.error = interrupted ? null : diagnostic;
    // A runtime fallback is explicitly system-authored, never fabricated as a
    // Leader response. The actual worker errors stay in messages/checkpoint.
    message(interrupted ? 'user' : hasWorkerFailure ? 'system' : error.agentId || 'system', interrupted ? 'interrupted' : 'error', interrupted ? 'Đã tạm dừng lượt xử lý. Hội thoại và công việc đã thực hiện được giữ lại.' : diagnostic);
  } finally {
    clearInterval(controlTimer);
    if (activityTimer) { clearTimeout(activityTimer); activityTimer = null; save(); }
    runtime.onActivity = null;
    approvals.close(); runtime.onApproval = null;
    if (ownsRuntime) runtime.close();
    for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.off(signal, stop);
  }
  return state;
}

// A renewed grant is a revocable broker capability, not a configuration
// change. Keep it outside job.json and never copy it to transcript/checkpoint.
function resumeSudoEnvironment(job) {
  const grant = join(job.path,'sudo-resume-grant.json');
  if (!job.fullServerAccess || !existsSync(grant)) return job;
  return { ...job, sudoEnvironment: JSON.parse(readFileSync(grant,'utf8')) };
}

export async function runConversation(job) {
  job = resumeSudoEnvironment(job);
  let state = null, stopped = false, wake = null;
  const statePath = join(job.path, 'state.json'), inbox = join(job.path, 'next-prompt.json');
  const dataDir = job.dataDir || (basename(dirname(job.path)) === 'team-runs' ? dirname(dirname(job.path)) : join(job.path, 'runner-data'));
  const queueStore = openStore(dataDir), queue = createPromptQueue(queueStore, 'team:' + job.id);
  try { state = JSON.parse(readFileSync(statePath, 'utf8')); } catch {}
  let runtime = createAgentSessions(job, { reset: Boolean(state && contextRevision(state) !== contextRevision(job)) });
  if (state) { state.configurationRevision = job.configurationRevision || null; state.contextRevision = contextRevision(job); }
  const cleanup = () => { runtime.onChange = null; runtime.close(); };
  process.once('exit', cleanup);
  const stop = () => { stopped = true; wake?.(); };
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, stop);
  process.stdout.on('error', stop); process.stderr.on('error', stop);
  const input = createInterface({ input: process.stdin, terminal: false });
  input.on('error', stop);
  input.on('line', line => {
    const prompt = line.trim();
    if (!prompt || prompt.length > 6000) { console.log('Yêu cầu cần từ 1 đến 6000 ký tự.'); return; }
    try { queue.add({ text: prompt, prompt, attachments: [] }, { limit: 6000 }); wake?.(); }
    catch (error) { console.log(error.message); }
  });
  function save() {
    state.revision = (state.revision || 0) + 1;
    state.configurationSupported = true; state.sessionModelUpdatesSupported = true; state.promptControlsVersion = 1; state.directPromptVersion = 1; state.teamCancelVersion = 1; state.teamBrowserVersion = 1; state.steerStatusSupported = true; state.memberPolicySupported = true; state.leaderSubagentsSupported = true; state.leaderSubagentSettingsSupported = true;
    state.diagnosticsVersion = 1; state.promptPolicyVersion = teamPromptVersion; state.promptFormatVersion = teamPromptFormatVersion; state.questionReviewVersion = questionReviewVersion; state.accessPolicyVersion = teamAccessVersion;
    state.promptLogVersion = promptLogVersion; state.liveActivityVersion = teamLiveActivityVersion; state.runnerPid = process.pid; state.agentSessions = runtime.snapshot();
    writeFileSync(join(job.path, 'state.tmp'), JSON.stringify(state), { mode: 0o600 });
    renameSync(join(job.path, 'state.tmp'), statePath);
  }
  async function finishCancelled(saved,cancellation){
    if(!saved)return;
    const request=saved.harness?.requests?.find(row=>row.id===cancellation.requestId);
    if(request&&request.status!=='cancelled'){
      request.status='cancelled';request.stopReason=cancelledText;request.result=null;delete request.resultVerification;request.finishedAt=new Date().toISOString();
      for(const task of request.tasks||[])if(task.status==='running'){
        task.status='interrupted';Object.assign(task.attempts.at(-1),{status:'interrupted',error:cancelledText,finishedAt:request.finishedAt});
      }
    }
    if(saved.requestId===cancellation.requestId||!saved.requestId){
      saved.messages ||= [];
      if(!saved.messages.some(m=>m.kind==='cancelled'&&m.requestId===cancellation.requestId))saved.messages.push({agentId:'system',kind:'cancelled',requestId:cancellation.requestId,text:cancelledText,target:null,at:new Date().toISOString()});
      saved.status='idle';saved.lastStatus='cancelled';saved.result=null;saved.error=null;delete saved.resultVerification;delete saved.canceling;saved.activity=null;
    }
    const reviewSession={key:job.id,cwd:job.cwd};
    await endQuestionReview(queueStore,reviewSession,cancellation.requestId,'cancelled');
    const rows=questionReviews(queueStore,job.id);
    if(rows.some(row=>row.id===cancellation.requestId&&['paused','interrupted'].includes(row.status)))queueStore.set(questionReviewKey(job.id),rows.map(row=>row.id===cancellation.requestId&&['paused','interrupted'].includes(row.status)?{...row,status:'cancelled'}:row));
    // An unacknowledged steer was removed from the queue at submission.
    // Preserve it as held pending work rather than replay it into this turn.
    const steerFile=join(job.path,'steer.json');
    if(existsSync(steerFile))try{
      const {item,id}=readSteerMarker(steerFile);
      if(!alreadySteered(saved.messages,id))queue.add({...item,id:lateSteerQueueId(id)},{limit:6000});
      rmSync(steerFile,{force:true});
    }catch(error){console.error('Chưa đưa được steer vào hàng đợi:',error.message);}
    rmSync(join(job.path,'pause.json'),{force:true});rmSync(join(job.path,'interrupt.json'),{force:true});
    save();
    queue.acknowledgeTeamCancel(cancellation.itemId);
  }
  // A blank Admin session is an idle conversation, not a synthetic request.
  // If its initial checkpoint is absent, recreate the empty state without
  // enqueuing any prompt; user-submitted queue entries remain untouched.
  if (!state && job.startEmpty) state = { status: 'idle', messages: [], result: null, error: null, configurationRevision: job.configurationRevision || null, contextRevision: contextRevision(job) };
  if (!state) queue.add({ id: job.id, text: job.taskMission?.prompt || job.prompt, prompt: job.prompt, attachments: job.attachments || [] }, { limit: 6000 });
  else if(queue.read().cancelRequest)await finishCancelled(state,queue.read().cancelRequest);
  else if (queue.read().active) {
    const active=queue.read().active;
    if(active.directPending) { /* Reserved but not dispatched yet. */ }
    else if(active.directDispatch && !state.messages?.some(m=>m.kind==='task'&&m.requestId===active.id))queue.recoverTeamDirect(active.id);
    else {queue.finish(active.id);queue.pause(true);}
  }
  let item = state ? null : queue.takeTeam();
  try {
    while (!stopped) {
      if (item !== null) {
        const history = state?.messages || [];
        state = { ...state, status: 'running' }; queue.delivered(item);
        await beginQuestionReview(queueStore, { key: job.id, cwd: job.cwd }, { ...item, id: item.continuationOf || item.id });
        state = await runTeam({ ...job, prompt: item.prompt, requestId: item.continuationOf || item.id, requestText: item.text, requestContinuation: Boolean(item.continuationOf) }, history, runtime, state.revision || 0, state.harness, {cancelRequested:()=>queue.read().cancelRequest?.itemId===item.id,seal:()=>queue.sealTeamTurn(item.id)});
        await endQuestionReview(queueStore, { key: job.id, cwd: job.cwd }, item.continuationOf || item.id, state.status === 'completed' ? 'completed' : state.status);
        runtime.onChange = save;
        const cancellation=queue.read().cancelRequest;
        if(cancellation?.itemId===item.id)await finishCancelled(state,cancellation);
        else queue.finish(item.id);
        item = null;
        if (state.status === 'stopped' || stopped) break;
      }
      state.lastStatus = ['idle', 'paused'].includes(state.status) ? state.lastStatus : state.status;
      state.status = queue.read().paused ? 'paused' : 'idle'; state.pauseSupported = true; save();
      console.log('\nTeam sẵn sàng. Yêu cầu tiếp theo được giữ trong hàng đợi.\n');
      await new Promise(resolve => {
        const check = () => {
          if(queue.read().cancelRequest){clearInterval(timer);wake=null;resolve();return;}
          if (!stopped && queue.read().waiting) return;
          // Controls can arrive just after the last native turn completes.
          if (existsSync(join(job.path, 'interrupt.json'))) rmSync(join(job.path, 'interrupt.json'), { force: true });
          const steerFile = join(job.path, 'steer.json');
          if (existsSync(steerFile)) {
            try {
              const { item, id } = readSteerMarker(steerFile);
              if (!alreadySteered(state.messages, id)) queue.add({ ...item, id: lateSteerQueueId(id) }, { limit: 6000 });
              rmSync(steerFile, { force: true });
            } catch (error) {
              // The queue may be full or the inbox temporarily unavailable.
              // Keep the marker until a future pass can recover it.
              console.error('Chưa đưa được steer vào hàng đợi:', error.message);
            }
          }
          const pending = queue.read();
          if (pending.paused && state.status !== 'paused') { state.status = 'paused'; save(); }
          if (stopped || !pending.paused && (existsSync(inbox) || pending.active?.directPending || pending.items.some(item => !item.editing && !item.error) || existsSync(join(job.path, 'pause.json')))) {
            clearInterval(timer); wake = null; resolve();
          }
        };
        const timer = setInterval(check, 400); wake = check; check();
      });
      if (stopped) break;
      if(queue.read().cancelRequest){await finishCancelled(state,queue.read().cancelRequest);continue;}
      await waitForTeamResume(job.path, state, save, () => stopped);
      if (stopped) break;
      if (queue.read().paused) continue;
      const configured = resumeSudoEnvironment(JSON.parse(readFileSync(join(job.path, 'job.json'), 'utf8')));
      if (configured.configurationRevision !== job.configurationRevision) {
        const reset = contextRevision(configured) !== contextRevision(job);
        runtime.onChange = null; runtime.close(); job = configured;
        runtime = createAgentSessions(job, { reset }); runtime.onChange = save;
        state.configurationRevision = job.configurationRevision;
        state.contextRevision = contextRevision(job);
      } else job = { ...job, leaderSubagentsEnabled: configured.leaderSubagentsEnabled === true, leaderSubagentModels: configured.leaderSubagentModels || [], leaderSubagentSettings: configured.leaderSubagentSettings, leaderSubagentsRevision: configured.leaderSubagentsRevision };
      if (existsSync(inbox)) {
        const prompt = JSON.parse(readFileSync(inbox, 'utf8')).prompt;
        queue.add({ text: prompt, prompt, attachments: [] }, { limit: 6000 }); rmSync(inbox);
      }
      item = queue.takeTeam();
      if (item) { state.status = 'running'; save(); }
    }
  } finally {
    cleanup(); process.off('exit', cleanup); input.close();
    for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.off(signal, stop);
    if (state) { state.status = 'stopped'; save(); }
    queueStore.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const job = JSON.parse(readFileSync(process.argv[2], 'utf8'));
  await runConversation(job);
}
