import { join } from 'node:path';
import messageVi from '../../../conversation-team/agent-to-agent.json' with { type: 'json' };
import messageEn from '../../../conversation-team/agent-to-agent.en.json' with { type: 'json' };
import workerVi from '../../../conversation-team/worker.json' with { type: 'json' };
import workerEn from '../../../conversation-team/worker.en.json' with { type: 'json' };
import harborVi from '../../../conversation-team/harbor.json' with { type: 'json' };
import harborEn from '../../../conversation-team/harbor.en.json' with { type: 'json' };
import { workerResponseBlock } from './worker-response.js';
import { renderJsonTemplate } from './json-template.js';
import { harnessDenialRecoveryLimit } from './team-harness.js';
import { leaderFirstRequest } from './leader-first-request.js';

const localized = (job, vi, en) => structuredClone(job.promptLanguage === 'en' ? en : vi);

export function agentMessage(job, from, to, type, taskId, payload, references = []) {
  return renderJsonTemplate(localized(job,messageVi,messageEn),{
    sessionId:job.id,requestId:job.requestId||job.id,taskId:taskId||null,
    fromAgentId:from,toAgentId:to,type,payload,references,
  });
}

export function harborEvent(job, agentId, type, payload = {}, schema) {
  const template = localized(job, harborVi, harborEn);
  const instruction = template.instructions[type];
  if(typeof instruction!=='string')throw new Error('Unknown Harbor event type: '+type);
  delete template.instructions;
  if(!schema)delete template.response;
  const event = renderJsonTemplate(template,{
    sessionId:job.id,requestId:job.requestId||job.id,type,agentId,taskId:payload.taskId||null,
    payload:{instruction,...payload},
    response:schema?{instruction:job.promptLanguage==='en'?'Return exactly one JSON object matching this schema.':'Trả đúng một đối tượng JSON theo cấu trúc này.',schema}:undefined,
  });
  return event;
}

// The Worker receives one authoritative assignment, not the Leader ledger.
// Preserve current and prior attempt facts relevant to this task; point to
// exact conversation evidence when recorded instead of repeating the text.
function workerTaskPayload(job, member, task, current, reference) {
  if(current?.memberId&&current.memberId!==member.id)throw new Error('Worker assignment does not match task member.');
  if(current?.acceptance!==undefined&&task.acceptance!==undefined&&current.acceptance!==task.acceptance)
    throw new Error('Worker assignment acceptance does not match checkpoint.');
  const result={
    task:task.task,acceptance:current?.acceptance??task.acceptance??'',scope:task.scope||[],dependencies:task.dependencies||[],
  };
  if(!current)return result;
  const attempts=current.attempts||[],denied=current.denials;
  const sameTask=message=>message.taskId===undefined||message.taskId===task.taskId;
  const evidenceRef=(value,attemptMember,kinds)=>reference(value,message=>sameTask(message)&&message.agentId===attemptMember&&kinds.includes(message.kind));
  const projectAttempt=(attempt,latest)=>{
    if(!attempt)return undefined;
    const fields={};
    for(const key of ['memberId','status','startedAt','finishedAt']){
      if(attempt[key]===undefined||attempt[key]===null)continue;
      if(latest&&(key==='memberId'&&attempt[key]===member.id||key==='status'&&attempt[key]===current.status))continue;
      fields[key]=attempt[key];
    }
    if(attempt.task!==undefined&&attempt.task!==current.task)fields.task=reference(attempt.task,message=>sameTask(message)&&message.agentId===job.leaderId&&message.target===(attempt.memberId||member.id)&&message.kind==='assignment');
    if(attempt.report!==undefined&&attempt.report!==null)fields.report=evidenceRef(attempt.report,attempt.memberId||member.id,['reply','privileged_request','consultation_request']);
    if(attempt.error!==undefined&&attempt.error!==null)fields.error=evidenceRef(attempt.error,attempt.memberId||member.id,['error','reply']);
    if(attempt.review&&JSON.stringify(attempt.review)!==JSON.stringify(current.review))fields.review=attempt.review;
    return Object.keys(fields).length?fields:undefined;
  };
  const latest=projectAttempt(attempts.at(-1),true),previousAttempt=projectAttempt(attempts.at(-2),false);
  Object.assign(result,{
    status:current.status,attempts:attempts.length,
    ...(latest?{latest}:{}),...(previousAttempt?{previousAttempt}:{}),...(current.review?{review:current.review}:{}),
    ...(denied?.length?{permissionDenials:denied,denialRecoveryRounds:current.denialRecoveryRounds||0,denialRecoveryLimit:harnessDenialRecoveryLimit}:{}),
  });
  return result;
}

