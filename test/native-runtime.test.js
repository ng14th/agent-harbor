import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir, totalmem } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { nativeBinary, NativeRuntime, createNativeHost } from '../server/runtime/native-runtime.js';
import { createServers } from '../server/modules/servers/servers.js';
import { openStore } from '../server/infrastructure/store.js';

const hostBinary = nativeBinary('harbor-host'), transportBinary = nativeBinary('harbor-transport');
const skipHost = !hostBinary && 'Run npm run build:native for Rust runtime tests';
const skipTransport = (!transportBinary || process.platform === 'win32') && 'Requires native transport and executable SSH fixture';

test('Rust monitoring shares samples and reports real OS capacity without inventing a missing disk', { skip: skipHost }, async () => {
  const host = createNativeHost();
  try {
    const path = process.cwd();
    const [one, two] = await Promise.all([host.monitor(path), host.monitor(path)]);
    assert.deepEqual(one, two);
    assert.equal(one.memory.totalBytes, totalmem());
    assert.equal(one.memory.usedBytes + one.memory.availableBytes, totalmem());
    assert.ok(one.memory.swapUsedBytes >= 0);
    assert.ok(one.memory.swapTotalBytes >= one.memory.swapUsedBytes);
    if (process.platform === 'darwin') {
      assert.equal(one.memory.source, 'macos-vm');
      assert.equal(one.memory.availableBytes, one.memory.freeBytes + one.memory.cachedBytes);
      for (const key of ['appBytes', 'wiredBytes', 'compressedBytes', 'cachedBytes', 'freeBytes']) assert.ok(Number.isFinite(one.memory[key]) && one.memory[key] >= 0, key);
    }
    assert.ok(one.cpu.cores > 0 && one.cpu.usedPercent >= 0 && one.cpu.usedPercent <= 100);
    assert.ok(one.disk.totalBytes > 0);
    const missing = join(tmpdir(), 'missing-harbor-' + Date.now());
    assert.deepEqual((await host.monitor(missing)).disk, { path: missing });
  } finally { host.close(); }
});

test('Rust PTY preserves split UTF-8, input, resize, exit and independent viewers', { skip: skipHost }, async () => {
  const host = createNativeHost(), terms = [];
  try {
    const greeting = process.platform === 'win32' ? `process.stdout.write('ệ READY\\n');` : `process.stdout.write(Buffer.from([0xe1]));setTimeout(()=>{process.stdout.write(Buffer.from([0xbb,0x87]));process.stdout.write(' READY\\n')},30);`;
    const code = greeting + `process.stdin.on('data',data=>{process.stdout.write('RESULT:'+data.toString().trim()+'\\n')});`;
    const create = () => host.spawn(process.execPath, ['-e', code], { cwd: process.cwd(), cols: 120, rows: 35, env: process.env });
    const [one, two] = await Promise.all([create(), create()]); terms.push(one, two);
    let output = '', other = '';
    const observe = (term, append) => {
      let pending = '';
      term.onData(data => {
        append(data);
        // ConPTY inherits the terminal cursor. Headless tests must answer its
        // cursor query just as xterm does in the browser, before input can flow.
        if (process.platform === 'win32') {
          pending += data;
          if (pending.includes('\x1b[6n')) { pending = ''; term.write('\x1b[1;1R'); }
          pending = pending.slice(-3);
        }
      });
    };
    observe(one, data => { output += data; }); observe(two, data => { other += data; });
    one.onExit(() => {}); two.onExit(() => {});
    for (let n = 0; n < 100 && (!output.includes('READY') || !other.includes('READY')); n++) await delay(20);
    one.resize(90, 24); one.write('FIRST_VIEWER\r'); two.write('SECOND_VIEWER\r');
    for (let n = 0; n < 100 && (!output.includes('RESULT:FIRST_VIEWER') || !other.includes('RESULT:SECOND_VIEWER')); n++) await delay(20);
    assert.ok(output.includes('ệ READY'), output); assert.ok(other.includes('ệ READY'), other);
    assert.ok(output.includes('RESULT:FIRST_VIEWER'), output); assert.ok(!output.includes('SECOND_VIEWER'));
    assert.ok(other.includes('RESULT:SECOND_VIEWER'), other);
    await assert.rejects(host.spawn('/missing-harbor-program', [], { cwd: process.cwd(), cols: 120, rows: 35, env: {} }), /launch PTY/);
    assert.ok((await host.monitor(process.cwd())).cpu.cores > 0);
  } finally { for (const term of terms) term.kill(); host.close(); }
});

