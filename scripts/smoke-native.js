import { createServer } from 'node:net';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { WebSocket } from 'ws';
import { createMonitor } from '../server/index.js';
import { nativeBinary } from '../server/runtime/native-runtime.js';

if (!nativeBinary('harbor-host') || !nativeBinary('harbor-transport')) throw new Error('Build native runtimes first.');
const directory = mkdtempSync(join(tmpdir(), 'harbor-native-smoke-'));
let monitor, session, socket;
try {
  const reservation = createServer();
  await new Promise(resolve => reservation.listen(0, '127.0.0.1', resolve));
  const port = reservation.address().port;
  await new Promise(resolve => reservation.close(resolve));
  monitor = await createMonitor({ port, dataDir: join(directory, 'data'), usageHome: directory, noVite: true });
  await new Promise(resolve => monitor.server.listen(port, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${port}`, headers = { Origin: base, Cookie: 'tm_session=' + monitor.store.login().token };
  const response = await fetch(base + '/api/overview', { headers });
  const overview = await response.json();
  if (!response.ok || !overview.monitoring?.cpu?.cores) throw new Error('Native monitoring smoke failed');
  session = monitor.terminals.create({ name: 'Native smoke', provider: 'shell', cwd: directory });
  socket = new WebSocket(base.replace('http:', 'ws:') + '/terminal/' + session.id, { headers });
  await new Promise((resolve, reject) => {
    let output = '';
    const timer = setTimeout(() => reject(new Error('Native PTY smoke timed out')), 5000);
    socket.on('open', () => socket.send(JSON.stringify({ type: 'input', data: 'printf "RELEASE_OK:%s\\n" yes\r' })));
    socket.on('message', data => {
      const message = JSON.parse(data);
      if (message.type === 'output') output += message.data;
      if (output.includes('RELEASE_OK:yes')) { clearTimeout(timer); resolve(); }
    });
    socket.once('error', error => { clearTimeout(timer); reject(error); });
  });
  console.log('Native monitoring + PTY smoke passed');
} finally {
  socket?.terminate();
  if (session) monitor.terminals.remove(session.id);
  await monitor?.close();
  rmSync(directory, { recursive: true, force: true });
}
