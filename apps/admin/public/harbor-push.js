const validId = value => typeof value === 'string' && /^[^\x00-\x1f\x7f]{1,160}$/.test(value);

const validHandle = value => typeof value === 'string' && /^[A-Za-z0-9_-]{32}$/.test(value);

function destination(data) {
  if (['update', 'test'].includes(data?.kind)) return new URL('/', self.location.origin);
  if (validHandle(data?.handle)) {
    const target = new URL('/', self.location.origin);
    target.searchParams.set('harborNotice', data.handle);
    return target;
  }
  if (!data || !validId(data.id) || !validId(data.serverId) || !['terminal', 'agent', 'team'].includes(data.kind)) return null;
  const target = new URL('/', self.location.origin);
  target.searchParams.set('harborSession', data.id);
  target.searchParams.set('harborKind', data.kind);
  target.searchParams.set('harborServer', data.serverId);
  return target;
}

self.addEventListener('install', event => event.waitUntil(self.skipWaiting()));
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));

self.addEventListener('message', event => {
  if (event.data === 'harbor-test-ready' && event.ports?.[0]) event.ports[0].postMessage('harbor-test-ready');
});

self.addEventListener('push', event => {
  let data;
  try { data = event.data?.json(); } catch { return; }
  if (data?.kind === 'test') {
    if (data.tag !== 'harbor-test' || data.title !== 'Agent Harbor' || typeof data.body !== 'string' || !data.body || data.body.length > 200 || Object.hasOwn(data, 'handle')) return;
    event.waitUntil(self.registration.showNotification(data.title, {
      body: data.body, icon: '/icons/agent-harbor-192.png', tag: data.tag, data: { kind: 'test' },
    }));
    return;
  }
  if (!validHandle(data?.handle)) return;
  event.waitUntil(self.registration.showNotification(String(data.title || 'Agent Harbor').slice(0, 100), {
    body: String(data.body || '').slice(0, 200),
    icon: '/icons/agent-harbor-192.png',
    tag: String(data.tag || data.handle).slice(0, 220),
    data: { handle: data.handle },
  }));
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
  const target = destination(event.notification.data);
  if (!target) return;
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const client of windows) {
      const page = new URL(client.url);
      if (page.origin !== target.origin || page.pathname !== target.pathname) continue;
      try {
        const next = client.url === target.href ? client : await client.navigate(target.href);
        if (next) { await next.focus(); return; }
      } catch {}
    }
    await self.clients.openWindow(target.href);
  })());
});
