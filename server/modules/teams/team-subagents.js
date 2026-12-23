import { effectiveCoordinationRule, coordinationRules } from './team-prompts.js';
import { mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { randomUUID } from 'node:crypto';
import { createAgentSessions } from '../agents/agent-sessions.js';
import { subagentSettings, subagentChoices } from '../../../shared/leader-subagent-settings.js';
import { harborEvent } from './team-json.js';
import { sharedConversationReference } from './team-conversation.js';

const schema = { type: 'object', additionalProperties: false, properties: { approved: { type: 'boolean' }, reason: { type: 'string' } }, required: ['approved', 'reason'] };
const batchSchema = { type: 'object', additionalProperties: false, properties: { decisions: { type: 'array', items: {
  type: 'object', additionalProperties: false, properties: { requestId: { type: 'string' }, approved: { type: 'boolean' }, reason: { type: 'string' } }, required: ['requestId','approved','reason'],
} } }, required: ['decisions'] };
const approvalKind = kind => kind === 'approval' || kind === 'approval-batch';
const maxApprovalBatch = 16;
const maxApprovalBytes = 96 * 1024;
const reportSchema = { type: 'object', additionalProperties: false, properties: { passed: { type: 'boolean' }, evidence: { type: 'string' } }, required: ['passed', 'evidence'] };
const planSchema = { type: 'object', additionalProperties: false, properties: { assignments: { type: 'array', items: {
  type: 'object', additionalProperties: false, properties: { requestId: { type: 'string' }, model: { type: 'string' }, effort: { type: ['string', 'null'] }, task: { type: 'string' } }, required: ['requestId', 'model', 'effort', 'task'],
} } }, required: ['assignments'] };
const parse = answer => JSON.parse(answer.trim().replace(/^```(?:json)?\s*([\s\S]*?)\s*```$/, '$1'));
export function approvalDecision(answer) {
  const value = JSON.parse(answer.trim().replace(/^```(?:json)?\s*([\s\S]*?)\s*```$/, '$1'));
  if (!value || typeof value.approved !== 'boolean' || typeof value.reason !== 'string' || !value.reason.trim() || value.reason.length > 2000) throw new Error('Trưởng nhóm chưa trả quyết định phê duyệt hợp lệ.');
  return value;
}
export function approvalBatchDecision(answer, requests) {
  const value = parse(answer);
  const ids = requests.map(item => item.requestId);
  if(!value || Object.keys(value).length !== 1 || !Array.isArray(value.decisions) || value.decisions.length !== ids.length) throw new Error('Trưởng nhóm chưa trả đủ quyết định cho từng thao tác.');
  const seen = new Set();
  for(const item of value.decisions){
    if(!item || Object.keys(item).length !== 3 || !ids.includes(item.requestId) || seen.has(item.requestId) || typeof item.approved !== 'boolean' || typeof item.reason !== 'string' || !item.reason.trim() || item.reason.length > 2000) throw new Error('Quyết định phê duyệt nhóm không hợp lệ.');
    seen.add(item.requestId);
  }
  return value.decisions;
}
export function approvalSummary(request) {
  return String(request.command || request.tool_name || request.toolCall?.title || (request.changes?.length ? request.changes.map(change => change.path).join(', ') : '') || request.path || request.reason || request.method).slice(0, 1000);
}

export function subagentModelChoices(leader, catalog = []) {
  const matched = catalog.find(model => model.resolvedModel === leader.model);
  const fallback = { id: leader.model || 'default', name: leader.model || 'default', efforts: leader.connectionMode === 'api' ? [] : matched?.efforts || (leader.effort ? [leader.effort] : []) };
  const choices = catalog.filter(model => typeof model.id === 'string' && Array.isArray(model.efforts)).slice(0, 100).map(model => ({ ...model }));
  if (!choices.some(model => model.id === fallback.id)) choices.push(fallback);
  return choices;
}

export function createLeaderReviewPool(job, { context, event, onChange, runtimeFactory = createAgentSessions, timeoutMs = 120_000, approvalBatchMs = 40 } = {}) {
  const leader = { ...job.members.find(member => member.id === job.leaderId), accessMode: 'default' };
  const pending = [], active = new Map(), calls = new Set(), history = [], collecting = new Map();
  let closed = false, scheduled = false, enabled = job.leaderSubagentsEnabled === true;
  let models = subagentModelChoices(leader, job.leaderSubagentModels);
  let settings = subagentSettings(job.leaderSubagentSettings);
  if (enabled) subagentChoices(models, settings);
  const snapshot = () => ({ enabled, limit: settings.maxConcurrent, running: [...active.values()].filter(item => item.row.delegated && ['planning', 'running'].includes(item.row.status)).length, queued: pending.length, agents: history.map(item => ({ ...item.row })) });
  const changed = () => onChange?.(snapshot());
  async function call(member, prompt, outputSchema, purpose) {
    if (closed) throw new Error('Phiên đã dừng.');
    const path = join(job.path, 'leader-subagents', randomUUID()); mkdirSync(path, { recursive: true, mode: 0o700 });
    // Planners and helpers never inherit the main leader's session sudo.
    const runtime = runtimeFactory({ ...job, path, promptLogPath: job.promptLogPath || job.path, promptLogOwner: job.leaderId, promptLogPurpose: purpose, dataDir: job.dataDir || dirname(dirname(job.path)), fullServerAccess: false, sudoEnvironment: undefined, members: [member] });
    let timer, cancel;
    const stopped = new Promise((_, reject) => { cancel = () => reject(new Error('Phiên đã dừng.')); });
    const handle = { runtime, cancel }; calls.add(handle);
    try {
      const payload = structuredClone(prompt);
      const messages = payload.payload.context.conversation;
      delete payload.payload.context.conversation;
      if (messages.length) payload.payload.context.sharedConversation = sharedConversationReference({ ...job, path }, messages, 0);
      return await Promise.race([runtime.request(member, () => JSON.stringify(payload), 0, true, outputSchema), stopped,
        new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('Review timeout')), timeoutMs); })]);
    } finally { clearTimeout(timer); calls.delete(handle); runtime.close(); }
  }
  function reviewContext(items) {
    const messages = (context?.() || []).map(message => {
      if (typeof message.text !== 'string' || message.text.includes('harbor-image:')) return message;
      if (message.agentId === 'user' && message.kind === 'task' && message.text === job.prompt && message.text.length > 128) return { ...message, text: { userTask: true } };
      const task = message.kind === 'assignment' && message.agentId === job.leaderId && message.text.length > 128;
      const item = task ? items.find(item => message.target === item.member.id && message.text === item.request.task) : items.find(item => message.kind === 'reply' && message.agentId === item.member.id && message.text === item.request.report);
      return item ? { ...message, text: { reviewRequest: item.row.id, field: task ? 'task' : 'report' } } : message;
    });
    return { userTask: job.prompt, rules: effectiveCoordinationRule(job.coordinationPrompt ?? coordinationRules[job.promptLanguage === 'en' ? 'en' : 'vi']), conversation: messages };
  }
  async function plan(batch, available, policy) {
    const seen = { task: new Map(), report: new Map() };
    const requests = batch.map(({ row, kind, member, request }) => {
      const input = { ...request };
      for (const field of ['task', 'report']) {
        const value = request[field];
        if (typeof value !== 'string' || value.length <= 128 || value.includes('harbor-image:')) continue;
        const first = seen[field].get(value);
        if (first) {
          input[field] = { sameAsRequestId: first };
        } else seen[field].set(value, row.id);
      }
      return { requestId: row.id, kind, worker: member.name || member.id, request: input };
    });
    const answer = parse(await call(leader, harborEvent(job, leader.id, 'review-plan', {
      context: reviewContext(batch), availableModels: available, settings: policy, requests,
    }, planSchema), planSchema, 'review-plan'));
    if (!Array.isArray(answer.assignments) || answer.assignments.length !== batch.length || new Set(answer.assignments.map(item => item.requestId)).size !== batch.length) throw new Error('Phân công subagents không hợp lệ.');
    for (const choice of answer.assignments) {
      const model = available.find(model => model.id === choice.model);
      if (!batch.some(item => item.row.id === choice.requestId) || !model || policy.effort && choice.effort !== policy.effort || choice.effort !== null && !model.efforts.includes(choice.effort) || typeof choice.task !== 'string' || !choice.task.trim() || choice.task.length > 4000) throw new Error('Model, effort hoặc nhiệm vụ subagent không hợp lệ.');
    }
    return answer.assignments;
  }
  async function review(item, choice) {
    const { member, request, row, kind } = item;
    if (closed) { active.delete(row.id); item.resolve(approvalKind(kind) ? false : null); return; }
    Object.assign(row, { status: 'running', model: choice.model, effort: choice.effort, task: choice.task }); changed();
    let result = null;
    try {
      if (kind === 'approval' && !closed) event?.('request', member, approvalSummary(request));
      if(kind === 'approval-batch' && !closed) for(const action of request.requests)event?.('request',member,approvalSummary(action.request));
      const serialized = JSON.stringify(request);
      if (Buffer.byteLength(serialized) > maxApprovalBytes) throw new Error('Yêu cầu đánh giá vượt 96 KiB.');
      const reviewer = row.delegated ? { ...leader, id: row.id, name: 'Leader subagent', model: choice.model, effort: choice.effort, selectionOverride: true } : leader;
      const outputSchema = kind === 'approval-batch' ? batchSchema : kind === 'approval' ? schema : reportSchema;
      const eventType = approvalKind(kind) ? kind : 'review';
      const answer = await call(reviewer, harborEvent(job, reviewer.id, eventType, {
        context: reviewContext([item]), assignment: choice.task, member: { id: member.id, name: member.name },
        requestId: row.id, ...(item.scope ? { taskId:item.scope.taskId || null, task:item.scope.task, acceptance:item.scope.acceptance } : {}), request,
      }, outputSchema), outputSchema, approvalKind(kind) ? 'approval' : eventType);
      result = kind === 'approval-batch' ? approvalBatchDecision(answer,request.requests) : kind === 'approval' ? approvalDecision(answer) : parse(answer);
      if (kind === 'report' && (typeof result?.passed !== 'boolean' || typeof result.evidence !== 'string' || !result.evidence.trim() || result.evidence.length > 8000)) throw new Error('Phản hồi kiểm chứng không hợp lệ.');
      row.result = kind === 'approval-batch' ? result.map(item=>item.reason).join('\n') : kind === 'approval' ? result.reason : result.evidence;
      row.status = (kind === 'approval-batch' ? result.every(item=>item.approved) : kind === 'approval' ? result.approved : result.passed) ? 'completed' : 'rejected';
    } catch (error) { result = null; row.status = closed ? 'cancelled' : 'failed'; row.result = error.message; }
    finally {
      if (closed) { row.status = 'cancelled'; result = null; }
      try {
      if (kind === 'approval' && !closed) event?.('decision', member, approvalSummary(request), result || { approved: false, reason: row.result }, { actualDecision: Boolean(result), request, scope:item.scope, requestId:row.id });
      if(kind === 'approval-batch' && !closed) for(const action of request.requests){
        const decision=result?.find(item=>item.requestId===action.requestId);
        event?.('decision',member,approvalSummary(action.request),decision||{approved:false,reason:row.result},{actualDecision:Boolean(decision),request:action.request,scope:item.scope,requestId:action.requestId});
      }
      } catch (error) { result=null;row.status='failed';row.result=error.message; }
      active.delete(row.id); item.resolve(kind === 'approval' ? result?.approved === true : result); changed(); schedule();
    }
  }
  async function dispatch(batch, delegated) {
    const policy = { ...settings }, available = delegated ? subagentChoices(models, policy) : models;
    batch.forEach(item => { item.row.delegated = delegated; item.row.status = delegated ? 'planning' : 'running'; }); changed();
    let choices;
    if (delegated) {
      try { choices = await plan(batch, available, policy); }
      catch (error) { batch.forEach(item => { item.row.note = error.message + ' Dùng cấu hình subagents đã chọn hoặc mặc định của leader.'; }); }
    }
    const fallback = available.find(model => model.id === leader.model) || available[0];
    await Promise.all(batch.map(item => {
      const choice = choices?.find(choice => choice.requestId === item.row.id) || { model: fallback.id, effort: policy.effort || (fallback.id === leader.model && fallback.efforts.includes(leader.effort) ? leader.effort : null), task: item.row.task };
      const model = available.find(model => model.id === choice.model);
      // A different model should use its advertised default, rather than an incompatible profile effort.
      if (choice.effort === null && choice.model !== leader.model && model.efforts.includes(model.defaultEffort)) choice.effort = model.defaultEffort;
      return review(item, choice);
    }));
  }
  function schedule() {
    if (closed || scheduled) return;
    scheduled = true;
    queueMicrotask(() => {
      scheduled = false;
      if (closed) return;
      if (!enabled) for (let i = pending.length - 1; i >= 0; i--) if (pending[i].kind === 'report') {
        const [item] = pending.splice(i, 1); item.row.status = 'cancelled'; item.resolve(null);
      }
      const capacity = (enabled ? settings.maxConcurrent : 1) - active.size;
      if (capacity <= 0 || !pending.length) { changed(); return; }
      const leaderApproval = job.fullServerAccess ? pending.findIndex(item => approvalKind(item.kind)) : -1;
      const batch = pending.splice(0, leaderApproval === 0 ? 1 : leaderApproval > 0 ? Math.min(capacity, leaderApproval) : capacity);
      const delegated = leaderApproval !== 0 && enabled && (batch.length + pending.length > 1 || active.size > 0 || batch[0].kind === 'report' || Boolean(settings.model || settings.effort));
      batch.forEach(item => active.set(item.row.id, item));
      void dispatch(batch, delegated);
    });
  }
  function enqueue(kind, member, request, scope) {
    if (closed) return Promise.resolve(approvalKind(kind) ? false : null);
    return new Promise(resolve => {
      const row = { id: randomUUID(), worker: member.name || member.id, kind: approvalKind(kind)?'approval':kind, task: kind === 'approval-batch' ? request.requests.map(action=>approvalSummary(action.request)).join(' · ').slice(0,1000) : kind === 'approval' ? approvalSummary(request) : request.task, status: 'queued', delegated: false, model: null, effort: null, result: null };
      const item = { kind, member, request, row, resolve, scope };
      history.push(item); pending.push(item);
      while (history.length > 30 && !['queued', 'planning', 'running'].includes(history[0].row.status)) history.shift();
      changed(); schedule();
    });
  }
  // Collect only requests already exposed by the provider, within this exact
  // assignment. A serial provider may request another action after its prior
  // response; the runner cannot safely invent that future request.
  function flush(group) {
    clearTimeout(group.timer); collecting.delete(group.scope);
    const actions = group.actions;
    if(closed){actions.forEach(item=>item.resolve(false));return;}
    if(actions.length===1){
      const item=actions[0];void enqueue('approval',group.member,item.request,group.scope).then(item.resolve,()=>item.resolve(false));
    }else{
      const requests=actions.map(({requestId,request})=>({requestId,request}));
      void enqueue('approval-batch',group.member,{requests},group.scope).then(decisions=>{
        for(const item of actions)item.resolve(Array.isArray(decisions)&&decisions.find(row=>row.requestId===item.requestId)?.approved===true);
      },()=>actions.forEach(item=>item.resolve(false)));
    }
  }
  function approve(member,request,scope){
    if(closed)return Promise.resolve(false);
    if(!scope||typeof scope!=='object')return enqueue('approval',member,request);
    let size;
    try{request=structuredClone(request);size=Buffer.byteLength(JSON.stringify(request));}catch{return Promise.resolve(false);}
    if(size>=maxApprovalBytes-1024)return enqueue('approval',member,request,scope);
    const existing=collecting.get(scope);
    // The identity object is assigned by Harbor, never by a tool/model.
    if(existing&&(existing.member.id!==member.id||existing.bytes+size+128>maxApprovalBytes-1024))flush(existing);
    return new Promise(resolve=>{
      let group=collecting.get(scope);
      if(!group){
        group={scope,member,actions:[],bytes:0};
        group.timer=setTimeout(()=>flush(group),approvalBatchMs);collecting.set(scope,group);
      }
      group.actions.push({requestId:randomUUID(),request,resolve});group.bytes+=size+128;
      if(group.actions.length>=maxApprovalBatch)flush(group);
    });
  }
  return {
    approve, snapshot,
    reviewReports(reports) { return enabled && reports.length > 1 ? Promise.all(reports.map(({ member, ...request }) => enqueue('report', member, request))) : Promise.resolve([]); },
    configure(value, catalog, nextSettings) {
      const choices = subagentModelChoices(leader, catalog), policy = subagentSettings(nextSettings, settings);
      if (value === true) subagentChoices(choices, policy);
      enabled = value === true; models = choices; settings = policy; changed(); schedule();
    },
    close() {
      closed = true;
      for(const group of [...collecting.values()])flush(group);
      for (const item of active.values()) item.row.status = 'cancelled';
      for (const item of pending.splice(0)) { item.row.status = 'cancelled'; item.resolve(approvalKind(item.kind) ? false : null); }
      for (const handle of calls) { handle.cancel(); handle.runtime.close(); }
      changed();
    },
  };
}
