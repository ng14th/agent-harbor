import { connect } from 'node:net';

const socket = connect(process.env.HARBOR_SUDO_SOCKET || '');
let input = '', received = false;
const fail = () => { socket.destroy(); process.exitCode = 1; };
socket.setTimeout(5000, fail);
socket.on('connect', () => socket.write(JSON.stringify({ token: process.env.HARBOR_SUDO_TOKEN }) + '\n'));
socket.on('error', fail);
socket.on('data', chunk => {
  input += chunk;
  if (Buffer.byteLength(input) > 16384) { fail(); return; }
  if (!input.includes('\n')) return;
  try {
    const response = JSON.parse(input.split('\n')[0]);
    if (typeof response.password !== 'string') throw new Error();
    received = true; process.stdout.write(response.password + '\n'); socket.end();
  } catch { fail(); }
});
socket.on('close', () => { if (!received) process.exitCode = 1; });
