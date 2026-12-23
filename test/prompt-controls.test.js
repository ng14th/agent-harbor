import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { tmpdir } from 'node:os';
import { createServer } from 'node:net';
import { randomUUID } from 'node:crypto';
import { WebSocket } from 'ws';
import { execFileSync } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { createMonitor } from '../server/index.js';
import { executable } from '../server/modules/terminals/terminals.js';

let monitor, directory, base, cookie, account, profile, team, agents;
const savedPath = process.env.PATH, savedDecoder = process.env.HARBOR_FIXTURE_DECODER;
const savedTls = { TLS_CERT_FILE: process.env.TLS_CERT_FILE, TLS_KEY_FILE: process.env.TLS_KEY_FILE };
async function call(path, method = 'GET', body, authenticated = true) {
  const response = await fetch(base + '/api' + path, { method, headers: { Origin: base, Cookie: authenticated ? cookie : '', 'Content-Type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  return { status: response.status, body: await response.json() };
}
async function until(check) { for (let n = 0; n < 250; n++) { const value = await check(); if (value) return value; await delay(40); } throw new Error('Prompt control timeout'); }
const entry = text => ({ id: randomUUID(), text, prompt: text, attachments: [] });
const supported = Boolean(executable('tmux'));
before(async () => {
  if (!supported) return;
  delete process.env.TLS_CERT_FILE; delete process.env.TLS_KEY_FILE;
  directory = mkdtempSync(join(tmpdir(), 'harbor-controls-')); mkdirSync(join(directory, 'bin'));
  writeFileSync(join(directory, 'bin/codex'), readFileSync(new URL('./fixtures/prompt-cli.cjs', import.meta.url)), { mode: 0o700 });
  writeFileSync(join(directory, 'bin/team-harness.cjs'), readFileSync(new URL('./fixtures/team-harness.cjs', import.meta.url)));
  process.env.PATH = join(directory, 'bin') + ':' + savedPath; process.env.HARBOR_FIXTURE_DECODER = pathToFileURL(resolve('server/modules/terminals/prompt-decoder.js')).href;
  const reserve = createServer(); await new Promise(resolve => reserve.listen(0, '127.0.0.1', resolve)); const port = reserve.address().port; await new Promise(resolve => reserve.close(resolve));
  base = `http://127.0.0.1:${port}`;
  monitor = await createMonitor({ port, localPort: 0, allowedClientCidrs: ["127.0.0.1/32"], origin: base, dataDir: directory, usageHome: directory, noVite: true });
  await new Promise(resolve => monitor.server.listen(port, '127.0.0.1', resolve));
  const setup = await fetch(base + '/api/setup', { method: 'POST', headers: { Origin: base, 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'controls', password: 'Prompt-control-fixture-847' }) });
  assert.equal(setup.status, 201, await setup.text());
  cookie = setup.headers.get('set-cookie').split(';')[0];
  account = (await call('/accounts', 'POST', { name: 'Control fixture', provider: 'codex' })).body;
  profile = monitor.accounts.configPath(account); writeFileSync(join(profile, 'config.toml'), 'model="fixture-model"\n');
  const second = (await call('/accounts', 'POST', { name: 'Worker fixture', provider: 'codex' })).body;
  writeFileSync(join(monitor.accounts.configPath(second), 'config.toml'), 'model="fixture-model"\n');
  team = (await call('/teams', 'POST', { name: 'Queue team', path: join(directory, 'team'), accountIds: [account.id, second.id] })).body;
  agents = (await call('/agents?teamId=' + team.id)).body.agents;
});
after(async () => {
  if (!monitor) return;
  for (const row of monitor.terminals.list()) monitor.terminals.remove(row.id);
  await monitor.close(); process.env.PATH = savedPath;
  for (const [key, value] of Object.entries(savedTls)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
  if (savedDecoder === undefined) delete process.env.HARBOR_FIXTURE_DECODER; else process.env.HARBOR_FIXTURE_DECODER = savedDecoder;
  rmSync(directory, { recursive: true, force: true });
});
async function terminal() {
  const response = await call('/sessions', 'POST', { name: 'Queue terminal', provider: 'codex', accountId: account.id, cwd: directory });
  assert.equal(response.status, 201); const id = response.body.id;
  await until(() => monitor.terminals.activity(id)?.busy === false); return id;
}

test('terminal prompts queue while busy, retain image ownership, edit/delete safely, and resume without duplicate sends', { skip: !supported }, async () => {
  const id = await terminal(), endpoint = '/sessions/' + id + '/prompts';
  assert.equal((await call(endpoint, 'GET', undefined, false)).status, 401);
  const held = entry('HOLD original'); assert.equal((await call(endpoint, 'POST', held)).status, 202);
  assert.equal((await call(`/sessions/${id}/hibernate`, 'POST', {})).status, 409, 'busy work and its queue cannot be hibernated');
  const image = (await call('/images', 'POST', { scopeId: id, name: 'sample.png', dataUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/WZkAAAAASUVORK5CYII=' })).body;
  const queued = { ...entry('with image'), attachments: [image] };
  assert.equal((await call(endpoint, 'POST', queued)).status, 202);
  assert.equal((await call(endpoint, 'POST', queued)).body.items.length, 1);
  const edited = await call(endpoint + '/' + queued.id + '/edit', 'POST', { revision: 1 });
  assert.deepEqual(edited.body.attachments, [image]);
  assert.equal((await call(endpoint + '/' + queued.id + '?revision=1', 'DELETE')).status, 409);
  assert.equal((await call(endpoint, 'POST', { ...queued, text: 'revised image', prompt: 'revised image', editingId: queued.id, revision: edited.body.revision })).status, 202);
  const discarded = entry('must not run'); await call(endpoint, 'POST', discarded);
  assert.equal((await call(endpoint + '/' + discarded.id + '?revision=1', 'DELETE')).status, 200);
  const paused = await call(endpoint + '/control', 'POST', { action: 'edit-current' });
  assert.equal(paused.body.paused, true); assert.equal(paused.body.restore.text, held.text);
  assert.equal(paused.body.items.length, 1);
  const pausedSession = (await call('/overview')).body.sessions.find(session => session.id === id);
  assert.equal(pausedSession.status, 'running'); assert.equal(pausedSession.paused, true);
  assert.equal((await call(endpoint + '/control', 'POST', { action: 'resume' })).status, 200);
  assert.equal((await call('/overview')).body.sessions.find(session => session.id === id).paused, false);
  await until(async () => { const state = (await call(endpoint)).body; return !state.processing && !state.items.length; });
  const events = readFileSync(join(profile, 'prompt-events.jsonl'), 'utf8').trim().split('\n').map(JSON.parse);
  assert.equal(events.filter(event => event.prompt === held.prompt).length, 1);
  assert.equal(events.filter(event => event.prompt === 'revised image').length, 1);
  assert.ok(!events.some(event => event.prompt === discarded.prompt));
  const other = await terminal();
  assert.equal((await call('/sessions/' + other + '/prompts', 'POST', { ...entry('foreign image'), attachments: [image] })).status, 400);
  const usage = await call('/sessions/' + id + '/usage'); assert.equal(usage.body.windows[0].remainingPercent, 77);
  await call('/sessions/' + id, 'DELETE'); await call('/sessions/' + other, 'DELETE');
});

test('an idle streamed draft is cleared before queued submission and retries preserve the next draft', { skip: !supported }, async () => {
  const id = await terminal(), endpoint = '/sessions/' + id + '/prompts';
  const ws = new WebSocket(base.replace('http:', 'ws:') + '/terminal/' + id, { headers: { Cookie: cookie, Origin: base } });
  const screen = () => execFileSync(executable('tmux'), [...monitor.terminals.baseArgs, 'capture-pane', '-p', '-t', id], { encoding: 'utf8' });
  const events = () => { try { return readFileSync(join(profile, 'prompt-events.jsonl'), 'utf8').trim().split('\n').map(JSON.parse); } catch { return []; } };
  try {
    await new Promise((resolve, reject) => { ws.once('open', resolve); ws.once('error', reject); });
    const draft = 'Sửa yêu cầu\nTiếng Việt', first = { ...entry(draft), streamedCharacters: [...draft].length };
    for (const data of ['\x1b[20', '0~Sửa yêu cầu\n', 'Tiếng Việt\x1b[201', '~']) ws.send(JSON.stringify({ type: 'input', data }));
    await until(() => screen().includes('Tiếng Việt'));
    assert.equal((await call(endpoint)).body.processing, false, 'newlines inside a streamed paste are still an unsent draft');
    assert.equal((await call(endpoint, 'POST', first)).status, 202);
    await until(async () => !(await call(endpoint)).body.processing);
    assert.equal(events().filter(event => event.prompt === draft).length, 1);
    assert.ok(!events().some(event => event.prompt === draft + draft));
    const next = 'next live draft';
    ws.send(JSON.stringify({ type: 'input', data: next }));
    await until(() => screen().includes(next));
    assert.equal((await call(endpoint, 'POST', first)).status, 202);
    assert.equal((await call(endpoint, 'POST', { ...entry('invalid stream'), streamedCharacters: -1 })).status, 400);
    ws.send(JSON.stringify({ type: 'input', data: '\r' }));
    await until(() => events().some(event => event.prompt === next));
    assert.equal(events().filter(event => event.prompt === draft).length, 1);
  } finally { ws.terminate(); await call('/sessions/' + id, 'DELETE'); }
});

test('steering a terminal consumes exactly the selected queued request and keeps the active CLI alive', { skip: !supported }, async () => {
  const id = await terminal(), endpoint = '/sessions/' + id + '/prompts';
  await call(endpoint, 'POST', entry('HOLD steer source'));
  const steer = entry('focus on this instead'); await call(endpoint, 'POST', steer);
  const pid = monitor.terminals.list().find(row => row.id === id).pid;
  assert.equal((await call(endpoint + '/' + steer.id + '/steer', 'POST', { revision: 1 })).status, 200);
  await until(async () => !(await call(endpoint)).body.processing);
  assert.equal(monitor.terminals.list().find(row => row.id === id).pid, pid);
  const events = readFileSync(join(profile, 'prompt-events.jsonl'), 'utf8').trim().split('\n').map(JSON.parse);
  assert.equal(events.filter(event => event.type === 'steer' && event.prompt === steer.prompt).length, 1);
  await call('/sessions/' + id, 'DELETE');
});

test('terminal Apply and paused Steer replace the interrupted request; Cancel holds the remaining queue', { skip: !supported }, async () => {
  const id = await terminal(), endpoint = '/sessions/' + id + '/prompts';
  const original = entry('HOLD terminal original'), waiting = entry('HOLD terminal waiting'), selected = entry('HOLD terminal selected');
  try {
    await call(endpoint, 'POST', original);
    await call(endpoint, 'POST', waiting); await call(endpoint, 'POST', selected);
    const paused = await call(endpoint + '/control', 'POST', { action: 'edit-current' });
    assert.equal(paused.body.restore.id, original.id);
    const revised = { ...entry('HOLD terminal revised'), resume: true, replaceCurrent: true };
    assert.equal((await call(endpoint, 'POST', revised)).status, 202);
    await until(async () => (await call(endpoint)).body.active?.id === revised.id);
    await call(endpoint + '/control', 'POST', { action: 'pause' });
    assert.equal((await call(endpoint + '/' + selected.id + '/steer', 'POST', { revision: 99 })).status, 409);
    assert.equal((await call(endpoint)).body.paused, true);
    assert.equal((await call(endpoint + '/' + selected.id + '/steer', 'POST', { revision: 1 })).status, 200);
    await until(async () => (await call(endpoint)).body.active?.id === selected.id);
    const canceled = await call(endpoint + '/control', 'POST', { action: 'cancel' });
    assert.equal(canceled.status, 200); assert.equal(canceled.body.processing, false);
    assert.equal(canceled.body.active, null); assert.equal(canceled.body.needsContinuation, false);
    assert.deepEqual(canceled.body.items.map(item => item.id), [waiting.id]);
    await delay(900);
    assert.deepEqual((await call(endpoint)).body.items.map(item => item.id), [waiting.id]);
    const prompts = readFileSync(join(profile, 'prompt-events.jsonl'), 'utf8').trim().split('\n').map(JSON.parse).map(event => event.prompt);
    for (const text of [original.prompt, revised.prompt, selected.prompt]) assert.equal(prompts.filter(prompt => prompt === text).length, 1);
    assert.equal(prompts.includes(waiting.prompt), false);
  } finally { await call('/sessions/' + id, 'DELETE'); }
});

test('team pause interrupts the native leader, restores the prompt, and drains edited requests in the same conversation', { skip: !supported }, async () => {
  const launched = await call('/team-runs', 'POST', { name: 'Queue conversation', cwd: directory, teamId: team.id, agentIds: agents.map(agent => agent.id), leaderId: agents[0].id, coordinationPrompt: 'Return a concise result.', prompt: 'HOLD team work' });
  assert.equal(launched.status, 201); const id = launched.body.session.id, endpoint = '/team-runs/' + id + '/prompts';
  await until(async () => { const run = (await call('/team-runs/' + id)).body; return run.agentSessions?.some(agent => agent.status === 'running'); });
  const next = entry('queued team result'); assert.equal((await call(endpoint, 'POST', next)).status, 202);
  const paused = await call(endpoint + '/control', 'POST', { action: 'edit-current' });
  assert.equal(paused.body.restore.text, 'HOLD team work');
  await until(async () => (await call('/team-runs/' + id)).body.status === 'paused');
  const edited = (await call(endpoint + '/' + next.id + '/edit', 'POST', { revision: 1 })).body;
  assert.equal((await call(endpoint, 'POST', { ...next, prompt: 'revised team result', text: 'revised team result', editingId: next.id, revision: edited.revision, resume: true })).status, 202);
  await until(async () => { const run = (await call('/team-runs/' + id)).body; return run.status === 'idle' && run.result === 'Completed: revised team result'; });
  const run = (await call('/team-runs/' + id)).body;
  assert.equal(run.messages.filter(message => message.kind === 'task').length, 2);
  assert.ok(!run.messages.some(message => message.kind === 'error'));
  assert.equal((await call(endpoint)).body.items.length, 0);
  await call('/sessions/' + id, 'DELETE');
});

test('team Apply and paused Steer prioritize the chosen request, and Cancel keeps waiting work held', { skip: !supported }, async () => {
  const launched = await call('/team-runs', 'POST', { name: 'Team replacement', cwd: directory, teamId: team.id, agentIds: agents.map(agent => agent.id), leaderId: agents[0].id, coordinationPrompt: 'Return a concise result.', prompt: 'HOLD replacement original' });
  assert.equal(launched.status, 201);
  const id = launched.body.session.id, endpoint = '/team-runs/' + id + '/prompts';
  const waiting = entry('HOLD replacement waiting'), selected = entry('HOLD replacement selected');
  const running = text => until(async () => { const run = (await call('/team-runs/' + id)).body; return run.status === 'running' && run.messages?.some(message => message.kind === 'task' && message.text === text) && run.agentSessions?.some(agent => agent.status === 'running'); });
  const pause = async () => { await call(endpoint + '/control', 'POST', { action: 'edit-current' }); await until(async () => !(await call(endpoint)).body.pausing && (await call('/team-runs/' + id)).body.status === 'paused'); };
  try {
    await running('HOLD replacement original');
    await call(endpoint, 'POST', waiting); await call(endpoint, 'POST', selected);
    await pause();
    const revised = { ...entry('HOLD replacement revised'), resume: true, replaceCurrent: true };
    assert.equal((await call(endpoint, 'POST', revised)).status, 202);
    await running(revised.prompt);
    await pause();
    assert.equal((await call(endpoint + '/' + selected.id + '/steer', 'POST', { revision: 1 })).status, 200);
    await running(selected.prompt);
    // A late cancel for the replaced turn must not interrupt its successor.
    const stale = await call(endpoint + '/control', 'POST', { action: 'cancel', expectedId: revised.id });
    assert.equal(stale.status, 200); assert.equal(stale.body.active.id, selected.id);
    assert.equal(stale.body.canceling, false);
    assert.equal((await call(endpoint + '/control', 'POST', { action: 'cancel', expectedId: selected.id })).status, 200);
    await until(async () => {
      const prompts = (await call(endpoint)).body, run = (await call('/team-runs/' + id)).body;
      return !prompts.canceling && prompts.active === null && run.status === 'idle' && run.lastStatus === 'cancelled';
    });
    const canceled = (await call(endpoint)).body;
    assert.equal(canceled.active, null); assert.equal(canceled.needsContinuation, false);
    assert.equal(canceled.paused, false); assert.equal(canceled.waiting, true);
    assert.deepEqual(canceled.items.map(item => item.id), [waiting.id]);
    const run = (await call('/team-runs/' + id)).body;
    const tasks = run.messages.filter(message => message.kind === 'task').map(message => message.text);
    assert.deepEqual(tasks, ['HOLD replacement original', revised.prompt, selected.prompt]);
  } finally { await call('/sessions/' + id, 'DELETE'); }
});
