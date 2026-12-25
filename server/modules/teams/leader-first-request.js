import { join } from 'node:path';
import vi from '../../../conversation-team/leader-first-request.json' with { type: 'json' };
import en from '../../../conversation-team/leader-first-request.en.json' with { type: 'json' };
import schema from '../../../conversation-team/leader-response.schema.json' with { type: 'json' };
import { subagentSettings } from '../../../common/leader-subagent-settings.js';
import { providerResponseRoute } from './provider-response.js';
import { renderJsonTemplate } from './json-template.js';

export function leaderMembers(job) {
  return job.members.filter(member => member.id !== job.leaderId).map(member => ({
    id: member.id, name: member.name || member.id, agent_path: member.path ? join(member.path, 'agent.md') : null,
  }));
}

// Codex turn/start and Claude --json-schema receive the authoritative schema
// independently on structured Leader turns. ACP and HTTPS do not; send a
// compact field/type shape generated from the same schema (server still
// validates the full schema and state transitions).
const compactShape = spec => spec.anyOf ? {anyOf:spec.anyOf.map(item=>item.type==='null'?null:compactShape(item))} : spec.enum ? { enum: spec.enum } : spec.type === 'object'
  ? Object.fromEntries(spec.required.map(key=>[key,compactShape(spec.properties[key])]))
  : spec.type==='array' ? [compactShape(spec.items)] : spec.type;
export function leaderFirstRequest(job, member, coordination, checkpoint, harness, shared, attachments, messages=[]) {
  const template = structuredClone(job.promptLanguage === 'en' ? en : vi);
  const failures = harness.recoveryEvidence?.() || [], denials = harness.denialEvidence?.() || [];
  const responseRoute = providerResponseRoute(member,true);
  if (!failures.length) delete template.currentTurn.failures;
  if (!denials.length) delete template.currentTurn.permissionDenials;
  if (!job.fullServerAccess || !job.sudoEnvironment?.HARBOR_SUDO_WRAPPER) delete template.currentTurn.privileges;
  if(responseRoute==='send')delete template.response;
  if(!messages.length)delete template.messages;
  if(!shared?.path)delete template.sharedConversation;
  if(!attachments.length)delete template.sharedAttachments;
  const response = responseRoute==='replace' ? {
    instruction:job.promptLanguage==='en'
      ? 'Return exactly one flat JSON object matching shape. action is one enum string, assignments/reviews are arrays (empty if none); all fields required. No wrapper, extra fields/text or copied input.'
      : 'Chỉ trả một đối tượng JSON phẳng theo shape. action là một chuỗi enum, assignments/reviews là mảng (rỗng nếu không có); bắt buộc tất cả trường. Không bọc, thêm trường/văn bản hoặc chép đầu vào.',
    shape:compactShape(schema),
  } : undefined;
  const startedAt=harness.request?.startedAt, started=Date.parse(startedAt);
  const timing={
    elapsedSeconds:Number.isFinite(started)?Math.max(0,Math.floor((Date.now()-started)/1000)):null,
    previousEstimate:harness.request?.estimate?{lowSeconds:harness.request.estimate.lowSeconds,highSeconds:harness.request.estimate.highSeconds}:null,
    instruction:job.promptLanguage==='en'
      ? 'When delegating, estimate total elapsed wall-clock seconds from request start through all assignments, review, revision and final result (include elapsedSeconds; not the remaining time or duration of a single step) as {lowSeconds,highSeconds}; null if unknown. Revise for new scope; final actions use null.'
      : 'Khi phân công, estimate là khoảng tổng số giây từ lúc bắt đầu yêu cầu tới khi phân công, thực hiện, nghiệm thu, sửa lại nếu cần và trả kết quả cuối cùng (gồm elapsedSeconds; không phải thời gian còn lại hay từng bước), {lowSeconds,highSeconds}; null nếu chưa biết. Ước tính lại khi đổi phạm vi; hành động kết thúc dùng null.',
  };
  const payload = renderJsonTemplate(template,{
    coordination, currentAgentId:member.id, leaderId:job.leaderId, members:leaderMembers(job), userTask:job.prompt,
    ...subagentSettings(job.leaderSubagentSettings), enabled:job.leaderSubagentsEnabled===true,
    requestId:checkpoint.requestId,requiresWorkerAcceptance:checkpoint.requiresWorkerAcceptance,rounds:checkpoint.rounds,
    limit:checkpoint.limit,tasks:checkpoint.tasks,mode:checkpoint.mode,
    sudoWrapper:job.sudoEnvironment?.HARBOR_SUDO_WRAPPER,failures,denials,
    timing,response,messages,sharedConversation:shared,sharedAttachments:{sources:attachments},
  });
  return JSON.stringify(payload);
}
