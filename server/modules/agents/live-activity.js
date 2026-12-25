import { randomUUID } from 'node:crypto';
import { relative, resolve, isAbsolute } from 'node:path';
import { teamCommandPreview, safeActivityCommandName, safeActivityToolName, safeActivitySkillName, activitySkillFromPath, safeActivityRuleName, activityRuleFromPath } from '../../../common/team-command-preview.js';

export const teamLiveActivityVersion = 6;

// Only structured activity metadata and bounded, filtered CLI commands are projected.
// Never forward reasoning, arbitrary titles, provider IDs or raw tool input/output.
// Workspace-relative file labels are optional; sensitive and external paths are omitted.
const knownTools = new Set(['Read','Glob','Grep','Edit','Write','MultiEdit','NotebookEdit','Bash','Skill','Agent','Task','read_file','list_directory','write_file']);
const actionTypes = new Set(['read','listFiles','search','unknown']);
const itemTypes = new Set(['commandExecution','fileChange','agentMessage','mcpToolCall','dynamicToolCall','webSearch','imageGeneration','collabAgentToolCall','functionCallOutput','subAgentActivity','imageView','sleep']);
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
const collabTools = new Set(['spawnAgent','sendInput','resumeAgent','wait','closeAgent','sendMessage','followupTask','interruptAgent','listAgents']);
const subAgentKinds = new Set(['started','interacted','interrupted','completed']);
const acpTools = new Set(['read','edit','delete','move','search','execute','fetch','other','switch_mode']);
const namespacedTool = (namespace, name) => {
  const local=safeActivityToolName(name);
  if(!local)return undefined;
  return namespace===null||namespace===undefined||namespace===''?local:safeActivityToolName(namespace+'/'+local);
};
function detail(cwd, fields = {}) {
  const paths = projectPaths(cwd, fields.paths || []);
  const preview=teamCommandPreview(fields.command,{cwd});
  const skillName=safeActivitySkillName(fields.skillName);
  // Don't attach command-derived evidence to a different legacy stored name.
  if(skillName&&preview.skillName!==skillName)delete preview.skillEvidence;
  return { ...(fields.tool ? {tool:fields.tool} : {}), ...(paths.length ? {paths} : {}),
    ...preview,
    ...(safeActivityToolName(fields.toolName) ? {toolName:safeActivityToolName(fields.toolName)} : {}),
    ...(safeActivitySkillName(fields.skillName) ? {skillName:safeActivitySkillName(fields.skillName),
      ...(['read','invoked'].includes(fields.skillEvidence)?{skillEvidence:fields.skillEvidence}:{})} : {}),
    ...(safeActivityRuleName(fields.ruleName)&&fields.ruleEvidence==='read' ? {ruleName:safeActivityRuleName(fields.ruleName),ruleEvidence:'read'} : {}),
    ...(fields.actions?.length ? {actions:fields.actions.slice(0,20)} : {}),
    ...(Number.isSafeInteger(fields.exitCode) && Math.abs(fields.exitCode)<=2147483647 ? {exitCode:fields.exitCode} : {}),
    ...(Number.isSafeInteger(fields.durationMs) && fields.durationMs >= 0 && fields.durationMs<=7*24*60*60*1000 ? {durationMs:fields.durationMs} : {}) };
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
    case 'imageView': return 'read';
    case 'agentMessage': return 'processing';
    case 'mcpToolCall': case 'dynamicToolCall': case 'webSearch': case 'imageGeneration': case 'collabAgentToolCall': case 'functionCallOutput': case 'subAgentActivity': case 'sleep': return 'tool';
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

const activityKinds = new Set(['read','explore','command','edit','tool','processing','response']);
const activityStatuses = new Set(['started','completed','failed']);
const validActivityDate = value => typeof value==='string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(value) && Number.isFinite(Date.parse(value));

// Older attached runners may have v3/v4 command strings and no resource evidence in state.json.
// Project again at the authenticated API boundary; never expose raw persisted
// fields while an existing runner finishes its turn.
export function sanitizeLiveActivity(activity,{cwd,requestId,agentIds}={}) {
  if(!activity||activity.requestId!==requestId||typeof requestId!=='string'||requestId.length>256||!Array.isArray(activity.events))return undefined;
  const allowed=new Set(agentIds||[]);
  const events=activity.events.slice(-100).flatMap(row=>{
    if(!row||typeof row.id!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(row.id)||
      !allowed.has(row.agentId)||!activityKinds.has(row.kind)||!activityStatuses.has(row.status)||!validActivityDate(row.at))return [];
    const d=row.detail&&typeof row.detail==='object'?row.detail:{};
    if(row.kind==='response'){
      if(row.status!=='completed'||d.responseRequestId!==requestId||typeof d.promptLogId!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(d.promptLogId))return [];
      return [{id:row.id,agentId:row.agentId,kind:'response',status:'completed',at:row.at,
        ...(validActivityDate(row.endedAt)?{endedAt:row.endedAt}:{}),detail:{promptLogId:d.promptLogId,responseRequestId:requestId}}];
    }
    const safe=detail(cwd,{
      tool:knownTools.has(d.tool)||itemTypes.has(d.tool)?d.tool:undefined,
      toolName:d.toolName,skillName:d.skillName,skillEvidence:d.skillEvidence,ruleName:d.ruleName,ruleEvidence:d.ruleEvidence,
      paths:Array.isArray(d.paths)?d.paths.slice(0,5):[],
      actions:Array.isArray(d.actions)?d.actions.filter(a=>actionTypes.has(a)):[],
      exitCode:d.exitCode,durationMs:d.durationMs,
      command:d.commandHidden===true?undefined:d.command
    });
    const name=safeActivityCommandName(d.commandName);
    if(name&&!safe.commandName)safe.commandName=name;
    if(d.commandHidden===true){safe.commandHidden=true;delete safe.command;delete safe.commandTruncated;}
    else if(safe.command&&d.commandTruncated===true)safe.commandTruncated=true;
    return [{id:row.id,agentId:row.agentId,kind:row.kind,status:row.status,at:row.at,
      ...(validActivityDate(row.startedAt)?{startedAt:row.startedAt}:{}),...(validActivityDate(row.endedAt)?{endedAt:row.endedAt}:{}),detail:safe}];
  });
  return {requestId,events};
}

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
    const method=message.method,item=message.params?.item;
    if(!item||!['item/started','item/completed'].includes(method))return;
    if(item.type==='agentMessage'){
      // One heartbeat per turn, not one generic row per text fragment.
      publish('codex-message','processing','started');return;
    }
    const kind=codexKind(item);if(!kind)return;
    const failed=['failed','declined','cancelled','interrupted'].includes(item.status)||item.success===false||item.type==='commandExecution'&&Number.isInteger(item.exitCode)&&item.exitCode!==0;
    const actions=Array.isArray(item.commandActions)?item.commandActions.slice(0,20):[];
    const changes=Array.isArray(item.changes)?item.changes.slice(0,20):[];
    const reads=item.type==='commandExecution'?actions.filter(action=>action?.type==='read'):[];
    const actionSkill=reads.map(action=>activitySkillFromPath(action?.path)).find(Boolean);
    const actionRule=reads.map(action=>activityRuleFromPath(action?.path)).find(Boolean);
    let toolName;
    switch(item.type){
      case 'collabAgentToolCall': if(collabTools.has(item.tool))toolName=item.tool;break;
      case 'mcpToolCall': toolName=namespacedTool(item.server,item.tool);break;
      case 'dynamicToolCall': toolName=namespacedTool(item.namespace,item.tool);break;
      case 'functionCallOutput': toolName=namespacedTool(item.namespace,item.name);break;
      case 'subAgentActivity': if(subAgentKinds.has(item.kind))toolName='subAgent/'+item.kind;break;
      case 'webSearch': toolName='webSearch';break;
      case 'imageView': toolName='imageView';break;
      case 'imageGeneration': toolName='imageGeneration';break;
      case 'sleep': toolName='sleep';break;
    }
    const command=item.type==='commandExecution'?(item.command||actions.find(action=>typeof action?.command==='string')?.command):undefined;
    publish(item.id,kind,method==='item/started'?'started':failed?'failed':'completed',{
      tool:itemTypes.has(item.type)?item.type:undefined,toolName,skillName:actionSkill,skillEvidence:actionSkill?'read':undefined,ruleName:actionRule,ruleEvidence:actionRule?'read':undefined,
      paths:[...actions.map(a=>a?.path),...changes.map(c=>c?.path),...(item.type==='imageView'?[item.path]:[])],
      actions:actions.map(a=>a?.type).filter(type=>actionTypes.has(type)),exitCode:item.type==='commandExecution'?item.exitCode:undefined,
      durationMs:['commandExecution','mcpToolCall','dynamicToolCall','sleep'].includes(item.type)?item.durationMs:undefined,command
    });
  }
  function claude(message, nested = false) {
    if (!['assistant', 'user'].includes(message.type) || !Array.isArray(message.message?.content)) return;
    for (const block of message.message.content) {
      if(message.type==='assistant'&&block?.type==='tool_use'){
        const toolName=knownTools.has(block.name)?block.name:typeof block.name==='string'&&block.name.startsWith('mcp__')?safeActivityToolName(block.name):undefined;
        const paths=['Read','Glob','Grep','Edit','Write','MultiEdit','NotebookEdit'].includes(block.name)?[block.input?.file_path,block.input?.path,block.input?.notebook_path]:[];
        const skillName=block.name==='Skill'?safeActivitySkillName(block.input?.skill):block.name==='Read'?paths.map(activitySkillFromPath).find(Boolean):undefined;
        const ruleName=block.name==='Read'?paths.map(activityRuleFromPath).find(Boolean):undefined;
        publish(block.id,toolKind(block.name),'started',{tool:knownTools.has(block.name)?block.name:undefined,toolName,skillName,skillEvidence:skillName?(block.name==='Skill'?'invoked':'read'):undefined,ruleName,ruleEvidence:ruleName?'read':undefined,command:block.name==='Bash'?block.input?.command:undefined,paths});
      }
      if (message.type === 'user' && block?.type === 'tool_result') publish(block.tool_use_id, null, block.is_error ? 'failed' : 'completed');
    }
    if (!nested && message.type === 'assistant' && message.message.content.some(block => block?.type === 'text')) {
      publish('claude-message', 'processing', 'started');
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
    if(status){
      const paths=Array.isArray(update.locations)?update.locations.slice(0,20).map(location=>location?.path):[];
      const previous=entries.get(update.toolCallId);
      const read=update.kind==='read'||!update.kind&&previous?.kind==='read';
      publish(update.toolCallId,update.sessionUpdate==='tool_call'||update.kind?acpKind(update.kind):null,status,{
        toolName:acpTools.has(update.kind)?update.kind:undefined,
        skillName:read?paths.map(activitySkillFromPath).find(Boolean):undefined,skillEvidence:read?'read':undefined,
        ruleName:read?paths.map(activityRuleFromPath).find(Boolean):undefined,ruleEvidence:read?'read':undefined,
        command:(update.kind==='execute'||!update.kind&&previous?.kind==='command')?update.rawInput?.command??update.rawInput?.cmd:undefined,paths
      });
    }
  }
  function api(key, name, status, args) { publish(key, toolKind(name), status, {tool:knownTools.has(name) ? name : undefined, toolName:knownTools.has(name)?name:undefined,skillName:name==='read_file'?activitySkillFromPath(args?.path):undefined,skillEvidence:name==='read_file'?'read':undefined,ruleName:name==='read_file'?activityRuleFromPath(args?.path):undefined,ruleEvidence:name==='read_file'?'read':undefined,paths: ['read_file','list_directory','write_file'].includes(name) ? [args?.path] : []}); }
  return {
    codex, claude, acp, api,
    finish(success) {
      for (const [key, event] of entries) if (event.status === 'started' && (!success || event.kind === 'processing')) publish(key, null, success ? 'completed' : 'failed');
      closed = true; entries.clear();
    },
  };
}
