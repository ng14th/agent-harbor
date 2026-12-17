import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { setTimeout as delay } from 'node:timers/promises';
import { previewFrameDecoder } from '../server/runtime/preview-frames.js';
import { pullPreview } from '../server/modules/servers/ssh-preview.js';
import { openPreviewResource, readPreviewResource } from '../server/modules/workspace/web-preview.js';
import { NativeRuntime, nativeBinary } from '../server/runtime/native-runtime.js';
import { createMonitor } from '../server/index.js';

async function listen(server, port = 0) {
  await new Promise(resolve => server.listen(port, '127.0.0.1', resolve));
  return server.address().port;
}

test('negotiated frame decoder handles arbitrary packet boundaries, Unicode, LF and raw bytes', () => {
  const raw = Buffer.from([255, 0, 10, 128, 1]);
  const line = message => Buffer.from(JSON.stringify(message) + '\n');
  const before = { event: 'ssh-message', message: { value: 'Việt 🦀' } };
  const header = { event: 'ssh-preview-bytes', connection: 'one', id: '123', length: raw.length };
  const wire = Buffer.concat([line(before), line(header), raw, line(before)]);
  for (let split = 1; split <= wire.length; split++) {
    const seen = [];
    const decode = previewFrameDecoder(message => seen.push(message), () => assert.fail('invalid frame'));
    decode(wire.subarray(0, split)); decode(wire.subarray(split));
    assert.deepEqual(seen, [before, { event: 'ssh-message', connection: 'one', message: { id: '123', result: raw } }, before]);
  }
  const window = Buffer.alloc(256 * 1024, 255), received = [];
  const windowDecoder = previewFrameDecoder(message => received.push(message), () => assert.fail('negotiated window rejected'), () => true);
  windowDecoder(line({ ...header, length: window.length }));
  windowDecoder(window.subarray(0, 12345)); windowDecoder(window.subarray(12345));
  assert.deepEqual(received[0].message.result, window);
  for (const length of [0, -1, 65537, 0.1]) {
    let closed = false;
    previewFrameDecoder(() => assert.fail(), () => { closed = true; })(line({ ...header, length }));
    assert.equal(closed, true);
  }
});

test('stream negotiation, one outstanding pull, cancellation, no replay and no extra cancel for text', async () => {
  for (const link of [{}, { previewV1: true }, { native: { previewV1: true } }]) {
    assert.equal(await pullPreview(link, 'tm-1', {}, new AbortController().signal), null);
  }
  const calls = [];
  const controller = new AbortController();
  const link = {
    previewV1: true, native: { previewV1: true },
    send: msg => calls.push(msg.type),
    request: async type => {
      calls.push(type);
      if (type === 'preview-open-v1') return { status: 200, contentType: 'image/png', binary: true, length: 2 };
      return Buffer.from([1]);
    },
  };
  const result = await pullPreview(link, 'tm-1', {}, controller.signal);
  assert.deepEqual(calls, ['preview-open-v1']);
  await result.stream.next();
  assert.deepEqual(calls, ['preview-open-v1', 'preview-read-v1']);
  controller.abort(); await result.stream.return();
  assert.deepEqual(calls, ['preview-open-v1', 'preview-read-v1', 'preview-cancel-v1']);
  calls.length = 0;
  const plain = new AbortController();
  link.request = async () => ({ status: 200, contentType: 'text/html', body: '' });
  assert.equal((await pullPreview(link, 'tm-1', {}, plain.signal)).body, '');
  plain.abort(); assert.deepEqual(calls, []);
});

test('window negotiated on both peers reduces a full asset to 25 bounded pulls', async () => {
  const windowBytes = 256 * 1024;
  const length = 6 * 1024 * 1024;
  for (const [nativeWindow, workerWindow] of [[true, true], [true, false], [false, true]]) {
    const pulls = [];
    let remaining = length;
    const link = {
      previewV1: true, native: { previewV1: true, previewWindowV1: nativeWindow },
      send() { assert.fail('completed stream should not need cancellation'); },
      async request(type, { window }) {
        if (type === 'preview-open-v1') return { status: 200, contentType: 'image/png', binary: true, length, previewWindowV1: workerWindow };
        pulls.push(window === true);
        const count = Math.min(window ? windowBytes : 64 * 1024, remaining);
        remaining -= count;
        return Buffer.alloc(count);
      },
    };
    const { stream } = await pullPreview(link, 'tm-test', {}, new AbortController().signal);
    let bytes = 0;
    for await (const chunk of stream) bytes += chunk.length;
    assert.equal(bytes, length);
    if (nativeWindow && workerWindow) {
      assert.equal(pulls.length, 25);
      assert.deepEqual(pulls, [false, ...Array(24).fill(true)]);
    } else {
      assert.equal(pulls.length, 96);
      assert.ok(pulls.every(pull => !pull));
    }
  }
});

test('oversize/unknown-length and rewritten content remain buffered and capped; old API returns Base64', async () => {
  const server = createServer((req, res) => {
    if (req.url === '/large') return res.end(Buffer.alloc(6 * 1024 * 1024 + 1));
    if (req.url === '/unknown') { res.write('a'); res.end('b'); return; }
    res.setHeader('Content-Type', 'image/svg+xml'); res.end('icon');
  });
  const port = await listen(server);
  const open = path => openPreviewResource({ port, path, method: 'GET' }, [], new AbortController().signal);
  try {
    assert.equal((await open('/unknown')).bytes.toString(), 'ab');
    assert.equal((await open('/svg')).bytes.toString(), 'icon');
    await assert.rejects(open('/large'), { status: 413 });
    assert.equal((await readPreviewResource({ port, path: '/svg', method: 'GET' })).body, Buffer.from('icon').toString('base64'));
  } finally { server.closeAllConnections(); server.close(); }
});

