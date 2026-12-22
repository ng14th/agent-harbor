import { createHash, ECDH, randomBytes } from 'node:crypto';
import webPush from 'web-push';
import { completionCopy } from './content.js';

const allowedHosts = new Set([
  'fcm.googleapis.com',
  'updates.push.services.mozilla.com',
  'web.push.apple.com',
]);
const maxAge = 5 * 60_000;
const linkLifetime = 7 * 24 * 60 * 60_000;
const hash = value => createHash('sha256').update(value).digest('base64url');
const fail = (status, message) => Object.assign(new Error(message), { status });

export function validPushEndpoint(value) {
  if (typeof value !== 'string' || value.length > 2048 || value.trim() !== value || /[\u0000-\u001f\u007f]/.test(value)) return false;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.port && !url.username && !url.password && !url.hash && url.pathname !== '/' &&
      (allowedHosts.has(url.hostname) || url.hostname.endsWith('.push.apple.com'));
  } catch { return false; }
}
function keyBytes(key, length) {
  if (typeof key !== 'string' || !/^[A-Za-z0-9_-]+={0,2}$/.test(key)) return null;
  const bytes = Buffer.from(key, 'base64url');
  return bytes.length === length ? bytes : null;
}
function parseSubscription(input) {
  const { endpoint, keys } = input || {};
  const p256dh = keyBytes(keys?.p256dh, 65), auth = keyBytes(keys?.auth, 16);
  if (!validPushEndpoint(endpoint) || !p256dh || p256dh[0] !== 4 || !auth) return null;
  try { ECDH.convertKey(p256dh, 'prime256v1'); } catch { return null; }
  return { endpoint: new URL(endpoint).href, keys: { p256dh: p256dh.toString('base64url'), auth: auth.toString('base64url') } };
}

