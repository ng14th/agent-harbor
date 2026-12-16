import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createTerminalUsage, terminalQuota } from '../src/features/terminals/terminal-usage.js';
import { getLanguage, setLanguage, locale } from '../src/app/i18n.js';

test('usage ring uses the most constrained current limit and changes color at the requested levels', () => {
  const usage = remaining => ({ windows: [{ label: '5 giờ', remainingPercent: remaining }, { label: '7 ngày', remainingPercent: 96 }] });
  assert.equal(terminalQuota(usage(77)).level, 'good');
  assert.equal(terminalQuota(usage(50)).level, 'medium');
  assert.equal(terminalQuota(usage(20)).level, 'low');
  assert.equal(terminalQuota(usage(0)).remaining, 0);
  assert.equal(terminalQuota(usage(77)).remaining, 77);
});

test('missing, expired, and invalid quota stay unknown rather than appearing empty or full', () => {
  for (const usage of [null, { windows: [] }, { windows: [{ remainingPercent: 100, expired: true }] }, { windows: [{ remainingPercent: 50, resetAt: '2020-01-01T00:00:00Z' }] }, { windows: [{ remainingPercent: -1 }, { remainingPercent: NaN }] }]) {
    assert.equal(terminalQuota(usage).remaining, null);
    assert.equal(terminalQuota(usage).level, 'unknown');
  }
});

test('manual quota is a labeled fallback; a current provider measurement takes precedence', () => {
  const manual = { remainingPercent: 40 };
  assert.equal(terminalQuota({ manual }).manual, manual);
  assert.equal(terminalQuota({ manual }).level, 'medium');
  const quota = terminalQuota({ manual, windows: [{ remainingPercent: 75 }] });
  assert.equal(quota.remaining, 75); assert.equal(quota.manual, null);
});

test('usage tooltip pairs each limit with its reset time in both languages, including manual and unknown resets', async t => {
  const previous = globalThis.document, language = getLanguage();
  globalThis.document = { createElement: () => ({ children: [], setAttribute() {}, append(child) { this.children.push(child); } }), addEventListener() {}, removeEventListener() {} };
  const root = { isConnected: true, dataset: {}, classList: { toggle() {} }, replaceChildren(...children) { this.children = children; } };
  let data;
  const usage = createTerminalUsage(async () => data);
  t.after(() => { usage.dispose(); setLanguage(language); if (previous === undefined) delete globalThis.document; else globalThis.document = previous; });
  const resetAt = '2099-12-17T03:00:00Z', weeklyReset = '2099-12-20T09:30:00Z';
  const format = value => `Reset · ${new Date(value).toLocaleString(locale(), { timeZoneName: 'short' })}`;
  for (const lang of ['en', 'vi']) {
    setLanguage(lang);
    data = { windows: [{ label: '5 giờ', remainingPercent: 82, resetAt }, { label: '7 ngày', remainingPercent: 86, resetAt: weeklyReset }] };
    usage.mount(root, { id: lang, kind: 'agent', provider: 'codex' });
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(root.children[1].children.map(row => row.textContent), [lang === 'en' ? '5 hours · 82% remaining' : '5 giờ · 82% còn lại', format(resetAt), lang === 'en' ? '7 days · 86% remaining' : '7 ngày · 86% còn lại', format(weeklyReset)]);
  }
  data = { manual: { remainingPercent: 40, resetAt } };
  usage.mount(root, { id: 'manual', kind: 'agent', provider: 'claude' });
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(root.children[1].children.map(row => row.textContent), ['Nhập tay · 40% còn lại', format(resetAt)]);
  data = { windows: [{ label: '5 giờ', remainingPercent: 82 }] };
  usage.mount(root, { id: 'unknown-reset', kind: 'agent', provider: 'codex' });
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(root.children[1].children.map(row => row.textContent), ['5 giờ · 82% còn lại', 'Reset · —']);
});

test('an open terminal refreshes its usage and color, skips hidden views, and stops polling on disposal', async t => {
  const previous = globalThis.document, listeners = new Map();
  globalThis.document = { hidden: false, createElement: () => ({ setAttribute() {}, append() {} }), addEventListener: (name, callback) => listeners.set(name, callback), removeEventListener: name => listeners.delete(name) };
  let tick, cleared = false, now = 100_000, remaining = 77, calls = 0, hidden = false;
  t.mock.method(globalThis, 'setInterval', callback => { tick = callback; return 42; });
  t.mock.method(globalThis, 'clearInterval', id => { assert.equal(id, 42); cleared = true; });
  t.mock.method(Date, 'now', () => now);
  const root = { isConnected: true, dataset: {}, classList: { toggle() {} }, replaceChildren() {}, closest: () => hidden };
  const usage = createTerminalUsage(async () => { calls++; return { windows: [{ remainingPercent: remaining }] }; });
  t.after(() => { usage.dispose(); if (previous === undefined) delete globalThis.document; else globalThis.document = previous; });
  usage.mount(root, { id: 'one', kind: 'agent', provider: 'codex' });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(root.dataset.level, 'good');
  now += 60_000; remaining = 50; tick();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(calls, 2); assert.equal(root.dataset.level, 'medium');
  now += 60_000; remaining = 10; hidden = true; tick();
  assert.equal(calls, 2);
  hidden = false; document.hidden = true; tick(); assert.equal(calls, 2);
  document.hidden = false; listeners.get('visibilitychange')();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(calls, 3); assert.equal(root.dataset.level, 'low');
  usage.dispose(); tick();
  assert.equal(calls, 3); assert.equal(cleared, true); assert.equal(listeners.size, 0);
});

for (const provider of ['codex', 'claude', 'gemini']) test(`${provider} session usage falls back to its own account on an older server`, async t => {
  const previous = globalThis.document;
  globalThis.document = { createElement: () => ({ setAttribute() {}, append() {} }), addEventListener() {}, removeEventListener() {} };
  const calls = [];
  const root = { isConnected: true, dataset: {}, classList: { toggle() {} }, replaceChildren() {} };
  const usage = createTerminalUsage(async path => {
    calls.push(path);
    if (path.startsWith('/sessions/')) throw Object.assign(new Error('Missing route'), { code: 'API_NOT_FOUND' });
    return { windows: [{ remainingPercent: 85 }] };
  });
  t.after(() => { usage.dispose(); if (previous === undefined) delete globalThis.document; else globalThis.document = previous; });
  usage.mount(root, { id: 'test-session', kind: 'agent', provider, accountId: 'custom-profile' });
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(calls, ['/sessions/test-session/usage', '/accounts/custom-profile/usage']);
  assert.equal(root.dataset.level, 'good');
});
