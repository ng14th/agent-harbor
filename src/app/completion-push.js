import { ui, getLanguage } from './i18n.js';

const workerPath = '/harbor-push.js';
const queryKeys = ['harborSession', 'harborKind', 'harborServer'];
const noticeKey = 'harborNotice';
const validHandle = value => typeof value === 'string' && /^[A-Za-z0-9_-]{32}$/.test(value);
const setting = 'harbor-completion-notifications';
const seenKey = setting + ':seen';
const validId = value => typeof value === 'string' && /^[^\x00-\x1f\x7f]{1,160}$/.test(value);
const browserSupportsNotifications = () => globalThis.isSecureContext && 'Notification' in globalThis && 'serviceWorker' in navigator;
let poll;
let generation = 0;
let mode = readSetting();
let running = false;
let registration;
let storageWatcher;
let seen = [];

function readSetting() {
  try {
    const saved = globalThis.localStorage?.getItem(setting);
    return saved === 'push' ? 'push' : ['local', 'on'].includes(saved) ? 'local' : 'off';
  } catch { return 'off'; }
}
function saveSetting(value) {
  mode = value;
  try { localStorage.setItem(setting, value); } catch {}
}

function validDestination({ id, kind, serverId } = {}) {
  return validId(id) && validId(serverId) && ['terminal', 'agent', 'team'].includes(kind) ? { id, kind, serverId } : null;
}

export function notificationDestination(url) {
  const target = new URL(url);
  if (target.pathname !== '/') return null;
  const [id, kind, serverId] = queryKeys.map(key => target.searchParams.get(key));
  return validDestination({ id, kind, serverId });
}

export async function resolveNotificationDestination(url, api) {
  const target = new URL(url);
  if (target.pathname !== '/') return null;
  if (!target.searchParams.has(noticeKey)) return notificationDestination(url);
  const handle = target.searchParams.get(noticeKey);
  if (!validHandle(handle)) return null;
  return validDestination((await api('/push/target/' + handle)) || {});
}

export function clearNotificationDestination() {
  const url = new URL(location.href);
  for (const key of [...queryKeys, noticeKey]) url.searchParams.delete(key);
  history.replaceState(history.state, '', url);
}

function eventNotification(event) {
  if (!event || !validId(event.id) || !validId(event.serverId) || !['terminal', 'agent', 'team'].includes(event.kind) || typeof event.tag !== 'string' || !event.tag || event.tag.length > 220) return null;
  return { title: String(event.title || 'Agent Harbor').slice(0, 100), options: {
    body: String(event.body || '').slice(0, 200),
    icon: '/icons/agent-harbor-192.png',
    tag: event.tag,
    data: { id: event.id, kind: event.kind, serverId: event.serverId },
  } };
}

async function showOnce(event, active) {
  const deliver = async () => {
    if (!active()) return;
    let recent = [];
    try {
      const stored = JSON.parse(localStorage.getItem(seenKey) || '[]');
      recent = Array.isArray(stored) ? stored : [];
    } catch {}
    if (seen.includes(event.options.tag) || recent.includes(event.options.tag)) return;
    await registration.showNotification(event.title, event.options);
    seen = [...seen, event.options.tag].slice(-250);
    try { localStorage.setItem(seenKey, JSON.stringify([...recent, event.options.tag].slice(-250))); } catch {}
  };
  if (navigator.locks?.request) await navigator.locks.request(seenKey, deliver);
  else await deliver();
}

export function stopCompletionNotifications() {
  generation++;
  clearInterval(poll);
  poll = null;
  running = false;
}

async function startCompletionNotifications(api) {
  stopCompletionNotifications();
  const version = generation;
  running = true;
  const active = () => generation === version && mode === 'local' && Notification.permission === 'granted';
  try { registration = await workerRegistration(); }
  catch (error) { if (generation === version) running = false; throw error; }
  if (!active()) return;
  let baselined = false, inFlight = false;
  const baselineTags = new Set();
  async function check() {
    if (!active() || inFlight) return;
    inFlight = true;
    try {
      const { events } = await api('/notifications/completions?language=' + getLanguage());
      if (!active()) return;
      const notifications = (Array.isArray(events) ? events : []).map(eventNotification).filter(Boolean);
      if (!baselined) {
        for (const event of notifications) baselineTags.add(event.options.tag);
        baselined = true;
        return;
      }
      for (const event of notifications) if (!baselineTags.has(event.options.tag)) await showOnce(event, active);
    } finally { inFlight = false; }
  }
  await check().catch(() => {});
  if (active()) poll = setInterval(() => check().catch(() => {}), 8000);
}

async function workerRegistration() {
  await navigator.serviceWorker.register(workerPath, { scope: '/' });
  return navigator.serviceWorker.ready;
}

function pushKey(value) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{87}$/.test(value)) throw new Error(ui('Máy chủ chưa sẵn sàng gửi thông báo nền.'));
  const raw = atob(value.replaceAll('-', '+').replaceAll('_', '/') + '=');
  return Uint8Array.from(raw, char => char.charCodeAt(0));
}

async function existingPushSubscription() {
  if (!browserSupportsNotifications() || !('PushManager' in globalThis)) return null;
  const worker = await navigator.serviceWorker.getRegistration(workerPath);
  if (worker?.active && new URL(worker.active.scriptURL).pathname === workerPath) return worker.pushManager.getSubscription();
  return null;
}

