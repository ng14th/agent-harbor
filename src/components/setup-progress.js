import { ui } from '../app/i18n.js';

export const setupProgressMediaType = 'application/x-ndjson';
const labels = {
  validate: 'Kiểm tra cấu hình',
  'clone-profile': 'Clone hồ sơ agent',
  'link-profile': 'Liên kết hồ sơ gốc',
  'agent-role': 'Tạo vai trò và cấu hình agent',
  'prepare-profile': 'Chuẩn bị hồ sơ riêng',
  'prepare-resources': 'Chuẩn bị rules/skills',
  'sync-role-resources': 'Đồng bộ Agent.md và tài nguyên',
  'apply-config': 'Áp dụng cấu hình',
  'prepare-installation': 'Chuẩn bị cài CLI',
  'start-installer': 'Khởi chạy terminal cài CLI',
};

// The last result/error is the only terminal acknowledgement. A truncated
// stream is an unknown outcome, never a successful setup.
export async function readSetupResponse(response, onProgress) {
  if (!(response.headers.get('Content-Type') || '').startsWith(setupProgressMediaType)) return { body: await response.json(), status: response.status };
  if (!response.body) throw new Error(ui('Mất phản hồi tiến độ. Kiểm tra trạng thái trước khi thử lại.'));
  const reader = response.body.getReader(), decoder = new TextDecoder();
  let pending = '', outcome;
  const incomplete = () => new Error(ui('Mất phản hồi tiến độ. Kiểm tra trạng thái trước khi thử lại.'));
  function record(line) {
    if (!line.trim()) return;
    if (outcome) throw incomplete();
    let item; try { item = JSON.parse(line); } catch { throw incomplete(); }
    if (item.type === 'progress') {
      if (Object.hasOwn(labels, item.stage)) onProgress?.(item);
      return;
    }
    if (!Number.isInteger(item.status) || item.status < 200 || item.status > 599) throw incomplete();
    if (item.type === 'result' && item.status < 300 && Object.hasOwn(item, 'result')) outcome = { status: item.status, body: item.result };
    else if (item.type === 'error' && item.status >= 400 && typeof item.error === 'string') outcome = { status: item.status, body: { error: item.error } };
    else throw incomplete();
  }
  try {
    for (;;) {
      const { value, done } = await reader.read();
      pending += decoder.decode(value, { stream: !done });
      let end; while ((end = pending.indexOf('\n')) !== -1) { record(pending.slice(0, end)); pending = pending.slice(end + 1); }
      if (done) break;
    }
    if (pending.trim() || !outcome) throw incomplete();
    return outcome;
  } finally { reader.releaseLock(); }
}

export function createSetupProgress(before) {
  const panel = document.createElement('section'); panel.className = 'setup-progress'; panel.hidden = true;
  panel.setAttribute('aria-live', 'polite'); panel.setAttribute('role', 'status');
  const title = document.createElement('strong'); title.className = 'setup-progress-heading';
  const list = document.createElement('ol'); list.className = 'setup-progress-steps';
  panel.append(title, list); before.before(panel);
  let active, signature;
  function setState(row, state) { row.dataset.state = state; row.querySelector('.setup-progress-mark').textContent = state === 'done' ? '✓' : state === 'failed' ? '!' : ''; }
  function show(text) { title.textContent = text; panel.hidden = false; }
  return {
    start() { active = null; signature = null; list.replaceChildren(); show(ui('Đang xử lý…')); panel.dataset.state = 'running'; },
    step(event) {
      if (!Object.hasOwn(labels, event.stage)) return;
      const count = Number.isSafeInteger(event.current) && Number.isSafeInteger(event.total) && event.current >= 1 && event.total >= event.current ? ` (${event.current}/${event.total})` : '';
      const key = event.stage + count;
      if (key === signature) return;
      signature = key;
      if (active) setState(active, 'done');
      const row = document.createElement('li'), mark = document.createElement('span'), label = document.createElement('span');
      mark.className = 'setup-progress-mark'; mark.setAttribute('aria-hidden', 'true');
      label.textContent = ui(labels[event.stage]) + count;
      row.append(mark, label); setState(row, 'running'); list.append(row); active = row; list.scrollTop = list.scrollHeight;
    },
    finish() { if (active) setState(active, 'done'); show(ui('Đã hoàn tất yêu cầu.')); panel.dataset.state = 'done'; },
    fail() { if (active) setState(active, 'failed'); show(ui('Không hoàn tất yêu cầu.')); panel.dataset.state = 'failed'; },
  };
}
