import assert from 'node:assert/strict';
import test from 'node:test';
import { setLanguage } from '../apps/admin/src/app/i18n.js';
import { renderTeamPauseNotice, renderTerminalPauseNotice } from '../apps/admin/src/components/session-pause-notice.js';

test('Team and Agent use the same pause banner, with localized text', () => {
  for (const [language, team, agent] of [
    ['vi', /Team đã tạm dừng/, /Đã tạm dừng phiên/],
    ['en', /The team is paused/, /Session paused/],
  ]) {
    setLanguage(language);
    for (const status of ['paused', 'stopped', 'hibernated']) {
      const banner = renderTeamPauseNotice({ status, canContinue: true });
      assert.match(banner, /class="session-pause-notice" role="status"/);
      assert.match(banner, team);
    }
    const banner = renderTerminalPauseNotice('hibernated');
    assert.match(banner, /class="session-pause-notice" role="status"/);
    assert.match(banner, agent);
  }
});

test('pause banner distinguishes pending pause from a paused session', () => {
  setLanguage('en');
  assert.match(renderTeamPauseNotice({ status: 'pausing', canContinue: true }), /Waiting for the current agent turn/);
  for (const status of ['running', 'idle', 'failed', 'completed', 'archived']) {
    assert.equal(renderTeamPauseNotice({ status, canContinue: true }), '');
    assert.equal(renderTerminalPauseNotice(status), '');
  }
  assert.equal(renderTerminalPauseNotice('stopped'), '');
  assert.equal(renderTeamPauseNotice({ status: 'stopped', canContinue: false }), '');
  assert.equal(renderTeamPauseNotice({ status: 'stopped', canContinue: true, preview: true }), '');
});
