import assert from 'node:assert/strict';
import { test } from 'node:test';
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

test('actual Windows owner: attached PowerShell survives disconnect and a new gateway bridge', {
  skip: process.platform !== 'win32' || process.env.HARBOR_TEST_WINDOWS_SESSIONS !== '1',
  timeout: 20_000,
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
  function watch(term) {
    let transcript = '', tail = '';
    term.onData(data => {
      transcript += data;
      const combined = tail + data;
      if (combined.includes('\x1b[6n')) { term.write('\x1b[1;1R'); tail = ''; }
      else tail = combined.slice(-3);
    });
    return async marker => {
      for (let attempt = 0; attempt < 200; attempt++) {
        if (transcript.includes(marker)) return;
        await wait(30);
      }
      assert.fail('Expected marker not found in ConPTY output: ' + marker);
    };
  }
  try {
    const first = gateway();
    const created = await first.create({ name: 'ConPTY test', cwd: process.cwd() });
    const original = await first.attach(created.id);
    const waitOriginal = watch(original);
    original.write("$HarborPersist = 'PERSIST'; Write-Output ('OWNER'+'-READY')\r");
    await waitOriginal('OWNER-READY');
    first.close();

    const second = gateway();
    const [recovered] = await second.list();
    assert.equal(recovered.id, created.id);
    assert.equal(recovered.pid, created.pid);
    const attached = await second.attach(recovered.id);
    const waitAttached = watch(attached);
    attached.write("Write-Output ($HarborPersist+'-AFTER')\r");
    await waitAttached('PERSIST-AFTER');
    assert.equal(await second.remove(recovered.id), true);
    assert.deepEqual(await second.list(), []);
  } finally {
    for (const item of gateways) item.close();
    owner.kill();
  }
});
