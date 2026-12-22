import { randomUUID } from 'node:crypto';
import { relative, resolve, isAbsolute } from 'node:path';
import { teamCommandPreview } from '../../../shared/team-command-preview.js';

export const teamLiveActivityVersion = 3;

// Only structured activity metadata and bounded, filtered CLI commands are projected.
// Never forward reasoning, arbitrary titles, provider IDs or raw tool input/output.
// Workspace-relative file labels are optional; sensitive and external paths are omitted.
const knownTools = new Set(['Read','Glob','Grep','Edit','Write','MultiEdit','NotebookEdit','Bash','read_file','list_directory','write_file']);
const actionTypes = new Set(['read','listFiles','search','unknown']);
const itemTypes = new Set(['commandExecution','fileChange','agentMessage','mcpToolCall','dynamicToolCall','webSearch','imageGeneration','collabAgentToolCall']);
function projectPaths(cwd, paths) {
  if (!cwd) return [];
  return [...new Set(paths.flatMap(path => {
    if (typeof path !== 'string' || path.length > 1024 || /[\x00-\x1f\x7f]/.test(path)) return [];
    const label = relative(resolve(cwd), resolve(cwd, path)) || '.';
    if (label.length > 180 || isAbsolute(label) || label === '..' || label.startsWith('../') || label.startsWith('..\\')
      || label.split(/[\\/]/).some(part => part !== '.' && (part.startsWith('.') || /secret|credential|token|password|auth|api[-_]?key|id_rsa|id_ed25519|\.pem$|\.key$/i.test(part)))
      || !/^[\p{L}\p{N} _./\\()@+-]+$/u.test(label)) return [];
    return [label.replaceAll('\\','/')];
  }))].slice(0,5);
}
function detail(cwd, fields = {}) {
  const paths = projectPaths(cwd, fields.paths || []);
  return { ...(fields.tool ? {tool:fields.tool} : {}), ...(paths.length ? {paths} : {}),
    ...teamCommandPreview(fields.command),
    ...(fields.actions?.length ? {actions:fields.actions.slice(0,20)} : {}),
    ...(Number.isSafeInteger(fields.exitCode) ? {exitCode:fields.exitCode} : {}),
    ...(Number.isSafeInteger(fields.durationMs) && fields.durationMs >= 0 ? {durationMs:fields.durationMs} : {}) };
}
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

export function createTurnActivity(agentId, emit = () => {}, cwd) {
  const entries = new Map();
  let closed = false;
  const publish = (key, kind, status, fields) => {
    if (closed || typeof key !== 'string' || !key || key.length > 512) return;
    let previous = entries.get(key);
    if (previous && previous.status !== 'started') return;
    if (!previous && !kind) return;
    const added = detail(cwd, fields), metadata = { ...previous?.detail, ...added };
    // A later provider status may carry a more complete (and sensitive) command.
    // Never retain an older preview once the command is marked hidden.
    if (metadata.commandHidden) { delete metadata.command; delete metadata.commandTruncated; }
    if (previous?.status === status && JSON.stringify(metadata) === JSON.stringify(previous.detail || {})) return;
    const at = new Date().toISOString(), startedAt = previous?.startedAt || (status === 'started' ? at : undefined);
    const event = { id: previous?.id || randomUUID(), agentId, kind: previous?.kind || kind, status, at,
      ...(startedAt ? {startedAt} : {}), ...(status !== 'started' ? {endedAt:at} : {}), detail: metadata };
    entries.set(key, event);
    if (entries.size > 256) entries.delete(entries.keys().next().value);
    emit(event);
  };
  function codex(message) {
    const method = message.method, item = message.params?.item;
    if (!item || !['item/started', 'item/completed'].includes(method)) return;
    const failed = ['failed', 'declined', 'cancelled', 'interrupted'].includes(item.status) || item.type === 'commandExecution' && Number.isInteger(item.exitCode) && item.exitCode !== 0;
    const actions = Array.isArray(item.commandActions) ? item.commandActions : [];
    const changes = Array.isArray(item.changes) ? item.changes : [];
    publish(item.id, codexKind(item), method === 'item/started' ? 'started' : failed ? 'failed' : 'completed', {
      tool: itemTypes.has(item.type) ? item.type : undefined, paths: [...actions.slice(0,20).map(a => a?.path), ...changes.slice(0,20).map(c => c?.path)],
      actions: actions.map(a => a?.type).filter(type => actionTypes.has(type)), exitCode: item.type === 'commandExecution' ? item.exitCode : undefined,
      durationMs: item.type === 'commandExecution' ? item.durationMs : undefined, command: item.type === 'commandExecution' ? item.command : undefined,
    });
  }
  function claude(message) {
    if (!['assistant', 'user'].includes(message.type) || !Array.isArray(message.message?.content)) return;
    for (const block of message.message.content) {
      if (message.type === 'assistant' && block?.type === 'tool_use') publish(block.id, toolKind(block.name), 'started', {tool:knownTools.has(block.name) ? block.name : undefined, command:block.name === 'Bash' ? block.input?.command : undefined, paths: ['Read','Glob','Grep','Edit','Write','MultiEdit','NotebookEdit'].includes(block.name) ? [block.input?.file_path, block.input?.path, block.input?.notebook_path] : []});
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
    if (status) publish(update.toolCallId, update.sessionUpdate === 'tool_call' || update.kind ? acpKind(update.kind) : null, status, {command: (update.kind === 'execute' || !update.kind && entries.get(update.toolCallId)?.kind === 'command') ? update.rawInput?.command ?? update.rawInput?.cmd : undefined, paths: Array.isArray(update.locations) ? update.locations.slice(0,20).map(location => location?.path) : []});
  }
  function api(key, name, status, args) { publish(key, toolKind(name), status, {tool:knownTools.has(name) ? name : undefined, paths: ['read_file','list_directory','write_file'].includes(name) ? [args?.path] : []}); }
  return {
    codex, claude, acp, api,
    finish(success) {
      for (const [key, event] of entries) if (event.status === 'started' && (!success || event.kind === 'processing')) publish(key, null, success ? 'completed' : 'failed');
      closed = true; entries.clear();
    },
  };
}
