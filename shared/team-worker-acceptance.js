// Presentation only. A direct result is not a Worker-accepted result; show
// the missing-acceptance warning only if Worker acceptance was required or
// the legacy record is too incomplete to establish otherwise.
export function workerAcceptanceRequired(request, exchanges = [], knownTurn = false) {
  if (request?.requiresWorkerAcceptance === true || request?.tasks?.length > 0 ||
      Number(request?.rounds) > 0 || exchanges.some(row => row?.kind === 'assignment')) return true;
  if (request?.requiresWorkerAcceptance === false || Array.isArray(request?.tasks) || knownTurn) return false;
  return true;
}

// Read the actual question boundary, never the current request's ledger for
// an older result. If IDs were reused, only observed messages are reliable.
export function turnWorkerAcceptanceRequired(run, start, end = run.messages?.length ?? 0) {
  const messages = run.messages || [];
  const marker = messages[start];
  const id = marker?.kind === 'task' ? marker.requestId : null;
  const reused = id && messages.some((row, i) => i !== start && row.kind === 'task' && row.requestId === id);
  const request = id && !reused ? run.harness?.requests?.find(row => row.id === id) : null;
  return workerAcceptanceRequired(request, messages.slice(Math.max(0, start + 1), end), marker?.kind === 'task');
}
