import { constants, realpathSync } from 'node:fs';
import { lstat, open, readdir, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import yauzl from 'yauzl';
import { isSourceCodeMedia } from '../../../common/source-code-media.js';
import { audioMediaTypes } from '../../../common/audio-media-types.js';
import { attachmentBytes } from '../../../common/attachment-limits.js';
import { listSessionAttachments } from './session-attachments.js';
import { ensureSessionMediaDirectory, sessionMediaDirectory } from './session-output.js';

const imageTypes = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.jfif': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp' };
const videoTypes = { '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.mov': 'video/quicktime', '.webm': 'video/webm' };
const textTypes = new Set(['.md', '.markdown', '.txt', '.csv', '.json', '.log']);
const others = new Set([...textTypes, '.pdf', '.docx', '.doc', '.odt', '.rtf', '.xlsx', '.pptx']);
const extensions = ['.svg', ...Object.keys(imageTypes), ...Object.keys(videoTypes), ...Object.keys(audioMediaTypes), ...others].map(ext => ext.slice(1)).join('|');
const suffix = new RegExp('\\.(?:' + extensions + ')$', 'i');
// Only attempt a bare path at the beginning of a token. Without this
// boundary, a long word with no extension is backtracked from every
// character, repeatedly blocking the shared media-capture event loop.
const plainReference = new RegExp(/(?<![^\s"'<>()[\]\u0000-\u001f])(?:file:\/\/\/)?[^\s"'<>()[\]\u0000-\u001f]+/.source + '\\.(?:' + extensions + ')\\b', 'gi');
const totalLimit = attachmentBytes;
const textLimit = 1024 * 1024;
const docxLimit = 16 * 1024 * 1024;
const chunk = 512 * 1024;
const sessionLimit = 512 * 1024 * 1024;
const manifestLimit = 4 * 1024 * 1024;
const fail = (status, error) => Object.assign(new Error(error), { status });

// Project code/configuration belongs in Code change. Explicit deliverables in
// the session output directory and user attachments are handled separately.
function workspaceMediaReference(value) {
  try {
    const path = decodeURIComponent(value);
    return suffix.test(path) && extname(path).toLowerCase() !== '.json' && !isSourceCodeMedia(path);
  } catch { return false; }
}

async function repositoryDirectory(directory) {
  while (true) {
    try {
      const info = await lstat(join(directory, '.git'));
      if (info.isDirectory() || info.isFile()) return true;
    } catch (error) { if (!['ENOENT', 'ENOTDIR'].includes(error.code)) throw error; }
    const parent = dirname(directory);
    if (parent === directory) return false;
    directory = parent;
  }
}

async function outsideRepositories(rows, cwd) {
  if (cwd && await repositoryDirectory(cwd)) return [];
  const directories = new Map();
  const excluded = await Promise.all(rows.map(row => {
    if (typeof row.path !== 'string' || !isAbsolute(row.path)) return false;
    const folder = dirname(row.path);
    if (!directories.has(folder)) directories.set(folder, repositoryDirectory(folder));
    return directories.get(folder);
  }));
  return rows.filter((row, index) => !excluded[index]);
}

export function mediaReferences(output) {
  const text = String(output || '').slice(-512 * 1024);
  const result = new Set();
  const add = value => {
    if (value && value.length <= 4096 && workspaceMediaReference(value)) result.add(value);
  };
  const spans = [];
  for (const match of text.matchAll(/\]\(<?([^\n<>)]{1,4096}?)>?(?:\s+"[^"]*")?\)|(?:^|[\s(:])([\x60"'])([^\n]{1,4096}?)\2/gim)) {
    const value = match[1] || match[3];
    if (!workspaceMediaReference(value)) continue;
    add(value); spans.push([match.index, match.index + match[0].length]);
  }
  let span = 0;
  for (const match of text.matchAll(plainReference)) {
    while (span < spans.length && spans[span][1] <= match.index) span++;
    if (!spans[span] || match.index + match[0].length <= spans[span][0]) add(match[0]);
  }
  return [...result].slice(-120);
}
function safeRelative(path) {
  return path && !isAbsolute(path) && !path.split(sep).some(part => !part || part.startsWith('.'))
    && !/[\x00-\x1f\x7f]/.test(path);
}
function pathFor(root, source) {
  let value = /^file:\/\//i.test(source) ? fileURLToPath(source) : decodeURIComponent(source);
  if (value.startsWith('//') || /[\x00-\x1f\x7f]/.test(value) || /^[a-z][a-z0-9+.-]*:/i.test(value)) throw fail(400, 'Đường dẫn tệp không hợp lệ.');
  const path = resolve(root, value), key = relative(root, path);
  if (!safeRelative(key)) throw fail(403, 'Chỉ cho phép tệp trong thư mục làm việc của phiên.');
  return { path, key };
}
async function checkedFile(root, key) {
  if (typeof key !== 'string' || !safeRelative(key)) throw fail(403, 'Chỉ cho phép tệp trong thư mục làm việc của phiên.');
  const path = resolve(root, key);
  if (relative(root, path) !== key || await realpath(path) !== path) throw fail(403, 'Không hỗ trợ liên kết tượng trưng trong tệp phương tiện.');
  const before = await lstat(path);
  if (!before.isFile()) throw fail(404, 'Không tìm thấy tệp phương tiện.');
  const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const info = await handle.stat(), current = await lstat(path);
    if (!info.isFile() || !current.isFile() || info.ino !== before.ino || info.dev !== before.dev ||
        info.ino !== current.ino || info.dev !== current.dev || await realpath(path) !== path) {
      throw fail(409, 'Tệp đã thay đổi. Hãy làm mới danh sách.');
    }
    return { path, info, handle };
  } catch (error) { await handle.close(); throw error; }
}
function mediaType(ext, info, name = '') {
  if (ext === '.svg') return { tab: 'images', format: 'svg', mime: 'image/svg+xml' };
  if (imageTypes[ext]) return { tab: 'images', format: 'image', mime: imageTypes[ext] };
  if (videoTypes[ext]) return { tab: 'videos', format: 'video', mime: videoTypes[ext] };
  if (audioMediaTypes[ext]) return { tab: 'audio', format: 'audio', mime: audioMediaTypes[ext] };
  if (ext === '.pdf') return { tab: 'other', format: 'pdf', mime: 'application/pdf' };
  if (textTypes.has(ext) && info.size <= textLimit) return { tab: 'other', format: ['.md', '.markdown'].includes(ext) ? 'markdown' : 'text', mime: 'text/plain' };
  if (isSourceCodeMedia(name) && info.size <= textLimit) return { tab: 'other', format: 'code', mime: 'text/plain' };
  if (ext === '.docx' && info.size <= docxLimit) return { tab: 'other', format: 'docx', mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' };
  return { tab: 'other', format: 'download', mime: 'application/octet-stream' };
}
function matchesSignature(format, mime, part) {
  if (format === 'pdf') return part.subarray(0, 5).toString() === '%PDF-';
  if (format === 'video') return mime === 'video/webm'
    ? part.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3]))
    : ['ftyp', 'moov', 'mdat', 'wide'].includes(part.subarray(4, 8).toString());
  if (format === 'audio') {
    const first = part.toString('ascii', 0, 4), box = part.toString('ascii', 4, 8);
    if (mime === 'audio/mp4') return ['ftyp', 'moov', 'mdat', 'wide'].includes(box);
    if (mime === 'audio/wav') return ['RIFF','RF64'].includes(first) && part.toString('ascii', 8, 12) === 'WAVE';
    if (mime === 'audio/aiff') return first === 'FORM' && ['AIFF','AIFC'].includes(part.toString('ascii', 8, 12));
    if (mime === 'audio/ogg') return first === 'OggS';
    if (mime === 'audio/flac') return first === 'fLaC';
    if (mime === 'audio/aac') return part[0] === 0xff && (part[1] & 0xf6) === 0xf0;
    if (mime === 'audio/mpeg') return first.startsWith('ID3') || part[0] === 0xff && (part[1] & 0xe0) === 0xe0 && (part[1] & 0x06) !== 0;
    return false;
  }
  if (mime === 'image/png') return part.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10]));
  if (mime === 'image/jpeg') return part[0] === 255 && part[1] === 216 && part[2] === 255;
  if (mime === 'image/gif') return ['GIF87a','GIF89a'].includes(part.subarray(0,6).toString());
  if (mime === 'image/webp') return part.subarray(0,4).toString() === 'RIFF' && part.subarray(8,12).toString() === 'WEBP';
  return true;
}
const revision = info => [info.dev, info.ino, info.size, info.mtimeMs, info.ctimeMs].join(':');
function wordText(bytes) {
  return new Promise((resolve, reject) => {
    yauzl.fromBuffer(bytes, { lazyEntries: true, validateEntrySizes: true }, (error, zip) => {
      if (error) return reject(error);
      const done = (error, value) => { zip.close(); if (error) reject(error); else resolve(value); };
      zip.once('error', reject);
      zip.once('end', () => reject(fail(422, 'Không đọc được nội dung Word.')));
      if (zip.entryCount > 2000) return done(fail(413, 'Tệp Word quá lớn để xem trước.'));
      zip.on('entry', entry => {
        if (entry.fileName !== 'word/document.xml') return zip.readEntry();
        if (entry.uncompressedSize > textLimit) return done(fail(413, 'Tệp Word quá lớn để xem trước.'));
        zip.openReadStream(entry, (error, stream) => {
          if (error) return done(error);
          const parts = []; let size = 0;
          stream.on('error', done);
          stream.on('data', part => {
            size += part.length;
            if (size > textLimit) stream.destroy(fail(413, 'Tệp Word quá lớn để xem trước.'));
            else parts.push(part);
          });
          stream.once('end', () => {
            const xml = Buffer.concat(parts).toString('utf8');
            // Extract only run text and paragraph breaks: no style, links, relationships or active content.
            const decode = value => value.replace(/&(amp|lt|gt|quot|apos);/g, (_, ch) => ({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" })[ch]);
            const text = [...xml.matchAll(/<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>|<\/w:p>|<w:(?:tab|br)(?:\s[^>]*)?\s*\/>/g)]
              .map(item => item[1] !== undefined ? decode(item[1]) : item[0].startsWith('<w:tab') ? '\t' : '\n').join('').trim();
            done(null, text);
          });
        });
      });
      zip.readEntry();
    });
  });
}

async function readMediaBytes({ handle, info }, row, fileVersion, purpose, offset) {
  if (info.size > totalLimit) throw fail(413, 'Tệp phương tiện tối đa 64 MiB.');
  if (purpose === 'preview' && row.format === 'download') throw fail(415, 'Tệp này chỉ hỗ trợ tải xuống.');
  if (purpose === 'preview' && ['markdown','text','docx','svg','code'].includes(row.format)) {
    if (row.format === 'svg' && info.size > 512 * 1024) throw fail(413, 'Ảnh SVG quá lớn để xem trước.');
    const bytes = Buffer.alloc(info.size);
    const result = await handle.read(bytes, 0, bytes.length, 0);
    if (result.bytesRead !== info.size || revision(await handle.stat()) !== fileVersion) throw fail(409, 'Tệp đã thay đổi. Hãy làm mới danh sách.');
    if (row.format === 'docx') return { text: await wordText(bytes) };
    try {
      const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
      if (row.format === 'code' && text.includes('\u0000')) throw new Error('Binary data');
      return { text };
    } catch { throw fail(415, 'Tệp này không phải văn bản UTF-8. Hãy tải xuống để mở.'); }
  }
  if (!Number.isSafeInteger(offset) || offset < 0 || offset > info.size || offset % chunk !== 0) throw fail(400, 'Vị trí đọc tệp không hợp lệ.');
  if (purpose === 'preview' && offset === 0) {
    const head = Buffer.alloc(16);
    await handle.read(head, 0, head.length, 0);
    if (!matchesSignature(row.format, row.mime, head)) throw fail(415, 'Nội dung tệp không khớp định dạng xem trước.');
  }
  const part = Buffer.alloc(Math.min(chunk, info.size - offset));
  const { bytesRead } = await handle.read(part, 0, part.length, offset);
  if (bytesRead !== part.length || revision(await handle.stat()) !== fileVersion) throw fail(409, 'Tệp đã thay đổi. Hãy làm mới danh sách.');
  return { data: part.toString('base64'), next: offset + bytesRead < info.size ? offset + bytesRead : null, size: info.size };
}
export function stagedMediaItem(row) {
  const info = row.info || { size: 0 };
  return { key: row.source, name: row.name, version: row.version, size: info.size, origin: 'user', device: row.device,
    ...(row.kind === 'folder' ? { tab: 'other', format: 'folder' } : mediaType(extname(row.name).toLowerCase(), info, row.name)) };
}
function validateDraftMedia(row, key, version) {
  const file = stagedMediaItem(row);
  if (key !== file.key) throw fail(404, 'Không tìm thấy tệp phương tiện.');
  if (version !== file.version) throw fail(409, 'Tệp đã thay đổi. Hãy làm mới danh sách.');
  return file;
}
export async function readStagedMedia(row, key, version, purpose, offset) {
  const file = validateDraftMedia(row, key, version);
  if (!['preview','download'].includes(purpose)) throw fail(400, 'Thao tác tệp không hợp lệ.');
  if (file.format === 'folder') {
    if (purpose !== 'preview') throw fail(415, 'Thư mục chỉ lưu thông tin đính kèm.');
    return {folder:true};
  }
  const opened = await checkedFile(row.root,row.relativePath);
  try {
    if (revision(opened.info) !== file.version) throw fail(409, 'Tệp đã thay đổi. Hãy làm mới danh sách.');
    return await readMediaBytes(opened,file,file.version,purpose,offset);
  } finally { await opened.handle.close(); }
}
export async function openStagedMediaStream(row, key, version) {
  const file = validateDraftMedia(row,key,version);
  if (!['audio','video'].includes(file.format)) throw fail(415,'Tệp không hỗ trợ phát trực tiếp.');
  const {handle,info} = await checkedFile(row.root,row.relativePath);
  try {
    if (revision(info) !== file.version) throw fail(409,'Tệp đã thay đổi. Hãy làm mới danh sách.');
    if (info.size > totalLimit) throw fail(413,'Tệp phương tiện tối đa 64 MiB.');
    const head=Buffer.alloc(16);await handle.read(head,0,head.length,0);
    if (!matchesSignature(file.format,file.mime,head)) throw fail(415,'Nội dung tệp không khớp định dạng xem trước.');
    if (revision(await handle.stat()) !== file.version) throw fail(409,'Tệp đã thay đổi. Hãy làm mới danh sách.');
    return {handle,size:info.size,mime:file.mime,fileVersion:file.version};
  } catch (error) {await handle.close();throw error;}
}

export function createSessionMedia(getScope, images, dataDir) {
  if (dataDir) dataDir = realpathSync(dataDir);
  const discovered = new Map(), pending = new Map();
  function queued(key, action) {
    const promise = (pending.get(key) || Promise.resolve()).catch(() => {}).then(action);
    pending.set(key, promise);
    return promise.finally(() => { if (pending.get(key) === promise) pending.delete(key); });
  }
  const directory = key => sessionMediaDirectory(dataDir, key);
  async function nativeOutput(session) {
    if (!dataDir) return [];
    const root = join(sessionMediaDirectory(await realpath(dataDir),session.key), 'output');
    try { if (await realpath(root) !== root) return []; } catch (error) {
      if (error.code === 'ENOENT') return [];
      throw error;
    }
    const result = [];
    let visited = 0;
    async function scan(parent, depth) {
      if (depth > 8 || visited > 1024) return;
      const entries = await readdir(join(root, parent), { withFileTypes: true });
      for (const entry of entries) {
        if (++visited > 1024 || result.length >= 512) return;
        const relativePath = join(parent, entry.name);
        if (!safeRelative(relativePath)) continue;
        const path = join(root, relativePath);
        try {
          if (await realpath(path) !== path) continue;
          if (entry.isDirectory()) { await scan(relativePath, depth + 1); continue; }
          if (!entry.isFile()) continue;
          const info = await lstat(path);
          if (!info.isFile()) continue;
          const ext = extname(entry.name).toLowerCase();
          result.push({ key: 'output:' + relativePath, outputKey: relativePath, root, relativePath,
            name: entry.name, path, origin: 'agent', size: info.size, updatedAt: info.mtimeMs,
            version: revision(info), ...mediaType(ext, info, entry.name) });
        } catch (error) { if (error.code !== 'ENOENT') throw error; }
      }
    }
    await scan('', 0);
    return result;
  }
  async function saved(session) {
    if (!dataDir) return [];
    const folder = directory(session.key), manifest = join(folder, 'index.json');
    try {
      const file = await lstat(manifest);
      if (await realpath(manifest) !== manifest || !file.isFile() || file.size > manifestLimit) throw new Error('Invalid media manifest');
      const rows = JSON.parse(await readFile(manifest, 'utf8'));
      if (!Array.isArray(rows)) throw new Error('Invalid media manifest');
      return await outsideRepositories(rows.filter(row => row && safeRelative(row.key) && workspaceMediaReference(row.key) && typeof row.stored === 'string' &&
        safeRelative(row.stored) && row.stored.startsWith('artifacts' + sep)), session.cwd);
    } catch (error) {
      if (error.code === 'ENOENT') return [];
      throw fail(500, 'Không đọc được tệp đã lưu của phiên.');
    }
  }
  async function copyFileToSession(root, folder, sessionKey, row) {
    const source = await checkedFile(root, row.key);
    const stored = join('artifacts', row.key), target = join(folder, stored);
    let temporary, previous;
    try {
      if (revision(source.info) !== row.version) throw fail(409, 'Tệp đã thay đổi. Hãy thử lại.');
      const parent = ensureSessionMediaDirectory(dataDir, sessionKey, ...dirname(stored).split(sep));
      temporary = join(parent, '.' + randomUUID() + '.tmp');
      const destination = await open(temporary, 'wx', 0o600);
      let storedVersion;
      try {
        const bytes = Buffer.alloc(Math.min(chunk, source.info.size));
        let offset = 0;
        while (offset < source.info.size) {
          const size = Math.min(bytes.length, source.info.size - offset);
          const { bytesRead } = await source.handle.read(bytes, 0, size, offset);
          if (bytesRead !== size || (await destination.write(bytes, 0, size, offset)).bytesWritten !== size) {
            throw fail(409, 'Không sao lưu đủ nội dung tệp. Hãy thử lại.');
          }
          offset += size;
        }
        if (revision(await source.handle.stat()) !== row.version) throw fail(409, 'Tệp đã thay đổi. Hãy thử lại.');
      } finally { await destination.close(); }
      try {
        const existing = await lstat(target);
        if (!existing.isFile() || await realpath(target) !== target) throw fail(403, 'Thư mục lưu tệp không hợp lệ.');
        const backup = join(parent, '.' + randomUUID() + '.bak');
        await rename(target, backup); previous = backup;
      } catch (error) { if (error.code !== 'ENOENT') throw error; }
      await rename(temporary, target); temporary = null;
      storedVersion = revision(await lstat(target));
      return { row: { ...row, stored, storedVersion }, target, previous };
    } catch (error) {
      if (temporary) await rm(temporary, { force: true }).catch(() => {});
      if (previous) await rename(previous, target).catch(() => {});
      throw error;
    } finally { await source.handle.close(); }
  }
  async function preserve(session, root, candidates, strict = false) {
    if (!dataDir) return candidates;
    const folder = directory(session.key), old = await saved(session);
    const rows = new Map(old.map(row => [row.key, row]));
    const created = [], superseded = [];
    let size = old.reduce((sum, row) => sum + row.size, 0);
    let temporary;
    try {
      for (const row of candidates) {
        const previous = rows.get(row.key);
        if (previous?.version === row.version && previous.stored === join('artifacts', row.key) || row.size > totalLimit) continue;
        if (size - (previous?.size || 0) + row.size > sessionLimit || rows.size >= 512 && !previous) {
          if (strict) throw fail(413, 'Đã chạm giới hạn lưu tệp của phiên (512 MiB hoặc 512 tệp).');
          continue;
        }
        try {
          const next = await copyFileToSession(root, folder, session.key, row);
          created.push(next);
          if (previous && previous.stored !== next.row.stored) superseded.push(previous.stored);
          size += row.size - (previous?.size || 0);
          rows.set(row.key, next.row);
        } catch (error) {
          if (strict) throw error.status ? error : fail(500, 'Không sao lưu được tệp phương tiện trước khi lưu trữ.');
        }
      }
      if (created.length) {
        temporary = join(folder, randomUUID() + '.tmp');
        await writeFile(temporary, JSON.stringify([...rows.values()]), { flag: 'wx', mode: 0o600 });
        await rename(temporary, join(folder, 'index.json'));
        await Promise.all([...superseded.map(file => join(folder, file)), ...created.map(file => file.previous).filter(Boolean)]
          .map(file => rm(file, { force: true }).catch(() => {})));
      }
    } catch (error) {
      await Promise.all(created.map(({ target, previous }) => previous
        ? rename(previous, target).catch(() => {}) : rm(target, { force: true }).catch(() => {})));
      if (temporary) await rm(temporary, { force: true }).catch(() => {});
      if (strict) throw error.status ? error : fail(500, 'Không sao lưu được tệp phương tiện trước khi lưu trữ.');
      return [...old, ...candidates.filter(row => !old.some(previous => previous.key === row.key))];
    }
    for (const row of candidates) if (!rows.has(row.key)) rows.set(row.key, row);
    return [...rows.values()];
  }
  function scopeFor(id) {
    const session = getScope(id);
    if (!session) throw fail(404, 'Không tìm thấy phiên.');
    return session;
  }
  async function workspace(session, refresh = false, strict = false) {
    const key = session.key;
    return queued(key, async () => {
      if (session.archived) return [...await saved(session), ...await nativeOutput(session)];
      const existing = discovered.get(key);
      if (!refresh && existing?.expires > Date.now()) return existing.items;
      let root;
      try { root = await realpath(session.cwd); }
      catch (error) {
        if (!dataDir || error.code !== 'ENOENT') throw error;
        return [...await saved(session), ...await nativeOutput(session)];
      }
      const found = new Map();
      for (const source of mediaReferences(await session.output())) {
        try {
          const { path, key } = pathFor(root, source);
          if (path !== await realpath(path) || found.has(key)) continue;
          const info = await lstat(path), ext = extname(path).toLowerCase();
          if (!info.isFile() || !(others.has(ext) || imageTypes[ext] || videoTypes[ext] || audioMediaTypes[ext] || ext === '.svg' || isSourceCodeMedia(path))) continue;
          found.set(key, { key, name: basename(path), path, size: info.size, updatedAt: info.mtimeMs, version: revision(info), ...mediaType(ext, info, path) });
        } catch {}
      }
      const candidates = await outsideRepositories([...found.values()], root);
      const items = [...await preserve(session, root, candidates, strict), ...await nativeOutput(session)].sort((a, b) => b.updatedAt - a.updatedAt);
      if (discovered.size >= 100) discovered.delete(discovered.keys().next().value);
      discovered.set(key, { root, items, expires: Date.now() + 30_000 });
      return items;
    });
  }
  async function uploads(session, key) {
    const result = (dataDir ? listSessionAttachments(dataDir, session.key, key) : [])
      .map(({ key, kind, name, device, path, root, relativePath, version, info }) => ({
        key, name, device, path, root, relativePath, version, origin: 'user',
        updatedAt: info?.mtimeMs || Number(version.split(':')[3]),
        ...(kind === 'folder' ? { tab: 'other', format: 'folder' }
          : { size: info.size, ...mediaType(extname(name).toLowerCase(), info, name) }),
      }));
    if (key && result.length) return result;
    for (const item of images.scopedMedia?.(session.key, key) || []) {
      try {
        const info = await lstat(item.path);
        if (!info.isFile() || info.size > totalLimit) continue;
        const type = mediaType(extname(item.path).toLowerCase(), info, item.name);
        result.push({ ...item, ...type, size: info.size, updatedAt: info.mtimeMs, version: revision(info) });
      } catch {}
    }
    return result;
  }
  const publicItem = ({ stored, storedVersion, root, relativePath, ...row }) =>
    ({ ...row, ...(/^harbor-(?:image|file|folder):/.test(row.key) ? { path: '' } : {}), origin: row.origin || 'agent', retained: Boolean(stored || root) });
  return {
    capture(session, strict = false) { return workspace(session, true, strict); },
    async clear(key) {
      if (!dataDir) return;
      await queued(key, async () => {
        const folder = directory(key), parent = join(dataDir, 'session-media');
        try {
          if (await realpath(parent) !== parent) throw fail(403, 'Thư mục lưu tệp không hợp lệ.');
          // Remove the owned directory only. rm does not follow a directory symlink at this leaf.
          await rm(folder, { recursive: true, force: true });
        } catch (error) { if (error.code !== 'ENOENT') throw error; }
        finally { discovered.delete(key); }
      });
    },
    async listInputs(id, key) {
      return {items:(await uploads(scopeFor(id),key)).map(publicItem)};
    },
    async listOutput(id) {
      return { items: (await nativeOutput(scopeFor(id))).map(publicItem).sort((a,b) => b.updatedAt-a.updatedAt) };
    },
    async list(id) {
      const session = scopeFor(id);
      const files = [...await workspace(session, true), ...await uploads(session)];
      let legacy = [];
      try {
        const candidates = (session.archived ? [] : images.list(id).images || []).filter(item => !files.some(file => file.path === item.source || file.key === item.source));
        const workspace = await outsideRepositories(candidates.filter(item => item.kind === 'workspace').map(item => ({ ...item, path: item.source })));
        legacy = candidates.filter(item => item.kind !== 'workspace' || workspace.some(row => row.source === item.source))
          .map(item => ({ key: item.source, name: item.name, tab: 'images', format: 'legacy-image', origin: item.kind === 'input' ? 'user' : 'agent', updatedAt: item.createdAt, version: item.version }));
      } catch {}
      return { items: [...files.map(publicItem), ...legacy].sort((a, b) => b.updatedAt - a.updatedAt), limit: totalLimit };
    },
    async openStream(id, key, version, poster = false) {
      const session = scopeFor(id);
      if (typeof key !== 'string' || key.length > 4096 || typeof version !== 'string') throw fail(400, 'Tệp phương tiện không hợp lệ.');
      const row = /^harbor-(?:image|file|folder):/.test(key)
        ? (await uploads(session, key))[0]
        : (await (key.startsWith('output:') ? nativeOutput(session) : workspace(session))).find(item => item.key === key);
      if (!row) throw fail(404, 'Không tìm thấy tệp phương tiện trong phiên.');
      if (row.version !== version) throw fail(409, 'Tệp đã thay đổi. Hãy làm mới danh sách.');
      if (!(poster ? ['image', 'video'] : ['audio', 'video']).includes(row.format)) throw fail(415, 'Tệp không hỗ trợ phát trực tiếp.');
      const { handle, info } = row.root
        ? await checkedFile(row.root, row.relativePath)
        : row.stored ? await checkedFile(directory(session.key), row.stored)
          : await checkedFile(await realpath(session.cwd), key);
      const fileVersion = row.storedVersion || version;
      try {
        if (revision(info) !== fileVersion) throw fail(409, 'Tệp đã thay đổi. Hãy làm mới danh sách.');
        if (info.size > totalLimit) throw fail(413, 'Tệp phương tiện tối đa 64 MiB.');
        const head = Buffer.alloc(16);
        await handle.read(head, 0, head.length, 0);
        if (!matchesSignature(row.format, row.mime, head)) throw fail(415, 'Nội dung tệp không khớp định dạng xem trước.');
        if (revision(await handle.stat()) !== fileVersion) throw fail(409, 'Tệp đã thay đổi. Hãy làm mới danh sách.');
        return { handle, size: info.size, mime: row.mime, fileVersion, current: async () => revision(await handle.stat()) === fileVersion };
      } catch (error) { await handle.close(); throw error; }
    },
    async read(id, key, version, purpose, offset) {
      const session = scopeFor(id);
      if (typeof key !== 'string' || key.length > 4096 || typeof version !== 'string') throw fail(400, 'Tệp phương tiện không hợp lệ.');
      if (!['preview', 'download', 'reply'].includes(purpose)) throw fail(400, 'Thao tác tệp không hợp lệ.');
      if (session.archived && purpose === 'reply') throw fail(409, 'Hãy bỏ lưu trữ phiên trước khi phản hồi.');
      const row = /^harbor-(?:image|file|folder):/.test(key)
        ? (await uploads(session, key))[0]
        : (await (key.startsWith('output:') ? nativeOutput(session) : workspace(session))).find(item => item.key === key);
      if (!row) {
        const item = (session.archived ? [] : images.list(id).images || []).find(item => item.source === key && item.version === version);
        if (!item || item.kind === 'workspace' && !(await outsideRepositories([{ path: item.source }])).length) throw fail(404, 'Không tìm thấy tệp phương tiện trong phiên.');
        if (purpose === 'reply') return images.reference(id, key);
        return images.read(id, key);
      }
      if (row.version !== version) throw fail(409, 'Tệp đã thay đổi. Hãy làm mới danh sách.');
      if (row.format === 'folder') {
        if (purpose !== 'preview') throw fail(415, 'Thư mục chỉ lưu thông tin đính kèm.');
        return { folder: true };
      }
      const { handle, info, path } = row.root
        ? await checkedFile(row.root, row.relativePath)
        : row.stored ? await checkedFile(directory(session.key), row.stored)
          : await checkedFile(await realpath(session.cwd), key);
      const fileVersion = row.storedVersion || version;
      try {
        if (revision(info) !== fileVersion) throw fail(409, 'Tệp đã thay đổi. Hãy làm mới danh sách.');
        if (purpose === 'reply') return { path, name: row.name, ...(/^harbor-(?:image|file):/.test(key) ? { source: key } : {}) };
        return await readMediaBytes({ handle, info }, row, fileVersion, purpose, offset);
      } finally { await handle.close(); }
    },
  };
}
