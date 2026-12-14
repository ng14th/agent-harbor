import { totalmem, freemem, platform } from 'node:os';
import { readFile } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const exec = promisify(execFile);
function snapshot(total, available, details) {
  available = Math.max(0, Math.min(total, available));
  const used = total - available;
  return { totalBytes: total, usedBytes: used, availableBytes: available, usedPercent: Math.round(used / total * 1000) / 10, ...details };
}

export function macosMemory(total, vm, swap = '') {
  const page = Number(String(vm).match(/page size of (\d+) bytes/)?.[1]);
  const pages = Object.fromEntries([...String(vm).matchAll(/^([^:\n]+):\s*(\d+)\./gm)].map(([, key, value]) => [key.trim(), Number(value)]));
  const required = ['Pages free', 'Pages wired down', 'Pages purgeable', 'File-backed pages', 'Anonymous pages', 'Pages occupied by compressor'];
  if (!(total > 0 && page > 0) || !required.every(key => Number.isFinite(pages[key]))) return null;
  // vm_stat already subtracts speculative pages from "Pages free".
  const free = Math.min(total, pages['Pages free'] * page);
  const cached = Math.min(total - free, (pages['File-backed pages'] + pages['Pages purgeable']) * page);
  const details = {
    source: 'macos-vm', freeBytes: free, cachedBytes: cached,
    appBytes: Math.max(0, pages['Anonymous pages'] - pages['Pages purgeable']) * page,
    wiredBytes: pages['Pages wired down'] * page,
    compressedBytes: pages['Pages occupied by compressor'] * page,
  };
  const values = Object.fromEntries([...String(swap).matchAll(/(total|used)\s*=\s*([\d.]+)([KMGT]?)/g)].map(([, key, value, unit]) => [key, Math.round(Number(value) * 1024 ** (unit ? 'KMGT'.indexOf(unit) + 1 : 0))]));
  if (Number.isFinite(values.total) && Number.isFinite(values.used)) Object.assign(details, { swapTotalBytes: values.total, swapUsedBytes: Math.min(values.total, values.used) });
  return snapshot(total, free + cached, details);
}

export function linuxMemory(text) {
  const values = Object.fromEntries([...String(text).matchAll(/^(\w+):\s*(\d+)\s+kB\s*$/gm)].map(([, key, value]) => [key, Number(value) * 1024]));
  if (!(values.MemTotal > 0) || !Number.isFinite(values.MemAvailable)) return null;
  const details = { source: 'linux-meminfo' };
  if (Number.isFinite(values.MemFree)) details.freeBytes = values.MemFree;
  if (['Buffers', 'Cached', 'SReclaimable', 'Shmem'].every(key => Number.isFinite(values[key]))) details.cachedBytes = Math.max(0, values.Buffers + values.Cached + values.SReclaimable - values.Shmem);
  if (Number.isFinite(values.SwapTotal) && Number.isFinite(values.SwapFree)) Object.assign(details, { swapTotalBytes: values.SwapTotal, swapUsedBytes: Math.max(0, values.SwapTotal - values.SwapFree) });
  return snapshot(values.MemTotal, values.MemAvailable, details);
}

export async function readMemory() {
  if (platform() === 'darwin') {
    const options = { timeout: 1500, maxBuffer: 64 * 1024, env: { ...process.env, LC_ALL: 'C' } };
    const [vm, swap] = await Promise.allSettled([exec('/usr/bin/vm_stat', [], options), exec('/usr/sbin/sysctl', ['-n', 'vm.swapusage'], options)]);
    return vm.status === 'fulfilled' ? macosMemory(totalmem(), vm.value.stdout, swap.status === 'fulfilled' ? swap.value.stdout : '') : null;
  }
  if (platform() === 'linux') return linuxMemory(await readFile('/proc/meminfo', 'utf8').catch(() => ''));
  return snapshot(totalmem(), freemem(), { source: 'os-free' });
}
