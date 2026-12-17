import { randomUUID } from 'node:crypto';
import { binaryPreviewType, openPreviewResource } from '../workspace/web-preview.js';

// A pull permits at most one raw frame. Requests/replies other than the raw
// payload keep the existing JSONL protocol, including the v1 buffered fallback.
const maxFrame = 64 * 1024;
const maxWindow = 256 * 1024;
async function readChunk(item, limit) {
  const bytes = item.tail?.length ? item.tail : (await item.reader.read()).value;
  item.controller.signal.throwIfAborted();
  if (!bytes?.length || bytes.length > item.remaining) throw invalid();
  const chunk = bytes.subarray(0, limit);
  item.tail = bytes.subarray(chunk.length);
  item.remaining -= chunk.length;
  return chunk;
}
const invalid = () => Object.assign(new Error('Dữ liệu preview SSH không hợp lệ.'), { status: 502 });

export function createPreviewWorker({ checkSession, blockedPorts, send, write }) {
  const active = new Map();
  function cancel(channel) {
    const item = active.get(channel);
    if (!item) return;
    active.delete(channel);
    clearTimeout(item.timer);
    item.controller.abort();
  }
  async function receive({ type, id, channel, input, sessionId, window }) {
    if (type === 'preview-cancel-v1') return cancel(channel);
    if (typeof channel !== 'string' || !/^[a-f0-9-]{36}$/.test(channel) || !/^[0-9]{1,16}$/.test(id)) throw invalid();
    if (type === 'preview-open-v1') {
      if (active.has(channel) || input?.method !== 'GET' || typeof sessionId !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(sessionId)) throw invalid();
      if (active.size >= 16) return send({ id, result: { unavailable: true } }); // No request has started.
      const item = { controller: new AbortController(), timer: setTimeout(() => cancel(channel), 25_000) };
      active.set(channel, item);
      try {
        const signal = item.controller.signal;
        await checkSession(sessionId, signal);
        const { stream, bytes, ...metadata } = await openPreviewResource(input, blockedPorts, signal);
        signal.throwIfAborted();
        if (stream) {
          item.reader = stream.getReader();
          item.remaining = metadata.length;
          send({ id, result: { ...metadata, binary: true, previewWindowV1: true } });
        } else {
          cancel(channel);
          send({ id, result: { ...metadata, body: bytes.toString('base64') } });
        }
      } catch (error) {
        cancel(channel);
        send({ id, result: { error: error.status ? error.message : 'Không kết nối được preview.', status: error.status || 502 } });
      }
      return;
    }
    const item = active.get(channel);
    if (type !== 'preview-read-v1' || !item?.reader || item.reading) throw invalid();
    item.reading = true;
    try {
      let chunk;
      if (window === true) {
        // Put a bounded amount of upstream data in each subsequent response.
        // The first request does not use a window, so early bytes need no fill.
        const capacity = Math.min(maxWindow, item.remaining);
        chunk = Buffer.allocUnsafe(capacity);
        for (let offset = 0; offset < capacity;) {
          const part = await readChunk(item, capacity - offset);
          chunk.set(part, offset);
          offset += part.length;
        }
      } else {
        chunk = await readChunk(item, maxFrame);
      }
      // One stdout write; other socket events can only appear BETWEEN frames.
      write(Buffer.concat([Buffer.from('\0' + id + ':' + chunk.length + '\n'), chunk]));
      if (!item.remaining) cancel(channel);
    } catch (error) { cancel(channel); throw error; }
    finally { item.reading = false; }
  }
  return { receive, close() { for (const channel of active.keys()) cancel(channel); } };
}

export async function pullPreview(link, sessionId, input, signal) {
  if (!link.previewV1 || !link.native?.previewV1) return null;
  const channel = randomUUID();
  signal.throwIfAborted();
  const cancel = () => {
    try { link.send({ type: 'preview-cancel-v1', channel }); } catch { /* link closed */ }
  };
  signal.addEventListener('abort', cancel, { once: true });
  try {
    const meta = await link.request('preview-open-v1', { channel, sessionId, input });
    signal.throwIfAborted();
    if (!meta?.binary) signal.removeEventListener('abort', cancel);
    if (meta?.unavailable) return null;
    if (meta?.error) throw Object.assign(new Error(meta.error), { status: meta.status });
    if (!meta || typeof meta.contentType !== 'string') throw invalid();
    if (!meta.binary) {
      if (typeof meta.body !== 'string') throw invalid();
      return { status: meta.status, contentType: meta.contentType, location: meta.location, body: meta.body };
    }
    if (meta.status !== 200 || meta.location || !binaryPreviewType(meta.contentType) ||
        !Number.isSafeInteger(meta.length) || meta.length <= 0 || meta.length > 6 * 1024 * 1024) throw invalid();
    async function* read() {
      let remaining = meta.length;
      try {
        let first = true;
        while (remaining) {
          signal.throwIfAborted();
          const window = !first && link.native.previewWindowV1 && meta.previewWindowV1 === true;
          const bytes = await link.request('preview-read-v1', { channel, ...(window && { window: true }) });
          if (!Buffer.isBuffer(bytes) || !bytes.length || bytes.length > (window ? maxWindow : maxFrame) || bytes.length > remaining) throw invalid();
          first = false;
          remaining -= bytes.length;
          yield bytes;
        }
      } finally {
        signal.removeEventListener('abort', cancel);
        if (remaining && !signal.aborted) cancel();
      }
    }
    return { status: 200, contentType: meta.contentType, length: meta.length, stream: read() };
  } catch (error) {
    signal.removeEventListener('abort', cancel);
    if (!signal.aborted) cancel();
    throw error;
  }
}
