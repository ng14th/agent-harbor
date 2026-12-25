import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { get as httpGet } from 'node:http';
import { setTimeout as delay } from 'node:timers/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { test } from 'node:test';
import { createMonitor } from '../server/index.js';
import { binaryAttachmentChunk as chunk } from '../common/attachment-limits.js';
import { mediaByteRange } from '../server/modules/workspace/media-byte-range.js';
import { stageAttachment } from '../apps/admin/src/features/workspace/attachment-picker.js';

test('authenticated binary staging, commit, Range playback and discard', async () => {
  const reserved = createServer().listen(0, '127.0.0.1');
  await once(reserved, 'listening');
  const { port } = reserved.address();
  await new Promise(resolve => reserved.close(resolve));
  const root = mkdtempSync(join(tmpdir(), 'harbor-media-node-test-'));
  let monitor;
  async function start(binaryMedia) {
    monitor = await createMonitor({ port, dataDir: root, noVite: true, usageHome: root, binaryMedia, releaseFetch: async () => new Response(null, { status: 503 }) });
    await once(monitor.server.listen(port, '127.0.0.1'), 'listening');
  }
  await start(true);
  const base = 'http://127.0.0.1:' + port;
  let cookie;
  function call(path, { method = 'GET', body, headers = {}, anonymous } = {}) {
    return fetch(base + '/api' + path, { method, headers: { Origin: base, Connection: 'close', ...(anonymous || !cookie ? {} : { Cookie: cookie }), ...headers }, body }).catch(cause => { throw new Error(method + ' ' + path, { cause }); });
  }
  const json = (path, body) => call(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const raw = (id, offset, size, last, body, details = {}) => call('/attachments/stage-binary?' + new URLSearchParams({ id, offset, size, last, name: 'clip.mp4' }), { method: 'POST', body, ...details, headers: { 'Content-Type': 'application/octet-stream', ...details.headers } });
  async function parsed(res, status) {
    const value = await res.json();
    assert.equal(res.status, status, JSON.stringify(value)); return value;
  }
  try {
    const setup = await json('/setup', { username: 'fixture', password: 'media-pilot-fixture-pass' });
    cookie = setup.headers.getSetCookie()[0].split(';')[0];
    await parsed(setup, 201);
    const cwd = root;
    const first = await parsed(await json('/sessions', { name: 'First fixture', provider: 'shell', cwd }), 201);
    const other = await parsed(await json('/sessions', { name: 'Second fixture', provider: 'shell', cwd }), 201);
    const bytes = Buffer.alloc(chunk + 99);
    bytes.write('ftyp', 4);
    for (let i = chunk - 4; i < bytes.length; i++) bytes[i] = i % 251;
    const id = randomUUID();
    await parsed(await raw(id, 0, 16, 1, bytes.subarray(0, 16), { anonymous: true }), 401);
    await parsed(await raw(id, 0, 16, 1, bytes.subarray(0, 16), { headers: { Origin: 'https://example.invalid' } }), 403);
    await parsed(await raw(id, 0, bytes.length, 0, bytes), 413);
    const requests = [], progress = [];
    const api = async (path, options) => {
      requests.push(path);
      const res = await call(path, options);
      return parsed(res, 201);
    };
    api.binaryMedia = () => true;
    await stageAttachment(api, { name: 'clip.mp4', blob: new Blob([bytes]) }, id, new AbortController().signal, value => progress.push(value));
    assert.equal(requests.length, 2);
    assert.ok(requests.every(path => path.startsWith('/attachments/stage-binary?')));
    assert.deepEqual(progress, [0, 99, 100]);
    const staged = join(root, 'attachment-staging', id);
    await parsed(await raw(id, 0, bytes.length, 0, bytes.subarray(0, chunk)), 201);
    await parsed(await raw(id, chunk, bytes.length, 1, bytes.subarray(chunk)), 201);
    const corrupted = Buffer.from(bytes.subarray(chunk)); corrupted[0] ^= 1;
    await parsed(await raw(id, chunk, bytes.length, 1, corrupted), 409);
    assert.ok(readFileSync(join(staged, 'data', 'clip.mp4')).equals(bytes));
    const draftEndpoint='/attachments/stage/'+id+'/media';
    await parsed(await call(draftEndpoint,{anonymous:true}),401);
    const {items:[draftItem],rangeStreaming:draftRange}=await parsed(await call(draftEndpoint),200);
    assert.equal(draftRange,true); assert.equal(draftItem.key,'harbor-file:'+id);
    assert.equal(draftItem.size,bytes.length);assert.equal(Object.hasOwn(draftItem,'path'),false);
    const draftQuery=new URLSearchParams({key:draftItem.key,version:draftItem.version});
    await parsed(await call(draftEndpoint+'/stream?'+draftQuery,{anonymous:true}),401);
    const localDraftRange=await call(draftEndpoint+'/stream?'+draftQuery,{headers:{Range:'bytes=-13'}});
    assert.equal(localDraftRange.status,206);
    assert.ok(Buffer.from(await localDraftRange.arrayBuffer()).equals(bytes.subarray(-13)));
    const draftRead=await parsed(await call(draftEndpoint+'/read?'+new URLSearchParams({...Object.fromEntries(draftQuery),purpose:'preview',offset:0})),200);
    assert.ok(Buffer.from(draftRead.data,'base64').equals(bytes.subarray(0,draftRead.next)));
    await parsed(await call(draftEndpoint+'/read?'+new URLSearchParams({...Object.fromEntries(draftQuery),purpose:'reply',offset:0})),400);
    await parsed(await call(draftEndpoint+'/stream?'+new URLSearchParams({key:draftItem.key,version:'stale'})),409);
    const { items: [attachment] } = await parsed(await json('/attachments/commit', { scopeId: first.id, ids: [id] }), 201);
    assert.equal(existsSync(staged), false);
    await parsed(await call(draftEndpoint),404);
    assert.ok(readFileSync(attachment.path).equals(bytes));
    const medium = '/session-tools/' + first.id + '/media';
    const { items: [item], rangeStreaming } = await parsed(await call(medium), 200);
    assert.equal(rangeStreaming, true);
    assert.equal(item.path, '');
    const args = new URLSearchParams({ key: item.key, version: item.version });
    const stream = medium + '/stream?' + args;
    await parsed(await call(stream, { anonymous: true }), 401);
    await parsed(await call('/session-tools/' + other.id + '/media/stream?' + args), 404);
    const head = await call(stream, { method: 'HEAD' });
    assert.equal(head.status, 200);
    assert.equal(Number(head.headers.get('Content-Length')), bytes.length);
    assert.equal(head.headers.get('Accept-Ranges'), 'bytes');
    assert.equal(head.headers.get('Content-Type'), 'video/mp4');
    const interval = await call(stream, { headers: { Range: 'bytes=4194302-4194306' } });
    assert.equal(interval.status, 206);
    assert.equal(interval.headers.get('Content-Range'), 'bytes 4194302-4194306/' + bytes.length);
    assert.ok(Buffer.from(await interval.arrayBuffer()).equals(bytes.subarray(4194302, 4194307)));
    const suffix = await call(stream, { headers: { Range: 'bytes=-16' } });
    assert.equal(suffix.status, 206);
    assert.ok(Buffer.from(await suffix.arrayBuffer()).equals(bytes.subarray(-16)));
    const invalid = await call(stream, { headers: { Range: 'bytes=9000000-' } });
    assert.equal(invalid.status, 416);
    assert.equal(invalid.headers.get('Content-Range'), 'bytes */' + bytes.length);
    await parsed(await call(medium + '/stream?' + new URLSearchParams({ key: item.key, version: 'stale' })), 409);

    // Pause 12 streaming clients so no response can drain, then prove that a
    // 13th request is bounded and that aborts release permits.
    const pending = [];
    try {
      for (let i = 0; i < 12; i++) {
        const res = await new Promise((resolve, reject) => {
          const req = httpGet(base + '/api' + stream, { agent: false, headers: { Cookie: cookie, Range: 'bytes=0-' } }, resolve);
          req.on('error', reject);
          req.setTimeout(4000, () => req.destroy(new Error('range admission timed out')));
        });
        res.pause();
        pending.push(res);
        assert.equal(res.statusCode, 206);
      }
      const full = await call(stream, { headers: { Range: 'bytes=0-7' } });
      assert.equal(full.status, 429);
      assert.equal(full.headers.get('Retry-After'), '1');
      await full.arrayBuffer();
    } finally { for (const res of pending) res.destroy(); }
    let released;
    for (let i = 0; i < 40; i++) {
      released = await call(stream, { headers: { Range: 'bytes=0-7' } });
      await released.arrayBuffer();
      if (released.status === 206) break;
      await delay(10);
    }
    assert.equal(released.status, 206);

    const poster = medium + '/thumbnail?' + args;
    assert.equal((await call(poster, { anonymous: true })).status, 401);
    assert.equal((await call('/session-tools/' + other.id + '/media/thumbnail?' + args)).status, 404);
    assert.equal((await call(medium + '/thumbnail?' + new URLSearchParams({ key: item.key, version: 'old' }))).status, 409);
    assert.equal((await call(poster)).status, 204); // no configured video decoder
    const sharp = await import('sharp').then(module => module.default).catch(() => null);
    if (sharp) {
      const png = await sharp({ create: { width: 800, height: 400, channels: 3, background: 'red' } }).png().toBuffer();
      const photoId = randomUUID();
      await stageAttachment(api, { name: 'photo.png', blob: new Blob([png]) }, photoId, new AbortController().signal, () => {});
      await parsed(await json('/attachments/commit', { scopeId: first.id, ids: [photoId] }), 201);
      const photo = (await parsed(await call(medium), 200)).items.find(row => row.name === 'photo.png');
      const url = medium + '/thumbnail?' + new URLSearchParams({ key: photo.key, version: photo.version });
      const response = await call(url);
      assert.equal(response.headers.get('content-type'), 'image/jpeg');
      assert.equal(response.headers.get('cache-control'), 'private, no-store');
      const jpeg = Buffer.from(await response.arrayBuffer());
      assert.ok(jpeg.length <= 65536);
      assert.equal((await sharp(jpeg).metadata()).width, 256);
      assert.ok(Buffer.from(await (await call(url)).arrayBuffer()).equals(jpeg));
    }

    const discarded = randomUUID();
    await parsed(await raw(discarded, 0, bytes.length, 0, bytes.subarray(0, chunk)), 201);
    const incomplete = await json('/attachments/commit', { scopeId: first.id, ids: [discarded] });
    assert.equal(incomplete.status, 400);
    await incomplete.arrayBuffer();
    await parsed(await call('/attachments/stage/' + discarded, { method: 'DELETE' }), 200);
    assert.equal(existsSync(join(root, 'attachment-staging', discarded)), false);
    await parsed(await raw(discarded, chunk, bytes.length, 1, bytes.subarray(chunk)), 409);

    // A server restart with the optimization disabled leaves saved media
    // readable and compatible with both already-staged raw and legacy drafts.
    const rawDraft = randomUUID(), oldDraft = randomUUID(), small = bytes.subarray(0, 99);
    await parsed(await raw(rawDraft, 0, small.length, 1, small), 201);
    await parsed(await json('/attachments/stage', { id: oldDraft, device: 'client', kind: 'file', name: 'old.mp4', offset: 0, size: small.length, last: true, data: small.toString('base64') }), 201);
    await monitor.close(); monitor = null;
    await start(false);
    assert.equal((await parsed(await call(medium), 200)).rangeStreaming, false);
    await parsed(await call(stream), 404);
    await parsed(await raw(randomUUID(), 0, small.length, 1, small), 404);
    const saved = await parsed(await call(medium + '/read?' + new URLSearchParams({ key: item.key, version: item.version, purpose: 'preview' })), 200);
    assert.ok(Buffer.from(saved.data, 'base64').equals(bytes.subarray(0, saved.next)));
    const committed = await parsed(await json('/attachments/commit', { scopeId: first.id, ids: [rawDraft, oldDraft] }), 201);
    assert.equal(committed.items.length, 2);
    for (const item of committed.items) assert.ok(readFileSync(item.path).equals(small));
  } finally {
    for (const row of monitor?.terminals.list() || []) monitor.terminals.remove(row.id);
    await monitor?.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test('valid single ranges and unambiguous refusal', () => {
  assert.deepEqual(mediaByteRange(undefined, 12), { start: 0, end: 11 });
  assert.deepEqual(mediaByteRange('bytes=0-100', 12), { start: 0, end: 11 });
  assert.deepEqual(mediaByteRange('bytes=11-', 12), { start: 11, end: 11 });
  assert.deepEqual(mediaByteRange('bytes=-200', 12), { start: 0, end: 11 });
  for (const value of ['bytes=-', 'bytes=5-1', 'bytes=2-3,4-5', 'bytes=-0', 'items=0-1', 'bytes=12-']) assert.equal(mediaByteRange(value, 12), null);
});

test('browser upload uses identical legacy transport when raw support is missing', async () => {
  for (const capability of [false, true]) {
    const paths = [];
    const api = async (path, options) => {
      paths.push(path);
      if (path.startsWith('/attachments/stage-binary')) throw Object.assign(new Error('Not available'), { code: 'API_NOT_FOUND' });
      assert.equal(JSON.parse(options.body).data, 'YWJj');
      return {};
    };
    api.binaryMedia = () => capability;
    await stageAttachment(api, { name: 'x.bin', blob: new Blob(['abc']) }, randomUUID(), new AbortController().signal, () => {});
    assert.equal(paths.length, capability ? 2 : 1);
    assert.equal(paths.at(-1), '/attachments/stage');
  }
});


test('browser repeats exactly the same raw chunk after a lost acknowledgement', async () => {
  const calls = [];
  const api = async (path, options) => {
    calls.push([path, Buffer.from(await options.body.arrayBuffer())]);
    if (calls.length === 1) throw Object.assign(new Error('Network response lost'), { code: 'NETWORK_ERROR' });
    return {};
  };
  api.binaryMedia = () => true;
  const progress = [];
  await stageAttachment(api, { name: 'x.bin', blob: new Blob(['abc']) }, randomUUID(), new AbortController().signal, n => progress.push(n));
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[0], calls[1]);
  assert.deepEqual(progress, [0, 100]);
});

test('binary drafts expire after 30 minutes and published audio remains readable in archive', async () => {
  const { createSessionAttachments } = await import('../server/modules/workspace/session-attachments.js');
  const { createSessionMedia } = await import('../server/modules/workspace/session-media.js');
  const root = mkdtempSync(join(tmpdir(), 'harbor-audio-archive-'));
  try {
    const attachments = createSessionAttachments(root);
    const bytes = Buffer.from('RIFF0000WAVEtest');
    const stage = id => attachments.stageBinary({ id, bytes, offset: 0, last: true, size: bytes.length, name: 'demo.wav' });
    const draft = randomUUID(), saved = randomUUID();
    await stage(draft);
    await stage(saved);
    attachments.publish('one', [saved]);
    attachments.reap(Date.now() + 29 * 60_000);
    const temp = join(root, 'attachment-staging', draft);
    assert.ok(existsSync(temp));
    attachments.reap(Date.now() + 31 * 60_000);
    assert.ok(!existsSync(temp));
    const media = createSessionMedia(() => ({ key: 'one', archived: true }), {}, root);
    const [item] = (await media.list('one')).items;
    const file = await media.openStream('one', item.key, item.version);
    try { assert.deepEqual(await file.handle.readFile(), bytes); }
    finally { await file.handle.close(); }
  } finally { rmSync(root, { recursive: true, force: true }); }
});
