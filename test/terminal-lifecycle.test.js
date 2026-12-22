import { test } from 'node:test';
import assert from 'node:assert/strict';
import { idleAction, terminalIdle, terminalWorkState, hibernateAfter, removeAfter } from '../server/modules/terminals/terminal-lifecycle.js';

const ordinary = { id: 'terminal', kind: 'agent', provider: 'shell' };
test('ordinary terminals hibernate after 15 idle minutes and are removed after 24 idle hours', () => {
  const state = { lastActiveAt: 1000, phase: 'running' };
  assert.equal(idleAction(ordinary, state, 1000 + hibernateAfter - 1, true), null);
  assert.equal(idleAction(ordinary, state, 1000 + hibernateAfter, true), 'hibernate');
  assert.equal(idleAction(ordinary, { ...state, phase: 'hibernated' }, 1000 + removeAfter - 1, true), null);
  assert.equal(idleAction(ordinary, { ...state, phase: 'hibernated' }, 1000 + removeAfter, true), 'remove');
  assert.equal(idleAction(ordinary, state, 1000 + removeAfter, true), 'remove');
});

test('busy and unknown terminals never expire, and every Team/authentication terminal is excluded', () => {
  for (const kind of ['team', 'login', 'logout', 'check', 'install']) {
    for (const phase of ['running', 'hibernated']) assert.equal(idleAction({ ...ordinary, kind }, { phase, lastActiveAt: 1 }, removeAfter * 2, true), null);
  }
  assert.equal(idleAction(ordinary, { phase: 'running', lastActiveAt: 1 }, removeAfter * 2, false), null);
});

test('a quiet foreground or background shell job is active even without output or CPU use', () => {
  const pane = { pid: 100, running: true };
  const shell = { pid: 100, ppid: 1, command: 'zsh' };
  assert.equal(terminalIdle(ordinary, pane, [shell], '', null), true);
  assert.equal(terminalIdle(ordinary, pane, [shell, { pid: 101, ppid: 100, command: 'sleep' }], '', null), false);
  assert.equal(terminalIdle(ordinary, pane, null, '', null), false);
});

test('provider busy hooks and working state protect silent long-running work', () => {
  const session = { ...ordinary, provider: 'claude' }, pane = { pid: 100, running: true };
  const processes = [{ pid: 100, ppid: 1, command: 'claude' }];
  assert.equal(terminalIdle(session, pane, processes, '', { busy: true }), false);
  assert.equal(terminalIdle(session, { ...pane, programState: 'working' }, processes, '', { busy: false }), false);
  assert.equal(terminalIdle(session, pane, processes, '', { busy: false }), true);
  assert.equal(terminalIdle(session, pane, processes, 'Unrecognized CLI view', null), false);
});


test('floating activity status distinguishes observed provider work, shell jobs, and unknown state', () => {
  const pane = { pid: 100, running: true, command: 'zsh' }, shell = { pid: 100, ppid: 1, command: '-zsh' };
  const agent = { ...ordinary, provider: 'gemini' };
  assert.equal(terminalWorkState(ordinary, pane, [shell], null), 'idle');
  assert.equal(terminalWorkState(ordinary, pane, [shell, { pid: 101, ppid: 100, command: 'sleep 300' }], null), 'working');
  assert.equal(terminalWorkState(ordinary, { ...pane, command: 'python' }, [shell], null), 'working');
  assert.equal(terminalWorkState(ordinary, pane, null, null), 'unknown');
  assert.equal(terminalWorkState(agent, pane, null, null), 'unknown');
  assert.equal(terminalWorkState(agent, pane, null, { busy: true }), 'working');
  assert.equal(terminalWorkState(agent, pane, null, { busy: false }), 'idle');
  assert.equal(terminalWorkState(agent, { ...pane, programState: 'blocked' }, null, { busy: false }), 'working');
  assert.equal(terminalWorkState(agent, { ...pane, running: false }, null, { busy: true }), 'unknown');
});
