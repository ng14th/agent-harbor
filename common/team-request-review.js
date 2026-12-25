// A task rejected at Leader review is not a failed execution. A finished
// report awaiting acceptance remains distinct from blocked/failed work.
const reviewStates = new Set(['reported','rejected','accepted']);
export function requestNeedsUserAcceptance(request) {
  const tasks = request?.tasks;
  return request?.status === 'incomplete' &&
    (!request.stopReason || ['leader_incomplete','round_limit'].includes(request.stopReason)) &&
    Array.isArray(tasks) && tasks.length > 0 &&
    tasks.every(task => {
      const attempt=task.attempts?.at(-1);
      return reviewStates.has(task.status) && attempt &&
        ['reported','accepted','rejected'].includes(attempt.status) &&
        !attempt.error && typeof attempt.report === 'string' && Boolean(attempt.report.trim());
    }) &&
    tasks.some(task=>task.status !== 'accepted');
}

// Backward-compatible Employee projection: only infer review when every task
// is represented by exactly one worker and no projected status is an error.
// Modern responses carry the authoritative checkpoint-derived flag.
export function employeeNeedsUserAcceptance(view) {
  if (view?.requestStatus !== 'incomplete') return false;
  if (typeof view.reviewRequired === 'boolean') return view.reviewRequired;
  const workers=(view.members||[]).filter(member=>member.role==='worker' && !['pending','idle'].includes(member.status));
  return view.totalTasks>0 && workers.length===view.totalTasks &&
    workers.every(member=>reviewStates.has(member.status)) &&
    workers.some(member=>member.status!=='accepted');
}
