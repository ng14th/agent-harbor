import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createServer } from 'node:net';
import { WebSocket } from 'ws';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { createMonitor } from '../server/index.js';

test('side-by-side deployments keep login, logout and terminal sockets in separate cookie scopes', async () => {
  const root = mkdtempSync(join(tmpdir(), 'harbor-cookie-scopes-')), monitors = [], sessions = [];
  try {
    for (const name of ['tm_session', 'tm_refactor_session']) {
      const reservation = createServer(); await new Promise(resolve => reservation.listen(0, '127.0.0.1', resolve));
      const port = reservation.address().port; await new Promise(resolve => reservation.close(resolve));
      const monitor = await createMonitor({ port, dataDir: join(root, String(monitors.length)), usageHome: root, noVite: true, sessionCookieName: name });
      monitors.push(monitor); await new Promise(resolve => monitor.server.listen(port, '127.0.0.1', resolve));
      const base = `http://127.0.0.1:${port}`;
      const response = await fetch(base + '/api/setup', { method: 'POST', headers: { Origin: base, 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'fixture', password: 'fixture-side-by-side-password' }) });
      assert.equal(response.status, 201);
      const cookie = response.headers.get('set-cookie').split(';')[0]; assert.ok(cookie.startsWith(name + '='));
      sessions.push({ base, cookie });
    }
    const cookie = sessions.map(row => row.cookie).join('; ');
    const request = (index, path, method = 'GET') => fetch(sessions[index].base + '/api' + path, { method, headers: { Cookie: cookie, Origin: sessions[index].base } });
    for (let index = 0; index < monitors.length; index++) {
      assert.equal((await request(index, '/overview')).status, 200);
      const wrongCookie = sessions[1 - index].cookie;
      assert.equal((await fetch(sessions[index].base + '/api/overview', { headers: { Cookie: wrongCookie } })).status, 401);
    }
    const terminal = monitors[1].terminals.create({ name: 'Cookie socket scope', provider: 'shell', cwd: root });
    const socket = new WebSocket(sessions[1].base.replace('http:', 'ws:') + '/terminal/' + terminal.id, { headers: { Cookie: cookie, Origin: sessions[1].base } });
    try {
      await new Promise((resolve, reject) => { socket.once('open', resolve); socket.once('error', reject); });
      const closed = new Promise(resolve => socket.once('close', resolve));
      const logout = await request(1, '/logout', 'POST'); assert.equal(logout.status, 200);
      assert.ok(logout.headers.get('set-cookie').startsWith('tm_refactor_session='));
      assert.equal(await closed, 4001);
      assert.equal((await request(1, '/overview')).status, 401);
      assert.equal((await request(0, '/overview')).status, 200);
    } finally { socket.terminate(); monitors[1].terminals.remove(terminal.id); }
  } finally {
    for (const monitor of monitors) await monitor.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test('private SSH companion authentication ignores an inherited browser cookie name', async () => {
  const root = mkdtempSync(join(tmpdir(), 'harbor-worker-cookie-'));
  const child = spawn(process.execPath, ['server/ssh-worker.js'], { env: { ...process.env, DATA_DIR: root, HOME: root, SESSION_COOKIE_NAME: 'tm_refactor_session' }, stdio: ['pipe', 'pipe', 'ignore'] });
  const exited = new Promise(resolve => child.once('exit', resolve));
  const lines = createInterface({ input: child.stdout });
  try {
    const response = await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('Private SSH cookie check timed out')), 8000);
      child.once('error', error => { clearTimeout(timeout); reject(error); });
      lines.on('line', line => {
        let frame; try { frame = JSON.parse(line); } catch { return; }
        if (frame.type === 'ready') child.stdin.write(JSON.stringify({ type: 'request', id: 'cookie-check', path: '/api/overview', method: 'GET' }) + '\n');
        if (frame.id === 'cookie-check') { clearTimeout(timeout); resolve(frame); }
      });
    });
    assert.equal(response.result?.status, 200);
    assert.ok(response.result.body.monitoring.cpu.cores > 0);
  } finally {
    child.kill('SIGTERM'); await exited; lines.close();
    rmSync(root, { recursive: true, force: true });
  }
});
