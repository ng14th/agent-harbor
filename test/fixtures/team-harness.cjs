// Upgrade legacy fixture decisions when the real runner requests the harness protocol.
module.exports = function harnessDecision(decision, prompt) {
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
  return {
    action: decision.action, result: decision.result,
    assignments: decision.action === 'delegate' ? (decision.assignments || [decision]).map(item => ({
      taskId: 'task-' + item.memberId, memberId: item.memberId, task: item.task, acceptance: 'Return the expected fixture report.',
    })) : [],
    reviews: tasks.filter(task => task.status === 'reported').map(task => ({ taskId: task.id, passed: true, evidence: 'Fixture report contains its expected result.' })),
  };
};