test('Go transport holds 50 distinct SSH workers and isolates a dropped host and socket channels', { skip: skipTransport }, async () => {
  const directory = mkdtempSync(join(tmpdir(), 'harbor-native-50-'));
  const store = openStore(join(directory, 'data'));
  const ssh = join(directory, 'ssh-fixture');
  writeFileSync(ssh, `#!${process.execPath}
const readline=require('node:readline'); const host=process.argv.at(-2);
process.stdout.write('null\\n[]\\n"banner"\\n');
console.log(JSON.stringify({type:'ready',protocol:1,hostname:host,platform:process.platform,nodeVersion:process.version}));
readline.createInterface({input:process.stdin}).on('line',line=>{const m=JSON.parse(line);if(m.type==='request'){if(m.body?.drop)process.exit(0);console.log(JSON.stringify({id:m.id,result:{status:200,body:{host,parent:process.ppid,text:'Tiếng Việt 🦀',input:m.body}}}));}else if(m.type==='socket-open')console.log(JSON.stringify({id:m.id,result:{ok:true}}));else if(m.type==='socket-write')console.log(JSON.stringify({type:'socket-data',channel:m.channel,data:m.data}));});
`, { mode: 0o700 });
  const servers = createServers(store, join(directory, 'data'), { sshCommand: ssh });
  try {
    const profiles = Array.from({ length: 50 }, (_, index) => servers.save({ name: 'Server ' + index, host: 'host-' + index, appPath: directory }));
    assert.throws(() => servers.save({ name: 'Over capacity', host: 'host-51', appPath: directory }), /50/);
    const results = await Promise.all(profiles.map(profile => servers.request(profile.id, { method: 'POST', path: '/api/probe', body: { id: profile.id } })));
    assert.equal(new Set(results.map(result => result.body.parent)).size, 1, 'all SSH processes belong to one Go manager');
    assert.equal(new Set(results.map(result => result.body.host)).size, 50);
    for (let index = 0; index < results.length; index++) {
      assert.equal(results[index].body.input.id, profiles[index].id);
      assert.equal(results[index].body.text, 'Tiếng Việt 🦀');
    }
    let output = '';
    const channel = await servers.socket(profiles[1].id, '/terminal/tm-fixture', { data: data => { output += data; }, close() {} });
    channel.send('ARROW:\u001b[B');
    for (let n = 0; n < 50 && !output; n++) await delay(10);
    assert.equal(output, 'ARROW:\u001b[B'); channel.close();
    await assert.rejects(servers.request(profiles[0].id, { method: 'POST', path: '/api/probe', body: { drop: true } }));
    assert.equal((await servers.request(profiles[49].id, { method: 'GET', path: '/api/probe' })).body.host, 'host-49');
    assert.equal((await servers.check(profiles[0].id)).status, 'connected', 'a dropped connection can reconnect');
  } finally { servers.close(); store.db.close(); await delay(150); rmSync(directory, { recursive: true, force: true }); }
});

test('native runtime startup failure rejects pending work instead of hanging', { skip: skipHost }, async () => {
  const runtime = new NativeRuntime('/missing-harbor-native-binary', 'rust-host');
  await assert.rejects(runtime.request('monitor', { path: process.cwd() }), /closed/);
  assert.equal(runtime.pending.size, 0);
  const host = createNativeHost(); host.close();
  await assert.rejects(host.monitor(process.cwd()), /closed/);
});
