import { randomBytes } from 'node:crypto';
import { pipeline } from 'node:stream/promises';

const maxResource = 6 * 1024 * 1024;
const fail = (message, status = 400) => Object.assign(new Error(message), { status });
export function previewTarget(value, blockedPorts = []) {
  let url;
  try { url = new URL(value); } catch { throw fail('Nhập URL web local, ví dụ http://localhost:5173/.'); }
  const port = Number(url.port || (url.protocol === 'https:' ? 443 : 80));
  if (url.protocol !== 'http:' || !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) || url.username || url.password || !Number.isInteger(port) || port < 1024 || port > 65535 || blockedPorts.includes(port)) throw fail('Preview hỗ trợ HTTP localhost trên port 1024–65535, khác port Agent Harbor.');
  return { port, path: url.pathname + url.search + url.hash };
}

export async function openPreviewResource(input, blockedPorts = [], signal) {
  const { port } = previewTarget(`http://127.0.0.1:${input.port}/`, blockedPorts);
  if (typeof input.path !== 'string' || !input.path.startsWith('/') || input.path.startsWith('//') || /[\0\r\n\\]/.test(input.path) || input.path.length > 8192 || !['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'].includes(input.method)) throw fail('Yêu cầu preview không hợp lệ.');
  const target = new URL(input.path, `http://127.0.0.1:${port}`);
  if (target.hostname !== '127.0.0.1' || Number(target.port) !== port) throw fail('Yêu cầu preview không hợp lệ.');
  const body = input.body ? Buffer.from(input.body, 'base64') : undefined;
  if (body?.length > 1024 * 1024) throw fail('Yêu cầu preview vượt 1 MB.');
  try {
    const response = await fetch(target, { method: input.method, headers: { Accept: input.accept || '*/*', ...(input.userAgent ? { 'User-Agent': input.userAgent } : {}), ...(input.contentType ? { 'Content-Type': input.contentType } : {}) }, ...(body && !['GET', 'HEAD'].includes(input.method) ? { body } : {}), redirect: 'manual', signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(20_000)]) : AbortSignal.timeout(20_000) });
    const contentType = response.headers.get('content-type') || 'application/octet-stream';
    const location = response.headers.get('location');
    const length = Number(response.headers.get('content-length'));
    const metadata = { status: response.status, contentType, location };
    // Unknown/decompressed lengths and content that needs rewriting stay buffered,
    // so we can reject oversized responses *before* sending any preview bytes.
    if (signal && input.method === 'GET' && response.status === 200 && !location &&
        !response.headers.get('content-encoding') && Number.isSafeInteger(length) && length > 0 &&
        length <= maxResource && binaryPreviewType(contentType)) {
      return { ...metadata, length, stream: response.body };
    }
    const chunks = []; let size = 0;
    for await (const chunk of response.body || []) {
      size += chunk.length;
      if (size > maxResource) throw fail('Tài nguyên preview vượt 6 MB.', 413);
      chunks.push(chunk);
    }
    return { ...metadata, bytes: Buffer.concat(chunks, size) };
  } catch (error) {
    if (error.status) throw error;
    throw fail('Không kết nối được web local. Khởi động dev server trong terminal rồi kiểm tra port.', 502);
  }
}

export function binaryPreviewType(type) {
  return typeof type === 'string' && /^(?:image\/(?:png|jpeg|gif|webp|avif|bmp|x-icon)|font\/(?:woff2?|ttf|otf)|application\/octet-stream)(?:;|$)/i.test(type);
}

// Keep the legacy companion endpoint and its JSON contract unchanged.
export async function readPreviewResource(input, blockedPorts = []) {
  const { bytes, ...metadata } = await openPreviewResource(input, blockedPorts);
  return { ...metadata, body: bytes.toString('base64') };
}

