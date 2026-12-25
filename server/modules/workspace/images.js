import { attachmentCount } from '../../../common/attachment-limits.js';
import { mkdirSync, writeFileSync, readFileSync, readdirSync, statSync, realpathSync, rmSync } from 'node:fs';
import { join, resolve, basename, dirname } from 'node:path';
import { randomUUID } from 'node:crypto';
import { listSessionAttachments } from './session-attachments.js';

export const imageUploadLimit = 1024 * 1024;
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
export function imageType(data) {
  if (data.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10]))) return 'image/png';
  if (data[0] === 255 && data[1] === 216 && data[2] === 255) return 'image/jpeg';
  if (['GIF87a', 'GIF89a'].includes(data.subarray(0, 6).toString())) return 'image/gif';
  if (data.subarray(0, 4).toString() === 'RIFF' && data.subarray(8, 12).toString() === 'WEBP') return 'image/webp';
  throw new Error('Chỉ hỗ trợ ảnh PNG, JPEG, WebP và GIF.');
}
function imageFile(file) {
  const info = statSync(file);
  if (!info.isFile() || info.size > 8 * 1024 * 1024) throw new Error('Ảnh tối đa 8 MB.');
  const data = readFileSync(file), mime = imageType(data);
  return { data, mime };
}
export function readUploadedImage(root, scope, id) {
  if (!uuid.test(id)) throw new Error('Mã ảnh không hợp lệ.');
  const meta = JSON.parse(readFileSync(join(root, id + '.json'), 'utf8'));
  if (meta.scope !== scope || !['png', 'jpeg', 'gif', 'webp'].includes(meta.ext)) throw new Error('Ảnh không thuộc phiên này.');
  const path = join(realpathSync(root), id + '.' + meta.ext);
  if (realpathSync(path) !== path) throw new Error('Đường dẫn ảnh không hợp lệ.');
  return { ...imageFile(path), path, name: meta.name, source: 'harbor-image:' + id };
}
export function isScopedAttachmentFile(root, scope, file) {
  if (!root || !scope) return false;
  try {
    const folder = dirname(file), id = basename(folder), directory = realpathSync(root);
    if (dirname(folder) !== directory) {
      const token = basename(dirname(folder));
      return uuid.test(token) && listSessionAttachments(dirname(directory), scope, 'harbor-file:' + token).some(row => row.path === file);
    }
    if (!uuid.test(id)) return false;
    const meta = JSON.parse(readFileSync(join(directory, id + '.json'), 'utf8'));
    return meta.scope === scope && meta.ext === 'file' && join(folder, meta.name) === file && realpathSync(file) === file;
  } catch { return false; }
}
export function scopedAttachmentPath(root, scope, source) {
  const match = /^harbor-file:([a-f0-9-]{36})$/.exec(source);
  if (!root || !scope || !match || !uuid.test(match[1])) return null;
  const directory = realpathSync(root);
  const [item] = listSessionAttachments(dirname(directory), scope, source);
  if (item) return item.path;
  const meta = JSON.parse(readFileSync(join(directory, match[1] + '.json'), 'utf8'));
  if (meta.scope !== scope || meta.ext !== 'file' || typeof meta.name !== 'string' || basename(meta.name) !== meta.name) return null;
  const path = join(directory, match[1], meta.name);
  return isScopedAttachmentFile(root, scope, path) ? path : null;
}
export function promptImages(text, root, scope) {
  if (!root || !scope) return [];
  const sources = [...new Set([...String(text).matchAll(/harbor-(image|file):([a-f0-9-]{36})/g)].map(match => match[0]))];
  return sources.slice(-4).flatMap(source => {
    if (source.startsWith('harbor-image:')) {
      try { return [readUploadedImage(root, scope, source.slice(13))]; }
      catch (error) { if (error.code === 'ENOENT') return []; throw error; }
    }
    const [item] = listSessionAttachments(dirname(root), scope, source);
    if (!item || !/\.(png|jpe?g|jfif|gif|webp)$/i.test(item.name) || item.size > 8 * 1024 * 1024) return [];
    try { return [{ ...imageFile(item.path), path: item.path, name: item.name, source }]; } catch { return []; }
  });
}
export function storeGeneratedImage(root, scope, data) {
  if (!root || !scope) throw new Error('Phiên chưa hỗ trợ lưu ảnh kết quả.');
  if (data.length > 8 * 1024 * 1024) throw new Error('Ảnh kết quả tối đa 8 MB.');
  const mime = imageType(data), ext = mime.split('/')[1], id = randomUUID();
  mkdirSync(root, { recursive: true, mode: 0o700 });
  writeFileSync(join(root, id + '.' + ext), data, { mode: 0o600, flag: 'wx' });
  writeFileSync(join(root, id + '.json'), JSON.stringify({ scope, ext, name: 'Ảnh AI tạo', kind: 'generated', createdAt: Date.now(), wasActive: true }), { mode: 0o600, flag: 'wx' });
  return '![Ảnh AI tạo](harbor-image:' + id + ')';
}
export function createImageStore(dataDir, getScope) {
  const root = join(realpathSync(dataDir), 'images');
  mkdirSync(root, { recursive: true, mode: 0o700 });
  const scopeFor = id => {
    const scope = typeof id === 'string' && getScope(id);
    if (!scope) { const error = new Error('Không tìm thấy phiên cho ảnh.'); error.status = 404; throw error; }
    return scope;
  };
  const metadata = () => readdirSync(root).filter(name => name.endsWith('.json') && uuid.test(name.slice(0, -5)));
  function removeImage(entry, meta) {
    if (meta.ext === 'file') {
      rmSync(join(root, entry.slice(0, -5)), { recursive: true, force: true });
      rmSync(join(root, entry), { force: true });
      return;
    }
    if (!['png', 'jpeg', 'gif', 'webp'].includes(meta.ext)) return;
    rmSync(join(root, entry.slice(0, -5) + '.' + meta.ext), { force: true });
    rmSync(join(root, entry), { force: true });
  }
  return {
    // Scope is resolved by the session-media route before it asks for descriptors.
    scopedMedia(scope, source) {
      const id = typeof source === 'string' && /^harbor-(?:image|file):([a-f0-9-]{36})$/.exec(source)?.[1];
      if (source && (!id || !uuid.test(id))) return [];
      const entries = id ? [id + '.json'] : metadata().slice(-2000);
      return entries.flatMap(entry => {
        try {
          const meta = JSON.parse(readFileSync(join(root, entry), 'utf8'));
          if (meta.scope !== scope || !['file', 'png', 'jpeg', 'gif', 'webp'].includes(meta.ext)) return [];
          const token = entry.slice(0, -5), file = meta.ext === 'file';
          const key = 'harbor-' + (file ? 'file:' : 'image:') + token;
          if (source && key !== source) return [];
          if (file && (basename(meta.name) !== meta.name || /^\.+$/.test(meta.name))) return [];
          const relativePath = file ? join(token, meta.name) : token + '.' + meta.ext;
          const path = join(root, relativePath);
          if (realpathSync(path) !== path) return [];
          return [{ key, path, root, relativePath, name: meta.name, origin: meta.kind === 'generated' ? 'agent' : 'user' }];
        } catch { return []; }
      });
    },
    attachments(scopeId, items = []) {
      const scope = scopeFor(scopeId);
      if (!Array.isArray(items) || items.length > attachmentCount) throw new Error('Mỗi lượt hỗ trợ tối đa 10 đính kèm.');
      return items.map(item => {
        const native = typeof item?.source === 'string' && item.source && listSessionAttachments(dirname(root), scope.key, item.source);
        if (native?.length) {
          const { source, name, path } = native[0];
          return { source, name, path };
        }
        const match = typeof item?.source === 'string' && item.source.match(/^harbor-(image|file):([a-f0-9-]{36})$/);
        if (!match || !uuid.test(match[2])) throw new Error('Đính kèm không hợp lệ.');
        const meta = JSON.parse(readFileSync(join(root, match[2] + '.json'), 'utf8'));
        if (meta.scope !== scope.key || (match[1] === 'file') !== (meta.ext === 'file')) throw new Error('Đính kèm không thuộc phiên này.');
        const path = meta.ext === 'file' ? join(root, match[2], meta.name) : join(root, match[2] + '.' + meta.ext);
        if (realpathSync(path) !== path) throw new Error('Đường dẫn đính kèm không hợp lệ.');
        return { source: item.source, name: meta.name, path };
      });
    },
    uploadFile(input) {
      const scope = scopeFor(input.scopeId);
      if (scope.active === false && !scope.canResume) { const error = new Error('Phiên đã kết thúc.'); error.status = 410; throw error; }
      const match = typeof input.dataUrl === 'string' && input.dataUrl.match(/^data:[\w.+/-]*(?:;[\w=.+-]+)*;base64,([A-Za-z0-9+/]*={0,2})$/);
      if (!match || match[1].length > Math.ceil(imageUploadLimit / 3) * 4) throw new Error('Tệp tải lên tối đa 1 MB.');
      const data = Buffer.from(match[1], 'base64');
      if (data.length > imageUploadLimit || data.toString('base64') !== match[1]) throw new Error('Dữ liệu tệp không hợp lệ.');
      const id = randomUUID(), folder = join(root, id);
      const name = (typeof input.name === 'string' ? basename(input.name).replace(/[\x00-\x1f\x7f]/g, '').slice(0, 120) : '').replace(/^\.+$/, '') || 'attachment';
      const path = join(folder, name);
      mkdirSync(folder, { mode: 0o700 });
      writeFileSync(path, data, { mode: 0o600, flag: 'wx' });
      writeFileSync(join(root, id + '.json'), JSON.stringify({ scope: scope.key, ext: 'file', name, kind: 'file', createdAt: Date.now(), wasActive: scope.active === true }), { mode: 0o600, flag: 'wx' });
      return { source: 'harbor-file:' + id, name, path };
    },
    clear(scope) {
      for (const entry of metadata()) {
        const meta = JSON.parse(readFileSync(join(root, entry), 'utf8'));
        if (meta.scope === scope) removeImage(entry, meta);
      }
    },
    reap(activeScopes, now = Date.now()) {
      for (const entry of metadata()) {
        let meta;
        try { meta = JSON.parse(readFileSync(join(root, entry), 'utf8')); } catch { continue; }
        if (activeScopes.has(meta.scope)) {
          if (!meta.wasActive) writeFileSync(join(root, entry), JSON.stringify({ ...meta, wasActive: true }), { mode: 0o600 });
        } else if (meta.wasActive !== false || now - (meta.createdAt || statSync(join(root, entry)).mtimeMs) >= 5 * 60_000) removeImage(entry, meta);
      }
      // Clean interrupted uploads that never reached metadata creation.
      const remaining = new Set(readdirSync(root));
      for (const file of remaining) {
        const match = file.match(/^([0-9a-f-]{36})\.(png|jpeg|gif|webp)$/);
        if (match && uuid.test(match[1]) && !remaining.has(match[1] + '.json') && now - statSync(join(root, file)).mtimeMs >= 5 * 60_000) rmSync(join(root, file), { force: true });
      }
    },
    upload(input) {
      const scope = scopeFor(input.scopeId);
      if (scope.active === false && !scope.canResume) { const error = new Error('Phiên đã kết thúc.'); error.status = 410; throw error; }
      const match = typeof input.dataUrl === 'string' && input.dataUrl.match(/^data:(image\/(?:png|jpeg|gif|webp));base64,([A-Za-z0-9+/]+={0,2})$/);
      if (!match || match[2].length > Math.ceil(imageUploadLimit / 3) * 4) throw new Error('Ảnh tải lên tối đa 1 MB sau khi tối ưu.');
      const data = Buffer.from(match[2], 'base64'), mime = imageType(data);
      if (data.length > imageUploadLimit || mime !== match[1]) throw new Error('Dữ liệu ảnh không hợp lệ.');
      const id = randomUUID(), ext = mime.split('/')[1], path = join(root, id + '.' + ext);
      const name = typeof input.name === 'string' ? basename(input.name).replace(/[\x00-\x1f]/g, '').slice(0, 120) : 'Ảnh đính kèm';
      writeFileSync(path, data, { mode: 0o600, flag: 'wx' });
      writeFileSync(join(root, id + '.json'), JSON.stringify({ scope: scope.key, ext, name, kind: 'input', createdAt: Date.now(), wasActive: scope.active === true }), { mode: 0o600, flag: 'wx' });
      return { source: 'harbor-image:' + id, name, path };
    },
    reference(scopeId, source) {
      const { path, name } = this.read(scopeId, source, true);
      return { path, name, ...(source.startsWith('harbor-image:') ? { source } : {}) };
    },
    read(scopeId, source, referenceOnly = false) {
      const scope = scopeFor(scopeId);
      if (scope.active === false) { const error = new Error('Ảnh đã được dọn khi kết thúc phiên.'); error.status = 410; throw error; }
      let image;
      if (typeof source !== 'string' || source.length > 4096) throw new Error('Đường dẫn ảnh không hợp lệ.');
      if (source.startsWith('harbor-image:')) image = readUploadedImage(root, scope.key, source.slice(13));
      else {
        const cwd = realpathSync(scope.cwd);
        let target = source;
        if (target.startsWith('file://')) target = new URL(target).pathname;
        try { target = decodeURIComponent(target); } catch {}
        const managed = dirname(resolve(cwd, target)) === root && basename(target).match(/^([0-9a-f-]{36})\.(png|jpeg|gif|webp)$/);
        if (managed && uuid.test(managed[1])) image = readUploadedImage(root, scope.key, managed[1]);
        else {
          const associated = [...(scope.generatedImages?.() || []), ...(scope.workspaceImages?.() || [])];
          let matched = associated.find(image => image.source === target || image.source === resolve(cwd, target));
          matched ||= associated.find(image => image.kind === 'generated' && image.name === target);
          const path = matched?.source || realpathSync(resolve(cwd, target));
          matched ||= associated.find(image => image.source === path);
          if (!matched) throw new Error('Chỉ xem ảnh đã gắn với workspace của phiên.');
          image = { ...imageFile(path), path, name: basename(path) };
        }
      }
      if (referenceOnly) return { name: image.name, path: image.path };
      return { name: image.name, dataUrl: 'data:' + image.mime + ';base64,' + image.data.toString('base64') };
    },
    list(scopeId) {
      const scope = scopeFor(scopeId), images = [];
      for (const entry of readdirSync(root).filter(name => name.endsWith('.json')).slice(-2000)) {
        const meta = JSON.parse(readFileSync(join(root, entry), 'utf8'));
        if (meta.scope === scope.key && scope.active === false && meta.wasActive !== false) { removeImage(entry, meta); continue; }
        if (meta.scope === scope.key && meta.ext !== 'file') images.push({ source: 'harbor-image:' + entry.slice(0, -5), name: meta.name, kind: meta.kind || (meta.name === 'Ảnh AI tạo' ? 'generated' : 'input'), version: entry, createdAt: meta.createdAt || statSync(join(root, entry)).mtimeMs });
      }
      if (scope.active !== false) {
        images.push(...(scope.generatedImages?.() || []));
        images.push(...(scope.workspaceImages?.() || []));
      }
      return { images: images.sort((a, b) => a.createdAt - b.createdAt).slice(-12) };
    },
  };
}
