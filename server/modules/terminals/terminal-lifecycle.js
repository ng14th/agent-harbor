import { execFile, execFileSync } from 'node:child_process';
import { promisify } from 'node:util';

export const hibernateAfter = 15 * 60_000;
export const removeAfter = 24 * 60 * 60_000;

export function idleAction(session, state, now, idle) {
  if (session.kind !== 'agent' || !state || !idle) return null;
  const elapsed = now - state.lastActiveAt;
  if (elapsed >= removeAfter) return 'remove';
  return state.phase === 'running' && elapsed >= hibernateAfter ? 'hibernate' : null;
}

const psArgs = ['-axo', 'pid=,ppid=,comm='];
const psOptions = { encoding: 'utf8', timeout: 3000, maxBuffer: 4 * 1024 * 1024 };
const execute = promisify(execFile);
function parseProcesses(stdout) {
  return stdout.split('\n').flatMap(line => { const match = line.trim().match(/^(\d+)\s+(\d+)\s+(.+)$/); return match ? [{ pid: +match[1], ppid: +match[2], command: match[3] }] : []; });
}
export function processTree() {
  try { return parseProcesses(execFileSync('ps', psArgs, psOptions)); } catch { return null; }
}
export async function processTreeAsync() {
  try { return parseProcesses((await execute('ps', psArgs, psOptions)).stdout); } catch { return null; }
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


// Only report activity when the provider hook or observed process state supports it.
// A missing process sample or absent provider hook is not evidence of idle.
export function terminalWorkState(session, pane, processes, activity) {
  if (session.kind !== 'agent' || !pane?.running) return 'unknown';
  if (['working', 'blocked'].includes(pane.programState)) return 'working';
  if (session.provider !== 'shell') {
    return activity?.busy === true ? 'working' : activity?.busy === false ? 'idle' : 'unknown';
  }
  const process = processes?.find(candidate => candidate.pid === pane.pid);
  if (!process) return 'unknown';
  const shellName = value => /^(ba|da|k|z|fi|tc|c)?sh$|^fish$/.test(String(value || '').split('/').at(-1).replace(/^-/, ''));
  if (!shellName(process.command.trim().split(/\s+/)[0])) return 'unknown';
  if (processes.some(row => row.ppid === pane.pid)) return 'working';
  if (pane.command && !shellName(pane.command)) return 'working';
  return 'idle';
}
