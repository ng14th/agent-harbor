import { open, lstat } from 'node:fs/promises';
import { constants } from 'node:fs';
import { basename, isAbsolute } from 'node:path';
import { agentMarkdownMaxBytes, isAgentMarkdownName, decodeAgentMarkdown } from '../../../common/agent-markdown.js';

function failure(message, status = 400) { return Object.assign(new Error(message), { status }); }

// Read only an explicitly selected Markdown file on the execution host.
// Never copy/import to the agent profile until the normal revisioned save.
export async function readAgentMarkdown(path) {
  if (typeof path !== 'string' || path.length > 4096 || !isAbsolute(path) || !isAgentMarkdownName(path)) throw failure('Chọn file Markdown (.md hoặc .markdown) trên máy chủ.');
  let handle;
  try {
    const before = await lstat(path);
    if (!before.isFile() || before.isSymbolicLink()) throw failure('Chỉ hỗ trợ file Markdown thông thường.');
    if (before.size > agentMarkdownMaxBytes) throw failure('File Markdown phải nhỏ hơn hoặc bằng 64 KiB UTF-8.');
    handle = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW || 0) | (constants.O_NONBLOCK || 0));
    const stat = await handle.stat();
    if (!stat.isFile() || before.dev !== stat.dev || before.ino !== stat.ino) throw failure('File đã thay đổi. Chọn lại file Markdown.');
    if (stat.size > agentMarkdownMaxBytes) throw failure('File Markdown phải nhỏ hơn hoặc bằng 64 KiB UTF-8.');
    const bytes = Buffer.alloc(agentMarkdownMaxBytes + 1);
    let length = 0;
    while (length < bytes.length) {
      const { bytesRead } = await handle.read(bytes, length, bytes.length - length, length);
      if (!bytesRead) break;
      length += bytesRead;
    }
    if (length > agentMarkdownMaxBytes) throw failure('File Markdown phải nhỏ hơn hoặc bằng 64 KiB UTF-8.');
    return { name: basename(path), instructions: decodeAgentMarkdown(bytes.subarray(0, length)) };
  } catch (error) {
    if (error.status) throw error;
    if (['EACCES','EPERM'].includes(error.code)) throw failure('Không có quyền đọc file Markdown trên máy chủ.', 403);
    if (['ENOENT','ENOTDIR','ELOOP'].includes(error.code)) throw failure('Không tìm thấy file Markdown hoặc file không còn hợp lệ.', 404);
    if (error.code) throw failure('Không đọc được file Markdown trên máy chủ.');
    throw failure(error.message);
  } finally { await handle?.close(); }
}
