import assert from 'node:assert/strict';
import { test } from 'node:test';
import { stripVTControlCharacters } from 'node:util';
import { setTimeout as wait } from 'node:timers/promises';
import { createWindowsSessions, probeWindowsSessions, windowsSessionAdapter, windowsSessionsRequested } from '../server/runtime/windows-sessions.js';

const id = 'tm-12345678-1234-1234-1234-123456789abc';
const model = {
  id, provider: 'shell', kind: 'agent', accountId: null, name: 'Pilot', cwd: process.cwd(),
  backend: 'windows-conpty', status: 'running', attachable: true, shell: 'cmd', pid: 347,
};
const frame = (bytes, cursor, reset = false, exitCode = null) => ({ data: Buffer.from(bytes).toString('base64'), cursor, reset, exitCode });

test('Windows defaults on, respects opt-out and never enables native ConPTY on Unix or WSL', async () => {
  assert.equal(windowsSessionsRequested('win32', ''), true);
  assert.equal(windowsSessionsRequested('win32', '1'), true);
  assert.equal(windowsSessionsRequested('win32', '0'), false);
  assert.equal(windowsSessionsRequested('linux', '1'), false);
  assert.equal(windowsSessionsRequested('darwin', '1'), false);
  assert.equal((await createWindowsSessions(process.cwd(), { enabled: false })).available, false);
  if (process.platform !== 'win32') {
    assert.equal((await createWindowsSessions(process.cwd())).available, false);
    assert.equal((await createWindowsSessions(process.cwd(), { enabled: true })).available, false);
  }
});

test('a capability probe distinguishes a new ConPTY binary from old, missing or broken binaries', async () => {
  const reply = (value) => async (binary, args, options) => {
    assert.equal(binary, 'fixture-harbor-host.exe');
    assert.deepEqual(args, ['--windows-session-capabilities']);
    assert.equal(options.timeout, 2500);
    return { stdout: JSON.stringify(value) };
  };
  const binary = 'fixture-harbor-host.exe';
  assert.equal(await probeWindowsSessions(binary, reply({ runtime: 'windows-conpty', protocol: 1, windowsSessionsV1: true })), true);
  assert.equal(await probeWindowsSessions(binary, reply({ runtime: 'rust-host', protocol: 1 })), false);
  assert.equal(await probeWindowsSessions(binary, reply({ runtime: 'windows-conpty', protocol: 2, windowsSessionsV1: true })), false);
  assert.equal(await probeWindowsSessions(binary, async () => { throw new Error('missing'); }), false);
  assert.equal(await probeWindowsSessions(null, async () => assert.fail('no subprocess requested')), false);
});

test('reattaching via a new gateway replays output but not input; gateway close never stops the owner', async () => {
  const ops = []; let bridgeCloses = 0; let running = true;
  const request = async (type, value) => {
    ops.push([type, value]);
    if (type === 'list') return running ? [model] : [];
    if (type === 'read') return value.cursor === 0 ? frame('hello', 5) : frame('', 5);
    if (type === 'remove') { running = false; return true; }
    return true;
  };
  const connect = () => windowsSessionAdapter(request, async () => {}, () => { bridgeCloses++; });
  const first = connect();
  const term = await first.attach(id);
  const original = await new Promise(resolve => term.onData(resolve));
  assert.equal(original, 'hello');
  term.write('echo typed\r');
  term.resize(86, 31);
  term.kill();
  first.close();
  assert.equal(bridgeCloses, 1);
  assert.equal(ops.filter(([type]) => type === 'remove').length, 0);

  const second = connect();
  assert.equal((await second.list())[0].pid, 347);
  const reattached = await second.attach(id);
  assert.equal(await new Promise(resolve => reattached.onData(resolve)), 'hello');
  assert.deepEqual(ops.filter(([type]) => type === 'write'), [['write', { id, data: 'echo typed\r' }]]);
  assert.deepEqual(ops.filter(([type]) => type === 'resize'), [['resize', { id, cols: 86, rows: 31 }]]);
  assert.equal(await second.remove(id), true);
  assert.deepEqual(await second.list(), []);
  second.close();
});

test('replay gap resets decoder and split UTF-8 is decoded before exit', async () => {
  let reads = 0;
  const adapter = windowsSessionAdapter(async () => {
    switch (++reads) {
      case 1: return frame([0xe1], 123, true);
      case 2: return frame([0xbb, 0x87], 125, false, 9);
      default: throw new Error('unexpected read');
    }
  }, async () => {}, () => {});
  const term = await adapter.attach(id);
  const chunks = [];
  const exit = new Promise(resolve => term.onExit(resolve));
  term.onData(value => chunks.push(value));
  const verdict = await Promise.race([exit, wait(300, { exitCode: -100 })]);
  adapter.close();
  assert.deepEqual(verdict, { exitCode: 9 });
  assert.deepEqual(chunks, ['\x1bc', 'ệ']);
});

test('only allowlisted Windows shells are accepted before owner start', async () => {
  let starts = 0;
  const adapter = windowsSessionAdapter(async (type, request) => {
    assert.equal(type, 'create');
    assert.equal(request.shell, 'powershell');
    assert.equal(request.name, 'Pilot');
    return { ...model, ...request };
  }, async () => { starts++; }, () => {});
  await assert.rejects(adapter.create({ name: 'Pilot', cwd: process.cwd(), shell: 'arbitrary' }), { status: 400 });
  await assert.rejects(adapter.create({ name: 'Pilot', cwd: process.cwd(), provider: 'codex' }), { status: 400 });
  await assert.rejects(adapter.create({ name: 'Pilot', cwd: '.' }), { status: 400 });
  assert.equal(starts, 0);
  const created = await adapter.create({ name: ' Pilot ', cwd: process.cwd() });
  assert.equal(created.shell, 'powershell');
  assert.equal(starts, 1);
  adapter.close();
});

