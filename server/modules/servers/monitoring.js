import { cpus } from 'node:os';
import { statfs } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { readMemory } from './memory.js';

export function cpuUsage(before, after) {
  if (!before.length || before.length !== after.length) return null;
  let total = 0, idle = 0;
  for (let index = 0; index < after.length; index++) {
    const previous = before[index].times, current = after[index].times;
    const elapsed = Object.values(current).reduce((sum, value) => sum + value, 0) - Object.values(previous).reduce((sum, value) => sum + value, 0);
    const inactive = current.idle - previous.idle;
    if (!Number.isFinite(elapsed) || !Number.isFinite(inactive) || elapsed < 0 || inactive < 0 || inactive > elapsed) return null;
    total += elapsed; idle += inactive;
  }
  return total > 0 ? Math.round((total - idle) / total * 1000) / 10 : null;
}

function capacity(total, free, available = free) {
  if (!Number.isFinite(total) || total <= 0 || !Number.isFinite(free) || !Number.isFinite(available)) return null;
  const used = total - Math.max(0, Math.min(total, free));
  return { totalBytes: total, usedBytes: used, availableBytes: Math.max(0, Math.min(total, available)), usedPercent: Math.round(used / total * 1000) / 10 };
}

export function createServerMonitoring(path, nativeHost) {
  let pending, latest;
  async function sample() {
    const before = cpus();
    const [disk, memory] = await Promise.allSettled([statfs(path), readMemory(), delay(200)]);
    const after = cpus();
    const info = disk.status === 'fulfilled' ? disk.value : null;
    return {
      observedAt: Date.now(),
      cpu: { usedPercent: cpuUsage(before, after), cores: after.length, model: after[0]?.model || '' },
      memory: memory.status === 'fulfilled' ? memory.value : null,
      disk: { path, ...(info ? capacity(info.blocks * info.bsize, info.bfree * info.bsize, info.bavail * info.bsize) : null) },
    };
  }
  return async () => {
    if (latest && Date.now() - latest.observedAt < 1000) return latest;
    if (!pending) pending = (nativeHost?.available ? nativeHost.monitor(path) : sample()).then(value => { latest = value; return value; }).finally(() => { pending = null; });
    return pending;
  };
}
