import { execFile, spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { realpath } from 'node:fs/promises';
import { isAbsolute } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { StringDecoder } from 'node:string_decoder';
import { promisify } from 'node:util';
import { nativeBinary } from './native-runtime.js';

const sessionId = /^tm-[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const maxFrameBytes = 256 * 1024;
const maxReplayBytes = 512 * 1024;
const unavailable = 'owner-unavailable';

function gatewayError(message, status = 503, code) {
  return Object.assign(new Error(message), { status, code });
}

function childEnv() {
  return Object.fromEntries(Object.entries(process.env).filter(([key]) =>
    !/^(OPENAI_|CODEX_|ANTHROPIC_|CLAUDE_|GEMINI_|HARBOR_)/i.test(key) && !/^GOOGLE_API_KEY$/i.test(key)));
}

export function launchWindowsSessionBridge(binary, key) {
  const child = spawn(binary, ['--windows-session-client', key], { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'], env: childEnv() });
  const pending = new Map();
  let counter = 0, text = '', closed = false;
  function close() {
    if (closed) return;
    closed = true;
    child.kill();
    for (const { reject, timer } of pending.values()) {
      clearTimeout(timer);
      reject(gatewayError('Không liên lạc được với dịch vụ phiên Windows.'));
    }
    pending.clear();
  }
  child.once('error', close);
  child.once('exit', close);
  child.stdin.on('error', close);
  child.stdout.on('error', close);
  child.stdout.once('end', close);
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', chunk => {
    text += chunk;
    if (Buffer.byteLength(text) > maxFrameBytes * 2) return close();
    let end;
    while ((end = text.indexOf('\n')) >= 0) {
      const line = text.slice(0, end); text = text.slice(end + 1);
      let message;
      try { message = JSON.parse(line); } catch { close(); return; }
      const id = message?.requestId;
      if (!pending.has(id)) { close(); return; }
      const { resolve, reject, timer } = pending.get(id);
      pending.delete(id); clearTimeout(timer);
      if (typeof message.error === 'string') {
        const missing = message.error === unavailable;
        reject(gatewayError(missing ? 'Dịch vụ phiên Windows chưa chạy.' : message.error, missing ? 503 : 409, message.error));
      } else resolve(message.result);
    }
  });
  return {
    get closed() { return closed; },
    request(type, fields = {}) {
      const id = String(++counter);
      const frame = JSON.stringify({ ...fields, type, requestId: id }) + '\n';
      if (closed || pending.size >= 64 || child.stdin.writableLength > maxFrameBytes || Buffer.byteLength(frame) > maxFrameBytes) {
        return Promise.reject(gatewayError('Hàng đợi phiên Windows không sẵn sàng hoặc đã đầy.'));
      }
      return new Promise((resolve, reject) => {
        const timer = setTimeout(close, 5000); timer.unref();
        pending.set(id, { resolve, reject, timer });
        try { child.stdin.write(frame); } catch { close(); }
      });
    },
    close,
  };
}

function output(value) {
  if (!value || typeof value.data !== 'string' || value.data.length > 24 * 1024 ||
      !Number.isSafeInteger(value.cursor) || value.cursor < 0 || typeof value.reset !== 'boolean' ||
      !(value.exitCode === null || Number.isInteger(value.exitCode))) {
    throw gatewayError('Phản hồi dữ liệu Windows không hợp lệ.');
  }
  return value;
}

function session(value) {
  if (!value || !sessionId.test(value.id) || value.provider !== 'shell' || value.kind !== 'agent' ||
      typeof value.name !== 'string' || typeof value.cwd !== 'string' || !['powershell', 'cmd'].includes(value.shell) ||
      value.backend !== 'windows-conpty' || !['running', 'stopped'].includes(value.status) ||
      typeof value.attachable !== 'boolean') throw gatewayError('Thông tin phiên Windows không hợp lệ.');
  return value;
}

// Kept separate from process creation for portable lifecycle/bridge contract tests.
export function windowsSessionAdapter(request, ensureOwner, closeBridge) {
  const viewers = new Set();
  let closed = false;
  const run = (type, fields) => closed ? Promise.reject(gatewayError('Đã đóng kết nối Windows.')) : request(type, fields);
  const checkId = id => {
    if (typeof id !== 'string' || !sessionId.test(id)) throw gatewayError('Không tìm thấy phiên Windows.', 404);
  };
  return {
    available: true,
    async list() {
      const rows = await run('list');
      if (!Array.isArray(rows) || rows.length > 8) throw gatewayError('Danh sách phiên Windows không hợp lệ.');
      return rows.map(session);
    },
    async create({ name, cwd, shell = 'powershell', provider = 'shell' }) {
      if (provider !== 'shell' || !['powershell', 'cmd'].includes(shell)) throw gatewayError('Windows chỉ hỗ trợ PowerShell hoặc CMD.', 400);
      if (typeof name !== 'string' || !name.trim() || [...name.trim()].length > 80 || typeof cwd !== 'string' || !isAbsolute(cwd)) {
        throw gatewayError('Cần tên từ 1 đến 80 ký tự và thư mục tuyệt đối cho phiên Windows.', 400);
      }
      await ensureOwner();
      return session(await run('create', { id: 'tm-' + randomUUID(), name: name.trim(), cwd, shell, createdAt: new Date().toISOString() }));
    },
    async remove(id) {
      checkId(id);
      return (await run('remove', { id })) === true;
    },
    async history(id) {
      checkId(id);
      const decoder = new StringDecoder('utf8');
      let cursor = 0, size = 0, text = '', requests = 0;
      do {
        requests++;
        const chunk = output(await run('read', { id, cursor }));
        if (chunk.reset) { size = 0; text = ''; decoder.end(); }
        cursor = chunk.cursor;
        if (!chunk.data) break;
        const bytes = Buffer.from(chunk.data, 'base64');
        size += bytes.length;
        text += decoder.write(bytes);
        if (chunk.exitCode !== null) break;
      } while (size < maxReplayBytes && requests < 64);
      return text + decoder.end();
    },
    async attach(id) {
      checkId(id);
      let first = output(await run('read', { id, cursor: 0 }));
      if (closed) throw gatewayError('Đã đóng kết nối Windows.');
      let cursor = 0, timer, detached = false, finished, decoder = new StringDecoder('utf8');
      const dataHandlers = new Set(), exitHandlers = new Set();
      function detach() {
        if (detached) return;
        detached = true;
        clearTimeout(timer); viewers.delete(detach);
        dataHandlers.clear(); exitHandlers.clear();
      }
      function finish(exitCode) {
        if (detached || finished !== undefined) return;
        const tail = decoder.end();
        if (tail) for (const fn of dataHandlers) fn(tail);
        finished = { exitCode };
        for (const fn of exitHandlers) fn(finished);
        detach();
      }
      function control(type, fields) {
        if (detached) throw gatewayError('Windows terminal đã ngắt kết nối.');
        run(type, { id, ...fields }).catch(() => finish(-1));
      }
      async function poll() {
        if (detached) return;
        try {
          const value = first || output(await run('read', { id, cursor }));
          first = undefined;
          if (detached) return;
          cursor = value.cursor;
          if (value.reset) {
            decoder = new StringDecoder('utf8');
            for (const fn of dataHandlers) fn('\x1bc');
          }
          const decoded = decoder.write(Buffer.from(value.data, 'base64'));
          if (decoded) for (const fn of dataHandlers) fn(decoded);
          if (value.exitCode !== null) { finish(value.exitCode); return; }
          timer = setTimeout(poll, value.data.length >= 16 * 1024 ? 0 : 35);
          timer.unref();
        } catch { finish(-1); }
      }
      viewers.add(detach);
      return {
        onData(fn) {
          const start = !detached && dataHandlers.size === 0;
          dataHandlers.add(fn);
          if (start) queueMicrotask(poll);
          return { dispose: () => dataHandlers.delete(fn) };
        },
        onExit(fn) {
          exitHandlers.add(fn);
          if (finished !== undefined) queueMicrotask(() => fn(finished));
          return { dispose: () => exitHandlers.delete(fn) };
        },
        write(data) { control('write', { data }); },
        resize(cols, rows) { control('resize', { cols, rows }); },
        kill: detach,
      };
    },
    close() {
      closed = true;
      for (const detach of viewers) detach();
      closeBridge();
    },
  };
}

export function windowsSessionsRequested(platform = process.platform, setting = process.env.HARBOR_WINDOWS_SESSIONS) {
  return platform === 'win32' && setting !== '0';
}

export async function probeWindowsSessions(binary, run = promisify(execFile)) {
  if (!binary) return false;
  try {
    const { stdout } = await run(binary, ['--windows-session-capabilities'], {
      windowsHide: true, encoding: 'utf8', timeout: 2500, maxBuffer: 4096, env: childEnv(),
    });
    const capabilities = JSON.parse(stdout);
    return capabilities?.runtime === 'windows-conpty' && capabilities.protocol === 1 && capabilities.windowsSessionsV1 === true;
  } catch { return false; }
}

export async function createWindowsSessions(dataDir, { enabled = windowsSessionsRequested() } = {}) {
  if (!enabled || process.platform !== 'win32') return { available: false, close() {} };
  const binary = nativeBinary('harbor-host');
  if (!await probeWindowsSessions(binary)) return { available: false, close() {} };
  const key = createHash('sha256').update(await realpath(dataDir)).digest('hex').slice(0, 32);
  let bridge, starting, disposed = false, sawOwner = false;
  const request = (type, fields) => {
    if (disposed) return Promise.reject(gatewayError('Đã đóng kết nối Windows.'));
    if (!bridge || bridge.closed) bridge = launchWindowsSessionBridge(binary, key);
    return bridge.request(type, fields);
  };
  function ensureOwner() {
    if (starting) return starting;
    starting = (async () => {
      try {
        const ready = await request('ping');
        if (ready?.protocol !== 1) throw gatewayError('Phiên bản dịch vụ Windows không khớp.');
        sawOwner = true; return;
      } catch (error) { if (error.code !== unavailable) throw error; }
      const owner = spawn(binary, ['--windows-session-owner', key], { detached: true, windowsHide: true, stdio: 'ignore', env: childEnv() });
      owner.on('error', () => {});
      owner.unref();
      for (let attempt = 0; attempt < 30; attempt++) {
        await wait(60);
        try {
          const ready = await request('ping');
          if (ready?.protocol !== 1) throw gatewayError('Phiên bản dịch vụ Windows không khớp.');
          sawOwner = true; return;
        } catch (error) { if (error.code !== unavailable) throw error; }
      }
      throw gatewayError('Không khởi động được dịch vụ phiên Windows.');
    })().finally(() => { starting = undefined; });
    return starting;
  }
  const adapter = windowsSessionAdapter(request, ensureOwner, () => { disposed = true; bridge?.close(); });
  const list = adapter.list;
  adapter.list = async () => {
    try { const rows = await list(); sawOwner = true; return rows; }
    catch (error) { if (error.code === unavailable && !sawOwner && !starting) return []; throw error; }
  };
  return adapter;
}
