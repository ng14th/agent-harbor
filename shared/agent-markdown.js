export const agentMarkdownMaxBytes = 64 * 1024;
export function isAgentMarkdownName(name) {
  return typeof name === 'string' && /\.(?:md|markdown)$/i.test(name) && !name.includes('\0');
}
export function decodeAgentMarkdown(bytes) {
  if (bytes.byteLength > agentMarkdownMaxBytes) throw new Error('File Markdown phải nhỏ hơn hoặc bằng 64 KiB UTF-8.');
  let text;
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
  catch { throw new Error('File Markdown phải dùng mã hóa UTF-8 hợp lệ.'); }
  if (text.includes('\0')) throw new Error('File Markdown phải dùng mã hóa UTF-8 hợp lệ.');
  if (!text.trim()) throw new Error('File Markdown không có nội dung.');
  return text;
}
