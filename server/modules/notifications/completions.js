import { createHash } from 'node:crypto';
import { completionCopy, notificationPreview } from './content.js';

const lifetime = 5 * 60_000;

// Browser polling is opt-in; only a bounded response preview enters the feed.
export function createCompletionReader({ terminalActivity, teamCompletions, now = Date.now }) {
  let runningShells = new Set();
  const shellEvents = new Map();

  return (sessions, { language } = {}) => {
    const at = now();
    const events = [];
    function add(kind, id, stamp, details = {}, to = events) {
      if (typeof id !== 'string' || !Number.isFinite(stamp) || stamp < at - lifetime || stamp > at + 1000) return;
      const tag = createHash('sha256').update(JSON.stringify([kind, id, stamp])).digest('base64url').slice(0, 24);
      const content = { sessionTitle: details.sessionTitle, agentName: details.agentName, provider: details.provider, response: notificationPreview(details.response) };
      to.push({ kind, id, serverId: 'local', at: stamp, tag, ...content, ...completionCopy({ kind, ...content }, language) });
    }
    const active = new Set();
    for (const session of sessions) {
      if (session.kind !== 'agent') continue;
      if (session.provider === 'shell') {
        if (session.status === 'running' || session.statusKnown === false && runningShells.has(session.id)) active.add(session.id);
        else if (runningShells.has(session.id) && session.status === 'stopped' && session.statusKnown !== false && (session.attachable !== false || session.backend === 'windows-conpty')) {
          const target = [];
          add('terminal', session.id, at, { sessionTitle: session.name, provider: 'shell' }, target);
          if (target.length) shellEvents.set(session.id, target[0]);
        }
      } else {
        const activity = terminalActivity(session.id);
        for (const turn of activity?.completedTurns || []) {
          const { at: stamp, response } = typeof turn === 'number' ? { at: turn } : turn;
          add('agent', session.id, stamp, { sessionTitle: session.name, provider: session.provider, response });
        }
      }
    }
    runningShells = active;
    for (const [id, event] of shellEvents) {
      if (event.at < at - lifetime) shellEvents.delete(id);
      else add('terminal', id, event.at, event);
    }
    for (const event of teamCompletions(at - lifetime)) add('team', event.id, event.at, event);
    return [...new Map(events.sort((a, b) => a.at - b.at).map(event => [event.tag, event])).values()].slice(-100);
  };
}
