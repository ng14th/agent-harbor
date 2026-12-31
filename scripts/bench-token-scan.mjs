// Isolated, uncached 48 MiB scans with real WebSocket/PTY echo input.
// rtk proxy node scripts/bench-token-scan.mjs [baseline-checkout]
import assert from 'node:assert/strict';
import { fork, execFile } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';
import { WebSocket, WebSocketServer } from 'ws';
import { createNativeHost } from '../server/runtime/native-runtime.js';
import { bindTerminalSocket } from '../server/modules/terminals/terminal-socket.js';

const worker = process.argv[2] === '--worker';
const baseline = resolve(worker ? process.argv[6] : process.argv[2] || '.');
const root = worker ? process.argv[3] : mkdtempSync(join(tmpdir(), 'harbor-scan-bench-'));
const percentile = (values, fraction) => [...values].sort((a, b) => a - b)[Math.ceil(values.length * fraction) - 1] ?? null;

if (worker) {
  const variant = process.argv[4], clients = Number(process.argv[5]);
  const source = variant === 'js' ? baseline : resolve('.');
  const { codexUsage } = await import(pathToFileURL(join(source, 'server/modules/accounts/usage.js')));
  const host = createNativeHost();
  const scan = () => codexUsage(root, root, 0, variant === 'rust' ? host.scanUsage : undefined);
  const expected = await scan();
  assert.equal(expected.tokens.total_tokens, 120);
  await scan();
  const term = await host.spawn(process.execPath, ['-e', "process.stdin.setRawMode(true);console.log('READY');process.stdin.on('data',b=>process.stdout.write(b));"], { cols: 120, rows: 30, cwd: root, env: process.env });
  let readySubscription, greeting = '';
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('PTY startup timeout')), 5000);
    readySubscription = term.onData(data => { greeting += data; if (greeting.includes('READY')) { clearTimeout(timer); resolve(); } });
  });
  readySubscription.dispose();
  const server = new WebSocketServer({ host: '127.0.0.1', port: 0 });
  server.on('connection', ws => bindTerminalSocket(ws, term, () => true, [], () => {}, { readyOnAttach: true }));
  await new Promise(resolve => server.once('listening', resolve));
  process.send({ type: 'ready', port: server.address().port });
  process.on('message', async message => {
    if (message !== 'start') return;
    const times = [], started = performance.now(), cpu = process.cpuUsage();
    const lane = async () => {
      while (performance.now() - started < 2500) {
        const at = performance.now();
        assert.deepEqual(await scan(), expected);
        times.push(performance.now() - at);
      }
    };
    await Promise.all(Array.from({ length: clients }, lane));
    const used = process.cpuUsage(cpu);
    process.send({ type: 'done', scans: times.length, wallMs: performance.now() - started, nodeCpuMs: (used.user + used.system) / 1000, scanP50: percentile(times, .5), scanP95: percentile(times, .95) });
  });
  process.on('disconnect', () => {
    for (const socket of server.clients) socket.terminate();
    server.close(); term.kill(); host.close();
  });
} else {
  if (process.platform === 'win32') throw new Error('This benchmark requires POSIX ps and PTY raw mode');
  async function sample(pid) {
    const { stdout } = await promisify(execFile)('ps', ['-axo', 'pid=,ppid=,time=,rss='], { encoding: 'utf8' });
    const rows = stdout.trim().split('\n').map(row => {
      const [id, parent, time, rss] = row.trim().split(/\s+/);
      return { id: Number(id), parent: Number(parent), cpu: time.split(':').reduce((sum, part) => sum * 60 + Number(part), 0) * 1000, rss: Number(rss) / 1024 };
    });
    const ids = new Set([pid]);
    for (let n = 0; n < 4; n++) for (const row of rows) if (ids.has(row.parent)) ids.add(row.id);
    return rows.filter(row => ids.has(row.id)).reduce((sum, row) => ({ cpu: sum.cpu + row.cpu, rss: sum.rss + row.rss }), { cpu: 0, rss: 0 });
  }
  async function run(variant, clients) {
    const child = fork(fileURLToPath(import.meta.url), ['--worker', root, variant, String(clients), baseline], { stdio: ['ignore', 'ignore', 'inherit', 'ipc'] });
    let socket, ticker, sampler;
    const deadline = setTimeout(() => child.kill('SIGKILL'), 30_000);
    const wait = type => new Promise((resolve, reject) => {
      const receive = message => { if (message.type === type) { child.off('exit', exit); child.off('message', receive); resolve(message); } };
      const exit = code => { child.off('message', receive); reject(new Error('Benchmark worker exited ' + code)); };
      child.on('message', receive); child.once('exit', exit);
    });
    try {
      const ready = await wait('ready');
      socket = new WebSocket('ws://127.0.0.1:' + ready.port);
      const pending = new Map(), latency = [];
      let index = 0, text = '', terminalExited = false;
      socket.on('message', raw => {
        const message = JSON.parse(raw);
        if (message.type === 'exit') terminalExited = true;
        if (message.type !== 'output') return;
        text += message.data;
        for (const match of text.matchAll(/K\d{8}\r?\n/g)) {
          const key = match[0].trim(), at = pending.get(key);
          if (at !== undefined) { latency.push(performance.now() - at); pending.delete(key); }
        }
        text = text.slice(-2048);
      });
      await new Promise((resolve, reject) => { socket.once('open', resolve); socket.once('error', reject); });
      const before = await sample(child.pid);
      let peak = before.rss;
      let sampling;
      sampler = setInterval(() => {
        sampling ??= sample(child.pid).then(value => { peak = Math.max(peak, value.rss); }).finally(() => { sampling = undefined; });
      }, 100);
      ticker = setInterval(() => {
        const key = 'K' + String(++index).padStart(8, '0');
        pending.set(key, performance.now());
        if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ type: 'input', data: key + '\n' }));
      }, 20);
      const done = wait('done');
      child.send('start');
      const result = await done;
      clearInterval(ticker); clearInterval(sampler);
      await sampling;
      const after = await sample(child.pid);
      for (let n = 0; n < 100 && pending.size; n++) await delay(10);
      if (variant === 'rust') {
        assert.equal(pending.size, 0, 'every terminal input must echo back');
        assert.equal(terminalExited, false, 'terminal must stay connected');
      }
      console.log(JSON.stringify({ variant, clients, ...result, totalCpuMsPerScan: (after.cpu - before.cpu) / result.scans, peakTreeRssMiB: Math.max(peak, after.rss), inputAttempts: index, inputSamples: latency.length, inputLost: pending.size, terminalExited, inputP50: percentile(latency, .5), inputP95: percentile(latency, .95), inputMax: latency.length ? Math.max(...latency) : null }));
    } finally {
      clearTimeout(deadline); clearInterval(ticker); clearInterval(sampler);
      socket?.terminate();
      const exited = child.exitCode !== null || child.signalCode !== null ? Promise.resolve() : new Promise(resolve => child.once('exit', resolve));
      if (child.connected) child.disconnect();
      const kill = setTimeout(() => child.kill('SIGKILL'), 3000);
      await exited; clearTimeout(kill);
    }
  }
  try {
    mkdirSync(join(root, 'sessions'));
    const ordinary = JSON.stringify({ type: 'response_item', payload: { text: 'x'.repeat(900) } }) + '\n';
    const token = JSON.stringify({ timestamp: '2026-01-01T00:00:00Z', payload: { type: 'token_count', rate_limits: { primary: { used_percent: 20, window_minutes: 300 } }, info: { total_token_usage: { total_tokens: 120 } } } }) + '\n';
    const block = ordinary.repeat(49) + token;
    const file = block.repeat(Math.ceil(2 * 1024 * 1024 / block.length));
    for (let i = 0; i < 24; i++) writeFileSync(join(root, 'sessions', String(i).padStart(2, '0') + '.jsonl'), file);
    // Fresh processes per case, alternating order over three repetitions.
    for (let repetition = 0; repetition < 3; repetition++) for (const clients of [1, 4]) {
      for (const variant of repetition % 2 ? ['rust', 'js'] : ['js', 'rust']) await run(variant, clients);
    }
  } finally { rmSync(root, { recursive: true, force: true }); }
}
