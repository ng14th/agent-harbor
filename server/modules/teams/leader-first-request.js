import { join } from 'node:path';
import vi from '../../../conversation-team/leader-first-request.json' with { type: 'json' };
import en from '../../../conversation-team/leader-first-request.en.json' with { type: 'json' };
import schema from '../../../conversation-team/leader-response.schema.json' with { type: 'json' };
import { subagentSettings } from '../../../shared/leader-subagent-settings.js';

export function leaderMembers(job) {
  return job.members.filter(member => member.id !== job.leaderId).map(member => ({
    id: member.id, name: member.name || member.id, agent_path: member.path ? join(member.path, 'agent.md') : null,
  }));
}

export function leaderFirstRequest(job, member, coordination, checkpoint, harness, shared, attachments) {
  const payload = structuredClone(job.promptLanguage === 'en' ? en : vi);
  payload.rules.content = coordination;
  payload.team.leader = { currentAgentId: member.id, leaderID: job.leaderId };
  payload.team.member = leaderMembers(job);
  payload.userTask.content = job.prompt;
  payload.currentTurn.checkpoint = { instruction: payload.currentTurn.checkpoint.instruction, ...checkpoint };
  Object.assign(payload.subagents, subagentSettings(job.leaderSubagentSettings), { enabled: job.leaderSubagentsEnabled === true });
  payload.response.schema = structuredClone(schema);
  if (job.fullServerAccess) payload.currentTurn.privileges.wrapper = job.sudoEnvironment?.HARBOR_SUDO_WRAPPER;
  else delete payload.currentTurn.privileges;
  for (const [key, items] of [['failures', harness.recoveryEvidence?.() || []], ['permissionDenials', harness.denialEvidence?.() || []]]) {
    if (items.length) payload.currentTurn[key].items = items;
    else delete payload.currentTurn[key];
  }
  if (shared?.path) payload.sharedConversation = { instruction: payload.references.conversation.instruction, ...shared };
  if (attachments.length) payload.sharedAttachments = { sources: attachments };
  return JSON.stringify(payload);
}
