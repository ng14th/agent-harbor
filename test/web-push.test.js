import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createECDH, randomBytes } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:net';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { createMonitor } from '../server/index.js';
import { createWebPush, validPushEndpoint } from '../server/modules/notifications/web-push.js';
import webPush from 'web-push';

function subscription(endpoint = 'https://fcm.googleapis.com/fcm/send/harbor-test') {
  const client = createECDH('prime256v1');
  return { endpoint, keys: { p256dh: client.generateKeys().toString('base64url'), auth: randomBytes(16).toString('base64url') } };
}
const fakeStore = () => {
  const state = new Map();
  return { get: key => state.has(key) ? structuredClone(state.get(key)) : undefined, set: (key, value) => state.set(key, structuredClone(value)) };
};

test('standard vendor endpoints only; localhost, credentials and lookalike hosts are refused', () => {
  for (const url of ['https://web.push.apple.com/device/x', 'https://fcm.googleapis.com/fcm/send/x', 'https://updates.push.services.mozilla.com/wpush/v2/x']) assert.equal(validPushEndpoint(url), true);
  for (const url of ['http://fcm.googleapis.com/x', 'https://127.0.0.1/x', 'https://web.push.apple.com.evil.test/x', 'https://a:b@web.push.apple.com/x', 'https://web.push.apple.com:8443/x', 'https://web.push.apple.com/x#bad']) assert.equal(validPushEndpoint(url), false);
  const service = createWebPush(fakeStore());
  assert.throws(() => service.subscribe({ subscription: { ...subscription(), keys: { auth: 'abc', p256dh: 'abc' } } }, 'owner'), { status: 400 });
});

test('the transport gets only opaque, encrypted notification data; targets and dedup survive restart', async () => {
  let clock = 1_000_000;
  const store = fakeStore(), captured = [];
  const deliver = (sub, body, options) => {
    const wire = webPush.generateRequestDetails(sub, body, options);
    assert.equal(wire.headers['Content-Encoding'], 'aes128gcm');
    assert.equal(wire.body.includes(Buffer.from(body)), false);
    assert.doesNotMatch(JSON.stringify(wire.headers), /private-session|secret result/);
    captured.push(JSON.parse(body));
  };
  const config = { now: () => clock, deliver };
  const service = createWebPush(store, config);
  const sub = subscription();
  service.subscribe({ subscription: sub, language: 'vi' }, 'owner');
  const event = { kind: 'team', id: 'private-session', serverId: 'local', at: ++clock, tag: 'team-local-test-tag', body: 'secret result',
    sessionTitle: 'Website launch', agentName: 'Mai', provider: 'codex', response: 'First line\nSecond line\nThird line\nFourth line' };
  await service.publish([{ ...event, at: clock - 10 }, event]);
  assert.equal(captured.length, 1);
  const [payload] = captured;
  assert.deepEqual(Object.keys(payload).sort(), ['body', 'handle', 'tag', 'title']);
  assert.match(payload.handle, /^[A-Za-z0-9_-]{32}$/);
  assert.equal(payload.title, 'Website launch · Mai (Codex)');
  assert.equal(payload.body, 'First line\nSecond line\nThird line...');
  assert.doesNotMatch(JSON.stringify(payload), /private-session|secret result|team-local-test-tag/);
  const restarted = createWebPush(store, config);
  assert.deepEqual(restarted.key(), service.key());
  assert.deepEqual(restarted.resolve(payload.handle), { kind: 'team', id: 'private-session', serverId: 'local' });
  await restarted.publish([event]);
  assert.equal(captured.length, 1);
  restarted.logout('owner');
  assert.equal(restarted.enabled, false);
  clock += 8 * 24 * 60 * 60_000;
  assert.equal(restarted.resolve(payload.handle), null);
});

test('revoked subscriptions are pruned without disturbing other devices', async () => {
  let clock = 1_000_000;
  const endpoints = [], store = fakeStore();
  const bad = 'https://fcm.googleapis.com/fcm/send/gone';
  const service = createWebPush(store, { now: () => clock, deliver: async sub => {
    endpoints.push(sub.endpoint);
    if (sub.endpoint === bad) throw Object.assign(new Error('gone'), { statusCode: 410 });
  } });
  service.subscribe({ subscription: subscription(bad) }, 'a');
  service.subscribe({ subscription: subscription() }, 'b');
  const event = { kind: 'agent', id: 'fixture', serverId: 'local', at: ++clock, tag: 'one' };
  await service.publish([event]);
  await service.publish([{ ...event, tag: 'two' }]);
  assert.equal(endpoints.filter(endpoint => endpoint === bad).length, 1);
  assert.equal(endpoints.length, 3);
});

