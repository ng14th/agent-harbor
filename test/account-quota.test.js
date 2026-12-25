import { test } from 'node:test';
import assert from 'node:assert/strict';
import { canReadAccountQuota, renderAccountQuota } from '../apps/admin/src/features/accounts/account-quota.js';
import { setLanguage } from '../apps/admin/src/app/i18n.js';

setLanguage('vi');

const esc = value => String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
const date = () => '13:44 08/12';

test('running originals and clones can read their own quota while authentication operations remain blocked', () => {
  const original = { id: 'root', provider: 'codex', installed: true, authMode: 'cli', status: 'logged-in', busy: true };
  const sessions = [{ accountId: 'root', kind: 'agent', status: 'running' }, { accountId: 'clone', kind: 'team', status: 'running' }];
  assert.equal(canReadAccountQuota(original, sessions), true);
  assert.equal(canReadAccountQuota({ ...original, provider: 'gemini' }, sessions), true);
  assert.equal(canReadAccountQuota({ ...original, id: 'clone' }, sessions), true);
  assert.equal(canReadAccountQuota(original, [...sessions, { accountId: 'clone', kind: 'check', status: 'running' }]), true);
  for (const kind of ['login', 'logout', 'check', 'install']) assert.equal(canReadAccountQuota(original, [{ accountId: 'root', kind, status: 'running' }]), false);
  assert.equal(canReadAccountQuota(original, [{ accountId: 'root', kind: 'logout', status: 'stopped', statusKnown: false }]), false);
  assert.equal(canReadAccountQuota(original, sessions, new Set(['root'])), false);
  for (const changed of [{ archivedAt: '2026-12-08' }, { installed: false }, { provider: 'claude' }, { authMode: 'api-key' }, { connectionMode: 'api' }, { status: 'logged-out' }]) assert.equal(canReadAccountQuota({ ...original, ...changed }, sessions), false);
});

test('account cards show only the five-hour and weekly quota with reset times, in that order', () => {
  const html = renderAccountQuota({ windows: [
    { label: '7 ngày', remainingPercent: 58, resetAt: '2026-12-10T06:44:00Z' },
    { label: '30 ngày', remainingPercent: 90 },
    { label: '5 giờ', remainingPercent: 38, resetAt: '2026-12-08T06:44:00Z' },
  ], source: 'Hidden source', accountTokens: { lifetimeTokens: 1234567 }, manual: { apiCostUsd: 123 } }, 'codex', esc, date);
  assert.equal((html.match(/<section/g) || []).length, 2);
  assert.ok(html.indexOf('5 giờ') < html.indexOf('7 ngày'));
  assert.match(html, /38%/); assert.match(html, /58%/);
  assert.equal((html.match(/13:44 08\/12/g) || []).length, 2);
  assert.doesNotMatch(html, /30 ngày|Hidden source|1234567|apiCost|<button/);
});

test('unknown quota is not invented and a real zero remains visible', () => {
  const missing = renderAccountQuota(null, 'codex', esc, date);
  assert.equal((missing.match(/<strong>—/g) || []).length, 2);
  assert.doesNotMatch(missing, /100%/);
  const zero = renderAccountQuota({ windows: [{ label: '5 giờ', remainingPercent: 0 }] }, 'codex', esc, date);
  assert.match(zero, /<strong>0%/);
  assert.match(zero, /Reset —/);
  assert.equal(renderAccountQuota(null, 'claude', esc, date), '');
  assert.equal(renderAccountQuota({ windows: [] }, 'gemini', esc, date), '');
});

test('quota widths are bounded and reset text is escaped', () => {
  const html = renderAccountQuota({ windows: [{ label: '5 giờ', remainingPercent: 140, resetAt: '2026-12-08T06:44:00Z' }, { label: '7 ngày', remainingPercent: -10, resetAt: '<img onerror=x>' }] }, 'codex', esc, () => '<img>');
  assert.match(html, /width:100%/); assert.match(html, /width:0%/);
  assert.match(html, /&lt;img&gt;/); assert.doesNotMatch(html, /<img/);
  assert.match(html, /Reset —/);
});

test('expired measurements retain the reset date and are marked stale', () => {
  const html = renderAccountQuota({ windows: [{ label: '5 giờ', remainingPercent: 12, resetAt: '2026-12-08T06:44:00Z', expired: true }] }, 'codex', esc, date);
  assert.match(html, /account-quota-window is-stale/); assert.match(html, /12%/);
  assert.match(html, /2026-12-08T06:44:00Z/);
});

test('Antigravity account quotas preserve model groups, real zeros and unknown reset times', () => {
  const html = renderAccountQuota({ windows: [
    { group: 'Gemini Models', label: '5 giờ', remainingPercent: 72.5, resetAt: '2099-12-26T14:23:04Z' },
    { group: 'Claude and GPT models', label: '5 giờ', remainingPercent: 0 },
    { group: '<script>', label: '7 ngày', remainingPercent: 90 },
  ] }, 'gemini', esc, date);
  assert.equal((html.match(/<section/g) || []).length, 3);
  assert.match(html, /Gemini Models · 5 giờ/); assert.match(html, /Claude and GPT models · 5 giờ/);
  assert.match(html, /72\.5%/); assert.match(html, />0%/); assert.match(html, /Reset —/);
  assert.match(html, /&lt;script&gt;/); assert.doesNotMatch(html, /<script>/);
});