async function registerBackgroundPush(api) {
  const { publicKey } = await api('/push/key');
  const worker = await workerRegistration();
  let subscription = await worker.pushManager.getSubscription();
  try {
    subscription ||= await worker.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: pushKey(publicKey) });
    await api('/push/subscriptions', { method: 'POST', body: JSON.stringify({ subscription: subscription.toJSON(), language: getLanguage() }) });
  } catch (error) {
    // Avoid duplicate alerts in the polling fallback; dispose any incomplete subscription.
    if (subscription) await subscription.unsubscribe().catch(() => {});
    throw error;
  }
}

async function unregisterBackgroundPush(api) {
  const subscription = await existingPushSubscription();
  if (!subscription) return;
  let removeError;
  try {
    await api('/push/subscriptions', { method: 'DELETE', signal: AbortSignal.timeout(4000), body: JSON.stringify({ endpoint: subscription.endpoint }) });
  } catch (error) { removeError = error; }
  const unsubscribed = await subscription.unsubscribe().catch(() => false);
  if (removeError && !unsubscribed) throw removeError;
}

export async function logoutCompletionPush(api) {
  stopCompletionNotifications();
  if (mode === 'push') {
    saveSetting('off');
    await unregisterBackgroundPush(api).catch(() => {});
  }
}

export function createCompletionPushToggle(api, toast) {
  const button = document.createElement('button');
  button.type = 'button';
  button.id = 'completion-push';
  button.className = 'secondary completion-push';
  button.innerHTML = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 21h4"/></svg>';
  if (!browserSupportsNotifications()) {
    const hint = ui('Trình duyệt hiện tại chưa hỗ trợ thông báo. Trên iPhone, chọn Chia sẻ → Thêm vào Màn hình chính rồi mở Agent Harbor từ biểu tượng đó để bật thông báo.');
    button.title = hint;
    button.setAttribute('aria-label', ui('Hướng dẫn bật thông báo'));
    button.setAttribute('aria-pressed', 'false');
    button.onclick = () => toast(hint);
    return button;
  }
  function show(value) {
    const label = ui(value === 'off' ? 'Bật thông báo hoàn tất' : 'Tắt thông báo hoàn tất');
    button.setAttribute('aria-label', label);
    button.setAttribute('aria-pressed', String(value !== 'off'));
    button.title = value === 'push' ? ui('Thông báo nền đang bật') : value === 'local' ? ui('Thông báo đang bật (cần giữ tab mở)') : label;
  }
  function resumeLocal() {
    if (mode === 'local' && Notification.permission === 'granted' && !running) startCompletionNotifications(api).catch(() => {});
  }
  show(mode);
  resumeLocal();
  if (mode === 'push') {
    button.disabled = true;
    const fallback = () => {
      if (mode !== 'push' || !button.isConnected) return;
      saveSetting(Notification.permission === 'granted' ? 'local' : 'off');
      show(mode);
      resumeLocal();
    };
    Promise.resolve(Notification.permission === 'granted' ? existingPushSubscription() : null).then(async subscription => {
      if (mode !== 'push' || !button.isConnected) return;
      if (!subscription || Notification.permission !== 'granted') { fallback(); return; }
      await workerRegistration();
      if (mode !== 'push' || !button.isConnected) return;
      await api('/push/subscriptions', {
        method: 'POST', signal: AbortSignal.timeout(4000),
        body: JSON.stringify({ subscription: subscription.toJSON(), language: getLanguage() }),
      });
    }).catch(fallback).finally(() => { button.disabled = false; });
  }
  button.onclick = async () => {
    if (button.disabled) return;
    button.disabled = true;
    try {
      if (mode !== 'off') {
        if (mode === 'push') await unregisterBackgroundPush(api);
        stopCompletionNotifications();
        saveSetting('off');
        show(mode);
        toast(ui('Đã tắt thông báo hoàn tất.'));
        return;
      }
      // Request immediately: the browser requires a direct user gesture.
      if (await Notification.requestPermission() !== 'granted') {
        toast(ui('Chưa cấp quyền thông báo. Kiểm tra cài đặt của trình duyệt.'));
        return;
      }
      if ('PushManager' in globalThis) {
        try {
          await registerBackgroundPush(api);
          stopCompletionNotifications();
          saveSetting('push');
          show(mode);
          toast(ui('Đã bật thông báo nền, kể cả khi đóng tab.'));
          return;
        } catch {}
      }
      saveSetting('local');
      try { await startCompletionNotifications(api); }
      catch (error) { saveSetting('off'); throw error; }
      show(mode);
      toast(ui('Đã bật thông báo hoàn tất. Giữ tab Agent Harbor mở để nhận thông báo.'));
    } catch (error) {
      toast(error.message);
    } finally { button.disabled = false; }
  };
  storageWatcher?.abort();
  storageWatcher = new AbortController();
  globalThis.addEventListener('storage', event => {
    if (event.key !== setting || !button.isConnected) return;
    mode = readSetting();
    show(mode);
    if (mode !== 'local') stopCompletionNotifications();
    else resumeLocal();
  }, { signal: storageWatcher.signal });
  return button;
}
