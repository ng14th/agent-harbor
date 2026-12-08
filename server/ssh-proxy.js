import net from 'node:net';
import http from 'node:http';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

async function bytes(socket, count) {
  const chunks = []; let received = 0;
  while (received < count) {
    if (socket.readableLength) {
      const value = socket.read(Math.min(socket.readableLength, count - received));
      chunks.push(value); received += value.length; continue;
    }
    if (socket.destroyed || socket.readableEnded) throw new Error('Proxy closed');
    await new Promise((resolve, reject) => {
      const clean = () => { socket.off('readable', ready); socket.off('end', ready); socket.off('close', ready); socket.off('error', failed); };
      const ready = () => { clean(); resolve(); }, failed = error => { clean(); reject(error); };
      socket.once('readable', ready); socket.once('end', ready); socket.once('close', ready); socket.once('error', failed);
    });
  }
  return Buffer.concat(chunks, count);
}
function address(host) {
  if (net.isIP(host) === 4) return Buffer.from([1, ...host.split('.').map(Number)]);
  if (net.isIP(host) === 6) {
    host = host.replace(/(\d+\.\d+\.\d+\.\d+)$/, value => { const parts = value.split('.').map(Number); return ((parts[0] << 8) | parts[1]).toString(16) + ':' + ((parts[2] << 8) | parts[3]).toString(16); });
    const [left, right] = host.split('::').map(part => part ? part.split(':') : []);
    const parts = right ? [...left, ...Array(8 - left.length - right.length).fill('0'), ...right] : left;
    const result = Buffer.alloc(17); result[0] = 4;
    parts.forEach((part, index) => result.writeUInt16BE(parseInt(part, 16), 1 + index * 2));
    return result;
  }
  const name = Buffer.from(host);
  if (!name.length || name.length > 255) throw new Error('Invalid target');
  return Buffer.concat([Buffer.from([3, name.length]), name]);
}
export async function connectProxy(proxy, password, host, port) {
  if (proxy.type === 'http') return new Promise((resolve, reject) => {
    const authority = (host.includes(':') ? '[' + host + ']' : host) + ':' + port;
    const request = http.request({ host: proxy.host, port: proxy.port, method: 'CONNECT', path: authority, agent: false, headers: { Host: authority, ...(proxy.username ? { 'Proxy-Authorization': 'Basic ' + Buffer.from(proxy.username + ':' + (password || '')).toString('base64') } : {}) } });
    request.setTimeout(10000, () => request.destroy(new Error('Proxy timeout')));
    request.on('error', reject);
    request.on('connect', (response, socket, head) => {
      if (response.statusCode < 200 || response.statusCode >= 300) { socket.destroy(); reject(new Error('Proxy refused')); return; }
      socket.setTimeout(0); socket.pause(); if (head.length) socket.unshift(head); resolve(socket);
    });
    request.end();
  });
  if (proxy.type !== 'socks5') throw new Error('Invalid proxy');
  const socket = net.connect({ host: proxy.host, port: proxy.port }); socket.pause();
  socket.setTimeout(10000, () => socket.destroy(new Error('Proxy timeout')));
  try {
    await once(socket, 'connect');
    const authenticated = Boolean(proxy.username);
    socket.write(Buffer.from([5, 1, authenticated ? 2 : 0]));
    const greeting = await bytes(socket, 2);
    if (greeting[0] !== 5 || greeting[1] !== (authenticated ? 2 : 0)) throw new Error('Proxy authentication refused');
    if (authenticated) {
      const user = Buffer.from(proxy.username), secret = Buffer.from(password || '');
      if (!user.length || user.length > 255 || !secret.length || secret.length > 255) throw new Error('Invalid proxy credentials');
      socket.write(Buffer.concat([Buffer.from([1, user.length]), user, Buffer.from([secret.length]), secret]));
      const result = await bytes(socket, 2);
      if (result[0] !== 1 || result[1] !== 0) throw new Error('Proxy authentication refused');
    }
    const targetPort = Buffer.alloc(2); targetPort.writeUInt16BE(Number(port));
    socket.write(Buffer.concat([Buffer.from([5, 1, 0]), address(host), targetPort]));
    const result = await bytes(socket, 4);
    if (result[0] !== 5 || result[1] !== 0 || result[2] !== 0) throw new Error('Proxy refused');
    if (result[3] === 1) await bytes(socket, 6);
    else if (result[3] === 4) await bytes(socket, 18);
    else if (result[3] === 3) { const size = await bytes(socket, 1); await bytes(socket, size[0] + 2); }
    else throw new Error('Invalid proxy response');
    socket.setTimeout(0); return socket;
  } catch (error) { socket.destroy(); throw error; }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const secret = JSON.parse(readFileSync(process.argv[2], 'utf8'));
    const socket = await connectProxy(secret.proxy, secret.proxyPassword, process.argv[3], process.argv[4]);
    const fail = () => { socket.destroy(); process.exitCode = 1; };
    socket.on('error', fail); process.stdin.on('error', fail); process.stdout.on('error', fail);
    process.stdin.pipe(socket); socket.pipe(process.stdout);
    socket.on('close', () => process.stdin.destroy());
  } catch { process.stderr.write('Không kết nối được proxy.\n'); process.exitCode = 1; }
}
