import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate as nextTick } from 'node:timers/promises';
import { createTeamMemberUsage } from '../apps/admin/src/features/teams/team-member-usage.js';
import { getLanguage, setLanguage } from '../apps/admin/src/app/i18n.js';

function element(tag = 'div') {
  return {
    tagName: tag.toUpperCase(), children: [], attributes: {}, dataset: {}, style: {}, classList: { add() {} }, offsetWidth: 262, offsetHeight: 240,
    get childNodes() { return this.children; },
    getAttribute(key) { return this.attributes[key]; },
    querySelector(selector) {
      for (const child of this.children) {
        if (selector.startsWith('.') && child.className?.split(' ').includes(selector.slice(1))) return child;
        const nested = child.querySelector(selector); if (nested) return nested;
      }
      return null;
    },
    setAttribute(key, value) { this.attributes[key] = value; },
    append(...children) { children.forEach(child => { child.parent = this; this.children.push(child); }); },
    prepend(...children) { children.forEach(child => { child.parent = this; }); this.children.unshift(...children); },
    replaceChildren(...children) { this.children = []; this.append(...children); },
    showModal() { this.open = true; this.modalOpenCount = (this.modalOpenCount || 0) + 1; },
    close() { this.open = false; },
    remove() { if (this.parent) this.parent.children = this.parent.children.filter(child => child !== this); },
    contains(target) { return this === target || this.children.some(child => child.contains(target)); },
    focus() { this.focused = true; },
    getBoundingClientRect() { return { left: 36, right: 300, top: 100, bottom: 136 }; },
  };
}
function roster(ids) {
  const root = { isConnected: true };
  root.rows = ids.map(id => {
    const info = element(), trigger = element(), ring = element(); ring.append(trigger);
    return { dataset: { teamMember: id }, info, trigger, ring, get isConnected() { return root.isConnected; }, getBoundingClientRect: () => trigger.getBoundingClientRect(), querySelector: selector => selector === '.team-member-usage-trigger' ? trigger : selector === '.team-header-member-info' ? info : ring };
  });
  root.querySelectorAll = () => root.rows;
  return root;
}
const text = node => [node?.textContent || '', ...(node?.children || []).map(text)].join(' ');
function fixture(t, api, onManage, tokens = async () => ({ inputTokens: null, outputTokens: null })) {
  const previous = globalThis.document, language = getLanguage(), listeners = new Map();
  globalThis.document = {
    body: element(), documentElement: { clientWidth: 390, clientHeight: 640 }, createElement: element,
    addEventListener: (name, callback) => listeners.set(name, callback), removeEventListener: name => listeners.delete(name),
  };
  setLanguage('en');
  const usage = createTeamMemberUsage(path => path.startsWith('/team-runs/') ? tokens(path) : api(path), onManage);
  t.after(() => { usage.dispose(); setLanguage(language); if (previous === undefined) delete globalThis.document; else globalThis.document = previous; });
  return { usage, listeners, popup: () => document.body.children[0] };
}

test('agent names and rings open usage while late quota responses stay with their account', async t => {
  const calls = [], replies = new Map(), root = roster(['one', 'two']);
  const { usage, popup } = fixture(t, path => { calls.push(path); return new Promise(resolve => replies.set(path, resolve)); });
  usage.bind(root, [{ id: 'one', name: 'Codex agent', provider: 'codex', accountId: 'clone' }, { id: 'two', name: 'Claude agent', provider: 'claude', accountId: 'other/account' }], [{ id: 'clone', rootAccountId: 'parent' }], 'session');
  assert.deepEqual(calls, [], 'a hidden roster does not fetch usage');
  const [one, two] = root.rows;
  assert.equal(typeof one.info.onclick, 'function'); assert.equal(usage.opened, false);
  usage.setOpen(true);
  assert.deepEqual(calls, ['/accounts/parent/usage', '/accounts/other%2Faccount/usage']);
  assert.equal(one.ring.dataset.level, 'unknown');
  one.info.onclick();
  assert.equal(popup().attributes.role, 'dialog'); assert.match(text(popup()), /Loading usage/);
  assert.equal(popup().tagName, 'DIALOG'); assert.equal(popup().open, true);
  assert.equal(popup().className, 'terminal-usage-popover');
  one.trigger.onclick(); assert.equal(popup(), undefined);
  one.trigger.onclick(); assert.equal(calls.length, 2, 'reopening keeps pending requests');
  two.trigger.onclick(); assert.equal(one.trigger.attributes['aria-expanded'], 'false');
  replies.get('/accounts/parent/usage')({ windows: [{ label: '5 giờ', remainingPercent: 53 }] }); await nextTick();
  assert.doesNotMatch(text(popup()), /53%/); assert.equal(one.ring.dataset.level, 'medium');
  assert.match(one.trigger.innerHTML, /data-window="five-hour".*stroke-dasharray="53 100"/);
  replies.get('/accounts/other%2Faccount/usage')({ source: 'CLI status line', windows: [{ label: '5 giờ', remainingPercent: 0 }, { label: '7 ngày', remainingPercent: 81, resetAt: '2099-01-01T00:00:00Z' }] }); await nextTick();
  assert.equal(popup().modalOpenCount, 1, 'live refresh updates the same open dialog');
  assert.match(text(popup()), /5-hour limit 0% left/); assert.match(text(popup()), /Weekly limit 81% left/);
  assert.match(text(popup()), /Usage source: CLI status line/);
  assert.equal(two.ring.dataset.level, 'low');
  assert.match(two.trigger.innerHTML, /data-window="weekly".*stroke-dasharray="81 100"/);
  one.trigger.onclick();
  assert.match(text(popup()), /53% left/); assert.match(text(popup()), /Workspace credits/);
  assert.equal(calls.length, 2, 'fresh usage is reused');
});

