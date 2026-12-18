import { randomUUID } from 'node:crypto';

export const harnessVersion = 1;
export const harnessRoundLimit = 12;
const text = (value, limit) => typeof value === 'string' && value.trim() && value.length <= limit;
const taskId = value => typeof value === 'string' && /^[a-zA-Z0-9_-]{1,80}$/.test(value);
const now = () => new Date().toISOString();

export const harnessSchema = {
  type: 'object', additionalProperties: false,
  properties: {
    action: { type: 'string', enum: ['delegate', 'finish', 'incomplete'] },
    assignments: { type: 'array', items: {
      type: 'object', additionalProperties: false,
      properties: { taskId: { type: 'string' }, memberId: { type: 'string' }, task: { type: 'string' }, acceptance: { type: 'string' } },
      required: ['taskId', 'memberId', 'task', 'acceptance'],
    } },
    reviews: { type: 'array', items: {
      type: 'object', additionalProperties: false,
      properties: { taskId: { type: 'string' }, passed: { type: 'boolean' }, evidence: { type: 'string' } },
      required: ['taskId', 'passed', 'evidence'],
    } },
    result: { type: 'string' },
  },
  required: ['action', 'assignments', 'reviews', 'result'],
};

// Checkpoints belong to one team session; each user request has its own task ledger.
export function createTeamHarness(job, saved) {
  if (saved && (saved.version !== harnessVersion || saved.sessionId !== job.id || !Array.isArray(saved.requests))) throw new Error('Checkpoint harness không khớp phiên team.');
  const snapshot = saved ? structuredClone(saved) : { version: harnessVersion, sessionId: job.id, requests: [] };
  const id = job.requestId || randomUUID();
  let request = snapshot.requests.find(item => item.id === id);
  if (request && request.status === 'completed') throw new Error('Yêu cầu harness đã hoàn tất; không được chạy lại.');
  if (!request) {
    request = { id, prompt: job.prompt, status: 'running', rounds: 0, tasks: [], startedAt: now(), result: null, stopReason: null };
    snapshot.requests.push(request);
  }
  snapshot.currentRequestId = id;
  // A process can disappear after dispatch. Never infer success or replay a task.
  for (const task of request.tasks) if (task.status === 'running') {
    task.status = 'interrupted';
    Object.assign(task.attempts.at(-1), { status: 'interrupted', finishedAt: now(), error: 'Runner đã dừng trước khi lưu kết quả.' });
  }
  request.status = 'running'; request.stopReason = null; request.result = null; delete request.finishedAt;

  function decide(decision, workerIds) {
    // Validate the entire decision before publishing any reviews or assignments.
    const next = structuredClone(request);
    const { action, assignments, reviews, result } = decision;
    if (!['delegate', 'finish', 'incomplete'].includes(action) || !Array.isArray(assignments) || !Array.isArray(reviews) || typeof result !== 'string' || new Set(reviews.map(item => item?.taskId)).size !== reviews.length) throw new Error('Quyết định harness không hợp lệ.');
    for (const review of reviews) {
      const task = next.tasks.find(item => item.id === review?.taskId);
      if (!task || task.status !== 'reported' || typeof review.passed !== 'boolean' || !text(review.evidence, 8000)) throw new Error('Nghiệm thu cần phản hồi worker và bằng chứng cho đúng nhiệm vụ.');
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
        if (!task) {
          task = { id: item.taskId, acceptance: item.acceptance, attempts: [] }; next.tasks.push(task);
        }
        task.memberId = item.memberId; task.task = item.task; task.status = 'running'; task.review = null;
        task.attempts.push({ memberId: item.memberId, task: item.task, status: 'running', startedAt: now(), report: null, error: null });
      }
      next.rounds++;
    } else {
      if (assignments.length || !text(result, 64000)) throw new Error('Kết thúc harness cần kết quả và không được giao thêm việc.');
      if (action === 'finish' && (!next.tasks.length || next.tasks.some(task => task.status !== 'accepted'))) throw new Error('Chưa thể hoàn tất: mọi nhiệm vụ phải được trưởng nhóm nghiệm thu kèm bằng chứng.');
      next.status = action === 'finish' ? 'completed' : 'incomplete';
      next.stopReason = action === 'finish' ? null : next.rounds >= harnessRoundLimit ? 'round_limit' : 'leader_incomplete';
      next.result = result; next.finishedAt = now();
    }
    Object.assign(request, next);
  }
  function report(id, status, answer) {
    const task = request.tasks.find(task => task.id === id), attempt = task.attempts.at(-1);
    task.status = status; attempt.status = status; attempt.finishedAt = now();
    if (status === 'failed' || status === 'interrupted') attempt.error = answer;
    else attempt.report = answer;
  }
  function end(status, reason = null) {
    request.status = status; request.stopReason = reason;
    if (status !== 'running') request.finishedAt = now();
    for (const task of request.tasks) if (task.status === 'running') report(task.id, 'interrupted', reason || status);
  }
  return { snapshot, request, decide, report, end };
}
