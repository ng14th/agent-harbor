import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { createMonitor } from '../server/index.js';
import { createPromptQueue } from '../server/modules/agents/prompt-queue.js';

test('connected idle terminals stay running while only paused work marks the session paused', async t => {
  const directory = mkdtempSync('/tmp/harbor-overview-state-');
  const reserve = createServer(); await new Promise(resolve => reserve.listen(0, '127.0.0.1', resolve));
  const port = reserve.address().port; await new Promise(resolve => reserve.close(resolve));
  const monitor = await createMonitor({ port, dataDir: directory, usageHome: directory, noVite: true });
  const session = { id: 'tm-idle', kind: 'agent', provider: 'codex', status: 'running', attachable: true };
  t.mock.method(monitor.terminals, 'overview', async () => ({ sessions: [session], external: [] }));
  await new Promise(resolve => monitor.server.listen(port, '127.0.0.1', resolve));
  const cookie = 'tm_session=' + monitor.store.login().token;
  const queue = createPromptQueue(monitor.store, session.id);
  async function paused() {
    const response = await fetch(`http://localhost:${port}/api/overview`, { headers: { Cookie: cookie, Connection: 'close' } });
    assert.equal(response.status, 200);
    const [row] = (await response.json()).sessions;
    assert.equal(row.status, 'running'); assert.equal(row.attachable, true);
    return row.paused;
  }
  try {
    assert.equal(await paused(), false, 'a connected terminal with no task is running');
    queue.add({ text: 'work', prompt: 'work', attachments: [] });
    queue.take(); queue.pause(true);
    assert.equal(await paused(), true, 'interrupted work remains paused');
    queue.cancelCurrent();
    assert.equal(queue.read().paused, true, 'cancelling leaves the queue gate closed');
    assert.equal(await paused(), false, 'cancelling all work returns the connected session to running');
    queue.add({ text: 'next', prompt: 'next', attachments: [] });
    assert.equal(await paused(), true, 'queued work behind a pause is still paused');
    queue.resume();
    assert.equal(await paused(), false, 'resuming clears the paused session state');
    const active = queue.take(); queue.finish(active.id); queue.pause();
    assert.equal(await paused(), false, 'an empty paused queue is idle, not a paused task');
  } finally { await monitor.close(); rmSync(directory, { recursive: true, force: true }); }
});
