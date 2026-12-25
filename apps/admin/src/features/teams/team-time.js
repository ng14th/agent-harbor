import { locale } from '../../app/i18n.js';

const formats = new Map();

export function renderTeamTime(value, esc, { session = false } = {}) {
  if (typeof value !== 'string' || !value.trim()) return '';
  const timestamp = new Date(value);
  if (!Number.isFinite(timestamp.getTime())) return '';
  const language = locale();
  if (!formats.has(language)) formats.set(language, {
    day: new Intl.DateTimeFormat(language, { day: '2-digit', month: '2-digit' }),
    clock: new Intl.DateTimeFormat(language, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }),
    precise: new Intl.DateTimeFormat(language, { hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }),
    full: new Intl.DateTimeFormat(language, { dateStyle: 'medium', timeStyle: 'long', hourCycle: 'h23' }),
  });
  const { day, clock, precise, full } = formats.get(language);
  const shownDay = esc(day.format(timestamp));
  const label = session
    ? `<span class="session-stamp-clock">${esc(clock.format(timestamp))} · </span><span class="session-stamp-day">${shownDay}</span>`
    : esc(precise.format(timestamp)) + ' · ' + shownDay;
  return `<time class="team-timestamp${session ? ' workspace-session-time' : ''}" datetime="${timestamp.toISOString()}" title="${esc(full.format(timestamp))}">${label}</time>`;
}
