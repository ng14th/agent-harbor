import { test } from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import http from 'node:http';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, rmSync, statSync, existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { connectProxy } from '../server/modules/servers/ssh-proxy.js';
import { createServers, sshArguments } from '../server/modules/servers/servers.js';

async function listen(server) { server.listen(0, '127.0.0.1'); await once(server, 'listening'); return server.address().port; }
async function exchange(socket) {
  const banner = once(socket, 'data'); socket.resume(); assert.equal((await banner)[0].toString(), 'SSH-FIXTURE\n');
  const echo = once(socket, 'data'); socket.write('payload'); assert.equal((await echo)[0].toString(), 'payload');
}
for (const authenticated of [false, true]) test(`SOCKS5 tunnel handles fragmented replies, auth=${authenticated}, and preserves SSH bytes`, async () => {
  const server = net.createServer(socket => {
    let stage = 0, buffer = Buffer.alloc(0);
    socket.on('data', chunk => {
      if (stage === 3) { socket.write(chunk); return; }
      buffer = Buffer.concat([buffer, chunk]);
      if (stage === 0 && buffer.length >= 3) {
        assert.deepEqual([...buffer], [5, 1, authenticated ? 2 : 0]); buffer = Buffer.alloc(0); stage = authenticated ? 1 : 2;
        socket.write(Buffer.from([5])); setImmediate(() => socket.write(Buffer.from([authenticated ? 2 : 0])));
      } else if (stage === 1 && buffer.length > 3) {
        assert.deepEqual([...buffer], [1, 4, ...Buffer.from('user'), 4, ...Buffer.from('pass')]);
        buffer = Buffer.alloc(0); stage = 2; socket.write(Buffer.from([1, 0]));
      } else if (stage === 2 && buffer.length >= 5) {
        assert.equal(buffer[3], 3); assert.equal(buffer.subarray(5, 5 + buffer[4]).toString(), 'target.example'); assert.equal(buffer.readUInt16BE(buffer.length - 2), 22);
        stage = 3; socket.write(Buffer.from([5, 0, 0, 1])); setImmediate(() => socket.write(Buffer.concat([Buffer.from([127, 0, 0, 1, 0, 22]), Buffer.from('SSH-FIXTURE\n')])));
      }
    });
  });
  let socket;
  try { socket = await connectProxy({ type: 'socks5', host: '127.0.0.1', port: await listen(server), username: authenticated ? 'user' : '' }, authenticated ? 'pass' : '', 'target.example', 22); await exchange(socket); }
  finally { socket?.destroy(); await new Promise(resolve => server.close(resolve)); }
});

test('HTTP CONNECT authenticates, preserves bytes following headers and rejects denied tunnels', async () => {
  let allowed = true;
  const server = http.createServer();
  server.on('connect', (request, socket) => {
    socket.on('end', () => socket.end());
    assert.equal(request.url, '[::1]:22'); assert.equal(request.headers['proxy-authorization'], 'Basic ' + Buffer.from('user:pass').toString('base64'));
    if (!allowed) { socket.end('HTTP/1.1 407 Proxy Authentication Required\r\n\r\n'); return; }
    socket.write('HTTP/1.1 200 Connection Established\r\n');
    setImmediate(() => socket.write('\r\nSSH-FIXTURE\n'));
    socket.on('data', chunk => socket.write(chunk));
  });
  const proxy = { type: 'http', host: '127.0.0.1', port: await listen(server), username: 'user' }; let socket;
  try {
    socket = await connectProxy(proxy, 'pass', '::1', 22); await exchange(socket); socket.destroy();
    allowed = false; await assert.rejects(connectProxy(proxy, 'pass', '::1', 22), /refused/);
  } finally { socket?.destroy(); await new Promise(resolve => server.close(resolve)); }
});