export function rewritePreview(content, type, prefix, port) {
  if (!/(?:text\/html|javascript|text\/css|image\/svg\+xml)/i.test(type)) return content;
  let source = content.toString('utf8');
  source = source.replace(new RegExp(`https?://(?:localhost|127\\.0\\.0\\.1|\\[::1\\]):${port}(?=[/"'\\s]|$)`, 'g'), prefix.slice(0, -1));
  // Keep root-relative assets and module imports inside the selected server tunnel.
  source = source.replace(/(["'`])\/(?!\/)([^"'`\s<>]*)/g, (match, quote, path) => path.startsWith(prefix.slice(1)) ? match : quote + prefix + path);
  source = source.replace(/url\(\s*\/(?!\/)([^)\s]*)/g, (_match, path) => 'url(' + prefix + path);
  return Buffer.from(source);
}

export function installWebPreview(app, { requireLogin, loggedInToken, authorized, sessionFor, servers, blockedPorts }) {
  const grants = new Map();
  app.post('/api/session-tools/:id/preview', requireLogin, async (req, res) => {
    try {
      const target = previewTarget(req.body?.url, blockedPorts);
      const serverId = req.headers['x-harbor-server'] || 'local';
      if (serverId === 'local') {
        if (!sessionFor(req.params.id)) throw fail('Không tìm thấy phiên.', 404);
      } else {
        if (typeof serverId !== 'string' || !servers.get(serverId)) throw fail('Không tìm thấy máy chủ.', 404);
        const context = await servers.request(serverId, { path: '/api/session-tools/' + encodeURIComponent(req.params.id) + '/context', method: 'GET' });
        if (context.status !== 200) throw fail(context.body.error || 'Không tìm thấy phiên.', context.status);
      }
      for (const [token, grant] of grants) if (grant.until < Date.now() || !authorized(grant.login)) grants.delete(token);
      if (grants.size >= 64) throw fail('Đóng preview cũ trước khi mở thêm.', 429);
      const token = randomBytes(32).toString('hex');
      grants.set(token, { ...target, serverId, sessionId: req.params.id, login: loggedInToken(req), until: Date.now() + 60 * 60_000 });
      res.json({ url: '/preview/' + token + target.path, token });
    } catch (error) { res.status(error.status || 400).json({ error: error.message }); }
  });
  app.delete('/api/session-previews/:token', requireLogin, (req, res) => { grants.delete(req.params.token); res.json({ ok: true }); });
  app.use('/preview/:token', async (req, res) => {
    const grant = grants.get(req.params.token);
    if (!grant || grant.until < Date.now() || !authorized(grant.login)) return res.status(401).send('Preview expired. Return to terminal and reopen preview.');
    const prefix = '/preview/' + req.params.token + '/';
    res.removeHeader('X-Frame-Options');
    res.set({ 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type', 'Content-Security-Policy': "sandbox allow-scripts allow-forms allow-modals allow-downloads; frame-ancestors 'self'; base-uri 'self'", 'Referrer-Policy': 'no-referrer' });
    if (req.method === 'OPTIONS') return res.sendStatus(204);
    const controller = new AbortController();
    res.once('close', () => { if (!res.writableFinished) controller.abort(); });
    try {
      const chunks = []; let size = 0;
      for await (const chunk of req) { size += chunk.length; if (size > 1024 * 1024) throw fail('Yêu cầu preview vượt 1 MB.', 413); chunks.push(chunk); }
      const input = { port: grant.port, path: req.url, method: req.method, accept: req.headers.accept, userAgent: req.headers['user-agent'], contentType: req.headers['content-type'], ...(size ? { body: Buffer.concat(chunks).toString('base64') } : {}) };
      let result;
      if (grant.serverId === 'local') {
        if (!sessionFor(grant.sessionId)) throw fail('Không tìm thấy phiên.', 404);
        result = await openPreviewResource(input, blockedPorts, process.env.HARBOR_PREVIEW_STREAM !== '0' ? controller.signal : undefined);
      } else {
        if (process.env.HARBOR_PREVIEW_STREAM !== '0' && input.method === 'GET') {
          result = await servers.preview(grant.serverId, grant.sessionId, input, controller.signal);
        }
        // Only a missing capability may fall back. Never repeat a started fetch.
        if (!result) {
          const response = await servers.request(grant.serverId, { path: '/api/session-tools/' + encodeURIComponent(grant.sessionId) + '/preview-resource', method: 'POST', body: input });
          if (response.status !== 200) throw fail(response.body.error || 'Không kết nối được preview.', response.status);
          result = response.body;
        }
      }
      if (result.location) {
        const target = new URL(result.location, `http://127.0.0.1:${grant.port}${req.url}`);
        if (!['localhost', '127.0.0.1', '[::1]'].includes(target.hostname) || target.protocol !== 'http:' || Number(target.port) !== grant.port) throw fail('Preview không chuyển hướng ra ngoài web local.');
        res.setHeader('Location', prefix + target.pathname.slice(1) + target.search + target.hash);
      }
      res.status(result.status).type(result.contentType);
      if (result.stream) {
        res.setHeader('Content-Length', result.length);
        await pipeline(result.stream, res, { signal: controller.signal });
      } else {
        res.send(rewritePreview(result.bytes ?? Buffer.from(result.body, 'base64'), result.contentType, prefix, grant.port));
      }
    } catch (error) {
      controller.abort();
      if (res.headersSent || res.destroyed) return res.destroy();
      res.removeHeader('Content-Length');
      res.status(error.status || 502).type('text/plain').send(error.message);
    }
  });
}
