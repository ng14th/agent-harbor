import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { execFileSync } from 'node:child_process';
import { statuslineUsage } from '../server/modules/terminals/terminal-statusline.js';
import { activityLaunch, readActivity, writeActivity } from '../server/modules/terminals/terminal-activity.js';
import { terminalQuota } from '../apps/admin/src/features/terminals/terminal-usage.js';
import { usageRing } from '../apps/admin/src/components/usage-indicator.js';

test('Antigravity bucket IDs render both usage arcs for the active model group', () => {
  const quota = {
    'gemini-5h': { remaining_fraction: .81 }, 'gemini-weekly': { remaining_fraction: .94 },
    '3p-5h': { remaining_fraction: .12 }, '3p-weekly': { remaining_fraction: .5 },
  };
  for (const [model, group, expected] of [
    ['gemini-4-neon-high', 'Gemini Models', [81, 94]],
    ['Gemini Neon (High)', 'Gemini Models', [81, 94]],
    ['claude-opus-5-5-low', 'Claude and GPT models', [12, 50]],
    ['GPT OSS', 'Claude and GPT models', [12, 50]],
  ]) {
    const data = statuslineUsage('gemini', { model: { id: model }, quota });
    assert.equal(data.model, model);
    assert.deepEqual(data.windows.map(row => [row.group, row.label]), [[group, '5 giờ'], [group, '7 ngày']]);
    assert.deepEqual(data.windows.map(row => row.remainingPercent), expected);
    const ring = usageRing(terminalQuota(data));
    for (const remaining of expected) assert.ok(ring.includes(`stroke-dasharray="${remaining} 100"`));
  }
  const data = statuslineUsage('gemini', { model: { id: 'gemini-4-neon-high' }, quota: { 'gemini-5h': { disabled: true, remaining_fraction: 1 }, '3p-5h': { remaining_fraction: .4 } } });
  assert.deepEqual(data.windows, []);
});

test('status lines read real Claude and Antigravity quota and reject missing or expired values', () => {
  const now = Date.parse('2026-01-01T00:00:00Z');
  const claude = statuslineUsage('claude', { rate_limits: { five_hour: { used_percentage: 23, resets_at: now / 1000 + 60 }, seven_day: { used_percentage: 80, resets_at: now / 1000 - 1 } } }, now);
  assert.deepEqual(claude.windows.map(row => [row.remainingPercent, row.expired]), [[77, false], [20, true]]);
  assert.deepEqual(statuslineUsage('claude', {}).windows, []);
  assert.equal(statuslineUsage('claude', { rate_limits: { five_hour: { used_percentage: 0, resets_at: 1e300 } } }).windows[0].resetAt, null);
  const agy = statuslineUsage('gemini', { quota: { pro: { remaining_fraction: .5, reset_time: '2026-01-02T00:00:00Z' }, disabled: { disabled: true, remaining_fraction: 1 } } }, now);
  assert.equal(agy.windows.length, 1); assert.equal(agy.windows[0].remainingPercent, 50);
});

test('scoped status observer preserves an existing status command and updates activity without storing prompt text', () => {
  const directory = mkdtempSync(join(tmpdir(), 'harbor-statusline-'));
  try {
    mkdirSync(join(directory, '.gemini/antigravity-cli'), { recursive: true });
    const original = { type: 'command', command: 'printf "Original status"', stack_with_default: true };
    writeFileSync(join(directory, '.gemini/antigravity-cli/settings.json'), JSON.stringify({ statusLine: original }));
    const launch = activityLaunch(join(directory, 'activity'), 'gemini', directory, false);
    assert.equal(readActivity(launch.file).ready, false);
    const settings = JSON.parse(readFileSync(launch.args[1], 'utf8'));
    assert.equal(settings.queuedMessages, 'queue'); assert.equal(settings.statusLine.stack_with_default, true);
    const event = { agent_state: 'working', session_id: 'test-session', quota: { pro: { remaining_fraction: .1 } }, prompt: 'Never persist this text' };
    const output = execFileSync(process.execPath, ['server/modules/terminals/terminal-statusline.js', 'gemini', launch.file], { input: JSON.stringify(event), encoding: 'utf8' });
    assert.equal(output, 'Original status');
    assert.equal(readActivity(launch.file).busy, true); assert.equal(readActivity(launch.file).usage.windows[0].remainingPercent, 10);
    assert.equal(readActivity(launch.file).ready, true);
    assert.ok(!readFileSync(launch.file, 'utf8').includes(event.prompt));
    const transcript = join(directory, 'transcript.jsonl');
    writeFileSync(transcript, [
      { type: 'user', message: { content: event.prompt } },
      { type: 'assistant', message: { role: 'assistant', content: [{ type: 'thinking', thinking: 'Private reasoning' }, { type: 'text', text: 'Antigravity reply\nSecond line\nThird line\nNot in preview' }] } },
      { type: 'tool_result', content: 'Tool output must not become a reply' },
    ].map(row => JSON.stringify(row)).join('\n'));
    execFileSync(process.execPath, ['server/modules/terminals/terminal-statusline.js', 'gemini', launch.file], { input: JSON.stringify({ ...event, agent_state: 'idle', transcript_path: transcript }) });
    assert.equal(readActivity(launch.file).busy, false);
    assert.equal(readActivity(launch.file).completedTurns.at(-1).response, 'Antigravity reply\nSecond line\nThird line...');
    assert.ok(!/Private reasoning|Tool output|Not in preview/.test(readFileSync(launch.file, 'utf8')));
    writeFileSync(transcript, readFileSync(transcript, 'utf8') + '\n' + JSON.stringify({ type: 'user', message: { content: 'Unanswered new prompt' } }));
    writeActivity(launch.file, { ...readActivity(launch.file), busy: true });
    execFileSync(process.execPath, ['server/modules/terminals/terminal-statusline.js', 'gemini', launch.file], { input: JSON.stringify({ ...event, agent_state: 'idle', transcript_path: transcript }) });
    assert.equal(readActivity(launch.file).completedTurns.at(-1).response, '');
    writeActivity(launch.file, { ...readActivity(launch.file), busy: true });
    execFileSync(process.execPath, ['server/modules/terminals/terminal-statusline.js', 'claude', launch.file], { input: JSON.stringify({ rate_limits: { five_hour: { used_percentage: 50 } } }) });
    assert.equal(readActivity(launch.file).busy, true);
    assert.equal(readActivity(launch.file).usage.windows[0].remainingPercent, 50);
  } finally { rmSync(directory, { recursive: true, force: true }); }
});
