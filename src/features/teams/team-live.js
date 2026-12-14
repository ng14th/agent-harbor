import { createLiveSocket } from '../../app/live-socket.js';

export function watchTeamRun(id, api, onRun, onStatus, serverId = 'local') {
  let stopped = false, socket, loading = false, again = false, revision = 0, controller;
  async function refresh(restart = false) {
    if (stopped) return;
    if (restart) { controller?.abort(); revision++; loading = false; again = false; }
    if (loading) { again = true; return; }
    loading = true;
    const current = ++revision, request = new AbortController(); controller = request;
    const timeout = setTimeout(() => request.abort(), 20_000);
    try {
      do {
        again = false;
        const run = await api(`/team-runs/${encodeURIComponent(id)}`, { signal: request.signal });
        if (stopped || current !== revision) return;
        onRun(run); onStatus(socket?.readyState === 1 ? 'live' : 'reconnecting');
      } while (again && !stopped);
    } catch { if (!stopped && current === revision) onStatus('stale'); }
    finally { clearTimeout(timeout); if (current === revision) loading = false; }
  }
  function connect() {
    if (stopped) return;
    onStatus('connecting');
    const url = new URL(`/team-runs/${encodeURIComponent(id)}`, location.href);
    url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
    if (serverId !== 'local') url.searchParams.set('serverId', serverId);
    socket = createLiveSocket(url, {
      onStatus,
      onOpen: () => refresh(true),
      onMessage(_event, message) {
        if (message?.type === 'team-changed') refresh();
      },
    });
  }
  connect();
  // Also reconcile terminal exits and recover while the live channel reconnects.
  const poll = setInterval(refresh, 2000);
  return () => { stopped = true; revision++; controller?.abort(); clearInterval(poll); socket?.dispose(); };
}
