import { test } from 'node:test';
import assert from 'node:assert/strict';
import { renderTeamUsage } from '../src/team-usage.js';

const esc = value => String(value ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
const agent = { name: 'Agent của team', accountId: 'clone', accountName: 'Tài khoản clone', provider: 'codex' };

test('team usage matches exact account IDs and excludes other teams and root account quota', () => {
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
