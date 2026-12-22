import { join } from 'node:path';
import messageVi from '../../../conversation-team/agent-to-agent.json' with { type: 'json' };
import messageEn from '../../../conversation-team/agent-to-agent.en.json' with { type: 'json' };
import workerVi from '../../../conversation-team/worker.json' with { type: 'json' };
import workerEn from '../../../conversation-team/worker.en.json' with { type: 'json' };
import harborVi from '../../../conversation-team/harbor.json' with { type: 'json' };
import harborEn from '../../../conversation-team/harbor.en.json' with { type: 'json' };
import workerSchema from '../../../conversation-team/worker-response.schema.json' with { type: 'json' };
import { leaderFirstRequest } from './leader-first-request.js';

const localized = (job, vi, en) => structuredClone(job.promptLanguage === 'en' ? en : vi);

export function agentMessage(job, from, to, type, taskId, payload, references = []) {
  return Object.assign(localized(job, messageVi, messageEn), {
    sessionId: job.id, requestId: job.requestId || job.id, taskId: taskId || null,
    from: { agentId: from }, to: { agentId: to }, type, payload, references,
  });
}

export function harborEvent(job, agentId, type, payload = {}, schema) {
  const template = localized(job, harborVi, harborEn);
  const instruction = template.instructions[type];
  delete template.instructions;
  template.event = { ...template.event, sessionId: job.id, requestId: job.requestId || job.id, type, agentId, taskId: payload.taskId || null };
  template.payload = { instruction, ...payload };
  if (schema) template.response = { instruction: job.promptLanguage === 'en' ? 'Return exactly one JSON object matching this schema.' : 'Trả đúng một đối tượng JSON theo cấu trúc này.', schema };
  return template;
}

export function teamJsonPrompt(job, member, coordination, checkpoint, harness, shared, attachments, assignment, previous, promptState, delta, cursor) {
  const leader = member.id === job.leaderId;
  const bootstrap = previous.context !== promptState.context;
  const leaderPayload = JSON.parse(leaderFirstRequest(job, member, coordination, checkpoint, harness, shared, attachments));
  const payload = leader ? leaderPayload : localized(job, workerVi, workerEn);
  if (!leader) {
    payload.agent = { ...payload.agent, id: member.id, name: member.name || member.id, agent_path: member.path ? join(member.path, 'agent.md') : null, leaderID: job.leaderId };
    payload.rules.content = coordination;
    payload.userTask.content = job.prompt;
    payload.references = leaderPayload.references;
    payload.response.schema = structuredClone(workerSchema);
    const task = typeof assignment === 'string' ? { task: assignment } : assignment;
    const currentTask = harness.request.tasks.find(row => row.id === task.taskId);
    const denied = currentTask?.denials;
    const type = currentTask?.attempts?.at(-2)?.status === 'blocked' ? 'guidance' : 'assignment';
    payload.assignment = agentMessage(job, job.leaderId, member.id, type, task.taskId, {
      task: task.task, acceptance: task.acceptance || '', scope: task.scope || [], dependencies: task.dependencies || [],
      ...(denied?.length ? { permissionDenials: denied } : {}),
    });
    payload.currentTurn.accessMode = member.accessMode || 'default';
    payload.currentTurn.checkpoint = leaderPayload.currentTurn.checkpoint;
    if (shared?.path) payload.sharedConversation = { instruction: payload.references.conversation.instruction, ...shared };
    if (attachments.length) payload.sharedAttachments = { sources: attachments };
  }
  if (!bootstrap) {
    for (const key of ['rules', 'team', 'agent', 'taskRules', 'references', 'execution', 'response']) delete payload[key];
    if (previous.task === promptState.task) delete payload.userTask;
    if (leader && previous.policy === promptState.policy) {
      delete payload.subagents;
      delete payload.currentTurn.privileges;
    }
    if (leader) delete payload.currentTurn.directResult;
  }
  // The shared file owns the original text. Envelopes only route references to it.
  const types = { assignment: 'assignment', reply: 'report', consultation_request: 'consultation', privileged_request: 'privileged_request' };
  const messages = delta.flatMap((message, offset) => types[message.kind] ? [agentMessage(job, message.agentId, message.target || job.leaderId, types[message.kind], message.taskId, { text: { sharedMessageIndex: cursor + offset } })] : []);
  if (messages.length) payload.messages = messages;
  const control = leader && typeof assignment === 'object' ? assignment : {};
  const eventType = control.validationError ? 'correction' : control.delegationLimitReached ? 'limit' : 'coordinate';
  payload.currentTurn.harbor = harborEvent(job, member.id, eventType, {
    ...control, ...(!leader && typeof assignment === 'object' ? { taskId: assignment.taskId } : {}),
    events: delta.flatMap((message, offset) => message.agentId === 'system' ? [{ type: message.kind, evidenceSource: 'runtime', text: { sharedMessageIndex: cursor + offset } }] : []),
  });
  return JSON.stringify(payload);
}
