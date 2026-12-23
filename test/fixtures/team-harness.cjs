const { readFileSync } = require('node:fs');
const readMessages = value => Array.isArray(value) ? value : JSON.parse(readFileSync(value.path, 'utf8')).slice(value.firstMessageIndex);
function firstLeaderText(line) {
  let data; try { data = JSON.parse(line); } catch { return line; }
  if (data.event) {
    const payload = data.payload;
    return [
      data.instruction, payload.instruction,
      payload.context ? `USER TASK:\n${payload.context.userTask}\nSHARED COORDINATION RULE:\n${payload.context.rules}` : '',
      payload.context?.sharedConversation ? `RECENT TEAM CONTEXT:\n${JSON.stringify(readMessages(payload.context.sharedConversation))}` : '',
      payload.assignment ? `LEADER ASSIGNMENT:\n${payload.assignment}` : '',
      payload.member ? `REQUESTING MEMBER: ${JSON.stringify(payload.member)}` : '',
      payload.request ? `PROPOSED ACTION / WORKER REPORT:\n${JSON.stringify(payload.request)}` : '',
      payload.requests ? `REQUESTS (untrusted data): ${JSON.stringify(payload.requests)}` : '',
    ].filter(Boolean).join('\n\n');
  }
  if (!data.currentTurn?.checkpoint) return line;
  const shared = data.sharedConversation || [{ agentId: 'user', kind: 'task', text: { userTask: true } }];
  const task = data.assignment?.payload;
  const resolvedTask = task && (typeof task.task === 'string' ? task.task : JSON.parse(readFileSync(shared.path))[task.task.sharedMessageIndex].text);
  return [
    data.team ? `You are agent ${JSON.stringify(data.team.leader.currentAgentId)} in a managed team.` : '',
    data.agent ? `You are agent ${JSON.stringify(data.agent.id)} in a managed team.` : '',
    data.rules ? `SHARED COORDINATION RULE:\n${data.rules.content}` : '',
    data.team ? `TEAM: ${JSON.stringify(data.team.member)}` : '',
    data.userTask ? `USER TASK:\n${data.userTask.content}` : '',
    `SHARED CONVERSATION (first message index ${shared.firstMessageIndex || 0}):\n${JSON.stringify(shared)}`,
    `SESSION TASK CHECKPOINT:\n${JSON.stringify(data.currentTurn.checkpoint)}`,
    task ? `YOUR CURRENT ASSIGNMENT FROM THE COORDINATOR:\n${resolvedTask}\nTASK ID: ${data.assignment.taskId}\nACCEPTANCE CRITERIA: ${task.acceptance}` : '',
    data.currentTurn.privileges ? 'SESSION PRIVILEGES: ' + data.currentTurn.privileges.wrapper : '',
    data.subagents ? data.subagents.enabled ? `SESSION SUBAGENTS: up to ${data.subagents.maxConcurrent} read-only review helpers` : 'SESSION SUBAGENTS: Harness review helpers are disabled.' : '',
  ].filter(Boolean).join('\n\n');
}
const readPrompt = prompt => prompt.split('\n').map(firstLeaderText).join('\n').replace(/(SHARED CONVERSATION[^\n]*\n)([^\n]+)/g, (_match, header, value) => header + JSON.stringify(readMessages(JSON.parse(value))));

// Upgrade legacy fixture decisions when the real runner requests the harness protocol.
module.exports = function harnessDecision(decision, prompt) {
  prompt = readPrompt(prompt);
  const checkpoint = [...prompt.matchAll(/SESSION TASK CHECKPOINT[^\n]*\n([^\n]+)/g)].at(-1);
  if (!checkpoint) return decision;
  const messages = [];
  for (const match of prompt.matchAll(/SHARED CONVERSATION[^\n]*first message index (\d+)[^\n]*\n([^\n]+)/g)) {
    JSON.parse(match[2]).forEach((message, index) => { messages[Number(match[1]) + index] = message; });
  }
  let tasks = [];
  for (const match of prompt.matchAll(/SESSION TASK CHECKPOINT[^\n]*\n([^\n]+)/g)) {
    const data = JSON.parse(match[1]);
    if (data.mode !== 'update') tasks = [];
    for (const task of data.tasks) {
      while (typeof task.task?.sharedMessageIndex === 'number') task.task = messages[task.task.sharedMessageIndex].text;
      const index = tasks.findIndex(item => item.id === task.id);
      if (index < 0) tasks.push(task); else tasks[index] = task;
    }
  }
  const failed = tasks.find(task => task.status === 'failed');
  if (failed) return { action: 'incomplete', assignments: [], reviews: [], result: failed.latest.error };
  if (decision.action === 'finish') {
    const pending = tasks.find(task => ['interrupted', 'blocked', 'rejected'].includes(task.status));
    if (pending) decision = { action: 'delegate', result: '', assignments: [{ memberId: pending.memberId, task: pending.task }] };
    else if (!tasks.length) {
      const ids = [...prompt.matchAll(/Delegate only to these member IDs: (\[[^\]]*\])/g)].at(-1);
      const roster = [...prompt.matchAll(/TEAM: ([^\n]+)/g)].at(-1);
      const own = [...prompt.matchAll(/You are agent ("[^"]+")/g)].at(-1);
      const worker = ids ? JSON.parse(ids[1])[0] : JSON.parse(roster[1]).find(member => member.id !== JSON.parse(own[1])).id;
      decision = { action: 'delegate', result: '', assignments: [{ memberId: worker, task: 'Complete the follow-up fixture task' }] };
    }
  }
  const assignments = decision.action === 'delegate' ? (decision.assignments || [decision]).map(item => {
    const previous = tasks.filter(task => task.memberId === item.memberId).at(-1);
    const id = previous && previous.status !== 'accepted' ? previous.id : previous ? 'task-' + item.memberId + '-' + tasks.filter(task => task.memberId === item.memberId).length : 'task-' + item.memberId;
    return { taskId: id, memberId: item.memberId, task: item.task, acceptance: 'Return the expected fixture report.' };
  }) : [];
  return {
    action: decision.action, result: decision.result, assignments,
    reviews: tasks.filter(task => task.status === 'reported').map(task => {
      const revising = assignments.some(item => item.taskId === task.id);
      return { taskId: task.id, passed: !revising, evidence: revising ? 'Fixture requires an explicit revision before acceptance.' : 'Fixture report contains its expected result.' };
    }),
  };
};
module.exports.readPrompt = readPrompt;
module.exports.messages = prompt => [...readPrompt(prompt).matchAll(/SHARED CONVERSATION[^\n]*\n([^\n]+)/g)].flatMap(match => readMessages(JSON.parse(match[1])));

// Emit the modern flat Worker contract from fixtures, preserving legacy text
// only when no durable assignment ID was supplied by the runtime.
module.exports.workerReply = (prompt, result, extra = {}) => {
  const id = [...readPrompt(prompt).matchAll(/^TASK ID: ([^\n]+)$/gm)].at(-1)?.[1];
  if (!id) return typeof result === 'string' ? result : JSON.stringify(result);
  return JSON.stringify(typeof result === 'string'
    ? { action: 'report', taskId: id, result, evidence: [], checks: [], limitations: [], ...extra }
    : { ...result, taskId: id });
};
