import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { totalmem } from 'node:os';
import { statfs } from 'node:fs/promises';
import { createServerMonitoring, cpuUsage } from '../server/modules/servers/monitoring.js';
import { renderServerMonitoring } from '../src/features/servers/server-monitoring.js';
import { setLanguage } from '../src/app/i18n.js';
import { macosMemory, linuxMemory } from '../server/modules/servers/memory.js';

const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
const cpu = (user, idle) => ({ times: { user, nice: 0, sys: 0, idle, irq: 0 } });
afterEach(() => setLanguage('en'));

test('macOS memory excludes reclaimable cache even when compressed pages exceed free and inactive memory', () => {
  const page = 16384, total = 1000 * page;
  const memory = macosMemory(total, `Mach Virtual Memory Statistics: (page size of ${page} bytes)
Pages free: 10.
Pages inactive: 200.
Pages speculative: 3.
Pages wired down: 100.
Pages purgeable: 10.
File-backed pages: 140.
Anonymous pages: 400.
Pages occupied by compressor: 300.
Pages stored in compressor: 1200.`, 'total = 256.00M used = 0.00M free = 256.00M');
  assert.equal(memory.usedPercent, 84);
  assert.equal(memory.usedBytes, 840 * page);
  assert.equal(memory.availableBytes, 160 * page);
  assert.equal(memory.cachedBytes, 150 * page);
  assert.equal(memory.appBytes, 390 * page);
  assert.equal(memory.wiredBytes, 100 * page);
  assert.equal(memory.compressedBytes, 300 * page);
  assert.equal(memory.freeBytes, 10 * page);
  assert.equal(memory.swapUsedBytes, 0);
  assert.equal(memory.swapTotalBytes, 256 * 1024 ** 2);
  assert.equal(memory.source, 'macos-vm');
  assert.equal(macosMemory(total, 'invalid counters'), null);
});

test('Linux memory uses MemAvailable and keeps shared memory out of reclaimable cache', () => {
  const memory = linuxMemory('MemTotal: 1000 kB\nMemFree: 10 kB\nMemAvailable: 200 kB\nBuffers: 25 kB\nCached: 100 kB\nSReclaimable: 50 kB\nShmem: 10 kB\nSwapTotal: 300 kB\nSwapFree: 200 kB\n');
  assert.equal(memory.usedPercent, 80);
  assert.equal(memory.availableBytes, 200 * 1024);
  assert.equal(memory.cachedBytes, 165 * 1024);
  assert.equal(memory.freeBytes, 10 * 1024);
  assert.equal(memory.swapUsedBytes, 100 * 1024);
  assert.equal(linuxMemory('MemTotal: 1000 kB\n'), null);
});

test('memory details render zero swap, physical compression and translated labels without inventing unavailable fields', () => {
  const data = { memory: { totalBytes: 16 * 1024 ** 3, usedBytes: 13 * 1024 ** 3, availableBytes: 3 * 1024 ** 3, usedPercent: 81.3, appBytes: 4 * 1024 ** 3, wiredBytes: 2 * 1024 ** 3, compressedBytes: 6 * 1024 ** 3, cachedBytes: 2 * 1024 ** 3, freeBytes: 1024 ** 3, swapUsedBytes: 0, source: 'macos-vm' } };
  const html = renderServerMonitoring(data, esc);
  for (const label of ['App memory', 'Wired memory', 'Compressed', 'Cached files', 'Free RAM', 'Swap used']) assert.ok(html.includes(label), label);
  assert.match(html, /0 B/);
  assert.match(html, /Memory Pressure/);
  assert.doesNotMatch(renderServerMonitoring({ memory: { totalBytes: 16 * 1024 ** 3 } }, esc), /server-memory-details/);
  setLanguage('vi');
  assert.match(renderServerMonitoring(data, esc), /Bộ nhớ ứng dụng/);
});

test('CPU usage measures elapsed busy time across cores, rather than cumulative time or load average', () => {
  assert.equal(cpuUsage([cpu(900, 100), cpu(900, 100)], [cpu(925, 175), cpu(975, 125)]), 50);
  assert.equal(cpuUsage([cpu(900, 100)], [cpu(900, 200)]), 0);
  assert.equal(cpuUsage([cpu(900, 100)], [cpu(1000, 100)]), 100);
  assert.equal(cpuUsage([], []), null);
  assert.equal(cpuUsage([cpu(0, 0)], [cpu(0, 0)]), null);
  assert.equal(cpuUsage([cpu(900, 100)], [cpu(0, 0)]), null);
  assert.equal(cpuUsage([cpu(0, 0)], [cpu(1, 0), cpu(1, 0)]), null);
});

test('live monitoring reports OS memory and the chosen filesystem, with shared concurrent snapshots', async () => {
  const path = process.cwd(), collect = createServerMonitoring(path);
  const [first, second] = await Promise.all([collect(), collect()]);
  assert.equal(first, second);
  assert.equal(await collect(), first);
  assert.ok(first.observedAt <= Date.now());
  assert.ok(first.cpu.cores > 0);
  assert.ok(Number.isFinite(first.cpu.usedPercent) && first.cpu.usedPercent >= 0 && first.cpu.usedPercent <= 100);
  assert.equal(first.memory.totalBytes, totalmem());
  assert.equal(first.memory.usedBytes + first.memory.availableBytes, first.memory.totalBytes);
  assert.equal(first.disk.path, path);
  const fs = await statfs(path);
  assert.equal(first.disk.totalBytes, fs.blocks * fs.bsize);
  for (const metric of [first.memory, first.disk]) {
    assert.ok(metric.usedBytes >= 0 && metric.usedBytes <= metric.totalBytes);
    assert.ok(metric.availableBytes >= 0 && metric.availableBytes <= metric.totalBytes);
    assert.ok(metric.usedPercent >= 0 && metric.usedPercent <= 100);
  }
});

test('an unavailable filesystem does not hide CPU and RAM or invent disk usage', async () => {
  const data = await createServerMonitoring('/missing-harbor-monitoring-filesystem')();
  assert.deepEqual(data.disk, { path: '/missing-harbor-monitoring-filesystem' });
  assert.ok(data.memory.totalBytes > 0);
  assert.ok(data.cpu.cores > 0);
});

test('monitoring renders real zero usage, unknown values and escaped server metadata in both languages', () => {
  const data = { observedAt: Date.now(), cpu: { usedPercent: 0, cores: 8, model: '<img onerror=alert(1)>' }, memory: { totalBytes: 8 * 1024 ** 3, usedBytes: 2 * 1024 ** 3, availableBytes: 6 * 1024 ** 3, usedPercent: 25 }, disk: { path: '/tmp/<project>' } };
  const html = renderServerMonitoring(data, esc);
  assert.match(html, /0%/); assert.match(html, /25%/); assert.match(html, /8 CPU threads/); assert.match(html, /6 GiB available/);
  assert.ok(html.includes(esc(data.cpu.model))); assert.ok(html.includes(esc(data.disk.path))); assert.doesNotMatch(html, /<img/);
  assert.match(html, /Metrics are unavailable on this server/);
  assert.doesNotMatch(renderServerMonitoring(undefined, esc), /aria-valuenow="0"/);
  setLanguage('vi'); assert.match(renderServerMonitoring(data, esc), /8 luồng CPU/);
});
