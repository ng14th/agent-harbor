import { execFileSync } from 'node:child_process';

export const hibernateAfter = 15 * 60_000;
export const removeAfter = 24 * 60 * 60_000;

export function idleAction(session, state, now, idle) {
  if (session.kind !== 'agent' || !state || !idle) return null;
  const elapsed = now - state.lastActiveAt;
  if (elapsed >= removeAfter) return 'remove';
  return state.phase === 'running' && elapsed >= hibernateAfter ? 'hibernate' : null;
}

export function processTree() {
  try {
    return execFileSync('ps', ['-axo', 'pid=,ppid=,comm='], { encoding: 'utf8', timeout: 3000, maxBuffer: 4 * 1024 * 1024 })
      .split('\n').flatMap(line => { const match = line.trim().match(/^(\d+)\s+(\d+)\s+(.+)$/); return match ? [{ pid: +match[1], ppid: +match[2], command: match[3] }] : []; });
  } catch { return null; }
}

export function terminalIdle(session, pane, processes, output, activity) {
  if (!pane?.running || !processes?.some(row => row.pid === pane.pid)) return false;
  if (['working', 'blocked'].includes(pane.programState)) return false;
  if (session.provider === 'shell') {
    const command = processes.find(row => row.pid === pane.pid).command.split('/').at(-1).replace(/^-/, '');
    return /^(ba|da|k|z|fi)?sh$/.test(command) && !processes.some(row => row.ppid === pane.pid);
  }
  // A silent network request is still work. Missing provider state is not proof of idle.
  return activity?.busy === false && !/(esc to interrupt|esc to cancel|ctrl.c to interrupt)/i.test(output);
}
