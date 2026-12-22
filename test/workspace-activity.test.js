import { test } from 'node:test';
import assert from 'node:assert/strict';
import { groupWorkspaceActivity } from '../src/components/workspace-activity.js';

test('only known actionable sessions count as working/awaiting, unknown active terminals remain navigable', () => {
  const terminal = (id, workState, override = {}) => ({ id, kind: 'agent', status: 'running', workState, ...override });
  const team = (sessionId, status, override = {}) => ({ sessionId, status, ...override });
  const groups = groupWorkspaceActivity([
    terminal('working-cli', 'working'), terminal('idle-shell', 'idle', { provider: 'shell' }),
    terminal('unknown-shell', undefined, { provider: 'shell' }),
    terminal('paused', 'working', { paused: true }), terminal('not-active', 'working', { status: 'stopped' }),
    terminal('archived', 'idle', { archivedAt: '2026-12-22' }), terminal('login', 'working', { kind: 'login' }),
    terminal('team-pty', 'working', { kind: 'team' }), terminal('disconnected', 'working', { statusKnown: false }),
  ], [
    team('working-team', 'running'), team('idle-team', 'idle'),
    team('pausing', 'pausing'), team('paused', 'paused'), team('stopped', 'stopped'),
    team('archived', 'running', { archivedAt: '2026-12-22' }), team('no-pty', 'running', { hasTerminal: false }),
    team('requested-pause', 'running', { pauseRequested: true }),
  ]);
  assert.deepEqual(groups.terminal.working.map(row => row.id), ['working-cli']);
  assert.deepEqual(groups.terminal.idle.map(row => row.id), ['idle-shell']);
  assert.deepEqual(groups.terminal.unknown.map(row => row.id), ['unknown-shell']);
  assert.deepEqual(groups.team.working.map(row => row.sessionId), ['working-team']);
  assert.deepEqual(groups.team.idle.map(row => row.sessionId), ['idle-team']);
});
