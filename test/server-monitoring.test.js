import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { totalmem } from 'node:os';
import { statfs } from 'node:fs/promises';
import { createServerMonitoring } from '../server/modules/servers/monitoring.js';
import { renderServerMonitoring } from '../apps/admin/src/features/servers/server-monitoring.js';
import { setLanguage } from '../apps/admin/src/app/i18n.js';
import { createNativeHost } from '../server/runtime/native-runtime.js';

const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
const hosts = [];
const nativeHost = () => { const host = createNativeHost(); hosts.push(host); return host; };
afterEach(() => { for (const host of hosts.splice(0)) host.close(); });
afterEach(() => setLanguage('en'));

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

test('monitoring requires a native host and propagates failure without sampling in Node', async () => {
  assert.throws(() => createServerMonitoring(process.cwd()), /Native host is required/);
  const collect = createServerMonitoring(process.cwd(), { available: true, monitor: async () => { throw new Error('native unavailable'); } });
  await assert.rejects(collect(), /native unavailable/);
});

test('live monitoring reports OS memory and the chosen filesystem, with shared concurrent snapshots', async () => {
  const path = process.cwd(), collect = createServerMonitoring(path, nativeHost());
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
  const data = await createServerMonitoring('/missing-harbor-monitoring-filesystem', nativeHost())();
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
