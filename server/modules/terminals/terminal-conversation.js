import { open, realpath, stat } from 'node:fs/promises';
import { join, relative, isAbsolute } from 'node:path';
import { findTranscript } from '../agents/session-tokens.js';

const maxBytes = 4 * 1024 * 1024;
const validId = value => typeof value === 'string' && /^[a-zA-Z0-9_-]{1,200}$/.test(value);
const text = value => typeof value === 'string' ? value.slice(0, 64_000) : '';
const visibleText = content => typeof content === 'string' ? text(content) : Array.isArray(content)
  ? content.filter(part => part && part.thought !== true && ['text', 'input_text', 'output_text', undefined].includes(part.type)).map(part => text(part.text)).filter(Boolean).join('\n') : '';
const codexContext = content => Array.isArray(content) && content.length === 2
  && /^# AGENTS\.md instructions(?: for [^\n]+)?\r?\n/.test(content[0]?.text || '')
  && /^<environment_context>[\s\S]*<\/environment_context>\s*$/.test(content[1]?.text?.trim() || '');

function toolDetail(input) {
  if (typeof input === 'string') { try { input = JSON.parse(input); } catch { return ''; } }
  if (!input || typeof input !== 'object') return '';
  return ['command', 'cmd', 'CommandLine', 'file_path', 'path', 'Path', 'TargetFile', 'pattern', 'query']
    .map(key => text(input[key])).filter(Boolean).join('\n').slice(0, 8000);
}

function errorText(value) {
  const error = value?.error || value;
  return typeof error === 'string' ? text(error) : [text(error?.code), text(error?.message)].filter(Boolean).join('\n');
}

// Project only visible messages and tool activity. Raw provider records also
// contain system instructions and private reasoning, which never leave here.
export function parseTerminalConversation(provider, entries, sessionId, api = false) {
  entries = entries.filter(({ event }) => event && typeof event === 'object' && !Array.isArray(event));
  const messages = [], tools = new Map();
  const add = (id, role, content, at, extra = {}) => {
    if (content || role === 'tool') messages.push({ id: String(id), role, text: text(content), ...(at ? { at } : {}), ...extra });
  };
  const tool = (id, name, input, at) => {
    const message = { id: String(id), role: 'tool', name: text(name) || 'Tool', text: toolDetail(input), ...(at ? { at } : {}) };
    messages.push(message); tools.set(id, message); tools.set('name:' + name, message);
  };
  const result = (id, output, failed) => {
    const message = tools.get(id);
    if (message) { message.output = text(output).slice(0, 16_000); message.status = failed ? 'failed' : 'completed'; }
  };
  const codexItems = !api && provider === 'codex' && entries.some(({ event }) => event.type === 'response_item');
  const codexUsers = !api && provider === 'codex' && entries.some(({ event }) => event.type === 'event_msg' && event.payload?.type === 'user_message');
  for (const { event, offset } of entries) {
    const id = event.uuid || event.id || offset, at = event.timestamp || event.created_at;
    if (api) {
      const role = event.role === 'model' ? 'assistant' : event.role;
      if (['user', 'assistant'].includes(role)) add(id, role, visibleText(event.content ?? event.parts), at);
      for (const [index, part] of (Array.isArray(event.content) ? event.content : event.parts || []).entries()) {
        if (part.type === 'tool_use' || part.functionCall) {
          const call = part.functionCall || part; tool(call.id || id + ':' + index, call.name, call.args || call.input, at);
        }
        if (part.type === 'tool_result') result(part.tool_use_id, visibleText(part.content), part.is_error);
        if (part.functionResponse) result(part.functionResponse.id || 'name:' + part.functionResponse.name, text(part.functionResponse.response?.output), false);
      }
      for (const call of event.tool_calls || []) tool(call.id, call.function?.name, call.function?.arguments, at);
      if (role === 'tool') result(event.tool_call_id, text(event.content), false);
    } else if (provider === 'codex') {
      const value = event.payload || {};
      if (event.type === 'session_meta' && value.id && value.id !== sessionId) return [];
      if (event.type === 'response_item') {
        if (value.type === 'error') add(id, 'error', errorText(value), at);
        if (value.type === 'message' && (value.role === 'assistant' || value.role === 'user' && !codexUsers && !codexContext(value.content)) && value.channel !== 'analysis' && value.phase !== 'analysis') add(id, value.role, visibleText(value.content), at);
        if (value.type === 'function_call' || value.type === 'custom_tool_call') tool(value.call_id || id, value.name, value.arguments || value.input, at);
        if (value.type === 'function_call_output' || value.type === 'custom_tool_call_output') result(value.call_id, typeof value.output === 'string' ? value.output : visibleText(value.output), false);
      } else if (event.type === 'event_msg') {
        if (value.type === 'error') add(id, 'error', errorText(value), at);
        if (value.type === 'user_message') add(id, 'user', text(value.message), at);
        if (!codexItems && value.type === 'agent_message') add(id, 'assistant', text(value.message), at);
      }
    } else if (provider === 'claude') {
      if (event.isSidechain || event.sessionId && event.sessionId !== sessionId || !['user', 'assistant'].includes(event.type)) continue;
      const message = event.message || {};
      add(id, event.isApiErrorMessage ? 'error' : event.type, visibleText(message.content), at);
      for (const part of Array.isArray(message.content) ? message.content : []) {
        if (part.type === 'tool_use') tool(part.id, part.name, part.input, at);
        if (part.type === 'tool_result') result(part.tool_use_id, visibleText(part.content), part.is_error);
      }
    } else if (provider === 'gemini') {
      if (event.source === 'USER_EXPLICIT' && event.type === 'USER_INPUT') add(id, 'user', text(event.content), at);
      if (event.source !== 'MODEL') continue;
      if (event.type === 'PLANNER_RESPONSE') {
        add(id, 'assistant', text(event.content), at);
        for (const [index, call] of (event.tool_calls || []).entries()) tool(id + ':' + index, call.name, call.args, at);
      } else if (event.type === 'GENERIC' && event.content) {
        if (event.status === 'ERROR') add(id, 'error', text(event.content), at);
        else add(id, 'tool', '', at, { name: 'Tool', output: text(event.content).slice(0, 16_000), status: event.status === 'DONE' ? 'completed' : 'running' });
      }
    }
  }
  return messages;
}