test('token totals belong to the selected member and team session even when agents share one account', async t => {
  const replies = new Map(), calls = [], root = roster(['one', 'two']);
  const { usage, popup, listeners } = fixture(t, async () => ({ windows: [] }), undefined, path => { calls.push(path); return new Promise(resolve => replies.set(path, resolve)); });
  const members = [{ id: 'one', name: 'First', accountId: 'same' }, { id: 'two', name: 'Second', accountId: 'same' }];
  usage.bind(root, members, [], 'session/one'); usage.setOpen(true);
  assert.deepEqual(calls, [], 'session totals are read when a member is selected');
  root.rows[0].info.onclick();
  root.rows[1].info.onclick();
  const first = '/team-runs/session%2Fone/agents/one/usage', second = '/team-runs/session%2Fone/agents/two/usage';
  replies.get(first)({ inputTokens: 999999, outputTokens: 888888 }); await nextTick();
  assert.doesNotMatch(text(popup()), /999,999|888,888/);
  replies.get(second)({ sessionName: 'Saved session', inputTokens: 12345, outputTokens: 0, lastCall: { inputTokens: 100, outputTokens: 10, cachedInputTokens: 80, uncachedInputTokens: 20 }, configuration: { role: 'member', model: 'saved-model', effort: 'high', accessMode: 'ask-leader' } }); await nextTick();
  assert.match(text(popup()), /Second/); assert.match(text(popup()), /Input tokens 12,345/); assert.match(text(popup()), /Output tokens 0/);
  assert.match(text(popup()), /Role Member/); assert.match(text(popup()), /Model\s+saved-model/);
  assert.match(text(popup()), /Effort\s+high/); assert.match(text(popup()), /Permissions Ask leader/);
  assert.match(text(popup()), /Session: Saved session/); assert.match(text(popup()), /Shared account quota/);
  assert.match(text(popup()).replace(/\s+/g, ' '), /Latest model call Input tokens 100 Output tokens 10 Input read from cache 80 Input outside cache 20/);
  assert.match(text(popup()), /Session tokens accumulate across calls/);
  let prevented = false; listeners.get('keydown')({ key: 'Escape', preventDefault() { prevented = true; } });
  assert.equal(prevented, true); assert.equal(root.rows[1].info.focused, true);
  usage.bind(root, members, [], 'session/two'); root.rows[1].info.onclick();
  assert.doesNotMatch(text(popup()), /12,345/);
  replies.get('/team-runs/session%2Ftwo/agents/two/usage')({ inputTokens: 77, outputTokens: 8, partial: true }); await nextTick();
  assert.match(text(popup()), /Input tokens 77/); assert.match(text(popup()), /incomplete/i);
  assert.doesNotMatch(text(popup()), /Latest model call/);
});

test('clones share pending usage, refresh after one minute, and closing the roster hides its popup', async t => {
  let now = 100_000, calls = 0, resolve;
  t.mock.method(Date, 'now', () => now);
  const root = roster(['one', 'two']);
  const { usage, popup } = fixture(t, () => { calls++; return new Promise(done => { resolve = done; }); });
  usage.bind(root, [{ id: 'one', accountId: 'clone-one' }, { id: 'two', accountId: 'clone-two' }], [{ id: 'clone-one', rootAccountId: 'parent' }, { id: 'clone-two', rootAccountId: 'parent' }], 'session');
  usage.setOpen(true); assert.equal(calls, 1);
  resolve({ windows: [{ label: '5 giờ', remainingPercent: 70 }] }); await nextTick();
  assert.equal(root.rows[0].ring.dataset.level, 'good'); assert.equal(root.rows[1].ring.dataset.level, 'good');
  root.rows[1].trigger.onclick(); assert.match(text(popup()), /70% left/);
  now += 60_000; usage.setOpen(true); assert.equal(calls, 2);
  resolve({ windows: [{ label: '5 giờ', remainingPercent: 60 }] }); await nextTick();
  assert.match(text(popup()), /60% left/);
  usage.setOpen(false); assert.equal(popup(), undefined); assert.equal(usage.opened, false);
  usage.setOpen(true); assert.equal(calls, 2);
});