// The PowerShell console may query its cursor position while initializing
// PSReadLine. Model a terminal reply and keep split queries across reads.
function watchPowerShell(term) {
  const cursorQueries = ['\x1b[6n', '\x1b[?6n'];
  let transcript = '', tail = '', exitCode;
  term.onExit(event => { exitCode = event.exitCode; });
  term.onData(data => {
    transcript = (transcript + data).slice(-8192);
    const combined = tail + data;
    for (const match of combined.matchAll(/\x1b\[(\??)6n/g)) term.write('\x1b[' + match[1] + '1;1R');
    tail = '';
    for (let length = Math.min(combined.length, 4); length > 0; length--) {
      const suffix = combined.slice(-length);
      if (cursorQueries.some(query => query.startsWith(suffix) && suffix !== query)) {
        tail = suffix;
        break;
      }
    }
  });
  return async (label, ready, timeout = 12_000) => {
    const until = performance.now() + timeout;
    let text;
    do {
      text = stripVTControlCharacters(transcript);
      if (ready(text)) return;
      if (exitCode !== undefined) break;
      await wait(30);
    } while (performance.now() < until);
    assert.fail(`Expected ${label} in ConPTY output (exit: ${exitCode ?? 'running/unknown'}). Tail: ${JSON.stringify(text.slice(-900))}`);
  };
}

const shellPrompt = text => /(?:^|[\r\n])PS [^\r\n>]+> *$/m.test(text);
const lineMarker = label => text => text.split(/[\r\n]+/).some(line => line.trim() === label);

test('PowerShell readiness handles split cursor queries, ANSI styling and early exit', async () => {
  let dataHandler, exitHandler;
  const writes = [];
  const checking = watchPowerShell({
    onData(handler) { dataHandler = handler; },
    onExit(handler) { exitHandler = handler; },
    write(response) { writes.push(response); },
  });
  dataHandler('\x1b[');
  dataHandler('6n\x1b[?');
  dataHandler('6n\x1b[32mPS C:\\work\x1b[0m> ');
  assert.deepEqual(writes, ['\x1b[1;1R', '\x1b[?1;1R']);
  await checking('PowerShell prompt', shellPrompt);
  assert.equal(lineMarker('OWNER-READY')("Write-Output ('OWNER'+'-READY')"), false);
  dataHandler('\r\nOWNER-READY\r\n');
  await checking('OWNER-READY', lineMarker('OWNER-READY'));
  exitHandler({ exitCode: 7 });
  await assert.rejects(checking('PERSIST-AFTER', lineMarker('PERSIST-AFTER')), /exit: 7/);
});

test('actual Windows owner: attached PowerShell survives disconnect and a new gateway bridge', {
  skip: process.platform !== 'win32' || process.env.HARBOR_TEST_WINDOWS_SESSIONS !== '1',
  timeout: 45_000,
}, async () => {
  const { spawn } = await import('node:child_process');
  const { randomBytes } = await import('node:crypto');
  const { nativeBinary } = await import('../server/runtime/native-runtime.js');
  const { launchWindowsSessionBridge } = await import('../server/runtime/windows-sessions.js');
  const binary = nativeBinary('harbor-host');
  assert.ok(binary, 'Build native on Windows before running this test');
  assert.equal(await probeWindowsSessions(binary), true, 'Actual binary must advertise Windows native sessions');
  const key = randomBytes(16).toString('hex');
  const owner = spawn(binary, ['--windows-session-owner', key], { windowsHide: true, stdio: 'ignore' });
  const gateways = [];
  const gateway = () => {
    const bridge = launchWindowsSessionBridge(binary, key);
    const ping = async () => {
      for (let attempt = 0; attempt < 40; attempt++) {
        try { assert.equal((await bridge.request('ping')).protocol, 1); return; }
        catch (error) { if (error.code !== 'owner-unavailable') throw error; await wait(75); }
      }
      throw new Error('Fixture Windows owner startup timed out');
    };
    const app = windowsSessionAdapter((type, fields) => bridge.request(type, fields), ping, () => bridge.close());
    gateways.push(app);
    return app;
  };
  try {
    const first = gateway();
    const created = await first.create({ name: 'ConPTY test', cwd: process.cwd() });
    const original = await first.attach(created.id);
    const waitOriginal = watchPowerShell(original);
    await waitOriginal('the initial PowerShell prompt', shellPrompt, 18_000);
    original.write("$HarborPersist = 'PERSIST'; Write-Output ('OWNER'+'-READY')\r");
    await waitOriginal('OWNER-READY', lineMarker('OWNER-READY'));
    first.close();

    const second = gateway();
    const [recovered] = await second.list();
    assert.equal(recovered.id, created.id);
    assert.equal(recovered.pid, created.pid);
    const attached = await second.attach(recovered.id);
    const waitAttached = watchPowerShell(attached);
    attached.write("Write-Output ($HarborPersist+'-AFTER')\r");
    await waitAttached('PERSIST-AFTER', lineMarker('PERSIST-AFTER'));
    assert.equal(await second.remove(recovered.id), true);
    assert.deepEqual(await second.list(), []);
  } finally {
    for (const item of gateways) item.close();
    owner.kill();
  }
});
