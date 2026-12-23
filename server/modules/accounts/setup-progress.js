// Stream real stage boundaries without exposing paths, account names or credentials.
// No new endpoint or persistent operation registry: the existing authentication,
// origin checks and synchronous transaction continue to protect the mutation.
export const setupProgressMediaType = 'application/x-ndjson';
const stages = new Set(['validate', 'clone-profile', 'link-profile', 'agent-role', 'prepare-profile', 'prepare-resources', 'sync-role-resources', 'apply-config', 'prepare-installation', 'start-installer']);
export async function sendSetupProgress(req, res, operation, successStatus = 200) {
  const streaming = (req.get('Accept') || '').split(',').some(value => value.trim() === setupProgressMediaType);
  const send = record => {
    if (res.destroyed || res.writableEnded) return;
    res.write(JSON.stringify(record) + '\n');
    // Node normally uncorks on nextTick; resource copying is synchronous,
    // so flush these small records now to show real stages while it runs.
    res.socket?.uncork();
  };
  if (streaming) {
    res.status(200).set({ 'Content-Type': setupProgressMediaType + '; charset=utf-8', 'Cache-Control': 'private, no-store, no-transform', 'X-Accel-Buffering': 'no' });
    res.flushHeaders();
  }
  const progress = (stage, current, total) => {
    if (!streaming || !stages.has(stage)) return;
    const count = Number.isSafeInteger(current) && Number.isSafeInteger(total) && current >= 1 && total >= current && total <= 32 ? { current, total } : {};
    send({ type: 'progress', stage, ...count });
  };
  try {
    progress('validate');
    const result = await operation(progress);
    if (streaming) { send({ type: 'result', status: successStatus, result }); if (!res.destroyed) res.end(); }
    else res.status(successStatus).json(result);
  } catch (error) {
    const status = error.status || 400;
    const body = { error: error.message };
    if (streaming) { send({ type: 'error', status, ...body }); if (!res.destroyed) res.end(); }
    else res.status(status).json(body);
  }
}