test('authenticated Web Push works without browser polling and opens an exact fixture session after login', async () => {
  const root = mkdtempSync(join(tmpdir(), 'harbor-web-push-'));
  const reservation = createServer();
  await new Promise(resolve => reservation.listen(0, '127.0.0.1', resolve));
  const { port } = reservation.address();
  await new Promise(resolve => reservation.close(resolve));
  const captured = [];
  const monitor = await createMonitor({ dataDir: root, usageHome: root, port, noVite: true, deliverWebPush: (_sub, body) => captured.push(JSON.parse(body)) });
  await new Promise(resolve => monitor.server.listen(port, '127.0.0.1', resolve));
  const origin = 'http://127.0.0.1:' + port, cookie = 'tm_session=' + monitor.store.login().token;
  function request(path, { auth = true, method = 'GET', body } = {}) {
    return fetch(origin + '/api/push/' + path, { method, headers: {
      Cookie: auth ? cookie : '', Origin: origin, 'Content-Type': 'application/json', Connection: 'close',
    }, ...(body ? { body: JSON.stringify(body) } : {}) });
  }
  try {
    assert.equal((await request('key', { auth: false })).status, 401);
    assert.match((await (await request('key')).json()).publicKey, /^[A-Za-z0-9_-]{87}$/);
    const shell = monitor.terminals.create({ name: 'Fixture private name', provider: 'shell', cwd: root });
    const sub = subscription();
    assert.equal((await request('subscriptions', { method: 'POST', body: { subscription: sub } })).status, 201);
    // The server has an immediate baseline scan at subscribe. No open app is needed thereafter.
    await delay(600);
    execFileSync(monitor.terminals.tmux, [...monitor.terminals.baseArgs, 'send-keys', '-t', shell.id, 'exit', 'Enter']);
    for (let i = 0; i < 60 && !captured.length; i++) await delay(100);
    assert.equal(captured.length, 1);
    assert.equal(captured[0].title, 'Fixture private name · Shell');
    assert.ok(!JSON.stringify(captured[0]).includes(shell.id));
    const path = 'target/' + captured[0].handle;
    assert.equal((await request(path, { auth: false })).status, 401);
    assert.deepEqual(await (await request(path)).json(), { kind: 'terminal', id: shell.id, serverId: 'local' });
    // Explicit test targets only the current authenticated browser, never a completion record.
    const foreignCookie = 'tm_session=' + monitor.store.login().token;
    const testRequest = (cookieValue, requestOrigin = origin) => fetch(origin + '/api/push/test', {
      method: 'POST', headers: { Cookie: cookieValue, Origin: requestOrigin, 'Content-Type': 'application/json', Connection: 'close' },
      body: JSON.stringify({ endpoint: sub.endpoint }),
    });
    assert.equal((await testRequest('')).status, 401);
    assert.equal((await testRequest(cookie, 'https://foreign.example')).status, 403);
    assert.equal((await testRequest(foreignCookie)).status, 409);
    const noticesBefore = monitor.store.get('webPushNotices');
    assert.deepEqual(await (await testRequest(cookie)).json(), { accepted: true });
    assert.equal(captured.length, 2);
    assert.equal(captured.at(-1).kind, 'test');
    assert.equal(captured.at(-1).handle, undefined);
    assert.deepEqual(monitor.store.get('webPushNotices'), noticesBefore);
    assert.equal((await testRequest(cookie)).status, 429);
    assert.equal((await request('subscriptions', { method: 'DELETE', body: { endpoint: sub.endpoint } })).status, 200);
  } finally {
    for (const row of monitor.terminals.list()) monitor.terminals.remove(row.id);
    await monitor.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test('test notification requires readiness, rejects foreign and missing subscriptions, rate limits and sanitizes provider failures', async () => {
  let clock = 1_000_000;
  const store = fakeStore(), sent = [];
  const subA = subscription('https://fcm.googleapis.com/fcm/send/test-a'), subB = subscription('https://web.push.apple.com/device/test-b');
  let providerStatus = 0;
  const service = createWebPush(store, { now: () => clock, deliver: async (sub, body, options) => {
    if (providerStatus) throw Object.assign(new Error('private provider payload'), { statusCode: providerStatus });
    const wire = webPush.generateRequestDetails(sub, body, options);
    assert.equal(wire.headers['Content-Encoding'], 'aes128gcm');
    sent.push({ endpoint: sub.endpoint, body: JSON.parse(body) });
  } });
  await assert.rejects(service.testNotification(subA.endpoint, 'a'), { status: 409 });
  service.subscribe({ subscription: subA, language: 'vi' }, 'a');
  service.subscribe({ subscription: subB }, 'b');
  await assert.rejects(service.testNotification(subB.endpoint, 'a'), { status: 409 });
  await assert.rejects(service.testNotification('https://foreign.example/a', 'a'), { status: 400 });
  assert.deepEqual(await service.testNotification(subA.endpoint, 'a'), { accepted: true });
  assert.deepEqual(sent.map(x => x.endpoint), [subA.endpoint]);
  assert.deepEqual(Object.keys(sent[0].body).sort(), ['body','kind','tag','title']);
  assert.match(sent[0].body.body, /Thông báo thử/);
  await assert.rejects(service.testNotification(subA.endpoint, 'a'), { status: 429 });
  assert.deepEqual(await service.testNotification(subB.endpoint, 'b'), { accepted: true });
  assert.match(sent[1].body.body, /test notification/);
  assert.equal(store.get('webPushNotices'), undefined);
  clock += 30_000;
  providerStatus = 410;
  await assert.rejects(service.testNotification(subA.endpoint, 'a'), { status: 409 });
  clock += 30_000;
  providerStatus = 500;
  await assert.rejects(service.testNotification(subA.endpoint, 'a'), error => error.status === 502 && !error.message.includes('private'));
});
