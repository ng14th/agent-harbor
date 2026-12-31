import { previewFrameDecoder } from './preview-frames.js';
import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { StringDecoder } from 'node:string_decoder';
import { randomUUID } from 'node:crypto';

export function nativeBinary(name) {
  const override = process.env[name === 'harbor-host' ? 'HARBOR_HOST_BINARY' : 'HARBOR_TRANSPORT_BINARY'];
  const path = override || fileURLToPath(new URL(`../../native-bin/${process.platform}-${process.arch}/${name}${process.platform === 'win32' ? '.exe' : ''}`, import.meta.url));
  if (existsSync(path)) return path;
  throw new Error(`Missing ${name}; run agent-harbor install to download the matching native release or npm run build:native in a source checkout. Node fallback is not supported.`);
}

// One subprocess per responsibility, shared by all connections/viewers of this monitor.
export class NativeRuntime extends EventEmitter {
  constructor(binary, runtime, args = []) {
    super();
    this.runtime = runtime;
    this.setMaxListeners(1024);
    this.pending = new Map(); this.closed = false; this.counter = 0;
    this.child = spawn(binary, args, { stdio: ['pipe', 'pipe', 'pipe'] });
    this.ready = new Promise((resolve, reject) => { this.resolveReady = resolve; this.rejectReady = reject; });
    this.ready.catch(() => {});
    this.timer = setTimeout(() => this.close(), 10_000);
    const pilot = runtime === 'go-transport' && process.env.HARBOR_PREVIEW_STREAM !== '0';
    const receive = message => {
      if (!message || typeof message !== 'object' || Array.isArray(message)) { this.close(); return; }
      if (message.type === 'ready') {
        if (message.protocol !== 1 || message.runtime !== runtime) { this.close(); return; }
        this.previewV1 = pilot && message.previewV1 === true;
        this.previewWindowV1 = this.previewV1 && message.previewWindowV1 === true;
        this.proxyV1 = runtime === 'go-transport' && message.proxyV1 === true;
        this.tokenScanV1 = runtime === 'rust-host' && message.tokenScanV1 === true;
        clearTimeout(this.timer); this.resolveReady();
      } else if (message.id && this.pending.has(message.id)) {
        const pending = this.pending.get(message.id); this.pending.delete(message.id); clearTimeout(pending.timer);
        message.error ? pending.reject(new Error(message.error)) : pending.resolve(message.result);
      } else if (['ssh-message', 'ssh-close', 'pty-data', 'pty-exit'].includes(message.event)) this.emit(message.event, message);
      else { this.close(); return; }
    };
    if (pilot) {
      this.child.stdout.on('data', previewFrameDecoder(receive, () => this.close(), () => this.previewWindowV1));
    } else {
      let buffer = '';
      this.child.stdout.setEncoding('utf8');
      this.child.stdout.on('data', chunk => {
        buffer += chunk;
        if (Buffer.byteLength(buffer) > (runtime === 'rust-token-scan' ? 256 * 1024 : 32 * 1024 * 1024)) { this.close(); return; }
        let index;
        while ((index = buffer.indexOf('\n')) >= 0) {
          const line = buffer.slice(0, index); buffer = buffer.slice(index + 1);
          let message; try { message = JSON.parse(line); } catch { this.close(); return; }
          receive(message);
        }
      });
    }
    this.child.stderr.resume();
    this.child.stdout.on('end', () => this.close()); this.child.stdout.on('error', () => this.close());
    this.child.stdin.on('error', () => this.close()); this.child.on('error', () => this.close()); this.child.on('exit', () => this.close());
  }
  send(message) {
    if (this.closed || this.child.stdin.writableLength > 8 * 1024 * 1024) throw new Error('Native runtime unavailable');
    this.child.stdin.write(JSON.stringify(message) + '\n');
  }
  async request(type, fields = {}) {
    await this.ready;
    if (this.closed || this.pending.size >= 256) throw new Error('Native runtime unavailable');
    return new Promise((resolve, reject) => {
      const id = String(++this.counter), timer = setTimeout(() => {
        this.pending.delete(id); reject(new Error('Native operation timed out'));
        if (this.runtime === 'rust-token-scan') this.close();
      }, 45_000);
      this.pending.set(id, { resolve, reject, timer });
      try { this.send({ id, type, ...fields }); } catch (error) { this.pending.delete(id); clearTimeout(timer); reject(error); }
    });
  }
  close() {
    if (this.closed) return;
    this.closed = true; clearTimeout(this.timer); this.rejectReady(new Error('Native runtime closed'));
    // EOF lets the runtime reap its own children and PTY handles.
    this.child.stdin.end();
    const kill = setTimeout(() => this.child.kill('SIGKILL'), 2000); kill.unref();
    this.child.once('exit', () => clearTimeout(kill));
    for (const pending of this.pending.values()) { clearTimeout(pending.timer); pending.reject(new Error('Native runtime closed')); }
    this.pending.clear(); this.emit('closed');
  }
}