export function teamJsonPrompt(job, member, coordination, checkpoint, harness, shared, attachments, assignment, previous, promptState, delta, cursor, reference=(value)=>value) {
  const leader = member.id === job.leaderId;
  const bootstrap = previous.context !== promptState.context;
  // A single bootstrap routing rule covers the entire data-only list.
  const types = { assignment: 'assignment', reply: 'report', consultation_request: 'consultation', privileged_request: 'privileged_request' };
  const messages = delta.flatMap((message, offset) => types[message.kind] ? [agentMessage(job, message.agentId, message.target || job.leaderId, types[message.kind], message.taskId, { text: { sharedMessageIndex: cursor + offset } })] : []);
  const leaderPayload = JSON.parse(leaderFirstRequest(job, member, coordination, checkpoint, harness, shared, attachments,messages));
  let payload = leaderPayload;
  if (!leader) {
    const task = typeof assignment === 'string' ? { task: assignment } : assignment;
    const currentTask = harness.request.tasks.find(row => row.id === task.taskId);
    const type = currentTask?.attempts?.at(-2)?.status === 'blocked' ? 'guidance' : 'assignment';
    const routed = agentMessage(job,job.leaderId,member.id,type,task.taskId,workerTaskPayload(job,member,task,currentTask,reference));
    const workerCheckpoint={requestId:checkpoint.requestId,rounds:checkpoint.rounds,limit:checkpoint.limit,requiresWorkerAcceptance:checkpoint.requiresWorkerAcceptance};
    const workerReferences=structuredClone(leaderPayload.references);
    delete workerReferences.aliases['latest.task.taskId'];
    delete workerReferences.checkpointModes;
    const template=localized(job,workerVi,workerEn);
    if(!messages.length)delete template.messages;
    if(!shared?.path)delete template.sharedConversation;
    if(!attachments.length)delete template.sharedAttachments;
    payload=renderJsonTemplate(template,{
      id:member.id,name:member.name||member.id,agent_path:member.path?join(member.path,'agent.md'):null,
      leaderID:job.leaderId,userTask:job.prompt,references:workerReferences,
      response:workerResponseBlock(job,member),messages,assignment:routed,accessMode:member.accessMode||'default',checkpoint:workerCheckpoint,
      sharedConversation:shared,sharedAttachments:{sources:attachments},
    });
  }
  if (!bootstrap) {
    for (const key of ['rules', 'team', 'agent', 'taskRules', 'references', 'execution', 'response','messageRouting']) delete payload[key];
    if (previous.task === promptState.task) delete payload.userTask;
    if (leader && previous.policy === promptState.policy) {
      delete payload.subagents;
      delete payload.currentTurn.privileges;
    } else if (leader && !payload.currentTurn.privileges) {
      // A changed acknowledged policy must not leave an obsolete sudo grant
      // in model context. Runtime permission checks remain authoritative.
      payload.currentTurn.privileges = { enabled:false, instruction:job.promptLanguage==='en'
        ? 'No authenticated session sudo. Do not use an earlier grant.'
        : 'Không có sudo phiên đã xác thực. Không dùng quyền cấp trước đó.' };
    }
    delete payload.instruction;
    delete payload.currentTurn.instruction;
    delete payload.currentTurn.checkpoint.instruction;
    if(leader){delete payload.currentTurn.directResult;delete payload.currentTurn.timing.instruction;}
    if(payload.userTask)delete payload.userTask.instruction;
  }
  if (!leader) {
    payload.currentTurn.expectedTaskId = assignment.taskId;
    // A short contract on every update prevents a persistent thread from
    // returning the example container or a task ID from a previous assignment.
    if (!bootstrap) payload.currentTurn.response = job.promptLanguage === 'en'
      ? 'One flat JSON object, one action; taskId = expectedTaskId. No wrapper or extra fields/text.'
      : 'Một đối tượng JSON phẳng, một action; taskId = expectedTaskId. Không bọc hoặc thêm trường/văn bản.';
  }
  const control = leader && typeof assignment === 'object' ? assignment : {};
  const eventType = control.validationError ? 'correction' : control.delegationLimitReached ? 'limit' : 'coordinate';
  payload.currentTurn.harbor = harborEvent(job, member.id, eventType, {
    ...control, ...(!leader && typeof assignment === 'object' ? { taskId: assignment.taskId } : {}),
    events: delta.flatMap((message, offset) => message.agentId === 'system' ? [{ type: message.kind, evidenceSource: 'runtime', text: { sharedMessageIndex: cursor + offset } }] : []),
  });
  // Both contracts state routing/trust/reference rules once at bootstrap.
  // Keep actual event routing, correction/limit instructions and evidence.
  delete payload.currentTurn.harbor.instruction;
  delete payload.currentTurn.harbor.references;
  if(eventType==='coordinate')delete payload.currentTurn.harbor.payload.instruction;
  return JSON.stringify(payload);
}
