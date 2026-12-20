import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { setTimeout as delay } from 'node:timers/promises';
import { createMonitor } from '../server/index.js';

const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/WZkAAAAASUVORK5CYII=';
const listen = async server => { await new Promise(resolve => server.listen(0, '127.0.0.1', resolve)); return server.address().port; };

test('two sessions sharing cwd isolate images and preview grants and block review decisions', async () => {
  const root = mkdtempSync('/tmp/tm-isolation-'), cwd = join(root, 'workspace'); mkdirSync(cwd);
  const pages = [createServer((_req, res) => res.end('FIRST_SESSION')), createServer((_req, res) => res.end('SECOND_SESSION'))];
  let monitor;
  try {
    const ports = await Promise.all(pages.map(listen));
    execFileSync('git', ['init', '-q', cwd]); writeFileSync(join(cwd, 'first.png'), Buffer.from(png, 'base64')); writeFileSync(join(cwd, 'second.png'), Buffer.from(png, 'base64'));
    const reserve = createServer(), port = await listen(reserve); await new Promise(resolve => reserve.close(resolve));
    monitor = await createMonitor({ port, dataDir: join(root, 'data'), usageHome: root, noVite: true });
    await new Promise(resolve => monitor.server.listen(port, '127.0.0.1', resolve));
    const origin = 'http://127.0.0.1:' + port, headers = { Origin: origin, Cookie: 'tm_session=' + monitor.store.login().token, 'Content-Type': 'application/json' };
    const call = async (path, method = 'GET', body) => { const response = await fetch(origin + '/api' + path, { method, headers, ...(body ? { body: JSON.stringify(body) } : {}) }); return { status: response.status, body: await response.json() }; };
    const first = monitor.terminals.create({ name: 'First', provider: 'shell', cwd }, 'agent', { command: process.execPath, args: ['-e', 'console.log("first.png");setInterval(()=>{},1000)'] });
    const second = monitor.terminals.create({ name: 'Second', provider: 'shell', cwd }, 'agent', { command: process.execPath, args: ['-e', 'console.log("second.png");setInterval(()=>{},1000)'] });
    const upload = await call('/images', 'POST', { scopeId: first.id, name: 'first-only.png', dataUrl: 'data:image/png;base64,' + png }); assert.equal(upload.status, 201);
    for (let n = 0; n < 50; n++) { if ((await call('/images?scopeId=' + first.id)).body.images.some(image => image.name === 'first.png')) break; await delay(20); }
    const own = (await call('/images?scopeId=' + first.id)).body.images, other = (await call('/images?scopeId=' + second.id)).body.images;
    assert.deepEqual(new Set(own.map(image => image.name)), new Set(['first.png', 'first-only.png']));
    assert.deepEqual(other.map(image => image.name), ['second.png']);
    assert.notEqual((await call('/images/read?scopeId=' + second.id + '&source=' + encodeURIComponent(upload.body.source))).status, 200);
    assert.notEqual((await call('/images/read?scopeId=' + second.id + '&source=first.png')).status, 200);
    for (const session of [first, second]) {
      const endpoint = '/session-tools/' + session.id + '/changes';
      const review = await call(endpoint);
      assert.equal(review.status, 200);
      assert.equal(review.body.sharedWorkspace, true);
      assert.equal(review.body.decision, null);
      assert.equal((await call(endpoint, 'POST', { revision: review.body.revision, decision: 'approved' })).status, 409);
    }
    const grants = [];
    for (const [index, session] of [first, second].entries()) {
      const preview = await call('/session-tools/' + session.id + '/preview', 'POST', { url: 'http://localhost:' + ports[index] + '/' });
      assert.equal(preview.status, 200); grants.push(preview.body);
      assert.equal(await fetch(origin + preview.body.url).then(response => response.text()), index ? 'SECOND_SESSION' : 'FIRST_SESSION');
    }
    await call('/session-previews/' + grants[0].token, 'DELETE');
    assert.equal((await fetch(origin + grants[0].url)).status, 401);
    assert.equal(await fetch(origin + grants[1].url).then(response => response.text()), 'SECOND_SESSION');
  } finally {
    if (monitor) { for (const session of monitor.terminals.list()) monitor.terminals.remove(session.id); await monitor.close(); }
    await Promise.all(pages.map(server => new Promise(resolve => server.close(resolve))));
    rmSync(root, { recursive: true, force: true });
  }
});
