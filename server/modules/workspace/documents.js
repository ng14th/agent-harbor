import { constants } from 'node:fs';
import { open, realpath } from 'node:fs/promises';
import { resolve, relative, isAbsolute, dirname, sep, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDocumentLink } from '../../../common/document-links.js';

const limit = 1024 * 1024;
const fail = (message, status = 400) => Object.assign(new Error(message), { status });

export function documentPath(source) {
  if (!isDocumentLink(source)) throw fail('Chỉ hỗ trợ tài liệu Markdown (.md, .markdown).');
  let value = source;
  if (/^file:\/\//i.test(value)) value = fileURLToPath(new URL(value));
  else value = decodeURIComponent(value.split('#')[0]);
  return value.replace(/:\d+(?::\d+)?$/, '');
}

export async function readSessionDocument(session, source, base) {
  if (!session) throw fail('Không tìm thấy phiên.', 404);
  try {
    const cwd = await realpath(session.cwd);
    const scoped = async path => {
      const canonical = await realpath(path), rel = relative(cwd, canonical);
      if (rel === '..' || rel.startsWith('..' + sep) || isAbsolute(rel)) throw fail('Chỉ đọc tài liệu trong workspace của phiên.', 403);
      return canonical;
    };
    const directory = base === undefined ? cwd : dirname(await scoped(resolve(cwd, documentPath(base))));
    const path = await scoped(resolve(directory, documentPath(source)));
    const handle = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW || 0));
    try {
      const info = await handle.stat();
      if (!info.isFile()) throw fail('Đường dẫn không phải tệp tài liệu.');
      if (info.size > limit) throw fail('Tài liệu tối đa 1 MiB.', 413);
      const bytes = Buffer.alloc(limit + 1);
      let length = 0;
      while (length < bytes.length) {
        const { bytesRead } = await handle.read(bytes, length, bytes.length - length, null);
        if (!bytesRead) break;
        length += bytesRead;
      }
      if (length > limit) throw fail('Tài liệu tối đa 1 MiB.', 413);
      let content;
      try { content = new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, length)); } catch { throw fail('Tài liệu phải là văn bản UTF-8.'); }
      if (content.includes('\0')) throw fail('Tài liệu phải là văn bản UTF-8.');
      return { name: basename(path), path, content };
    } finally { await handle.close(); }
  } catch (error) {
    if (error.status) throw error;
    if (['ENOENT', 'ENOTDIR', 'ELOOP'].includes(error.code)) throw fail('Không tìm thấy tài liệu trên máy chủ đang chọn.', 404);
    if (['EACCES', 'EPERM'].includes(error.code)) throw fail('Không có quyền đọc tài liệu.', 403);
    throw fail('Không đọc được tài liệu.');
  }
}
