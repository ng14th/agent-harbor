import { randomUUID, createHash } from 'node:crypto';
import { sanitizeTeamEstimate } from '../../../shared/team-estimate.js';

export const harnessVersion = 1;
export const harnessRoundLimit = 12;
export const harnessCorrectionLimit = 2;
export const harnessDenialRecoveryLimit = 3;
const missingReportStatuses = new Set(['failed', 'interrupted', 'blocked']);
const text = (value, limit) => typeof value === 'string' && value.trim() && value.length <= limit;
const taskId = value => typeof value === 'string' && /^[a-zA-Z0-9_-]{1,80}$/.test(value);
const now = () => new Date().toISOString();
const planSignature = request => createHash('sha256').update(JSON.stringify([
  request.prompt, request.tasks.map(task=>[task.id,task.memberId,task.task,task.acceptance,task.attempts.length]).sort((a,b)=>a[0].localeCompare(b[0]))
])).digest('hex');
const elapsedSeconds = request => Math.max(0,Math.floor((Date.now()-Date.parse(request.startedAt))/1000)) || 0;

export { default as harnessSchema } from '../../../conversation-team/leader-response.schema.json' with { type: 'json' };

// Checkpoints belong to one team session; each user request has its own task ledger.
export function createTeamHarness(job, saved) {
  if (saved && (saved.version !== harnessVersion || saved.sessionId !== job.id || !Array.isArray(saved.requests))) throw new Error('Checkpoint harness không khớp phiên team.');
  const snapshot = saved ? structuredClone(saved) : { version: harnessVersion, sessionId: job.id, requests: [] };
  const id = job.requestId || randomUUID();
  let request = snapshot.requests.find(item => item.id === id);
  if (request && ['completed','cancelled'].includes(request.status)) throw new Error('Yêu cầu harness đã hoàn tất; không được chạy lại.');
  if (!request) {
    request = { id, prompt: job.prompt, status: 'running', rounds: 0, tasks: [], startedAt: now(), result: null, stopReason: null };
    snapshot.requests.push(request);
  }
  snapshot.currentRequestId = id;
  // Server-owned flag: recover old checkpoints and never trust a model/client override.
  request.requiresWorkerAcceptance = request.tasks.length > 0 || request.rounds > 0;
  // A process can disappear after dispatch. Never infer success or replay a task.
  // A paused/lost process invalidates the previous timing envelope. The next
  // valid delegation can establish a revised plan without replaying work.
  if (request.status === 'paused' || request.tasks.some(task=>task.status==='running')) {
    delete request.estimate;
    request.estimateScopeChanged = true;
  }
  if (request.estimate && request.estimate.planSignature !== planSignature(request)) delete request.estimate;
  for (const task of request.tasks) if (task.status === 'running') {
    task.status = 'interrupted';
    Object.assign(task.attempts.at(-1), { status: 'interrupted', finishedAt: now(), error: 'Runner đã dừng trước khi lưu kết quả.' });
  }
  request.status = 'running'; request.stopReason = null; request.result = null; delete request.resultVerification; delete request.finishedAt;

  function decide(decision, workerIds) {
    // Validate the entire decision before publishing any reviews or assignments.
    const next = structuredClone(request);
    const { action, assignments, reviews, result } = decision;
    if (!['delegate', 'finish', 'leader_result', 'incomplete'].includes(action) || !Array.isArray(assignments) || !Array.isArray(reviews) || typeof result !== 'string' || new Set(reviews.map(item => item?.taskId)).size !== reviews.length) throw new Error('Quyết định harness không hợp lệ.');
    for (const review of reviews) {
      const task = next.tasks.find(item => item.id === review?.taskId);
      if (!task || task.status !== 'reported') throw new Error('Nghiệm thu cần phản hồi worker và bằng chứng cho đúng nhiệm vụ. Task ID ' + JSON.stringify(review?.taskId) + ': trạng thái ' + (task?.status || 'unknown') + '; chỉ review nhiệm vụ reported.');
      if (typeof review.passed !== 'boolean' || !text(review.evidence, 8000)) throw new Error('Nghiệm thu cần phản hồi worker và bằng chứng cho đúng nhiệm vụ. Task ID ' + JSON.stringify(task.id) + ': bằng chứng không hợp lệ.');
      task.review = { passed: review.passed, evidence: review.evidence, source: 'leader-review', at: now() };
      task.attempts.at(-1).review = task.review;
      task.status = review.passed ? 'accepted' : 'rejected';
    }
    if (action === 'delegate') {
      if (next.rounds >= harnessRoundLimit) throw new Error('Harness đã đạt giới hạn 12 lượt phân công.');
      if (!assignments.length || new Set(assignments.map(item => item?.memberId)).size !== assignments.length || new Set(assignments.map(item => item?.taskId)).size !== assignments.length) throw new Error('Phân công harness trống hoặc trùng agent/nhiệm vụ.');
      for (const item of assignments) {
        if (!item || !taskId(item.taskId) || !workerIds.includes(item.memberId) || !text(item.task, 16000) || !text(item.acceptance, 4000)) throw new Error('Phân công harness cần mã nhiệm vụ, worker và tiêu chí nghiệm thu hợp lệ.');
        let task = next.tasks.find(task => task.id === item.taskId);
        if (task && task.acceptance !== item.acceptance) throw new Error('Không được thay đổi tiêu chí nghiệm thu của nhiệm vụ đã giao.');
        if (task?.status === 'reported') throw new Error('Nghiệm thu phản hồi trước khi giao lại nhiệm vụ.');
        if (task?.status === 'accepted') throw new Error('Nhiệm vụ đã nghiệm thu (' + task.id + '). Không chạy lại công việc đã hoàn tất; dùng taskId mới cho việc bổ sung.');
        if (task?.denials?.length && (task.denialRecoveryRounds || 0) >= harnessDenialRecoveryLimit) throw Object.assign(new Error('Task ' + task.id + ': đã hết 3 lượt trao đổi/khắc phục sau khi từ chối quyền. Không giao lại; trả incomplete nếu chưa nghiệm thu.'), { code: 'DENIAL_RECOVERY_EXHAUSTED' });
        if (!task && next.tasks.some(existing => existing.denials?.length && existing.status !== 'accepted')) throw new Error('Không tạo taskId mới khi còn nhiệm vụ bị từ chối quyền chưa nghiệm thu. Dùng lại taskId và ràng buộc quyền hiện có.');
        if (!task) {
          task = { id: item.taskId, acceptance: item.acceptance, attempts: [] }; next.tasks.push(task);
        }
        if (task.denials?.length) {
          task.denialRecoveryRounds = (task.denialRecoveryRounds || 0) + 1;
          (task.denialRecoveryHistory ||= []).push({ round: task.denialRecoveryRounds, memberId: item.memberId, at: now(), leaderReport: result });
        }
        task.memberId = item.memberId; task.task = item.task; task.status = 'running'; task.review = null;
        task.attempts.push({ memberId: item.memberId, task: item.task, status: 'running', startedAt: now(), report: null, error: null });
      }
      next.rounds++;
      if(next.rounds>1)next.estimateScopeChanged=true;
      next.requiresWorkerAcceptance = true;
      const estimate = sanitizeTeamEstimate(decision.estimate);
      const signature = planSignature(next);
      if (estimate) next.estimate = {...estimate,source:'leader',estimatedAt:now(),elapsedSecondsAtEstimate:elapsedSeconds(next),planSignature:signature};
      else if(next.estimate?.planSignature !== signature) delete next.estimate;
    } else {
      if (assignments.length || !text(result, 64000)) throw new Error('Kết thúc harness cần kết quả và không được giao thêm việc.');
      if (action === 'finish' && (!next.requiresWorkerAcceptance || !next.tasks.length || next.tasks.some(task => task.status !== 'accepted'))) throw Object.assign(new Error('Chưa thể hoàn tất: mọi nhiệm vụ phải được trưởng nhóm nghiệm thu kèm bằng chứng.'), { code: 'WORKER_ACCEPTANCE_REQUIRED' });
      next.status = action === 'incomplete' ? 'incomplete' : 'completed';
      next.stopReason = action === 'leader_result' ? 'leader_result_unverified' : action === 'finish' ? null : next.rounds >= harnessRoundLimit ? 'round_limit' : 'leader_incomplete';
      if (action === 'leader_result' || action === 'finish') next.resultVerification = action === 'leader_result' ? 'leader-unverified' : 'worker-accepted';
      next.result = result; next.finishedAt = now();
    }
    if(!Object.hasOwn(next,"estimate"))delete request.estimate;
    Object.assign(request, next);
  }
  function invalidateEstimate() {
    delete request.estimate;
    request.estimateScopeChanged = true;
  }
  function report(id, status, answer) {
    const task = request.tasks.find(task => task.id === id), attempt = task.attempts.at(-1);
    task.status = status; attempt.status = status; attempt.finishedAt = now();
    if (status === 'failed' || status === 'interrupted') attempt.error = answer;
    else attempt.report = answer;
  }
  function deny(id, memberId, reason, actionFingerprint) {
    const task = request.tasks.find(task => task.id === id && task.status === 'running' && task.memberId === memberId);
    if (!task) return;
    (task.denials ||= []).push({ memberId, reason, actionFingerprint, attempt: task.attempts.length, at: now() });
  }
  function denialEvidence() {
    return request.tasks.filter(task => task.denials?.length).map(task => ({ taskId: task.id, status: task.status,
      recoveryRounds: task.denialRecoveryRounds || 0, limit: harnessDenialRecoveryLimit,
      denials: task.denials.map(({ actionFingerprint, ...row }) => row), history: (task.denialRecoveryHistory || []).map(row => ({ ...row,
        workerOutcome: task.attempts.find((attempt, index) => index + 1 === (task.denials[0].attempt + row.round)),
      })), acceptance: task.acceptance,
    }));
  }
  function recoveryEvidence() {
    return request.tasks.flatMap(task => {
      const index = task.attempts.findLastIndex(attempt => missingReportStatuses.has(attempt.status));
      if (index < 0) return [];
      const attempt = task.attempts[index];
      return [{ taskId: task.id, memberId: attempt.memberId || task.memberId, attempt: index + 1,
        status: task.status, attemptStatus: attempt.status, acceptance: task.acceptance,
        diagnostic: attempt.error || (attempt.status === 'blocked' ? attempt.report : null) || 'No worker report was received.' }];
    });
  }
  const unresolvedFailures = () => request.tasks.filter(task => missingReportStatuses.has(task.status));
  function correction(reason) {
    const history = request.coordinatorCorrections ||= [];
    if (history.length >= harnessCorrectionLimit) return false;
    history.push({ at: now(), reason });
    return true;
  }
  function end(status, reason = null) {
    request.status = status; request.stopReason = reason;
    if (status !== 'running') request.finishedAt = now();
    for (const task of request.tasks) if (task.status === 'running') report(task.id, 'interrupted', reason || status);
  }
  return { snapshot, request, decide, report, invalidateEstimate, end, recoveryEvidence, unresolvedFailures, correction, deny, denialEvidence };
}
