import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setLanguage } from '../src/app/i18n.js';
import { getSessionMembers, renderSessionMemberRoster, readSessionMemberSettings, bindSessionMemberRoster } from '../src/features/teams/team-session-members.js';

const catalog = { agents: [{ id: 'one', name: 'Leader', provider: 'codex' }, { id: 'two', name: '<Worker>', provider: 'gemini', accessMode: 'ask-leader' }, { id: 'three', name: 'Third' }] };
const esc = value => String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
const configuration = { agentIds: ['one', 'two'], leaderId: 'one', members: [{ id: 'one', timeoutSeconds: 90, accessMode: 'default' }, { id: 'two', timeoutSeconds: 120, accessMode: 'full-access' }] };

test('session roster shows saved timeout, options and protected leader; running roster excludes other catalog agents', () => {
  setLanguage('en');
  const members = getSessionMembers({ ...configuration, configurationLocked: true }, catalog);
  assert.deepEqual(members.map(member => [member.id, member.timeoutSeconds]), [['one', 90], ['two', 120]]);
  assert.deepEqual(getSessionMembers(configuration, catalog).map(member => member.id), ['one', 'two', 'three']);
  const changedLeader = getSessionMembers({ ...configuration, members: [{ id: 'one', accessMode: 'full-access' }, { id: 'two', accessMode: 'default' }] }, { ...catalog, leaderId: 'two' });
  assert.equal(changedLeader.find(member => member.id === 'one').accessMode, 'default', 'former leader must not inherit the forced Full Access permission');
  const html = renderSessionMemberRoster({ members, initial: new Set(configuration.agentIds), leaderId: 'one', fixedLeader: 'one', editing: true, locked: true, esc, badge: () => '', providerNames: {} });
  assert.match(html, /Session members/);
  assert.match(html, /Timeout \(seconds\)/);
  assert.match(html, /session-member-provider-tile/);
  assert.match(html, /session-leader-label/);
  assert.match(html, /session-member-timeout-help"><summary aria-label="Timeout per agent turn in seconds/);
  assert.match(html, /id="session-member-timeout-0-hint" class="session-member-timeout-tooltip" role="tooltip"/);
  assert.match(html, /<label for="session-member-timeout-0"><svg/);
  assert.match(html, /id="session-member-timeout-0" type="number"[^>]+aria-describedby="session-member-timeout-0-hint"/);
  assert.match(html, /data-session-member-timeout value="90"/);
  assert.match(html, /data-session-member-timeout value="120"/);
  assert.match(html, /&lt;Worker&gt;/);
  assert.match(html, /name="sessionAgent" value="one" checked disabled/);
  assert.match(html, /data-session-member-membership disabled>Remove from session/);
  assert.doesNotMatch(html, /value="three"/);
  const created = renderSessionMemberRoster({ members: catalog.agents, initial: new Set(['one', 'two']), leaderId: 'one', fixedLeader: 'one', editing: false, locked: false, esc, badge: () => '', providerNames: {} });
  assert.match(created, /role="switch" class="session-switch"/);
  assert.match(created, /data-session-member-timeout value="1800" disabled/);
  assert.match(created, /data-session-member-access data-worker-access="ask-leader" value="ask-leader"/);
});

function row(id, checked, seconds, mode) {
  const input = Object.assign(new EventTarget(), { value: id, checked });
  const timeout = Object.assign(new EventTarget(), { value: String(seconds) });
  const access = Object.assign(new EventTarget(), { value: mode, dataset: { workerAccess: mode } });
  const button = Object.assign(new EventTarget(), { disabled: false, classList: { toggle() {} } });
  const marker = { hidden: false };
  const nodes = { '[name="sessionAgent"]': input, '[data-session-member-timeout]': timeout, '[data-session-member-access]': access, '[data-session-member-membership]': button, '[data-session-member-leader]': marker };
  return { input, timeout, access, button, marker, querySelector: key => nodes[key] };
}

test('removal respects leader and min 2, selected settings only, validates integer bounds and restores worker policy', () => {
  const leader = row('one', true, 150, 'default'), worker = row('two', true, 90, 'ask-leader'), third = row('three', true, 75, 'full-access');
  const form = Object.assign(new EventTarget(), { querySelectorAll: () => [leader, worker, third] });
  bindSessionMemberRoster(form, { getLeader: () => 'one', syncLeader() {} });
  assert.equal(leader.button.disabled, true); assert.equal(leader.access.value, 'full-access'); assert.equal(leader.access.disabled, true);
  assert.equal(worker.button.disabled, false); assert.equal(worker.access.value, 'ask-leader');
  third.button.dispatchEvent(new Event('click')); assert.equal(third.timeout.disabled, true); assert.equal(worker.button.disabled, true);
  assert.deepEqual(readSessionMemberSettings(form, 'one'), { one: { timeoutSeconds: 150, accessMode: 'full-access' }, two: { timeoutSeconds: 90, accessMode: 'ask-leader' } });
  for (const invalid of ['', '0', '1.5', '86401', 'NaN']) { worker.timeout.value = invalid; assert.equal(readSessionMemberSettings(form, 'one'), null); }
  worker.timeout.value = '86400'; assert.equal(readSessionMemberSettings(form, 'one').two.timeoutSeconds, 86400);
  third.button.dispatchEvent(new Event('click')); assert.equal(third.timeout.disabled, false); assert.equal(readSessionMemberSettings(form, 'one').three.accessMode, 'full-access');
});
