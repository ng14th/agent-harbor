import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir, totalmem } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { nativeBinary, NativeRuntime, createNativeHost } from '../server/runtime/native-runtime.js';
import { createServers } from '../server/modules/servers/servers.js';
import { openStore } from '../server/infrastructure/store.js';
import { codexUsage } from '../server/modules/accounts/usage.js';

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

test('Rust usage scan matches account log semantics and isolates stale or incomplete rows', async t => {
  const home = mkdtempSync(join(tmpdir(), 'harbor-usage-')), root = join(home, 'sessions');
  const host = createNativeHost();
  t.after(() => { host.close(); rmSync(home, { recursive: true, force: true }); });
  mkdirSync(root);
  const event = (timestamp, total, used) => JSON.stringify({ timestamp, payload: { type: 'token_count',
    info: total == null ? null : { total_token_usage: { total_tokens: total } },
    rate_limits: used == null ? null : { primary: { used_percent: used, window_minutes: 300 } } } });
  const first = join(root, 'z.jsonl'), last = join(root, 'a.jsonl');
  writeFileSync(first, [event('2026-01-01T00:00:02Z', 11, 20), 'broken', event('2026-01-01T05:00:01+05:00', 900, 90)].join('\r\n'));
  writeFileSync(last, [event('2026-01-01T00:00:02.000Z', 22), event('2026-01-01T00:00:03.123456Z', null, 35).replace('token_count', 'token_\\u0063ount'), '{'].join('\n'));
  const sample = await host.scanUsage([first, join(root, 'missing.jsonl'), last]);
  assert.equal(sample.tokens.total.total_tokens, 22);
  assert.equal(sample.latest.rate.primary.used_percent, 35);
  for (const since of [0, Date.parse('2026-01-01T00:00:03Z'), Date.parse('2026-01-02T00:00:00Z')]) {
    assert.deepEqual(await codexUsage(home, home, since, host.scanUsage), await codexUsage(home, home, since));
  }
  await assert.rejects(host.scanUsage(Array(25).fill(first)), /limit/);
  await assert.rejects(host.scanUsage(['x'.repeat(128 * 1024)]), /limit/);
  await assert.rejects(host.scanUsage(['relative.jsonl']), /Invalid log path/);
  assert.equal((await host.scanUsage([last])).tokens.total.total_tokens, 22);
});

test('scan queue bounds include startup and free slots after completion', async t => {
  const host = createNativeHost();
  t.after(() => host.close());
  const scans = Array.from({ length: 8 }, () => host.scanUsage([]));
  await assert.rejects(host.scanUsage([]), /queue full/);
  await Promise.all(scans);
  assert.deepEqual(await host.scanUsage([]), { latest: null, tokens: null });
  host.close();
  await assert.rejects(host.scanUsage([]), /closed/);
});

test('Rust PTY preserves split UTF-8, input, resize and viewers after a scanner crash', { skip: skipHost }, async t => {
  const host = createNativeHost(), terms = [];
  let scanner;
  const request = NativeRuntime.prototype.request;
  t.mock.method(NativeRuntime.prototype, 'request', function (type, fields) {
    if (type === 'codex-usage') scanner = this;
    return request.call(this, type, fields);
  });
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
    await host.scanUsage([]);
    assert.equal(scanner.runtime, 'rust-token-scan');
    const failed = scanner;
    const closed = new Promise(resolve => failed.once('closed', resolve));
    failed.child.kill('SIGKILL');
    await closed;
    assert.deepEqual(await host.scanUsage([]), { latest: null, tokens: null });
    assert.notEqual(scanner, failed);
    const timed = scanner, send = timed.send;
    t.mock.method(timed, 'send', function (message) { if (message.type !== 'codex-usage') return send.call(this, message); });
    const timeout = globalThis.setTimeout;
    const timerMock = t.mock.method(globalThis, 'setTimeout', (callback, ms, ...args) => timeout(callback, ms === 45_000 ? 10 : ms, ...args));
    await assert.rejects(host.scanUsage([]), /timed out/);
    timerMock.mock.restore();
    assert.equal(timed.closed, true);
    assert.deepEqual(await host.scanUsage([]), { latest: null, tokens: null });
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