export function createWebPush(store, { now = Date.now, deliver = webPush.sendNotification.bind(webPush), subject = process.env.PUSH_VAPID_SUBJECT || 'https://github.com/ng14th/agent-harbor' } = {}) {
  let keys = store.get('webPushKeys');
  let subscriptions = store.get('webPushSubscriptions') || [];
  let notices = store.get('webPushNotices') || [];
  const attempts = new Map();
  const testAttempts = new Map();
  const saveSubscriptions = () => store.set('webPushSubscriptions', subscriptions);
  const saveNotices = () => store.set('webPushNotices', notices);
  function key() {
    if (!keys) { keys = webPush.generateVAPIDKeys(); store.set('webPushKeys', keys); }
    return { publicKey: keys.publicKey };
  }
  function subscribe(input, authToken) {
    const subscription = parseSubscription(input?.subscription);
    if (!subscription) throw fail(400, 'Đăng ký Web Push không hợp lệ hoặc trình duyệt chưa được hỗ trợ.');
    key();
    const previous = subscriptions.find(row => row.subscription.endpoint === subscription.endpoint);
    if (!previous && subscriptions.length >= 20) throw fail(409, 'Tối đa 20 thiết bị nhận thông báo.');
    subscriptions = subscriptions.filter(row => row !== previous);
    subscriptions.push({ subscription, since: previous?.since ?? now(), language: input.language === 'vi' ? 'vi' : 'en', authKey: hash(authToken) });
    saveSubscriptions();
  }
  function remove(endpoint) {
    if (!validPushEndpoint(endpoint)) return;
    const remaining = subscriptions.filter(row => row.subscription.endpoint !== new URL(endpoint).href);
    if (remaining.length !== subscriptions.length) { subscriptions = remaining; saveSubscriptions(); }
  }
  function logout(authToken) {
    if (!authToken) return;
    const remaining = subscriptions.filter(row => row.authKey !== hash(authToken));
    if (remaining.length !== subscriptions.length) { subscriptions = remaining; saveSubscriptions(); }
  }
  function resolve(handle) {
    if (!/^[A-Za-z0-9_-]{32}$/.test(handle)) return null;
    const item = notices.find(item => item.handle === handle && item.expiresAt > now());
    return item ? item.destination : null;
  }
  async function testNotification(endpoint, authToken) {
    if (!validPushEndpoint(endpoint) || !authToken) throw fail(400, 'Đăng ký Web Push không hợp lệ.');
    const authKey = hash(authToken);
    const row = subscriptions.find(item => item.authKey === authKey && item.subscription.endpoint === new URL(endpoint).href);
    if (!row || !keys) throw fail(409, 'Thiết bị này chưa đăng ký Web Push. Hãy bật lại thông báo.');
    const at = now();
    for (const [id, expires] of testAttempts) if (expires <= at) testAttempts.delete(id);
    const limits = ['auth:' + authKey, 'endpoint:' + hash(row.subscription.endpoint)];
    if (limits.some(id => testAttempts.has(id))) throw fail(429, 'Vui lòng đợi 30 giây trước khi thử lại.');
    for (const id of limits) testAttempts.set(id, at + 30_000);
    const vi = row.language === 'vi';
    const payload = JSON.stringify({ kind: 'test', title: 'Agent Harbor', body: vi ? 'Thông báo thử từ Agent Harbor.' : 'This is a test notification from Agent Harbor.', tag: 'harbor-test' });
    try {
      await deliver(row.subscription, payload, { TTL: 60, timeout: 5000, topic: 'harbor-test', vapidDetails: { subject, ...keys } });
    } catch (error) {
      if ([404, 410].includes(error.statusCode)) throw fail(409, 'Đăng ký Web Push đã hết hạn. Hãy tắt rồi bật lại thông báo.');
      throw fail(502, 'Dịch vụ Web Push chưa chấp nhận thông báo thử. Vui lòng thử lại.');
    }
    return { accepted: true };
  }
  async function publish(events) {
    if (!subscriptions.length) return;
    const at = now();
    let changed = false;
    const current = notices.filter(item => item.expiresAt > at);
    if (notices.length !== current.length) { notices = current; changed = true; }
    for (const [id, attempt] of attempts) if (attempt.expiresAt <= at) attempts.delete(id);
    let processed = 0;
    for (const event of events) {
      if (event.at < at - maxAge || event.at > at + 1000) continue;
      let notice = notices.find(item => item.eventTag === event.tag);
      const recipients = subscriptions.filter(row => {
        const endpointKey = hash(row.subscription.endpoint);
        return row.since <= event.at && validPushEndpoint(row.subscription.endpoint) &&
          !notice?.sent.includes(endpointKey) && (attempts.get(event.tag + ':' + endpointKey)?.retryAt || 0) <= at;
      });
      if (!recipients.length) continue;
      if (++processed > 8) break;
      if (!notice) {
        notice = {
          eventTag: event.tag, handle: randomBytes(24).toString('base64url'), expiresAt: at + linkLifetime,
          destination: { kind: event.kind, id: event.id, serverId: event.serverId }, sent: [],
        };
        notices = [...notices.slice(-1023), notice];
        saveNotices(); // Store the click target before a device can receive it.
      }
      await Promise.all(recipients.map(async row => {
        const endpointKey = hash(row.subscription.endpoint);
        const attemptKey = event.tag + ':' + endpointKey;
        attempts.set(attemptKey, { retryAt: at + 30_000, expiresAt: event.at + maxAge });
        const tag = hash(notice.handle).slice(0, 24);
        const payload = JSON.stringify({ handle: notice.handle, ...completionCopy(event, row.language), tag });
        try {
          await deliver(row.subscription, payload, { TTL: 900, timeout: 5000, topic: tag, vapidDetails: { subject, ...keys } });
          notice.sent.push(endpointKey); changed = true;
        } catch (error) {
          if ([404, 410].includes(error.statusCode)) {
            if (subscriptions.includes(row)) remove(row.subscription.endpoint);
          }
        }
      }));
    }
    if (changed) saveNotices();
  }
  return { get enabled() { return subscriptions.length > 0; }, key, subscribe, remove, logout, resolve, publish, testNotification };
}
