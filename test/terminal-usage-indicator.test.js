import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createTerminalUsage, terminalQuota } from '../apps/admin/src/features/terminals/terminal-usage.js';
import { getLanguage, setLanguage, locale } from '../apps/admin/src/app/i18n.js';

test('overall usage level follows the most constrained current limit', () => {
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

test('Antigravity account quota follows the selected model and a team member can use its session model', () => {
  const data = { provider: 'gemini', model: 'gemini-4-neon-high', windows: [
    { group: 'Gemini Models', label: '5 giờ', remainingPercent: 80 },
    { group: 'Gemini Models', label: '7 ngày', remainingPercent: 90 },
    { group: 'Claude and GPT models', label: '5 giờ', remainingPercent: 10 },
    { group: 'Claude and GPT models', label: '7 ngày', remainingPercent: 60 },
  ] };
  assert.equal(terminalQuota(data).remaining, 80);
  assert.equal(terminalQuota(data, undefined, 'claude-opus-5-5-high').remaining, 10);
  assert.equal(terminalQuota({ ...data, model: 'default' }).windows.length, 4);
  assert.equal(terminalQuota({ ...data, windows: data.windows.slice(2) }).remaining, null);
});

function element() {
  return { children: [], attributes: {}, setAttribute(name, value) { this.attributes[name] = value; }, append(...children) { this.children.push(...children); }, focus() { this.focused = true; } };
}

test('ring halves independently show five-hour usage above and weekly usage below, retreating toward the left', async t => {
  const previous = globalThis.document;
  globalThis.document = { createElement: element, addEventListener() {}, removeEventListener() {} };
  const root = { isConnected: true, dataset: {}, replaceChildren(...children) { this.children = children; } };
  let data;
  const usage = createTerminalUsage(async () => data);
  t.after(() => { usage.dispose(); if (previous === undefined) delete globalThis.document; else globalThis.document = previous; });
  const cases = [
    { windows: [{ label: '7 ngày', remainingPercent: 81 }, { label: '5 giờ', remainingPercent: 53 }], expected: [['medium', 53], ['good', 81]] },
    { windows: [{ label: '5 giờ', remainingPercent: 0 }, { label: '7 ngày', remainingPercent: 100 }], expected: [['low', 0], ['good', 100]] },
    { windows: [{ label: '5 giờ', remainingPercent: 15 }], expected: [['low', 15], ['unknown', null]] },
    { windows: [{ label: '5 giờ', remainingPercent: 80, expired: true }, { label: '7 ngày', remainingPercent: 101 }], manual: { remainingPercent: 60 }, expected: [['unknown', null], ['unknown', null]] },
    { windows: [{ group: 'Gemini Models', label: '5 giờ', remainingPercent: 80 }, { group: 'Claude and GPT models', label: '5 giờ', remainingPercent: 15 }, { group: 'Gemini Models', label: '7 ngày', remainingPercent: 90 }, { group: 'Claude and GPT models', label: '7 ngày', remainingPercent: 50 }], expected: [['low', 15], ['medium', 50]] },
  ];
  for (const [index, entry] of cases.entries()) {
    data = entry;
    usage.mount(root, { id: `halves-${index}`, kind: 'agent', provider: 'codex' });
    await new Promise(resolve => setImmediate(resolve));
    const halves = [...root.children[0].innerHTML.matchAll(/<g[^>]*data-window="([^"]+)" data-level="([^"]+)"[^>]*>(.*?)<\/g>/g)];
    assert.deepEqual(halves.map(half => half[1]), ['five-hour', 'weekly']);
    halves.forEach((half, halfIndex) => {
      const [level, remaining] = entry.expected[halfIndex];
      assert.equal(half[2], level);
      const paths = [...half[3].matchAll(/<path d="([^"]+)"[^>]*>/g)];
      assert.equal(paths.length, remaining > 0 ? 2 : 1, 'zero and unknown quotas have no colored foreground');
      if (remaining > 0) assert.match(paths[1][0], new RegExp(`stroke-dasharray="${remaining} 100"`));
      const [startX, startY, , , , , sweep, endX, endY] = paths[0][1].match(/[\d.]+/g).map(Number);
      assert.ok(startX < 12 && endX > 12, 'each arc starts on the left so its right end retreats as quota drops');
      assert.equal(startY, endY);
      assert.ok(halfIndex === 0 ? startY < 12 && sweep === 1 : startY > 12 && sweep === 0, 'five-hour arc curves above the center and weekly arc below');
    });
  }
});

test('usage popover separates source, limit values, reset details, credits, and management in both languages', async t => {
  const previous = globalThis.document, language = getLanguage();
  globalThis.document = { createElement: element, addEventListener() {}, removeEventListener() {} };
  const root = { isConnected: true, dataset: {}, classList: { toggle() {} }, replaceChildren(...children) { this.children = children; } };
  let data;
  const usage = createTerminalUsage(async () => data);
  t.after(() => { usage.dispose(); setLanguage(language); if (previous === undefined) delete globalThis.document; else globalThis.document = previous; });
  const resetAt = '2099-12-17T03:00:00Z', weeklyReset = '2099-12-20T09:30:00Z';
  const format = value => new Date(value).toLocaleString(locale(), { timeZoneName: 'short' });
  for (const lang of ['en', 'vi']) {
    setLanguage(lang);
    data = { source: 'CLI status line', windows: [{ label: '5 giờ', remainingPercent: 82, resetAt }, { label: '7 ngày', remainingPercent: 86, resetAt: weeklyReset }] };
    usage.mount(root, { id: lang, kind: 'agent', provider: 'codex' });
    await new Promise(resolve => setImmediate(resolve));
    const [source, fiveHour, weekly, credits, manage] = root.children[1].children;
    assert.equal(root.children[1].attributes.role, 'dialog');
    assert.equal(root.children[1].hidden, true);
    assert.equal(source.textContent, lang === 'en' ? 'Usage source: CLI status line' : 'Nguồn usage: CLI status line');
    assert.deepEqual(fiveHour.children.slice(0, 2).map(child => child.textContent), lang === 'en' ? ['5-hour limit', '82% left'] : ['Giới hạn 5 giờ', '82% còn lại']);
    assert.deepEqual(weekly.children.slice(0, 2).map(child => child.textContent), lang === 'en' ? ['Weekly limit', '86% left'] : ['Giới hạn tuần', '86% còn lại']);
    assert.equal(fiveHour.children[2].children[0].textContent, format(resetAt));
    assert.equal(weekly.children[2].children[0].textContent, format(weeklyReset));
    assert.deepEqual(credits.children.map(child => child.textContent), lang === 'en' ? ['Workspace credits', 'Unavailable'] : ['Credits workspace', 'Chưa khả dụng']);
    assert.equal(manage.textContent, lang === 'en' ? 'Manage usage' : 'Quản lý usage');
  }
  data = { manual: { remainingPercent: 40, resetAt } };
  usage.mount(root, { id: 'manual', kind: 'agent', provider: 'claude' });
  await new Promise(resolve => setImmediate(resolve));
  const manual = root.children[1].children;
  assert.equal(manual[0].textContent, 'Nguồn usage: Nhập tay');
  assert.deepEqual(manual[1].children.slice(0, 2).map(child => child.textContent), ['Nhập tay', '40% còn lại']);
  assert.equal(manual[1].children[2].children[0].textContent, format(resetAt));
  assert.equal(manual.length, 3, 'non-Codex providers do not show workspace credits');
  data = { windows: [{ label: '5 giờ', remainingPercent: 82 }] };
  usage.mount(root, { id: 'unknown-reset', kind: 'agent', provider: 'codex' });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(root.children[1].children[1].children[2].textContent, 'Chưa có thời gian reset');
});

test('usage popover toggles, dismisses outside or with Escape, and manages the current account', async t => {
  const previous = globalThis.document, language = getLanguage(), listeners = new Map(), managed = [];
  globalThis.document = { createElement: element, addEventListener: (name, callback) => listeners.set(name, callback), removeEventListener: name => listeners.delete(name) };
  setLanguage('en');
  t.mock.method(Date, 'now', () => Date.parse('2026-12-16T00:00:00Z'));
  const root = { isConnected: true, dataset: {}, classList: { toggle() {} }, replaceChildren(...children) { this.children = children; }, contains(target) { return target === this.children[0]; } };
  const usage = createTerminalUsage(async () => ({ windows: [{ label: '5 giờ', remainingPercent: 53, resetAt: '2026-12-16T02:51:00Z' }] }), accountId => managed.push(accountId));
  t.after(() => { usage.dispose(); setLanguage(language); if (previous === undefined) delete globalThis.document; else globalThis.document = previous; });
  usage.mount(root, { id: 'one', accountId: 'profile-one', kind: 'agent', provider: 'codex' });
  await new Promise(resolve => setImmediate(resolve));
  const trigger = root.children[0];
  trigger.onclick();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(root.children[0], trigger);
  assert.equal(trigger.attributes['aria-haspopup'], 'dialog');
  assert.equal(trigger.attributes['aria-expanded'], 'true');
  assert.equal(root.children[1].hidden, false);
  assert.equal(root.children[1].children[1].children[2].textContent, 'Resets in 2h 51m');
  trigger.onclick(); assert.equal(root.children[1].hidden, true);
  trigger.onclick(); listeners.get('pointerdown')({ target: {} }); assert.equal(root.children[1].hidden, true);
  trigger.onclick();
  let prevented = false;
  listeners.get('keydown')({ key: 'Escape', preventDefault() { prevented = true; } });
  assert.equal(prevented, true); assert.equal(root.children[1].hidden, true); assert.equal(trigger.focused, true);
  trigger.onclick(); root.children[1].children.at(-1).onclick();
  assert.deepEqual(managed, ['profile-one']); assert.equal(root.children[1].hidden, true);
  usage.mount(root, { id: 'two', accountId: 'profile-two', kind: 'agent', provider: 'claude' });
  await new Promise(resolve => setImmediate(resolve));
  root.children[0].onclick(); root.children[1].children.at(-1).onclick();
  assert.deepEqual(managed, ['profile-one', 'profile-two']);
  usage.dispose(); assert.equal(listeners.size, 0);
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
