import { sanitizeTeamEstimate } from './team-estimate.js';

const membership = (request) => JSON.stringify((request?.tasks || []).map((task) => task.memberId).sort());
const elapsed = (request) => {
  const start = Date.parse(request?.startedAt),
    finish = Date.parse(request?.finishedAt);
  return Number.isFinite(start) && Number.isFinite(finish) && finish > start ? finish - start : null;
};
const directResult = (request) =>
  request?.resultVerification === 'leader-unverified' || request?.stopReason === 'leader_result_unverified';

const elapsedSinceStart = (request, now) => {
  const start = Date.parse(request?.startedAt);
  return Number.isFinite(start) && Number.isFinite(now) && now >= start ? now - start : null;
};
// Waiting for approval is part of the same request clock, not a new step.
export function teamEstimateWaiting(run, request) {
  return Boolean(run?.pending || run?.activity?.phase === 'approving' ||
    run?.leaderSubagents?.agents?.some(row => row.kind === 'approval' && ['queued','planning','running'].includes(row.status)) ||
    request?.tasks?.some(task => task.status === 'blocked'));
}

export function estimateTeamRemaining(harness, request, now = Date.now(), { waiting = false } = {}) {
  if (
    !request ||
    request.status !== 'running' ||
    !request.tasks?.length ||
    request.tasks.some((task) => ['failed', 'rejected', 'interrupted'].includes(task.status) || (task.status === 'blocked' && !waiting))
  )
    return null;
  const spent = elapsedSinceStart(request, now);
  if (spent === null) return null;
  const start = Date.parse(request.startedAt);
  let source,
    low,
    high,
    count = 0;
  if (!request.estimateScopeChanged && request.tasks.every((task) => task.attempts?.length === 1 && task.status !== 'blocked')) {
    const samples = (harness?.requests || [])
      .filter(
        (item) =>
          item.id !== request.id &&
          item.status === 'completed' &&
          !directResult(item) &&
          !item.estimateScopeChanged &&
          item.tasks?.length === request.tasks.length &&
          membership(item) === membership(request) &&
          item.tasks.every((task) => task.status === 'accepted' && task.attempts?.length === 1) &&
          Date.parse(item.finishedAt) <= start,
      )
      .map(elapsed)
      .filter((ms) => ms !== null);
    if (samples.length >= 3) {
      source = 'history';
      count = samples.length;
      low = Math.min(...samples);
      high = Math.max(...samples);
    }
  }
  if (!source) {
    const stored = request.estimate,
      estimate = sanitizeTeamEstimate(stored);
    if (
      !estimate ||
      stored.source !== 'leader' ||
      typeof stored.planSignature !== 'string' ||
      !stored.planSignature ||
      !Number.isFinite(Date.parse(stored.estimatedAt)) ||
      Date.parse(stored.estimatedAt) < start ||
      Date.parse(stored.estimatedAt) > now
    )
      return null;
    source = 'leader';
    low = estimate.lowSeconds * 1000;
    high = estimate.highSeconds * 1000;
  }
  // Preserve the original full-request envelope even after the lower/upper
  // bound passes. Remaining time is retained for older API consumers.
  const total = { totalLowMs: low, totalHighMs: high };
  if (spent >= high) return { source, samples: count, elapsedMs: spent, ...total, overdue: true };
  return {
    source,
    samples: count,
    elapsedMs: spent,
    ...total,
    lowMs: Math.max(0, low - spent),
    highMs: high - spent,
    overdue: false,
  };
}
