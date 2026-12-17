import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, realpathSync, rmSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';
import { createMonitor } from '../server/index.js';
import { createCompletionReader } from '../server/modules/notifications/completions.js';

test('stable localized completion events exclude secrets, old history and hibernation', () => {
  let now = 500_000;
  const agent = { id: 'agent', kind: 'agent', provider: 'codex', status: 'running', name: 'Research' };
  const shell = { id: 'shell', kind: 'agent', provider: 'shell', status: 'running' };
  const windows = { ...shell, id: 'win', backend: 'windows-conpty' };
  const reader = createCompletionReader({
    now: () => now,
    terminalActivity: () => ({ completedTurns: [99, 499_500, 499_500], cwd: 'secret' }),
    teamCompletions: () => [{ id: 'team', at: 499_750, result: 'secret' }],
  });
  const first = reader([agent, shell, windows], { language: 'vi' });
  assert.deepEqual(first.map(e => e.kind), ['agent', 'team']);
  assert.deepEqual(reader([agent, { ...shell, status: 'stopped', statusKnown: false }, windows]).map(e => e.tag), first.map(e => e.tag));
  assert.deepEqual(reader([agent, { ...shell, status: 'stopped', attachable: true }, { ...windows, status: 'stopped', attachable: false }]).map(e => e.kind), ['agent', 'team', 'terminal', 'terminal']);
  assert.doesNotMatch(JSON.stringify(first), /secret/);
  now += 5 * 60_000 + 1;
  assert.deepEqual(reader([{ ...shell, status: 'hibernated' }]), []);
});

test('agent and team notifications show the session, replying agent and the first three response lines', () => {
  const response = 'First line\nSecond line\nThird line\nHidden fourth line';
  const reader = createCompletionReader({
    now: () => 500_000,
    terminalActivity: () => ({ completedTurns: [
      { at: 499_000, response: 'Earlier reply' }, { at: 499_500, response },
    ], prompt: 'private prompt', cwd: '/private/workspace' }),
    teamCompletions: () => [{ id: 'team', at: 499_750, sessionTitle: 'Build website', agentName: 'Mai', provider: 'claude', response }],
  });
  const events = reader([{ id: 'agent', kind: 'agent', provider: 'codex', name: 'Debug', status: 'running' }]);
  assert.deepEqual(events.map(event => event.title), ['Debug · Codex', 'Debug · Codex', 'Build website · Mai (Claude Code)']);
  assert.deepEqual(events.map(event => event.body), ['Earlier reply', 'First line\nSecond line\nThird line...', 'First line\nSecond line\nThird line...']);
  assert.doesNotMatch(JSON.stringify(events), /Hidden fourth line|private prompt|private\/workspace/);
  assert.equal(new Set(events.map(event => event.tag)).size, 3);
});

test('response previews are bounded and do not cut an emoji in half', () => {
  const reader = createCompletionReader({
    now: () => 500_000,
    terminalActivity: () => ({ completedTurns: [{ at: 499_500, response: '😀'.repeat(200) }] }),
    teamCompletions: () => [],
  });
  const [event] = reader([{ id: 'agent', kind: 'agent', provider: 'codex', name: 'Debug' }]);
  assert.ok(event.body.length <= 200);
  assert.ok(event.body.endsWith('...'));
  assert.equal(event.body, event.body.toWellFormed());
});

test('authenticated completion endpoint observes a real fixture shell exit; anonymous requests are denied', async () => {
  const directory = realpathSync(mkdtempSync(join(tmpdir(), 'harbor-notifications-api-')));
  const reservation = createServer();
  await new Promise(resolve => reservation.listen(0, '127.0.0.1', resolve));
  const { port } = reservation.address();
  await new Promise(resolve => reservation.close(resolve));
  const monitor = await createMonitor({ port, dataDir: directory, usageHome: directory, noVite: true });
  await new Promise(resolve => monitor.server.listen(port, '127.0.0.1', resolve));
  const url = 'http://127.0.0.1:' + port + '/api/notifications/completions?language=vi';
  const cookie = 'tm_session=' + monitor.store.login().token;
  const endpoint = () => fetch(url, { headers: { Cookie: cookie, Connection: 'close' } });
  try {
    assert.equal((await fetch(url, { headers: { Connection: 'close' } })).status, 401);
    const origin = 'http://127.0.0.1:' + port;
    const page = await (await fetch(origin, { headers: { Connection: 'close' } })).text();
    assert.match(page, /rel="manifest" href="\/manifest.webmanifest"/);
    assert.match(page, /rel="apple-touch-icon" sizes="180x180" href="\/icons\/agent-harbor-180.png"/);
    const manifestResponse = await fetch(origin + '/manifest.webmanifest', { headers: { Connection: 'close' } });
    assert.equal(manifestResponse.status, 200);
    assert.match(manifestResponse.headers.get('content-type'), /application\/manifest\+json/);
    const manifest = await manifestResponse.json();
    assert.equal(manifest.display, 'standalone');
    assert.equal(new URL(manifest.start_url, origin).href, origin + '/');
    assert.equal(new URL(manifest.scope, origin).href, origin + '/');
    assert.deepEqual(manifest.icons.map(icon => icon.sizes), ['192x192', '512x512']);
    assert.ok(manifest.icons.some(icon => icon.purpose.includes('maskable')));
    for (const size of [32, 180, 192, 512]) {
      const icon = await fetch(origin + `/icons/agent-harbor-${size}.png`, { headers: { Connection: 'close' } });
      assert.equal(icon.status, 200);
      assert.match(icon.headers.get('content-type'), /image\/png/);
      const png = Buffer.from(await icon.arrayBuffer());
      assert.equal(png.subarray(1, 4).toString(), 'PNG');
      assert.equal(png.readUInt32BE(16), size);
      assert.equal(png.readUInt32BE(20), size);
    }
    const session = monitor.terminals.create({ name: 'Test shell', provider: 'shell', cwd: directory });
    assert.deepEqual(await (await endpoint()).json(), { events: [] });
    execFileSync(monitor.terminals.tmux, [...monitor.terminals.baseArgs, 'send-keys', '-t', session.id, 'exit', 'Enter']);
    let done;
    for (let i = 0; i < 30 && !done; i++) {
      await delay(100);
      done = (await (await endpoint()).json()).events.find(event => event.id === session.id);
    }
    assert.equal(done?.kind, 'terminal');
    assert.equal(done?.title, 'Test shell · Shell');
    assert.equal((await (await endpoint()).json()).events[0].tag, done.tag);
    const teamPath = join(directory, 'team-runs', 'fixture-team');
    mkdirSync(teamPath, { recursive: true });
    writeFileSync(join(teamPath, 'state.json'), JSON.stringify({ messages: [
      { kind: 'task', text: 'Private user prompt', at: new Date().toISOString() },
      { kind: 'result', agentId: 'leader', text: 'Team answer\nSecond\nThird\nNot in preview', at: new Date().toISOString() },
    ] }));
    monitor.store.set('teamRuns', [{ id: 'fixture-team', sessionId: 'team-session', name: 'Website launch', members: [{ id: 'leader', name: 'Mai', provider: 'codex' }] }]);
    const teamEvent = (await (await endpoint()).json()).events.find(event => event.kind === 'team');
    assert.equal(teamEvent?.title, 'Website launch · Mai (Codex)');
    assert.equal(teamEvent?.body, 'Team answer\nSecond\nThird...');
    assert.doesNotMatch(JSON.stringify(teamEvent), /Private user prompt|Not in preview/);
  } finally {
    for (const row of monitor.terminals.list()) monitor.terminals.remove(row.id);
    await monitor.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
