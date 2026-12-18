export function createServerMonitoring(path, nativeHost) {
  if (!nativeHost?.available) throw new Error('Native host is required for monitoring.');
  let pending, latest;
  return async () => {
    if (latest && Date.now() - latest.observedAt < 1000) return latest;
    if (!pending) pending = nativeHost.monitor(path).then(value => { latest = value; return value; }).finally(() => { pending = null; });
    return pending;
  };
}
