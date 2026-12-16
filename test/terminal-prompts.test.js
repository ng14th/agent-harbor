import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { openStore } from '../server/infrastructure/store.js';
import { createTerminalPrompts } from '../server/modules/terminals/terminal-prompts.js';
import { activityLaunch, readActivity, writeActivity } from '../server/modules/terminals/terminal-activity.js';

for (const provider of ['claude', 'gemini']) test(`${provider} retains prompts until startup menus finish and then delivers once`, async t => {
  let tick;
  t.mock.method(globalThis, 'setInterval', callback => { tick = callback; return { unref() {} }; });
  t.mock.method(globalThis, 'clearInterval', () => {});
  const directory = mkdtempSync('/tmp/harbor-startup-'), store = openStore(directory);
  const row = { id: 'tm-startup', kind: 'agent', provider, status: 'running' };
  const launch = activityLaunch(directory + '/activity', provider, directory, false);
  const sent = [];
  const terminals = {
    list: () => [row], activity: () => readActivity(launch.file),
    async submitPrompt(_row, prompt) { sent.push(prompt); writeActivity(launch.file, { ...readActivity(launch.file), busy: true }); },
  };
  const prompts = createTerminalPrompts(store, terminals, { get: () => ({}) });
  try {
    const state = await prompts.add(row.id, { text: 'first', prompt: 'first', attachments: [] });
    assert.deepEqual(sent, []);
    assert.equal(state.ready, false);
    assert.equal(state.canSteer, false);
    assert.equal(state.items.length, 1);
    assert.equal(state.active, null);
    await assert.rejects(prompts.steer(row.id, state.items[0].id, 1), /chưa hỗ trợ/);
    writeActivity(launch.file, { ...readActivity(launch.file), ready: true, busy: false });
    tick(); await new Promise(resolve => setImmediate(resolve));
    tick(); await new Promise(resolve => setImmediate(resolve));
    const drained = prompts.get(row.id);
    assert.deepEqual(sent, ['first']);
    assert.equal(drained.ready, true);
    assert.equal(drained.active.prompt, 'first');
    assert.equal(drained.items.length, 0);
  } finally { await prompts.close(); store.db.close(); rmSync(directory, { recursive: true, force: true }); }
});
