import { fork } from 'node:child_process';

const cache = new Map();
const pending = new Map();
let tail = Promise.resolve();

function render(file) {
  return new Promise(resolve => {
    // Pass only the already checked descriptor. Never reopen by pathname.
    const child = fork(new URL('./thumbnail-worker.js', import.meta.url), [file.mime, String(file.size)], {
      stdio: ['ignore', 'pipe', 'ignore', file.handle.fd, 'ipc'],
      execArgv: ['--max-old-space-size=96'],
      env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, HARBOR_FFMPEG: process.env.HARBOR_FFMPEG, VIPS_CONCURRENCY: '1' },
    });
    const timeout = setTimeout(() => child.kill('SIGKILL'), 5000);
    const chunks = [];
    let size = 0;
    child.stdout.on('data', chunk => {
      size += chunk.length;
      if (size > 65536) child.kill('SIGKILL');
      else chunks.push(chunk);
    });
    child.on('error', () => resolve(null));
    child.once('close', code => {
      clearTimeout(timeout);
      resolve(code === 0 && size && size <= 65536 ? Buffer.concat(chunks) : null);
    });
  });
}

export async function thumbnail(file) {
  const key = JSON.stringify([file.fileVersion, file.mime]);
  if (cache.has(key)) return cache.get(key);
  if (pending.has(key)) return pending.get(key);
  if (pending.size >= 8) return null;
  const job = tail.then(() => render(file)).catch(() => null).then(bytes => {
    if (cache.size >= 96) cache.delete(cache.keys().next().value);
    cache.set(key, bytes);
    pending.delete(key);
    return bytes;
  });
  pending.set(key, job);
  tail = job;
  return job;
}