test('ring popup dismisses outside or with Escape, keeps actions clickable, and fits a phone viewport', async t => {
  const root = roster(['one']), managed = [];
  const { usage, popup, listeners } = fixture(t, async () => ({ windows: [{ label: '5 giờ', remainingPercent: 85 }] }), id => managed.push(id));
  usage.bind(root, [{ id: 'one', accountId: 'account', provider: 'codex' }], [], 'session');
  usage.setOpen(true); await nextTick();
  document.documentElement.clientWidth = 320; document.documentElement.clientHeight = 480;
  root.rows[0].trigger.getBoundingClientRect = () => ({ left: 280, right: 310, top: 400, bottom: 436 });
  root.rows[0].trigger.onclick();
  assert.equal(popup().open, true); assert.equal(popup().style.left, undefined, 'modal placement is independent of the agent trigger');
  const manage = popup().children.at(-1);
  assert.equal(usage.contains(manage), true);
  listeners.get('pointerdown')({ target: manage }); assert.equal(usage.opened, true);
  manage.onclick(); assert.deepEqual(managed, ['account']); assert.equal(usage.opened, false);
  root.rows[0].trigger.onclick(); listeners.get('pointerdown')({ target: {} }); assert.equal(usage.opened, false);
  root.rows[0].trigger.onclick();
  let prevented = false;
  listeners.get('keydown')({ key: 'Escape', preventDefault() { prevented = true; } });
  assert.equal(prevented, true); assert.equal(usage.opened, false); assert.equal(root.rows[0].trigger.focused, true);
  root.rows[0].info.onclick();
  const dismiss = popup().children[0].children.at(-1);
  assert.equal(dismiss.attributes['aria-label'], 'Close');
  dismiss.onclick();
  assert.equal(usage.opened, false); assert.equal(root.rows[0].info.focused, true);
  root.rows[0].info.onclick();
  const modal = popup(); let stopped = false;
  modal.onpointerdown({ target: modal, clientX: 0, clientY: 0, preventDefault() {}, stopPropagation() { stopped = true; } });
  assert.equal(stopped, true); assert.equal(usage.opened, false); assert.equal(modal.open, false);
  usage.dispose(); assert.equal(listeners.size, 0);
});

test('unknown usage and API errors remain explicit, with no markup interpolation or false zero quota', async t => {
  let calls = 0;
  const root = roster(['one', 'unlinked']);
  const { usage, popup } = fixture(t, async () => { calls++; throw new Error('<private error>'); });
  usage.bind(root, [{ id: 'one', accountId: 'account' }, { id: 'unlinked' }], [], 'session');
  usage.setOpen(true); await nextTick();
  root.rows[0].trigger.onclick();
  assert.match(text(popup()), /Quota data is unavailable/); assert.match(text(popup()), /<private error>/);
  assert.equal(popup().children.find(child => child.className?.includes('error')).innerHTML, undefined);
  assert.doesNotMatch(text(popup()), /0%/); assert.equal(root.rows[0].ring.dataset.level, 'unknown');
  root.rows[1].trigger.onclick(); assert.match(text(popup()), /no account/); assert.equal(calls, 1);
});

test('session replacement and disposal ignore old responses and remove portaled dialogs', async t => {
  const replies = new Map(), calls = [], old = roster(['one']), next = roster(['two']);
  const { usage, popup } = fixture(t, path => { calls.push(path); return new Promise(resolve => replies.set(path, resolve)); });
  usage.bind(old, [{ id: 'one', accountId: 'old' }], [], 'old-session'); usage.setOpen(true);
  old.rows[0].trigger.onclick();
  usage.bind(next, [{ id: 'two', accountId: 'new' }], [], 'new-session');
  replies.get('/accounts/old/usage')({ windows: [{ label: '5 giờ', remainingPercent: 99 }] }); await nextTick();
  assert.equal(old.rows[0].trigger.attributes['aria-expanded'], 'false'); assert.equal(popup(), undefined);
  assert.equal(next.rows[0].ring.dataset.level, 'unknown');
  usage.dispose(); replies.get('/accounts/new/usage')({ windows: [{ label: '5 giờ', remainingPercent: 90 }] }); await nextTick();
  assert.equal(popup(), undefined); assert.equal(calls.length, 2);
});
