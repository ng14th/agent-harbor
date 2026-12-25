import { test } from 'node:test';
import assert from 'node:assert/strict';
import { renderTeamUsage, teamUsageAccounts } from '../apps/admin/src/features/teams/team-usage.js';
import { setLanguage } from '../apps/admin/src/app/i18n.js';

setLanguage('vi');

const esc = value => String(value ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
const agent = { name: 'Agent của team', accountId: 'clone', accountName: 'Tài khoản clone', provider: 'codex' };

test('usage renderer matches the resolved account ID and excludes other accounts', () => {
  const html = renderTeamUsage([agent], [
    { accountId: 'root', windows: [{ label: 'Quota gốc', remainingPercent: 99 }] },
    { accountId: 'other-team', windows: [{ label: 'Quota team khác', remainingPercent: 88 }] },
    { accountId: 'clone', provider: 'codex', windows: [{ label: '5 giờ', remainingPercent: 42 }], accountTokens: { lifetimeTokens: 1234 } },
  ], new Map(), esc);
  assert.match(html, /Agent của team/);
  assert.match(html, /42%/);
  assert.match(html, /1\.234/);
  assert.doesNotMatch(html, /Quota gốc|Quota team khác|99%|88%/);
});

test('missing usage stays unknown, while real zero usage is displayed as zero', () => {
  const unknown = renderTeamUsage([agent], [], new Map(), esc);
  assert.match(unknown, /Chưa có dữ liệu quota tự động/);
  assert.match(unknown, /<strong>—<\/strong>/);
  assert.doesNotMatch(unknown, /0%/);
  const zero = renderTeamUsage([agent], [{ accountId: 'clone', provider: 'codex', windows: [{ label: '5 giờ', remainingPercent: 0 }], tokens: { total_tokens: 0 } }], new Map(), esc);
  assert.match(zero, /<strong>0%<\/strong>/);
  assert.match(zero, /<strong>0<\/strong>/);
  assert.match(renderTeamUsage([], [], new Map(), esc), /Team chưa có agent/);
});

test('Claude token cache, manual figures, and independent errors retain their source labels', () => {
  const html = renderTeamUsage([{ ...agent, provider: 'claude' }], [{ accountId: 'clone', provider: 'claude', tokens: { models: { one: { inputTokens: 10, outputTokens: 20, cacheReadInputTokens: 30, cacheCreationInputTokens: 40 } } }, manual: { remainingPercent: 12, apiCostUsd: 2 } }], new Map([['clone', 'Không đọc được usage']]), esc);
  assert.match(html, /Tokens · cache Claude, có thể chưa cập nhật/);
  assert.match(html, /<strong>100<\/strong>/);
  assert.match(html, /Quota nhập tay/);
  assert.match(html, /Chi phí API · nhập tay: 2 \/ — USD/);
  assert.match(html, /Không đọc được usage/);
});

test('team usage escapes account, agent, quota source and error text', () => {
  const html = renderTeamUsage([{ ...agent, name: '<img onerror=x>', accountName: '<script>' }], [{ accountId: 'clone', windows: [{ label: '<script>', remainingPercent: 150 }], source: '<script>' }], new Map([['clone', '<script>']]), esc);
  assert.doesNotMatch(html, /<script>|<img/);
  assert.match(html, /&lt;script&gt;/);
  assert.match(html, /width:100%/);
});

test('team clones read root usage and errors, share one refresh target, and retain agent identity', () => {
  const agents = [agent, { ...agent, accountId: 'nested-clone', name: 'Agent thứ hai' }];
  const resolved = teamUsageAccounts(agents, [
    { id: 'root', name: 'Tài khoản cha' },
    { id: 'clone', sourceAccountId: 'root', rootAccountId: 'root' },
    { id: 'nested-clone', sourceAccountId: 'clone', rootAccountId: 'root' },
  ]);
  assert.deepEqual([...new Set(resolved.map(row => row.accountId))], ['root']);
  assert.equal(agents[0].accountId, 'clone');
  const html = renderTeamUsage(resolved, [
    { accountId: 'root', windows: [{ label: 'Quota cha', remainingPercent: 73 }] },
    { accountId: 'clone', windows: [{ label: 'Quota clone', remainingPercent: 12 }] },
  ], new Map([['root', 'Lỗi tài khoản cha']]), esc);
  assert.equal((html.match(/<strong>73%<\/strong>/g) || []).length, 2);
  assert.match(html, /Tài khoản cha/);
  assert.match(html, /Agent thứ hai/);
  assert.match(html, /Lỗi tài khoản cha/);
  assert.doesNotMatch(html, /Quota clone|12%/);
});

test('original and unlinked agent accounts keep their own usage target', () => {
  assert.deepEqual(teamUsageAccounts([agent], [{ id: 'clone', rootAccountId: 'clone', name: 'Tài khoản gốc' }])[0], { ...agent, accountName: 'Tài khoản gốc' });
  assert.deepEqual(teamUsageAccounts([agent], []), [agent]);
  const [missingParent] = teamUsageAccounts([agent], [{ id: 'clone', rootAccountId: 'missing-root' }]);
  assert.equal(missingParent.accountId, 'missing-root');
  const html = renderTeamUsage([missingParent], [{ accountId: 'clone', windows: [{ label: 'Quota clone', remainingPercent: 12 }] }], new Map(), esc);
  assert.doesNotMatch(html, /Quota clone|12%/);
});

test('Antigravity team quotas distinguish model groups sharing the same quota window', () => {
  const html = renderTeamUsage([{ ...agent, provider: 'gemini' }], [{ accountId: 'clone', provider: 'gemini', source: 'Quota trực tiếp từ Antigravity CLI', windows: [
    { group: 'Gemini Models', label: '5 giờ', remainingPercent: 72.5 },
    { group: 'Claude and GPT models', label: '5 giờ', remainingPercent: 0 },
  ] }], new Map(), esc);
  assert.match(html, /Gemini Models · 5 giờ/); assert.match(html, /Claude and GPT models · 5 giờ/);
  assert.match(html, /72,5%/); assert.match(html, />0%/); assert.match(html, /Quota trực tiếp từ Antigravity CLI/);
  assert.match(html, /Chưa có nguồn dữ liệu token/);
});

test('custom API billing modes show an unavailable subscription quota note rather than a login error, with tokens/manual quota retained', () => {
  const quotaError = 'Không đọc được quota trực tiếp từ Codex. Kiểm tra đăng nhập và kết nối.';
  for (const auth of [
    { authMode: 'api-key', connectionMode: 'cli' },
    { authMode: 'api-key', connectionMode: 'api' },
    { authMode: 'cli', connectionMode: 'cli', loginMethod: 'TOML API · chưa xác minh' },
    { authMode: 'cli', connectionMode: 'cli', loginMethod: 'JSON API · chưa xác minh' },
    { authMode: 'cli', connectionMode: 'cli', loginMethod: 'API key' },
  ]) {
    const [resolved] = teamUsageAccounts([agent], [{ id: 'clone', rootAccountId: 'root' }, { id: 'root', ...auth }]);
    const data = [{ accountId: 'root', provider: 'codex', windows: [], quotaError, tokens: { total_tokens: 19 }, manual: { remainingPercent: 24 } }];
    const html = renderTeamUsage([resolved], data, new Map(), esc);
    assert.match(html, /Quota gói đăng ký không khả dụng/);
    assert.doesNotMatch(html, /Kiểm tra đăng nhập|Chưa có nguồn quota tự động/);
    assert.match(html, /<strong>19<\/strong>/);
    assert.match(html, /Quota nhập tay/);
    const networkError = renderTeamUsage([resolved], data, new Map([['root', 'Mất kết nối máy chủ']]), esc);
    assert.match(networkError, /Mất kết nối máy chủ/);
  }
});

test('regular signed-in or unknown CLI keeps quota errors even for separately installed profiles; concrete quota is never discarded', () => {
  const data = [{ accountId: 'clone', provider: 'codex', quotaError: 'Lỗi đăng nhập', windows: [] }];
  for (const loginMethod of ['ChatGPT', 'Antigravity CLI', 'Thiếu token API trong hồ sơ riêng · cần cài lại CLI', undefined]) {
    const [resolved] = teamUsageAccounts([agent], [{ id: 'clone', authMode: 'cli', connectionMode: 'cli', loginMethod }]);
    const html = renderTeamUsage([resolved], data, new Map(), esc);
    assert.match(html, /Lỗi đăng nhập/);
    assert.doesNotMatch(html, /Quota gói đăng ký không khả dụng/);
  }
  const measured = renderTeamUsage([{ ...agent, authMode: 'api-key' }], [{ accountId: 'clone', windows: [{ label: '5 giờ', remainingPercent: 42 }] }], new Map(), esc);
  assert.match(measured, /42%/);
  assert.doesNotMatch(measured, /Quota gói đăng ký không khả dụng/);
});
