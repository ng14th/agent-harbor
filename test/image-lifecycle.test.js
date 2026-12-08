import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { createServer } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';
import { createMonitor } from '../server/index.js';

const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/WZkAAAAASUVORK5CYII=';
test('ending a terminal removes its image files immediately and external stops are swept without touching other sessions or project files', async () => {
  const directory = mkdtempSync('/tmp/tm-image-end-'), cwd = join(directory, 'workspace'); mkdirSync(cwd);
  const reserve = createServer(); await new Promise(resolve => reserve.listen(0, '127.0.0.1', resolve)); const port = reserve.address().port; await new Promise(resolve => reserve.close(resolve));
  const monitor = await createMonitor({ port, dataDir: join(directory, 'data'), usageHome: directory, noVite: true });
  await new Promise(resolve => monitor.server.listen(port, '127.0.0.1', resolve));
  const origin = 'http://127.0.0.1:' + port, cookie = 'tm_session=' + monitor.store.login().token;
  const request = async (path, method, body) => { const response = await fetch(origin + '/api' + path, { method, headers: { Origin: origin, Cookie: cookie, 'Content-Type': 'application/json', Connection: 'close' }, ...(body ? { body: JSON.stringify(body) } : {}) }); return { status: response.status, body: await response.json() }; };
  try {
    const account = monitor.accounts.create({ provider: 'claude', name: 'Image fixture' });
    const launch = () => monitor.terminals.create({ provider: 'claude', name: 'Image session', accountId: account.id, cwd }, 'agent', { command: process.execPath, args: ['-e', 'setInterval(()=>{},1000)'] });
    const first = launch(), second = launch();
    const upload = async id => (await request('/images', 'POST', { scopeId: id, dataUrl: 'data:image/png;base64,' + png })).body;
    const imageA = await upload(first.id), imageB = await upload(second.id);
    const fileBody = { scopeId: first.id, name: 'notes.txt', dataUrl: 'data:text/plain;base64,' + Buffer.from('fixture'.repeat(5000)).toString('base64') };
    const file = await request('/files', 'POST', fileBody);
    assert.equal(file.status, 201); assert.ok(existsSync(file.body.path));
    assert.equal((await request('/files', 'POST', { ...fileBody, scopeId: 'missing' })).status, 404);
    assert.equal((await request('/files', 'POST', { ...fileBody, dataUrl: 'invalid' })).status, 400);
    const anonymous = await fetch(origin + '/api/files', { method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json', Connection: 'close' }, body: JSON.stringify(fileBody) });
    assert.equal(anonymous.status, 401); await anonymous.arrayBuffer();
    assert.ok(existsSync(imageA.path) && existsSync(imageB.path));
    const projectImage = join(cwd, 'keep-project.png'); writeFileSync(projectImage, Buffer.from(png, 'base64'));
    const stopped = await request('/sessions/' + first.id, 'DELETE'); assert.equal(stopped.status, 200);
    assert.ok(stopped.body.imageScopeIds.includes(first.id));
    assert.ok(!existsSync(imageA.path)); assert.ok(existsSync(imageB.path)); assert.ok(existsSync(projectImage));
    assert.ok(!existsSync(file.body.path));
    monitor.terminals.remove(second.id);
    for (let i = 0; i < 100 && existsSync(imageB.path); i++) await delay(60);
    assert.ok(!existsSync(imageB.path)); assert.ok(existsSync(projectImage));
  } finally { for (const session of monitor.terminals.list()) monitor.terminals.remove(session.id); await monitor.close(); rmSync(directory, { recursive: true, force: true }); }
});