test('default Node → Go → SSH preview sends first bytes before EOF, cancels stalls and honors opt-out', { skip: process.platform === 'win32' }, async t => {
  const binary = nativeBinary('harbor-transport');
  if (!binary) return t.skip('Build the Go transport first');
  const old = process.env.HARBOR_PREVIEW_STREAM;
  delete process.env.HARBOR_PREVIEW_STREAM;
  t.after(() => { if (old === undefined) delete process.env.HARBOR_PREVIEW_STREAM; else process.env.HARBOR_PREVIEW_STREAM = old; });
  const probe = new NativeRuntime(binary, 'go-transport');
  try {
    await probe.ready;
    if (!probe.previewWindowV1) return t.skip('Rebuild harbor-transport for the default preview window protocol');
    assert.equal(probe.previewV1, true);
  } finally { probe.close(); }

  const root = mkdtempSync(join(tmpdir(), 'ah-preview-'));
  const payload = Buffer.alloc(768 * 1024 + 3);
  for (let i = 0; i < payload.length; i++) payload[i] = i % 256;
  let closed = false, hits = 0;
  const web = createServer((req, res) => {
    hits++;
    res.setHeader('Content-Type', 'image/png');
    res.setHeader('Set-Cookie', 'must-not-pass=1');
    res.setHeader('Content-Length', payload.length);
    if (req.url === '/stall') {
      res.on('close', () => { closed = true; }); res.write(payload.subarray(0, 1024));
    } else res.end(payload);
  });
  let monitor, session, base, headers;
  try {
    const port = await listen(web);
    const reserve = createServer(), gateway = await listen(reserve);
    await new Promise(resolve => reserve.close(resolve));
    const ssh = join(root, 'ssh'), cwd = join(root, 'workspace'); mkdirSync(cwd);
    writeFileSync(ssh, '#!/bin/sh\n' +
      'export HOME=' + JSON.stringify(root) + ' WORKSPACE_ROOT=' + JSON.stringify(cwd) + ' DATA_DIR=' + JSON.stringify(join(root, 'remote')) + ' SHELL=/bin/sh\n' +
      'exec ' + JSON.stringify(process.execPath) + ' ' + JSON.stringify(resolve('server/ssh-worker.js')) + '\n', { mode: 0o700 });
    monitor = await createMonitor({ port: gateway, dataDir: join(root, 'gateway'), usageHome: root, noVite: true, sshCommand: ssh });
    await listen(monitor.server, gateway);
    base = 'http://127.0.0.1:' + gateway;
    headers = { Origin: base, Cookie: 'tm_session=' + monitor.store.login().token, 'Content-Type': 'application/json' };
    const post = async (path, body) => {
      const response = await fetch(base + '/api/' + path, { headers, method: 'POST', body: JSON.stringify(body) });
      const result = await response.json(); assert.ok(response.ok, result.error); return result;
    };
    const profile = await post('servers', { name: 'Test', host: 'fixture', appPath: resolve('.') });
    headers['X-Harbor-Server'] = profile.id;
    session = await post('sessions', { provider: 'shell', name: 'Preview', cwd });
    const grant = await post('session-tools/' + session.id + '/preview', { url: 'http://localhost:' + port + '/' });
    const stalled = await fetch(base + grant.url + 'stall', { signal: AbortSignal.timeout(5000) });
    assert.equal(stalled.status, 200); assert.equal(stalled.headers.get('set-cookie'), null);
    const reader = stalled.body.getReader();
    assert.deepEqual(Buffer.from((await reader.read()).value), payload.subarray(0, 1024));
    // Interleave another transfer on the same link while a pull is waiting.
    const normal = await fetch(base + grant.url + 'image');
    assert.deepEqual(Buffer.from(await normal.arrayBuffer()), payload);
    await reader.cancel();
    for (let n = 0; n < 100 && !closed; n++) await delay(20);
    assert.equal(closed, true, 'preview cancel reached the upstream');
    assert.equal(hits, 2, 'no implicit retry or replay');
    process.env.HARBOR_PREVIEW_STREAM = '0';
    const disabled = new NativeRuntime(binary, 'go-transport');
    try {
      await disabled.ready;
      assert.equal(disabled.previewV1, false);
      assert.equal(disabled.previewWindowV1, false);
    } finally { disabled.close(); }
    const buffered = await fetch(base + grant.url + 'image');
    assert.deepEqual(Buffer.from(await buffered.arrayBuffer()), payload);
    assert.equal(hits, 3, 'explicit opt-out still serves the same bytes');
    delete process.env.HARBOR_PREVIEW_STREAM;
    await fetch(base + '/api/sessions/' + session.id, { method: 'DELETE', headers });
    session = null;
    assert.equal((await fetch(base + grant.url + 'image')).status, 404);
    assert.equal(hits, 3, 'missing session cannot reach the preview server');
  } finally {
    web.closeAllConnections(); web.close();
    if (monitor) {
      if (session) await fetch(base + '/api/sessions/' + session.id, { method: 'DELETE', headers }).catch(() => {});
      await monitor.close();
    }
    rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});