test('proxy profiles validate routes, isolate passwords, retain unchanged secrets and clear them on route changes', () => {
  const directory = mkdtempSync('/tmp/tm-proxy-profile-'); let saved;
  const store = { get: () => saved, set: (_key, value) => { saved = value; } };
  let servers = createServers(store, directory);
  try {
    const input = { name: 'Proxy fixture', host: 'target.example', appPath: '~/agent-harbor', proxy: { type: 'socks5', host: '127.0.0.1', port: 1080, username: 'user' }, proxyPassword: 'PROXY_FIXTURE_SECRET' };
    const profile = servers.save(input), secretFile = join(directory, 'ssh-secrets', profile.id + '.json');
    assert.equal(profile.proxyPasswordConfigured, true); assert.equal(profile.passwordConfigured, false);
    assert.ok(!JSON.stringify(profile).includes(input.proxyPassword)); assert.ok(!JSON.stringify(saved).includes(input.proxyPassword));
    assert.equal(statSync(secretFile).mode & 0o777, 0o600);
    assert.equal(JSON.parse(readFileSync(secretFile)).proxyPassword, input.proxyPassword);
    assert.ok(!sshArguments(profile, secretFile).join(' ').includes(input.proxyPassword));
    assert.equal(servers.save({ name: 'Renamed' }, profile.id).proxyPasswordConfigured, true);
    servers.close(); servers = createServers(store, directory); assert.equal(servers.list().find(row => row.id === profile.id).proxyPasswordConfigured, true);
    assert.throws(() => servers.save({ proxy: { ...profile.proxy, host: 'different.example' } }, profile.id), /mật khẩu proxy/);
    for (const proxy of [{ type: 'command' }, { type: 'http', host: 'host;evil', port: 80 }, { type: 'socks5', host: 'proxy', port: 0 }, { type: 'jump', host: '-oBad' }]) assert.throws(() => servers.save({ ...input, proxy }));
    const direct = servers.save({ proxy: { type: 'none' } }, profile.id);
    assert.equal(direct.proxyPasswordConfigured, false); assert.equal(existsSync(secretFile), false);
    const key = join(directory, "jump key's %.pem"); writeFileSync(key, 'FIXTURE');
    const jump = servers.save({ proxy: { type: 'jump', host: 'bastion.example', port: 2222, username: 'jump', identityFile: key } }, profile.id);
    const command = sshArguments(jump).find(value => value.startsWith('ProxyCommand='));
    assert.match(command, /BatchMode=yes/); assert.match(command, /StrictHostKeyChecking=yes/); assert.match(command, /-W '\[%h\]:%p'/); assert.match(command, /%%\.pem/);
    assert.ok(command.includes('bastion.example'));
  } finally { servers.close(); rmSync(directory, { recursive: true, force: true }); }
});

test('Go ProxyCommand preserves OpenSSH options and leaves direct and jump routes unchanged', () => {
  const target = { host: 'localhost', appPath: '~/harbor', proxy: { type: 'http' } };
  const helper = "/tmp/proxy folder/harbor's %.bin";
  const file = '/tmp/ssh fixture.json';
  const args = sshArguments(target, file, helper);
  assert.ok(args.includes('StrictHostKeyChecking=yes'));
  assert.ok(args.includes('ForwardAgent=no'));
  assert.match(args.find(value => value.startsWith('ProxyCommand=')), /harbor'"'"'s %%\.bin' 'proxy' '\/tmp\/ssh fixture\.json' '%h' '%p'$/);
  assert.match(sshArguments(target, file).find(value => value.startsWith('ProxyCommand=')), /ssh-proxy\.js/);
  for (const proxy of [{ type: 'none' }, { type: 'jump', host: 'localhost' }]) {
    assert.deepEqual(sshArguments({ ...target, proxy }, file, helper), sshArguments({ ...target, proxy }, file));
  }
});

test('Go proxy defaults on only with native capability; explicit Node opts out', async () => {
  const dir = mkdtempSync('/tmp/tm-proxy-mode-');
  const previous = process.env.HARBOR_PROXY_HELPER;
  delete process.env.HARBOR_PROXY_HELPER;
  try {
    for (const capability of [false, true]) {
      const fixture = join(dir, 'native-' + capability);
      const fixtureCode = `#!${process.execPath}
const readline = require('node:readline');
console.log(JSON.stringify({type:'ready',protocol:1,runtime:'go-transport',...${capability ? '{proxyV1:true}' : '{}'}}));
let args;
let connection;
readline.createInterface({input:process.stdin}).on('line', line => {
  const msg = JSON.parse(line);
  if (msg.type === 'ssh-open') {
    args = msg.args; connection = msg.connection;
    console.log(JSON.stringify({id:msg.id,result:{ok:true}}));
    console.log(JSON.stringify({event:'ssh-message',connection,message:{type:'ready',protocol:1,hostname:'fixture',platform:process.platform,nodeVersion:process.version}}));
  } else if (msg.type === 'ssh-send') {
    console.log(JSON.stringify({event:'ssh-message',connection,message:{id:msg.message.id,result:args}}));
  }
});
`;
      writeFileSync(fixture, fixtureCode, { mode: 0o700 });
      for (const mode of [undefined, '', 'go', 'node', 'invalid']) {
        const data = new Map();
        const servers = createServers(data, dir, { transportBinary: fixture, proxyHelper: mode });
        try {
          const profile = servers.save({ name: 'Proxy fixture', host: 'localhost', appPath: '~/harbor', proxy: { type: 'socks5', host: '127.0.0.1', port: 1080, username: 'user' }, proxyPassword: 'FIXTURE_PASSWORD' });
          const args = await servers.request(profile.id, { method: 'GET', path: '/fixture' });
          const cmd = args.find(value => value.startsWith('ProxyCommand='));
          if (capability && [undefined, '', 'go'].includes(mode)) {
            assert.ok(cmd.includes(fixture));
            assert.match(cmd, / 'proxy' /);
          } else {
            assert.match(cmd, /ssh-proxy\.js/);
          }
          assert.ok(args.includes('StrictHostKeyChecking=yes'));
          assert.ok(!cmd.includes('FIXTURE_PASSWORD'));
        } finally { servers.close(); }
      }
    }
  } finally {
    if (previous !== undefined) process.env.HARBOR_PROXY_HELPER = previous;
    rmSync(dir, { recursive: true, force: true });
  }
});
