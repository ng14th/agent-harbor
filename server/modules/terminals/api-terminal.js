import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { createApiConversation } from '../agents/api-agent.js';
import { createPromptDecoder } from './prompt-decoder.js';
import { readActivity, writeActivity, completedTurns } from './terminal-activity.js';

const [provider, credentialFile, model, profile] = process.argv.slice(2), id = /^[a-f\d-]{36}$/i.test(process.env.HARBOR_API_SESSION_ID || '') ? process.env.HARBOR_API_SESSION_ID : randomUUID();
const activity = (busy, completed = false, response) => {
  const file = process.env.HARBOR_TERMINAL_ACTIVITY;
  writeActivity(file, { sessionId: id, busy, hasConversation: true, ready: true, controlSupported: true, completedTurns: completedTurns(readActivity(file), completed, response) });
};
function resourcePaths(key) {
  try { const list = JSON.parse(process.env[key] || '[]'); return Array.isArray(list) && list.every(path => typeof path === 'string') ? list : []; }
  catch { return []; }
}
const conversation = createApiConversation({ resourceLibraries: resourcePaths('HARBOR_API_RESOURCE_LIBRARIES'), resources: resourcePaths('HARBOR_API_SHARED_RESOURCES'), provider, model, credentialFile, file: join(profile, 'api-sessions', id + '.json'), sessionId: id, cwd: process.cwd(), imageRoot: process.env.HARBOR_IMAGE_ROOT, imageScope: process.env.HARBOR_IMAGE_SCOPE });
const queue = []; let running = false, ended = false;
const write = text => process.stdout.write(text);
function close() { conversation.close(); if (process.stdin.isTTY) process.stdin.setRawMode(false); write('\x1b[?2004l'); process.exit(0); }
async function drain() {
  if (running) return;
  running = true;
  activity(true);
  while (queue.length) {
    const prompt = queue.shift(); if (prompt.trim() === '/exit') close();
    if (!prompt.trim()) continue;
    write('Đang xử lý…\r\n');
    try { const response = await conversation.request(prompt); write('\r\n' + response + '\r\n\r\n'); activity(true, true, response); }
    catch (error) { write('\r\nAPI Error: ' + error.message + '\r\n\r\n'); }
  }
  running = false;
  activity(false);
  if (ended) close();
  write('Bạn > ');
}
const decode = createPromptDecoder({
  submit: prompt => { queue.push(prompt); drain(); }, echo: write,
  interrupt: () => { queue.length = 0; conversation.cancel(); write('^C\r\n'); if (!running) write('Bạn > '); },
  end: () => { ended = true; if (!running) close(); },
});
for (const signal of ['SIGTERM', 'SIGHUP']) process.once(signal, close);
process.on('SIGINT', () => { conversation.cancel(); });
process.stdin.setEncoding('utf8'); if (process.stdin.isTTY) process.stdin.setRawMode(true);
process.stdin.on('data', decode); process.stdin.on('end', () => { ended = true; if (!running) close(); });
write(`\x1b[?2004hAgent Harbor · API trực tiếp · ${provider} · ${model}\r\nSession ${id}\r\nCông cụ: đọc/list/ghi file trong workspace; không chạy shell hoặc plugin CLI.\r\nNhập yêu cầu rồi Enter. /exit để đóng phiên.\r\n\r\nBạn > `);
