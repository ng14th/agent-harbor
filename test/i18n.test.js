import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { ui, getLanguage, setLanguage, locale, localizeMetadata } from '../apps/admin/src/app/i18n.js';
import { renderTeamUsage } from '../apps/admin/src/features/teams/team-usage.js';
import { renderTeamFlow } from '../apps/admin/src/features/teams/team-flow.js';

const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
beforeEach(() => setLanguage('en'));

test('English is the default and the explicit Vietnamese choice restores source labels', () => {
  assert.equal(getLanguage(), 'en');
  assert.equal(locale(), 'en-US');
  assert.equal(ui('Hủy'), 'Cancel');
  setLanguage('vi');
  assert.equal(getLanguage(), 'vi');
  assert.equal(locale(), 'vi-VN');
  assert.equal(ui('Hủy'), 'Hủy');
});

test('local host name follows the selected language without renaming SSH profiles', () => {
  const local = { id: 'local', type: 'local', name: 'macOS - gốc', platform: 'darwin' };
  const ssh = { id: 'server-1', type: 'ssh', name: 'Linux - gốc' };
  assert.equal(localizeMetadata(local).name, 'macOS - host');
  assert.equal(localizeMetadata(ssh).name, 'Linux - gốc');
  setLanguage('vi');
  assert.equal(localizeMetadata({ ...local, name: 'macOS - gốc' }).name, 'macOS - gốc');
});

test('default agent account names stay English in both interfaces while custom names stay unchanged', () => {
  for (const language of ['en', 'vi']) {
    setLanguage(language);
    assert.equal(localizeMetadata({ id: 'mac-codex', provider: 'codex', system: true, name: 'Mặc định trên Mac' }).name, 'Default on Mac');
    assert.equal(localizeMetadata({ id: 'mac-claude', provider: 'claude', system: true, name: 'Mặc định trên máy chủ' }).name, 'Default on host');
    assert.equal(localizeMetadata({ id: 'mac-gemini', provider: 'gemini', system: true, name: 'Default on Mac' }).name, 'Default on Mac');
    assert.equal(localizeMetadata({ id: 'custom', system: false, name: 'Mặc định trên Mac' }).name, 'Mặc định trên Mac');
  }
});

test('source HTML is translated while interpolated names, prompts, code and paths stay literal', () => {
  const name = 'Tài khoản agents', prompt = 'Hủy: Đang chạy', path = '/tmp/Máy hiện tại/Hủy';
  const code = 'console.log("Đang chạy");';
  const translated = ui`<button title="Hủy">Hủy</button><strong>${name}</strong><p>${prompt}</p><code>${code}</code><pre>${path}</pre>`;
  assert.match(translated, /<button title="Cancel">Cancel<\/button>/);
  for (const value of [name, prompt, path, code]) assert.ok(translated.includes(value), value);
  assert.equal(ui`${'Hủy'}`, 'Hủy');
  setLanguage('vi');
  assert.equal(ui`<button>Hủy</button><strong>${name}</strong>`, `<button>Hủy</button><strong>${name}</strong>`);
});

test('localization preserves caller escaping and never interprets interpolated markup', () => {
  const supplied = '<img src=x onerror=alert(1)>Hủy & "Đang chạy"';
  const result = ui`<button>Hủy</button><span>${esc(supplied)}</span>`;
  assert.ok(result.includes(esc(supplied)));
  assert.doesNotMatch(result, /<img/);
  assert.match(result, /<button>Cancel<\/button>/);
});

test('English usage chrome leaves Vietnamese account and quota names unchanged', () => {
  const accountName = 'Tài khoản agents', agentName = 'Đang chạy';
  const html = renderTeamUsage([{ name: agentName, accountName, accountId: 'account', provider: 'codex' }], [{ accountId: 'account', windows: [{ label: 'Quota do người dùng đặt', remainingPercent: 42 }], accountTokens: { lifetimeTokens: 1234 } }], new Map(), esc);
  assert.ok(html.includes(accountName));
  assert.ok(html.includes(agentName));
  assert.ok(html.includes('Quota do người dùng đặt'));
  assert.match(html, /1,234/);
  assert.doesNotMatch(html, /Chưa có dữ liệu quota tự động|Token thống kê/);
});

test('English flow chrome preserves member identity and shared Vietnamese messages', () => {
  const message = 'Hủy: Đang chạy <script>console.log("Tài khoản agents")</script>';
  const run = { sessionId: 'tm-localization', name: 'Tài khoản agents', leaderId: 'leader', status: 'idle', members: [{ id: 'leader', name: 'Đang chạy', provider: 'codex' }, { id: 'worker', name: 'Hủy', provider: 'codex' }], agentSessions: [], messages: [{ kind: 'reply', agentId: 'worker', target: 'leader', text: message }] };
  const html = renderTeamFlow(run, [run], { node: 'agent:worker', message: 0 }, esc);
  assert.ok(html.includes('Đang chạy'));
  assert.ok(html.includes('Hủy'));
  assert.ok(html.includes(esc(message)));
  assert.doesNotMatch(html, /<script>/);
  assert.doesNotMatch(html, /Chưa ghi nhận lệnh khởi chạy|Chưa phân vai/);
});

test('browser preferences persist Vietnamese while unsupported stored languages fall back to English', async () => {
  const originalStorage = globalThis.localStorage;
  const values = new Map();
  globalThis.localStorage = { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, String(value)) };
  try {
    const fresh = await import('../apps/admin/src/app/i18n.js?preference-empty');
    assert.equal(fresh.getLanguage(), 'en');
    fresh.setLanguage('vi');
    assert.ok([...values.values()].includes('vi'));
    const restored = await import('../apps/admin/src/app/i18n.js?preference-vi');
    assert.equal(restored.getLanguage(), 'vi');
    for (const key of values.keys()) values.set(key, 'unsupported-language');
    const invalid = await import('../apps/admin/src/app/i18n.js?preference-invalid');
    assert.equal(invalid.getLanguage(), 'en');
  } finally {
    if (originalStorage === undefined) delete globalThis.localStorage;
    else globalThis.localStorage = originalStorage;
  }
});
