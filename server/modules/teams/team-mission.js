import { basename, extname } from 'node:path';
import { statSync } from 'node:fs';
import { attachmentLink } from '../../../common/attachment-prompt.js';
import { audioMediaTypes } from '../../../common/audio-media-types.js';

const sourcePattern = /^harbor-(image|file|folder):[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const mimeTypes = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.svg': 'image/svg+xml',
  '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.mov': 'video/quicktime', '.webm': 'video/webm', '.pdf': 'application/pdf',
  '.txt': 'text/plain', '.md': 'text/plain', '.csv': 'text/csv', '.json': 'application/json', ...audioMediaTypes };
const safeName = name => basename(String(name || '').replaceAll('\\', '/')).replace(/[\x00-\x1f\x7f]/g, '').slice(0, 120) || 'Attachment';

export function publicMissionAttachment(row) {
  if (!sourcePattern.test(row?.source || '')) return null;
  const name = safeName(row.name), folder = row.source.startsWith('harbor-folder:');
  const size = Number.isSafeInteger(row.size) && row.size >= 0 ? row.size : 0;
  return { source: row.source, name, mime: folder ? 'inode/directory' : row.mime || mimeTypes[extname(name).toLowerCase()] || 'application/octet-stream', size, ...(folder ? { folder: true } : {}) };
}

// Only stat a path returned by the scope-validated attachment resolver.
export function resolvedMissionAttachment(row) {
  let size = 0, mime;
  if (row.path) {
    try { size = statSync(row.path).size; } catch {}
    if (row.source.startsWith('harbor-image:')) mime = mimeTypes[extname(row.path).toLowerCase()];
  }
  return publicMissionAttachment({ ...row, size, mime });
}

export function legacyTeamMission(job, resolve) {
  const original = new Map((job.attachments || []).flatMap(item => {
    const safe = publicMissionAttachment(item);
    return safe ? [[safe.source, safe]] : [];
  }));
  const override = job.taskOverride;
  let prompt = String(override?.prompt ?? job.prompt ?? '');
  const attached = [];
  while (true) {
    const separator = prompt.lastIndexOf('\n\n'), tail = separator >= 0 ? prompt.slice(separator + 2) : '';
    if (!tail) break;
    const links = tail.split('\n').map(line => {
      const token = /\]\((harbor-(?:image|file|folder):[a-f0-9-]{36})(?: "[^"]*")?\)$/.exec(line)?.[1];
      if (!token || !sourcePattern.test(token)) return null;
      const entry = resolve(token) || original.get(token);
      // Do not strip ordinary markdown references or user-authored link text.
      return entry && attachmentLink(entry) === line ? entry : null;
    });
    if (!links.every(Boolean)) break;
    attached.unshift(...links);
    prompt = prompt.slice(0, separator);
  }
  const attachments = attached.length ? [...new Map(attached.map(item => [item.source, item])).values()]
    : override ? [] : [...original.values()].map(row => resolve(row.source) || row);
  return { prompt, attachments, revision: override?.revision || 'initial' };
}

export function teamMission(job, resolve) {
  const mission = job.taskMission || legacyTeamMission(job, resolve);
  return { prompt: mission.prompt, revision: mission.revision,
    attachments: (mission.attachments || []).map(publicMissionAttachment).filter(Boolean) };
}
