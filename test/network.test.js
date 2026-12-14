import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { request as httpsRequest } from 'node:https';
import { createServer } from 'node:net';
import { WebSocket } from 'ws';
import { createMonitor } from '../server/index.js';
import { createClientGate } from '../server/infrastructure/network.js';

const directory = mkdtempSync('/tmp/tm-network-');
let port, monitor;
async function start(options = {}) {
  const reserve = createServer();
  await new Promise(resolve => reserve.listen(0, '127.0.0.1', resolve));
  port = reserve.address().port;
  await new Promise(resolve => reserve.close(resolve));
  monitor = await createMonitor({ port, dataDir: directory, usageHome: directory, noVite: true, ...options });
  await new Promise(resolve => monitor.server.listen(port, '127.0.0.1', resolve));
}
async function stop() { await monitor.close(); monitor = null; }
after(async () => { if (monitor) await stop(); rmSync(directory, { recursive: true, force: true }); });

test('VPN gate accepts only literal peer IPs in the configured Mesh subnet', () => {
  const allowed = createClientGate(['100.96.0.0/12']);
  assert.equal(allowed('100.96.0.3'), true);
  assert.equal(allowed('100.111.255.254'), true);
  assert.equal(allowed('::ffff:100.96.0.3'), true);
  for (const address of ['100.95.255.255', '100.112.0.1', '172.16.90.60', '127.0.0.1', '8.8.8.8', 'not-an-ip', undefined]) assert.equal(allowed(address), false);
  assert.equal(createClientGate(['::1/128'])('::1'), true);
  for (const cidrs of [[], ['0.0.0.0/33'], ['::1/129'], ['bad'], ['100.96.0.0/12/extra'], ['']]) assert.throws(() => createClientGate(cidrs));
});

test('HTTP and WebSocket require an allowed socket source, ignoring forged proxy headers', async () => {
  await start({ allowedClientCidrs: ['100.96.0.0/12'] });
  const response = await fetch(`http://127.0.0.1:${port}/api/auth`, { headers: { 'X-Forwarded-For': '100.96.0.3', 'CF-Connecting-IP': '100.96.0.3', Connection: 'close' } });
  assert.equal(response.status, 403);
  const status = await new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/terminal/tm-test`, { headers: { Origin: `http://127.0.0.1:${port}`, 'X-Forwarded-For': '100.96.0.3' } });
    ws.once('unexpected-response', (req, res) => { res.resume(); ws.terminate(); resolve(res.statusCode); });
    ws.on('error', error => { if (!error.message.includes('closed before')) reject(error); });
  });
  assert.equal(status, 403);
  await stop();
});

test('an explicitly allowed local source still reaches the login flow', async () => {
  await start({ allowedClientCidrs: ['127.0.0.1/32'] });
  const response = await fetch(`http://127.0.0.1:${port}/api/auth`, { headers: { Connection: 'close' } });
  assert.equal(response.status, 200);
  await stop();
});

test('private HTTPS verifies a trusted certificate and issues a Secure login cookie', async () => {
  const keyPath = join(directory, 'fixture.key');
  const certPath = join(directory, 'fixture.crt');
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', keyPath, '-out', certPath, '-days', '1', '-subj', '/CN=localhost', '-addext', 'subjectAltName=DNS:localhost'], { stdio: 'ignore' });
  const cert = readFileSync(certPath);
  // Reserve once to construct the exact HTTPS Origin for the test server.
  const reserve = createServer();
  await new Promise(resolve => reserve.listen(0, '127.0.0.1', resolve));
  port = reserve.address().port;
  await new Promise(resolve => reserve.close(resolve));
  const origin = `https://localhost:${port}`;
  monitor = await createMonitor({ port, dataDir: directory, usageHome: directory, noVite: true, origin, tls: { key: readFileSync(keyPath), cert }, allowedClientCidrs: ['127.0.0.1/32'] });
  await new Promise(resolve => monitor.server.listen(port, '127.0.0.1', resolve));
  const result = await new Promise((resolve, reject) => {
    const req = httpsRequest({ hostname: '127.0.0.1', port, servername: 'localhost', ca: cert, method: 'POST', path: '/api/setup', headers: { Host: `localhost:${port}`, Origin: origin, 'Content-Type': 'application/json', Connection: 'close' } }, response => {
      response.resume(); response.once('end', () => resolve({ status: response.statusCode, cookies: response.headers['set-cookie'] }));
    });
    req.on('error', reject); req.end(JSON.stringify({ username: 'tls-admin', password: 'Private-test-password-739' }));
  });
  assert.equal(result.status, 201);
  assert.match(result.cookies[0], /Secure/);
  await stop();
});

test('local administration exception is limited to the separate loopback listener', async () => {
  const reserve = createServer();
  await new Promise(resolve => reserve.listen(0, '127.0.0.1', resolve));
  const localPort = reserve.address().port;
  await new Promise(resolve => reserve.close(resolve));
  await start({ localPort, allowedClientCidrs: ['100.96.0.0/12'] });
  await new Promise(resolve => monitor.localServer.listen(localPort, '127.0.0.1', resolve));
  const local = await fetch(`http://localhost:${localPort}/api/auth`, { headers: { Connection: 'close' } });
  assert.equal(local.status, 200);
  const remote = await fetch(`http://127.0.0.1:${port}/api/auth`, { headers: { Host: `localhost:${localPort}`, 'X-Forwarded-For': '127.0.0.1', Connection: 'close' } });
  assert.equal(remote.status, 403);
  await stop();
});
