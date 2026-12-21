import { conversationTurns } from '../../components/chat-content.js';

// A status snapshot is anchored between observed server messages, never to the bottom of a turn.
export function teamConversationTimeline(run, progress = [], busy = false) {
  const turns = conversationTurns(run), count = run.messages?.length || 0, events = [];
  for (const turn of turns) {
    events.push({ position: turn.index * 2 + 1, kind: 'question', turn });
    for (const message of [...turn.exchanges, ...turn.answers]) events.push({
      position: Number.isInteger(message.index) ? message.index * 2 + 1 : count * 2 - 0.75,
      kind: ['result', 'error'].includes(message.kind) ? 'answer' : 'exchange', turn, message,
    });
  }
  if (busy && turns.length) events.push({ position: count * 2 - 0.5, kind: 'working', turn: turns.at(-1) });
  for (const item of progress) events.push({ position: item.after * 2, kind: 'progress', progress: item.progress });
  events.sort((a, b) => a.position - b.position);
  const timeline = [];
  let fragment = null;
  for (const event of events) {
    if (event.kind === 'progress') {
      timeline.push({ type: 'progress', progress: event.progress }); fragment = null; continue;
    }
    if (!fragment || fragment.index !== event.turn.index) {
      fragment = { type: 'turn', index: event.turn.index, key: `${event.turn.index}:${event.position}`, question: null, questionAt: null, exchanges: [], answers: [], working: false };
      timeline.push(fragment);
    }
    if (event.kind === 'question') {
      fragment.question = event.turn.question;
      fragment.questionAt = event.turn.at ?? null;
    }
    else if (event.kind === 'working') fragment.working = true;
    else fragment[event.kind === 'answer' ? 'answers' : 'exchanges'].push(event.message);
  }
  return timeline;
}
