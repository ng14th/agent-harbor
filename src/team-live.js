export function watchTeamRun(id, api, onRun, onStatus, serverId = 'local') {
  let stopped = false, socket, retry, loading = false, again = false;
  async function refresh() {
    if (stopped) return;
    if (loading) { again = true; return; }
    loading = true;
    try {
      do {
        again = false;
        const run = await api(`/team-runs/${encodeURIComponent(id)}`);
        if (!stopped) { onRun(run); onStatus(socket?.readyState === 1 ? 'live' : 'reconnecting'); }
      } while (again && !stopped);
    } catch { if (!stopped) onStatus('stale'); }
    finally { loading = false; }
  }
  function connect() {
    if (stopped) return;
    onStatus('connecting');
    const url = new URL(`/team-runs/${encodeURIComponent(id)}`, location.href);
    url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
    if (serverId !== 'local') url.searchParams.set('serverId', serverId);
    const current = new WebSocket(url); socket = current;
    current.onopen = () => { if (!stopped && current === socket) { onStatus('live'); refresh(); } };
    current.onmessage = event => {
      try { if (JSON.parse(event.data).type === 'team-changed') refresh(); } catch {}
    };
    current.onerror = () => current.close();
    current.onclose = () => {
      if (stopped || current !== socket) return;
      onStatus('reconnecting'); retry = setTimeout(connect, 2000);
    };
  }
  connect();
  // Also reconcile terminal exits and recover while the live channel reconnects.
  const poll = setInterval(refresh, 2000);
  return () => { stopped = true; clearTimeout(retry); clearInterval(poll); socket?.close(); };
}
