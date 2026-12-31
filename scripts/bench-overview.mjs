// Isolated synthetic HTTP benchmark. Run on macOS/Linux from the repository root:
// rtk proxy node scripts/bench-overview.mjs [checkout-path] [--shell]
// Dependency: built-in node:sqlite and installed project deps. No real PTY, SSH, or provider.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { performance } from 'node:perf_hooks';

const root = mkdtempSync('/tmp/harbor-overview-');
const shells = process.argv.includes('--shell');
const checkout = resolve(process.argv.slice(2).find(arg => arg !== '--shell') || '.');
const log = join(root, 'calls'), teams = 6, repetitions = 5;
let app;
try {
  const logCommand = 'printf "%s\\n" "${0##*/}" >> "$OVERVIEW_LOG"\n';
  const panes = Array.from({ length: teams }, (_, i) =>
    ['tm-' + i, 500 + i, 'sh', 0, 0, 1000000, root, ''].join('\t')).join('\n');
  for (const name of ['tmux', 'ps']) {
    const body = name === 'tmux' ? 'cat <<EOF\n' + panes + '\nEOF\n' : 'echo "500 1 tty sh"\n';
    writeFileSync(join(root, name), '#!/bin/sh\n' + logCommand + body, { mode: 0o700 });
  }
  for (const key of ['PORT','LOCAL_PORT','PUBLIC_ORIGIN','ALLOWED_CLIENT_CIDRS','TLS_CERT_FILE','TLS_KEY_FILE','VPN_ONLY','DATA_DIR','WORKSPACE_ROOT']) delete process.env[key];
  Object.assign(process.env, { HOME: root, SHELL: '/bin/sh', PATH: root + ':/usr/bin:/bin', OVERVIEW_LOG: log });
  const { createMonitor } = await import(pathToFileURL(join(checkout, 'server/index.js')));
  const holder = createServer();
  await new Promise(resolve => holder.listen(0, '127.0.0.1', resolve));
  const port = holder.address().port;
  await new Promise(resolve => holder.close(resolve));
  app = await createMonitor({ port, dataDir: root, usageHome: root, noVite: true, allowedClientCidrs: ['127.0.0.0/8'] });
  await new Promise(resolve => app.server.listen(port, '127.0.0.1', resolve));
  const records = Array.from({ length: teams }, (_, i) => {
    const terminalId = 'tm-' + i, sessionId = 'team-' + i, id = 'run-' + i;
    app.store.db.prepare('INSERT INTO terminals (id,name,provider,cwd,createdAt,kind) VALUES (?,?,?,?,?,?)')
      .run(terminalId, 'bench', shells ? 'shell' : 'codex', root, new Date().toISOString(), shells ? 'agent' : 'team');
    const dir = join(root, 'team-runs', id);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'state.json'), JSON.stringify({ status: 'idle', messages: [] }));
    return { terminalId, sessionId, id, firstQuestion: 'bench' };
  });
  app.store.set('teamRuns', shells ? [] : records);
  const headers = { Cookie: 'tm_session=' + app.store.login().token };
  async function request() {
    const response = await fetch('http://127.0.0.1:' + port + '/api/overview', { headers });
    assert.equal(response.status, 200);
    const data = await response.json();
    assert.equal(data.sessions.length, teams);
    assert.deepEqual(data.sessions.map(row => row.imageScopeId).sort(), records.map(row => shells ? row.terminalId : row.sessionId).sort());
    assert.ok(data.sessions.every(row => row.status === 'running'));
  }
  for (const clients of [1, 4]) {
    const burst = () => Promise.all(Array.from({ length: clients }, request));
    await burst();
    const results = [];
    for (let i = 0; i < repetitions; i++) {
      writeFileSync(log, '');
      const start = performance.now();
      await burst();
      const calls = readFileSync(log, 'utf8').trim().split('\n');
      results.push({ ms: +((performance.now() - start).toFixed(1)), tmux: calls.filter(x => x === 'tmux').length, ps: calls.filter(x => x === 'ps').length });
    }
    console.log(JSON.stringify({ teams, clients, repetitions, medianBurstMs: results.map(x => x.ms).sort((a,b) => a - b)[2], results }));
  }
} finally {
  if (app) await app.close();
  rmSync(root, { force: true, recursive: true });
}