export function createNativeHost(binary = nativeBinary('harbor-host')) {
  if (!binary) throw new Error('Native host is required. Run agent-harbor install.');
  let runtime, scanner, activeScans = 0, disposed = false;
  const get = () => {
    if (disposed) throw new Error('Native host closed');
    return !runtime || runtime.closed ? (runtime = new NativeRuntime(binary, 'rust-host')) : runtime;
  };
  return {
    available: Boolean(binary),
    async monitor(path) { return get().request('monitor', { path }); },
    async scanUsage(files) {
      // Include requests waiting for startup in the limit. Leave room for the IPC envelope.
      if (activeScans >= 8) throw new Error('Token scan queue full');
      if (files.length > 24 || Buffer.byteLength(JSON.stringify(files)) > 120 * 1024) throw new Error('Token scan request limit exceeded');
      activeScans++;
      try {
        const host = get();
        await host.ready;
        if (disposed) throw new Error('Native host closed');
        if (!host.tokenScanV1) return null; // Older installed host, keep the JS reader.
        if (!scanner || scanner.closed) scanner = new NativeRuntime(binary, 'rust-token-scan', ['--token-scan']);
        return await scanner.request('codex-usage', { files });
      } finally { activeScans--; }
    },
    async spawn(command, args, options) {
      const process = get(), channel = randomUUID(), events = new EventEmitter(), decoder = new StringDecoder('utf8');
      const data = message => { if (message.channel === channel) { const text = decoder.write(Buffer.from(message.data, 'base64')); if (text) events.emit('data', text); } };
      const exit = message => { if (message.channel === channel) { const tail = decoder.end(); if (tail) events.emit('data', tail); events.emit('exit', message); dispose(); } };
      const closed = () => exit({ channel, exitCode: -1 });
      const dispose = () => { process.off('pty-data', data); process.off('pty-exit', exit); process.off('closed', closed); };
      process.on('pty-data', data); process.on('pty-exit', exit); process.on('closed', closed);
      // Buffer early output until the caller has installed onData/onExit subscriptions.
      const early = []; let dataReady = false, earlyExit, earlyBytes = 0, overflow = false;
      const buffer = value => {
        if (dataReady || overflow) return;
        earlyBytes += Buffer.byteLength(value);
        if (earlyBytes > 2 * 1024 * 1024) { overflow = true; try { process.send({ type: 'pty-close', channel }); } catch {} }
        else early.push(value);
      };
      events.on('data', buffer); events.on('exit', value => { earlyExit = value; });
      try { await process.request('pty-open', { channel, command, args, ...options }); }
      catch (error) { dispose(); try { process.send({ type: 'pty-close', channel }); } catch {} throw error; }
      if (overflow) { dispose(); throw new Error('PTY output exceeded connection buffer'); }
      return {
        onData(callback) { events.on('data', callback); dataReady = true; events.off('data', buffer); for (const value of early) callback(value); early.length = 0; return { dispose: () => events.off('data', callback) }; },
        onExit(callback) { events.on('exit', callback); if (earlyExit) queueMicrotask(() => callback(earlyExit)); return { dispose: () => events.off('exit', callback) }; },
        write: data => process.send({ type: 'pty-write', channel, data }),
        resize: (cols, rows) => process.send({ type: 'pty-resize', channel, cols, rows }),
        kill() { dispose(); if (!process.closed) process.send({ type: 'pty-close', channel }); },
      };
    },
    close() { disposed = true; scanner?.close(); runtime?.close(); },
  };
}
