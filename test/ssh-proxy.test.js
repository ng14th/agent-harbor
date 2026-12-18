import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, statSync, existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createServers, sshArguments } from '../server/modules/servers/servers.js';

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
  assert.match(sshArguments(target, file).find(value => value.startsWith('ProxyCommand=')), /harbor-transport.*' 'proxy' /);
  for (const proxy of [{ type: 'none' }, { type: 'jump', host: 'localhost' }]) {
    assert.deepEqual(sshArguments({ ...target, proxy }, file, helper), sshArguments({ ...target, proxy }, file));
  }
});

test('SSH proxies require the Go transport capability and never select Node', async () => {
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
      {
        const data = new Map();
        const servers = createServers(data, dir, { transportBinary: fixture });
        try {
          const profile = servers.save({ name: 'Proxy fixture', host: 'localhost', appPath: '~/harbor', proxy: { type: 'socks5', host: '127.0.0.1', port: 1080, username: 'user' }, proxyPassword: 'FIXTURE_PASSWORD' });
          if (!capability) {
            await assert.rejects(servers.request(profile.id, { method: 'GET', path: '/fixture' }));
            continue;
          }
          const args = await servers.request(profile.id, { method: 'GET', path: '/fixture' });
          const cmd = args.find(value => value.startsWith('ProxyCommand='));
          assert.ok(cmd.includes(fixture));
          assert.match(cmd, / 'proxy' /);
          assert.doesNotMatch(cmd, /ssh-proxy\.js/);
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
