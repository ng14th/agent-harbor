import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, realpathSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { createServer } from 'node:net';
import { execFileSync } from 'node:child_process';
import { WebSocket } from 'ws';
import { createMonitor } from '../server/index.js';
import { hibernateAfter, removeAfter } from '../server/modules/terminals/terminal-lifecycle.js';

test('authenticated HTTP/WS lifecycle retains attachments during hibernation and removes the entire expired session', async () => {
  const directory = realpathSync(mkdtempSync('/tmp/tm-idle-api-'));
  const reservation = createServer(); await new Promise(resolve => reservation.listen(0, '127.0.0.1', resolve));
  const port = reservation.address().port; await new Promise(resolve => reservation.close(resolve));
  let clock = Date.now(), ws;
  const monitor = await createMonitor({ port, dataDir: directory, usageHome: directory, noVite: true, terminalClock: () => clock });
  await new Promise(resolve => monitor.server.listen(port, '127.0.0.1', resolve));
  const origin = `http://localhost:${port}`, login = monitor.store.login(), cookie = 'tm_session=' + login.token;
  async function request(path, method = 'GET', body, authenticated = true) {
    const response = await fetch(origin + '/api' + path, { method, headers: { Origin: origin, Cookie: authenticated ? cookie : '', 'Content-Type': 'application/json', Connection: 'close' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    return { status: response.status, body: await response.json() };
  }
  try {
    const created = await request('/sessions', 'POST', { name: 'HTTP idle fixture', provider: 'shell', cwd: directory });
    assert.equal(created.status, 201); const id = created.body.id;
    const file = await request('/files', 'POST', { scopeId: id, name: 'fixture.txt', dataUrl: 'data:text/plain;base64,aGVsbG8=' });
    assert.equal(file.status, 201); assert.ok(existsSync(file.body.path));
    ws = new WebSocket(`ws://localhost:${port}/terminal/${id}`, { headers: { Cookie: cookie, Origin: origin } });
    const messages = []; ws.on('message', data => messages.push(JSON.parse(data.toString())));
    await new Promise((resolve, reject) => { ws.once('open', resolve); ws.once('error', reject); });
    await new Promise(resolve => setTimeout(resolve, 400));
    monitor.sweepTerminals(); clock += hibernateAfter;
    assert.deepEqual(monitor.sweepTerminals(), [{ id, action: 'hibernate' }]);
    await new Promise(resolve => { if (ws.readyState === WebSocket.CLOSED) resolve(); else ws.once('close', resolve); });
    assert.ok(messages.some(message => message.type === 'lifecycle' && message.action === 'hibernate'));
    assert.ok(existsSync(file.body.path));
    assert.equal((await request(`/sessions/${id}/history`, 'GET', undefined, false)).status, 401);
    assert.equal((await request(`/sessions/${id}/resume`, 'POST', {}, false)).status, 401);
    assert.equal((await request(`/sessions/${id}/history`)).status, 200);
    assert.equal(monitor.terminals.list()[0].status, 'hibernated');
    const resumed = await request(`/sessions/${id}/resume`, 'POST', {});
    assert.equal(resumed.status, 200); assert.equal(resumed.body.id, id);
    assert.equal((await request(`/sessions/${id}/resume`, 'POST', {})).status, 400);
    await new Promise(resolve => setTimeout(resolve, 200));
    assert.equal((await request(`/sessions/${id}/hibernate`, 'POST', {}, false)).status, 401);
    const forbidden = await fetch(origin + `/api/sessions/${id}/hibernate`, { method: 'POST', headers: { Origin: 'https://untrusted.invalid', Cookie: cookie } });
    assert.equal(forbidden.status, 403);
    assert.equal((await request('/sessions/missing/hibernate', 'POST', {})).status, 404);
    const sleeping = await request(`/sessions/${id}/hibernate`, 'POST', {});
    assert.equal(sleeping.status, 200); assert.equal(sleeping.body.status, 'hibernated');
    assert.ok(existsSync(file.body.path));
    assert.equal((await request(`/sessions/${id}/hibernate`, 'POST', {})).status, 200);
    assert.equal((await request(`/sessions/${id}/resume`, 'POST', {})).body.id, id);
    await new Promise(resolve => setTimeout(resolve, 200));
    monitor.sweepTerminals(); clock += hibernateAfter;
    monitor.sweepTerminals(); assert.equal(monitor.terminals.list()[0].status, 'hibernated');
    clock += removeAfter - hibernateAfter;
    assert.deepEqual(monitor.sweepTerminals(), [{ id, action: 'remove' }]);
    assert.equal(existsSync(file.body.path), false);
    assert.equal(monitor.store.db.prepare('SELECT id FROM terminals WHERE id=?').get(id), undefined);
    assert.equal((await request(`/sessions/${id}/history`)).status, 404);
    assert.equal((await request(`/sessions/${id}/resume`, 'POST', {})).status, 404);
    assert.equal(existsSync(join(directory, 'terminal-lifecycle', id)), false);
    assert.throws(() => execFileSync(monitor.terminals.tmux, [...monitor.terminals.baseArgs, 'has-session', '-t', id], { stdio: 'ignore' }));
  } finally {
    ws?.terminate();
    for (const row of monitor.terminals.list()) monitor.terminals.remove(row.id);
    await monitor.close(); rmSync(directory, { recursive: true, force: true });
  }
});
