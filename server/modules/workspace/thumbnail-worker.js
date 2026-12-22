import { readSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { setPriority } from 'node:os';

try { setPriority(0, 10); } catch { /* best effort on restricted hosts */ }
const [, , mime, length] = process.argv;
const video = mime.startsWith('video/');
const ffmpeg = process.env.HARBOR_FFMPEG;
if (video && !ffmpeg) process.exit(0);
const size = Number(length);
if (!video && size > 16 * 1024 * 1024) process.exit(0);
const input = Buffer.alloc(video ? Math.min(1024 * 1024, Math.floor(size / 2)) : size);
for (let offset = 0; offset < input.length;) {
  const count = readSync(3, input, offset, input.length - offset, offset);
  if (!count) process.exit(1);
  offset += count;
}
if (video) {
  // Only a bounded prefix, no seeking, external URLs or playlist demuxers.
  const result = spawnSync(ffmpeg, [
    '-v', 'error', '-protocol_whitelist', 'pipe', '-f', mime === 'video/webm' ? 'matroska' : 'mov',
    '-threads', '1', '-i', 'pipe:0', '-frames:v', '1', '-an', '-filter_threads', '1',
    '-vf', 'scale=256:256:force_original_aspect_ratio=decrease', '-threads', '1',
    '-f', 'image2pipe', '-vcodec', 'mjpeg', 'pipe:1',
  ], { input, timeout: 3000, killSignal: 'SIGKILL', maxBuffer: 65536 });
  if (result.status === 0) process.stdout.write(result.stdout);
} else {
  const { default: sharp } = await import('sharp');
  sharp.concurrency(1);
  sharp.cache(false);
  const jpeg = await sharp(input, { limitInputPixels: 32_000_000, pages: 1 })
    .rotate().resize(256, 256, { fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 72 }).toBuffer();
  process.stdout.write(jpeg);
}
