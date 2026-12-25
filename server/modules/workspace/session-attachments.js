import {
  appendFileSync, closeSync, constants, copyFileSync, lstatSync, mkdirSync, openSync,
  readFileSync, readSync, readdirSync, realpathSync, renameSync, rmSync, statSync, fstatSync, writeFileSync,
} from 'node:fs';
import { writeFile, open } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { basename, isAbsolute, join } from 'node:path';
import { attachmentBytes, attachmentChunk, attachmentCount, binaryAttachmentChunk } from '../../../common/attachment-limits.js';
import { ensureSessionMediaDirectory, sessionMediaDirectory } from './session-output.js';

const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const tokenPattern = /^harbor-(file|folder):([a-f0-9-]{36})$/;
const stagingLifetime = 30 * 60_000;
// Main HTTP and Team publication can instantiate separate managers for the same path.
const stageOwners = new Map();
const invalid = () => new Error('Đính kèm không hợp lệ.');
const nameFor = value => {
  const name = typeof value === 'string' ? value.replace(/[<>:"/\\|?*\x00-\x1f\x7f]/g, '_').trim().slice(0, 120) : '';
  if (!name || /^\.+$/.test(name)) throw invalid();
  return name;
};
const filename = name => /^(\.|(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$))/i.test(name)
  ? '_' + name.replace(/[. ]+$/, '') : name.replace(/[. ]+$/, '');
const revision = info => [info.dev, info.ino, info.size, info.mtimeMs, info.ctimeMs].join(':');

function descriptor(root, id) {
  const dir = join(root, id);
  if (realpathSync(dir) !== dir || !lstatSync(dir).isDirectory()) throw invalid();
  const manifest = join(dir, 'attachment.json');
  if (realpathSync(manifest) !== manifest || !lstatSync(manifest).isFile() || statSync(manifest).size > 4096) throw invalid();
  const meta = JSON.parse(readFileSync(manifest, 'utf8'));
  if (meta.name !== nameFor(meta.name) || !['file', 'folder'].includes(meta.kind) ||
      !['client', 'host'].includes(meta.device) || !Number.isSafeInteger(meta.size) ||
      meta.size < 0 || meta.size > attachmentBytes) throw invalid();
  const key = 'harbor-' + meta.kind + ':' + id;
  const relativePath = join(id, 'data', filename(meta.name));
  const path = meta.kind === 'file' ? join(root, relativePath) : '';
  const info = path && lstatSync(path);
  if (path && (!info.isFile() || info.size > attachmentBytes || realpathSync(path) !== path)) throw invalid();
  return { ...meta, id, source: key, key, path, root, relativePath, info, version: revision(info || lstatSync(manifest)) };
}

export function listSessionAttachments(dataDir, scope, source) {
  const root = join(sessionMediaDirectory(dataDir, scope), 'inputs');
  const match = typeof source === 'string' && tokenPattern.exec(source);
  if (source && (!match || !uuid.test(match[2]))) return [];
  let entries;
  try {
    if (realpathSync(root) !== root) return [];
    entries = match ? [match[2]] : readdirSync(root).filter(id => uuid.test(id));
  } catch (error) { if (error.code === 'ENOENT') return []; throw error; }
  return entries.flatMap(id => {
    try {
      const row = descriptor(root, id);
      return row.complete && (!source || row.source === source) ? [row] : [];
    } catch { return []; }
  });
}

const reference = ({ source, name, path }) => ({ source, name, path });

export function createSessionAttachments(dataDir) {
  dataDir = realpathSync(dataDir);
  const staging = join(dataDir, 'attachment-staging');
  let state = stageOwners.get(staging);
  if (!state) { state = { cancelled: new Map(), rawWrites: new Set() }; stageOwners.set(staging, state); }
  const { cancelled, rawWrites } = state;
  function reap(now = Date.now()) {
    for (const [id, expires] of cancelled) if (expires <= now) cancelled.delete(id);
    let entries;
    try {
      if (realpathSync(staging) !== staging) throw invalid();
      entries = readdirSync(staging, { withFileTypes: true }).filter(entry => entry.isDirectory() && uuid.test(entry.name));
    } catch (error) { if (error.code === 'ENOENT') return; throw error; }
    for (const entry of entries) {
      if (rawWrites.has(entry.name)) continue;
      const path = join(staging, entry.name);
      if (now - (lstatSync(join(path, 'attachment.json'), { throwIfNoEntry: false }) || lstatSync(path)).mtimeMs >= stagingLifetime) rmSync(path, { recursive: true, force: true });
    }
  }
  function discard(id) {
    if (typeof id !== 'string' || !uuid.test(id)) throw invalid();
    cancelled.set(id, Date.now() + stagingLifetime);
    // The writer owns cleanup after its outstanding write settles.
    if (rawWrites.has(id)) return;
    try {
      if (realpathSync(staging) !== staging) throw invalid();
      rmSync(join(staging, id), { recursive: true, force: true });
    } catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
  function stage(input) {
    const { id, device, kind } = input;
    if (typeof id !== 'string' || !uuid.test(id) || !['client', 'host'].includes(device) || !['file', 'folder'].includes(kind)) throw invalid();
    mkdirSync(staging, { recursive: true, mode: 0o700 });
    reap();
    if (cancelled.has(id) || rawWrites.has(id)) throw Object.assign(invalid(), { status: 409 });
    const dir = join(staging, id), manifest = join(dir, 'attachment.json');
    let created = false;
    try {
      if (device === 'client' && kind === 'file' && input.offset > 0) {
        const row = descriptor(staging, id);
        if (row.transport === 'raw' || row.complete || row.kind !== kind || row.device !== device || row.info.size !== input.offset || row.size !== input.size) throw invalid();
        appendChunk(row.path, input);
        writeFileSync(manifest, JSON.stringify({ device, kind, name: row.name, size: row.size, complete: input.last }), { mode: 0o600 });
        return { id };
      }
      if (readdirSync(staging).length >= 32) throw new Error('Kho tải tệp tạm đã đầy. Hãy thử lại sau.');
      let name = input.name, size = 0, hostPath;
      if (device === 'host') {
        if (typeof input.path !== 'string' || !isAbsolute(input.path) || input.path.length > 4096) throw invalid();
        hostPath = realpathSync(input.path);
        const info = statSync(hostPath);
        if (kind === 'folder' ? !info.isDirectory() : !info.isFile()) throw invalid();
        name = basename(input.path) || basename(hostPath) || input.path;
        size = kind === 'file' ? info.size : 0;
      } else if (kind === 'file') size = input.size;
      name = nameFor(name);
      if (!Number.isSafeInteger(size) || size < 0 || size > attachmentBytes) throw new Error('Tệp phương tiện tối đa 64 MiB.');
      mkdirSync(dir, { mode: 0o700 }); created = true;
      if (kind === 'file') {
        mkdirSync(join(dir, 'data'), { mode: 0o700 });
        const target = join(dir, 'data', filename(name));
        if (hostPath) {
          const fd = openSync(hostPath, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
          try {
            const before = fstatSync(fd);
            if (!before.isFile() || before.size !== size || realpathSync(hostPath) !== hostPath || revision(statSync(hostPath)) !== revision(before)) throw invalid();
            const bytes = Buffer.alloc(size);
            let offset = 0;
            while (offset < size) {
              const read = readSync(fd, bytes, offset, size - offset, offset);
              if (!read) throw invalid();
              offset += read;
            }
            if (revision(fstatSync(fd)) !== revision(before)) throw invalid();
            writeFileSync(target, bytes, { flag: 'wx', mode: 0o600 });
          } finally { closeSync(fd); }
        } else {
          writeFileSync(target, '', { flag: 'wx', mode: 0o600 });
          appendChunk(target, input);
        }
      }
      writeFileSync(manifest, JSON.stringify({ device, kind, name, size, complete: device === 'host' || kind === 'folder' || input.last }), { flag: 'wx', mode: 0o600 });
      return { id };
    } catch (error) {
      if (created) rmSync(dir, { recursive: true, force: true });
      throw error;
    }
  }
  async function stageBinary({ id, name, offset, size, last, bytes }) {
    const conflict = () => Object.assign(invalid(), { status: 409 });
    if (typeof id !== 'string' || !uuid.test(id) || typeof name !== 'string' ||
        !Buffer.isBuffer(bytes) || bytes.length > binaryAttachmentChunk || !Number.isSafeInteger(size) ||
        size < 0 || size > attachmentBytes || !Number.isSafeInteger(offset) || offset < 0 ||
        offset % binaryAttachmentChunk || (!bytes.length && size !== 0) || typeof last !== 'boolean' || offset + bytes.length > size ||
        last !== (offset + bytes.length === size) || (!last && bytes.length !== binaryAttachmentChunk)) throw invalid();
    if (cancelled.has(id)) throw conflict();
    if (rawWrites.has(id)) throw Object.assign(invalid(), { status: 429 });
    name = nameFor(name);
    mkdirSync(staging, { recursive: true, mode: 0o700 });
    if (realpathSync(staging) !== staging) throw invalid();
    const dir = join(staging, id), manifest = join(dir, 'attachment.json');
    let created = false, handle, appendStarted = false, wroteManifest = false, temporary = '';
    rawWrites.add(id);
    try {
      const next = offset + bytes.length;
      if (offset !== 0 || lstatSync(dir, { throwIfNoEntry: false })) {
        const row = descriptor(staging, id);
        if (row.transport !== 'raw' || row.kind !== 'file' || row.device !== 'client' ||
            row.name !== name || row.size !== size || row.info.size !== row.received) throw conflict();
        const repeated = next <= row.received;
        if (!repeated && (row.complete || offset !== row.received)) throw conflict();
        const flags = repeated ? constants.O_RDONLY : constants.O_WRONLY | constants.O_APPEND;
        handle = await open(row.path, flags | constants.O_NOFOLLOW | constants.O_NONBLOCK);
        const info = await handle.stat();
        if (!info.isFile() || revision(info) !== revision(row.info) || cancelled.has(id)) throw conflict();
        if (repeated) {
          // A lost response can lead the client to repeat a chunk. Verify it
          // using a bounded scratch buffer rather than appending or rewriting.
          const part = Buffer.allocUnsafe(Math.min(64 * 1024, bytes.length));
          for (let checked = 0; checked < bytes.length;) {
            const requested = Math.min(part.length, bytes.length - checked);
            const { bytesRead } = await handle.read(part, 0, requested, offset + checked);
            if (!bytesRead || !part.subarray(0, bytesRead).equals(bytes.subarray(checked, checked + bytesRead))) throw conflict();
            checked += bytesRead;
          }
          if (revision(await handle.stat()) !== revision(info) || cancelled.has(id)) throw conflict();
          return { id };
        }
        appendStarted = true;
        await handle.appendFile(bytes);
      } else {
        if (readdirSync(staging).length >= 32) throw Object.assign(new Error('Kho tải tệp tạm đã đầy. Hãy thử lại sau.'), { status: 429 });
        try { mkdirSync(dir, { mode: 0o700 }); }
        catch (error) { if (error.code === 'EEXIST') throw conflict(); throw error; }
        created = true;
        mkdirSync(join(dir, 'data'), { mode: 0o700 });
        await writeFile(join(dir, 'data', filename(name)), bytes, { flag: 'wx', mode: 0o600 });
      }
      temporary = join(dir, '.attachment-' + randomUUID() + '.tmp');
      await writeFile(temporary, JSON.stringify({ device: 'client', kind: 'file', name, size, complete: last, received: next, transport: 'raw' }), { flag: 'wx', mode: 0o600 });
      if (cancelled.has(id)) throw conflict();
      // The old manifest continues to describe the acknowledged length until the replacement is complete.
      renameSync(temporary, manifest);
      wroteManifest = true;
      return { id };
    } catch (error) {
      if (created || cancelled.has(id)) rmSync(dir, { recursive: true, force: true });
      else {
        if (temporary) rmSync(temporary, { force: true });
        if (appendStarted && !wroteManifest) {
          try { await handle.truncate(offset); }
          catch { rmSync(dir, { recursive: true, force: true }); }
          if (cancelled.has(id)) rmSync(dir, { recursive: true, force: true });
        }
      }
      throw error;
    } finally {
      try { await handle?.close(); }
      finally {
        try { if (cancelled.has(id)) rmSync(dir, { recursive: true, force: true }); }
        finally { rawWrites.delete(id); }
      }
    }
  }
  function appendChunk(path, { offset, size, data, last }) {
    if (!Number.isSafeInteger(offset) || offset < 0 || typeof last !== 'boolean' ||
        typeof data !== 'string' || data.length > Math.ceil(attachmentChunk / 3) * 4) throw invalid();
    const bytes = Buffer.from(data, 'base64');
    const next = offset + bytes.length;
    if (bytes.toString('base64') !== data || bytes.length > attachmentChunk || next > size ||
        last !== (next === size) || (!last && bytes.length !== attachmentChunk)) throw invalid();
    appendFileSync(path, bytes);
  }
  async function forwardHost(input, send) {
    const { id } = stage(input);
    try {
      const { name, kind, path, size } = descriptor(staging, id);
      const metadata = { device: 'client', id, name, kind };
      if (kind === 'folder') return await send(metadata);
      const fd = openSync(path, 'r');
      try {
        let response;
        for (let offset = 0; offset < size || offset === 0; offset += attachmentChunk) {
          const bytes = Buffer.alloc(Math.min(attachmentChunk, size - offset));
          if (bytes.length && readSync(fd, bytes, 0, bytes.length, offset) !== bytes.length) throw invalid();
          response = await send({ ...metadata, offset, size, last: offset + bytes.length === size, data: bytes.toString('base64') });
          if (response.status !== 201) break;
        }
        return response;
      } finally { closeSync(fd); }
    } finally { rmSync(join(staging, id), { recursive: true, force: true }); }
  }
  function completed(id) {
    if (typeof id !== 'string' || !uuid.test(id)) throw Object.assign(invalid(), { status: 400 });
    if (rawWrites.has(id) || cancelled.has(id)) throw Object.assign(invalid(), { status: 409 });
    try {
      const row = descriptor(staging, id);
      if (!row.complete || row.path && row.info.size !== row.size) throw Object.assign(invalid(), { status: 409 });
      return row;
    } catch (error) {
      if (error.code === 'ENOENT') throw Object.assign(new Error('Không tìm thấy tệp phương tiện.'), { status: 404 });
      throw error;
    }
  }
  function publish(scope, ids = []) {
    if (!Array.isArray(ids) || ids.length > attachmentCount ||
        ids.some(id => typeof id !== 'string' || !uuid.test(id)) || new Set(ids).size !== ids.length) throw invalid();
    if (!ids.length) return { items: [], rollback() {}, release() {} };
    const root = ensureSessionMediaDirectory(dataDir, scope, 'inputs');
    const existing = listSessionAttachments(dataDir, scope);
    const indexed = new Map(existing.map(row => [row.id, row]));
    const created = [];
    let size = existing.reduce((sum, item) => sum + (item.info?.size || 0), 0);
    const rollback = () => { for (const id of created) rmSync(join(root, id), { recursive: true, force: true }); };
    try {
      const items = ids.map(id => {
        if (indexed.has(id)) return reference(indexed.get(id));
        if (rawWrites.has(id) || cancelled.has(id)) throw Object.assign(invalid(), { status: 409 });
        const row = descriptor(staging, id);
        if (!row.complete || row.path && row.info.size !== row.size) throw invalid();
        size += row.size;
        if (size > 512 * 1024 * 1024 || existing.length + created.length >= 512) throw new Error('Đã chạm giới hạn lưu tệp của phiên (512 MiB hoặc 512 tệp).');
        const dir = ensureSessionMediaDirectory(dataDir, scope, 'inputs', id);
        created.push(id);
        if (row.path) {
          ensureSessionMediaDirectory(dataDir, scope, 'inputs', id, 'data');
          copyFileSync(row.path, join(root, row.relativePath), constants.COPYFILE_EXCL | constants.COPYFILE_FICLONE);
        }
        copyFileSync(join(staging, id, 'attachment.json'), join(dir, 'attachment.json'), constants.COPYFILE_EXCL);
        return reference({ ...row, path: row.path ? join(root, row.relativePath) : '' });
      });
      return { items, rollback, release() {
        for (const id of ids) {
          try { rmSync(join(staging, id), { recursive: true, force: true }); } catch {}
        }
      } };
    } catch (error) { rollback(); throw error; }
  }
  return { stage, stageBinary, publish, reap, forwardHost, discard, completed };
}