function recentMessages(messages) {
  let bytes = 0;
  const recent = messages.slice(-160).reverse().filter(message => { bytes += Buffer.byteLength(JSON.stringify(message)); return bytes <= 512 * 1024; }).reverse();
  return { messages: recent, truncated: recent.length < messages.length };
}

async function readTranscript(file, provider, sessionId, api) {
  const handle = await open(file, 'r');
  try {
    const info = await handle.stat();
    if (!info.isFile()) return { messages: [], truncated: false };
    const start = Math.max(0, info.size - maxBytes), bytes = Buffer.alloc(Math.min(info.size, maxBytes));
    const { bytesRead } = await handle.read(bytes, 0, bytes.length, start);
    let content = bytes.subarray(0, bytesRead).toString('utf8');
    if (api) {
      if (start) return { messages: [], truncated: true };
      const saved = JSON.parse(content);
      if (saved.sessionId !== sessionId || saved.provider !== provider || !Array.isArray(saved.history)) return { messages: [], truncated: false };
      return recentMessages(parseTerminalConversation(provider, saved.history.map((event, offset) => ({ event, offset })), sessionId, true));
    }
    let offset = start;
    if (start) { const end = content.indexOf('\n'); offset += Buffer.byteLength(content.slice(0, end + 1)); content = content.slice(end + 1); }
    const entries = [];
    for (const line of content.split('\n')) {
      try { entries.push({ event: JSON.parse(line), offset }); } catch {}
      offset += Buffer.byteLength(line) + 1;
    }
    const messages = parseTerminalConversation(provider, entries, sessionId);
    const recent = recentMessages(messages);
    return { ...recent, truncated: start > 0 || recent.truncated };
  } finally { await handle.close(); }
}

export function createTerminalConversations(terminals, accounts, getPrompt = () => null) {
  const cache = new Map();
  return async id => {
    const row = terminals.records().find(row => row.id === id);
    if (!row || row.kind !== 'agent' || !['codex', 'claude', 'gemini'].includes(row.provider)) throw Object.assign(new Error('Không tìm thấy terminal agent.'), { status: 404 });
    const activity = terminals.activity(id), account = accounts.get(row.accountId || 'mac-' + row.provider);
    const prompt = getPrompt(id);
    const response = { provider: row.provider, busy: activity?.busy === true, messages: [], available: false, truncated: false,
      pendingPrompt: prompt && activity?.busy !== false ? { id: prompt.id, text: text(prompt.text || prompt.prompt), at: prompt.createdAt,
        attachments: (prompt.attachments || []).filter(item => /^harbor-(?:file|image):[a-f0-9-]{36}$/.test(item.source)).map(item => ({ source: item.source, name: text(item.name).slice(0, 120) })) } : null };
    if (!validId(activity?.sessionId) || !account) return response;
    const profile = accounts.configPath(account), api = account.connectionMode === 'api';
    const identity = JSON.stringify([activity.sessionId, profile, api]);
    let cached = cache.get(id);
    if (cached?.identity !== identity) {
      cached = { identity }; cache.set(id, cached);
      while (cache.size > 64) cache.delete(cache.keys().next().value);
    }
    if (!cached.file && (!cached.checkedAt || Date.now() - cached.checkedAt > 3000)) {
      cached.checkedAt = Date.now();
      cached.file = api ? join(profile, 'api-sessions', activity.sessionId + '.json')
        : row.provider === 'gemini' ? join(profile, '.gemini', 'antigravity-cli', 'brain', activity.sessionId, '.system_generated', 'logs', 'transcript.jsonl')
          : await findTranscript(join(profile, row.provider === 'codex' ? 'sessions' : 'projects'), activity.sessionId, row.provider === 'codex' ? 3 : 2);
    }
    if (!cached.file) return response;
    try {
      const root = await realpath(profile), file = await realpath(cached.file), rel = relative(root, file);
      if (rel.startsWith('..') || isAbsolute(rel)) return response;
      const info = await stat(file), revision = [info.ino, info.size, info.mtimeMs].join(':');
      if (cached.revision !== revision) {
        cached.value = await readTranscript(file, row.provider, activity.sessionId, api);
        cached.revision = revision;
      }
      return { ...response, ...cached.value, available: true };
    } catch (error) {
      if (error.code === 'ENOENT') { cached.file = null; return response; }
      throw Object.assign(new Error('Không đọc được hội thoại của phiên.'), { status: 503 });
    }
  };
}
