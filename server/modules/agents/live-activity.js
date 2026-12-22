import { randomUUID } from 'node:crypto';

export const teamLiveActivityVersion = 1;

// Only fixed provider metadata is translated here. Never forward text, reasoning,
// titles, paths, arguments, provider IDs, or tool input/output to the client.
const toolKind = name => {
  switch (name) {
    case 'Read': case 'read_file': return 'read';
    case 'Glob': case 'Grep': case 'list_directory': return 'explore';
    case 'Edit': case 'Write': case 'MultiEdit': case 'NotebookEdit': case 'write_file': return 'edit';
    case 'Bash': return 'command';
    default: return 'tool';
  }
};
const codexKind = item => {
  switch (item.type) {
    case 'commandExecution': {
      const kinds = (Array.isArray(item.commandActions) ? item.commandActions : []).map(action => action?.type);
      if (kinds.length && kinds.every(kind => kind === 'read')) return 'read';
      if (kinds.length && kinds.every(kind => ['listFiles', 'search', 'read'].includes(kind))) return 'explore';
      return 'command';
    }
    case 'fileChange': return 'edit';
    case 'agentMessage': return 'processing';
    case 'mcpToolCall': case 'dynamicToolCall': case 'webSearch': case 'imageGeneration': case 'collabAgentToolCall': return 'tool';
    default: return null; // Reasoning content isn't user-visible activity.
  }
};
const acpKind = kind => {
  switch (kind) {
    case 'read': return 'read';
    case 'search': return 'explore';
    case 'edit': case 'delete': case 'move': return 'edit';
    case 'execute': return 'command';
    case 'think': return null;
    default: return 'tool';
  }
};

export function createTurnActivity(agentId, emit = () => {}) {
  const entries = new Map();
  let closed = false;
  const publish = (key, kind, status) => {
    if (closed || typeof key !== 'string' || !key || key.length > 512) return;
    let previous = entries.get(key);
    if (previous && previous.status !== 'started') return;
    if (!previous && !kind) return;
    if (previous?.status === status) return;
    const event = { id: previous?.id || randomUUID(), agentId, kind: previous?.kind || kind, status, at: new Date().toISOString() };
    entries.set(key, event);
    if (entries.size > 256) entries.delete(entries.keys().next().value);
    emit(event);
  };
  function codex(message) {
    const method = message.method, item = message.params?.item;
    if (!item || !['item/started', 'item/completed'].includes(method)) return;
    const failed = ['failed', 'declined', 'cancelled', 'interrupted'].includes(item.status) || item.type === 'commandExecution' && Number.isInteger(item.exitCode) && item.exitCode !== 0;
    publish(item.id, codexKind(item), method === 'item/started' ? 'started' : failed ? 'failed' : 'completed');
  }
  function claude(message) {
    if (!['assistant', 'user'].includes(message.type) || !Array.isArray(message.message?.content)) return;
    for (const block of message.message.content) {
      if (message.type === 'assistant' && block?.type === 'tool_use') publish(block.id, toolKind(block.name), 'started');
      if (message.type === 'user' && block?.type === 'tool_result') publish(block.tool_use_id, null, block.is_error ? 'failed' : 'completed');
    }
    if (message.type === 'assistant' && typeof message.message.id === 'string' && message.message.content.some(block => block?.type === 'text')) {
      publish('message:' + message.message.id, 'processing', 'completed');
    }
  }
  function acp(message) {
    if (message.method !== 'session/update') return;
    const update = message.params?.update;
    if (!update) return;
    if (update.sessionUpdate === 'agent_message_chunk' && update.content?.type === 'text') {
      publish('acp-message', 'processing', 'started'); return;
    }
    if (!['tool_call', 'tool_call_update'].includes(update.sessionUpdate)) return;
    const status = update.status === 'failed' ? 'failed' : update.status === 'completed' ? 'completed' : ['pending', 'in_progress'].includes(update.status) || update.sessionUpdate === 'tool_call' && update.status === undefined ? 'started' : null;
    if (status) publish(update.toolCallId, update.sessionUpdate === 'tool_call' || update.kind ? acpKind(update.kind) : null, status);
  }
  function api(key, name, status) { publish(key, toolKind(name), status); }
  return {
    codex, claude, acp, api,
    finish(success) {
      for (const [key, event] of entries) if (event.status === 'started' && (!success || event.kind === 'processing')) publish(key, null, success ? 'completed' : 'failed');
      closed = true; entries.clear();
    },
  };
}
