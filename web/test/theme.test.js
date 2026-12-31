import './dom-stub.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { S } from '../src/store.js';
import { wantDark, games, isGame, personAttrs, visibleTo } from '../src/theme.js';

const at = (iso) => new Date(iso);
const withSun = () => { S.profile = { theme: { source: 'sun', fallback: { darkStart: '21:00', darkEnd: '06:00' } } }; S.st = { weather: { daily: [{ date: '2026-10-21', sunrise: '2026-10-21T07:30', sunset: '2026-10-21T18:15' }] } }; };

test('dark between sunset and sunrise, light in between (times are Chicago times)', () => {
  withSun();
  assert.equal(wantDark(at('2026-10-21T11:00:00Z')), true); // 6:00 AM CDT, before 7:30 sunrise
  assert.equal(wantDark(at('2026-10-21T12:45:00Z')), false); // 7:45 AM
  assert.equal(wantDark(at('2026-10-21T22:00:00Z')), false); // 5:00 PM
  assert.equal(wantDark(at('2026-10-21T23:30:00Z')), true); // 6:30 PM, after 6:15 sunset
});

test('with no sun data for the day, the fallback hours apply, including across midnight', () => {
  S.profile = { theme: { source: 'sun', fallback: { darkStart: '21:00', darkEnd: '06:00' } } };
  S.st = { weather: { daily: [] } };
  assert.equal(wantDark(at('2026-10-22T03:00:00Z')), true); // 10 PM
  assert.equal(wantDark(at('2026-10-22T09:00:00Z')), true); // 4 AM
  assert.equal(wantDark(at('2026-10-22T13:00:00Z')), false); // 8 AM
  assert.equal(wantDark(at('2026-10-22T20:00:00Z')), false); // 3 PM
  S.profile = { theme: { source: 'clock', fallback: { darkStart: '20:00', darkEnd: '07:00' } } };
  assert.equal(wantDark(at('2026-10-22T01:30:00Z')), true); // 8:30 PM, clock source ignores sun times
});

test('with no weather section at all, the theme still works from the fallback hours', () => {
  S.profile = { theme: { source: 'sun', fallback: { darkStart: '21:00', darkEnd: '06:00' } } };
  S.st = {};
  assert.equal(wantDark(at('2026-10-22T03:00:00Z')), true);
  assert.equal(wantDark(at('2026-10-22T20:00:00Z')), false);
});

test('a team without colors in gameDay is ignored, and one without a priority ranks last', () => {
  const ev = (team) => ({ team, allDay: false, start: '2026-10-31T14:00:00-05:00', end: '2026-10-31T17:00:00-05:00' });
  const gd = { color: '#000000' };
  S.profile = { teams: [{ id: 'bulls', priority: 1 }, { id: 'packer' }, { id: 'husker', priority: 2 }], gameDay: { packer: gd, husker: gd } };
  assert.deepEqual(games([ev('bulls'), ev('packer'), ev('husker')]), { '2026-10-31': ['husker', 'packer'] });
  assert.equal(isGame(ev('bulls')), false);
  assert.equal(isGame(ev('packer')), true);
});

test('person colors: a calendar listed in "people" gets its stripe, any case; others and a bad entry get none', () => {
  const c = { light: '#000000', dark: '#FFFFFF' };
  S.profile = { people: [{ calendar: 'Family', ...c }, null, {}, { calendar: 'Mary' }, { calendar: 'John', ...c }] };
  assert.deepEqual(personAttrs({ calendarName: 'JOHN' }, 'ev'), { class: 'ev pp', style: '--pc:var(--p1)' }); // index among the usable entries, as applyTheme sets them
  assert.deepEqual(personAttrs({ calendarName: 'Mary' }, 'ev'), { class: 'ev' }); // no colors: no stripe, no shifted padding
  S.profile = { people: {} };
  assert.deepEqual(personAttrs({ calendarName: 'Family' }, 'ev'), { class: 'ev' });
  assert.deepEqual(personAttrs({ calendarName: 'Huskers' }, 'ev'), { class: 'ev' });
  S.profile = {};
  assert.deepEqual(personAttrs({ calendarName: 'Family' }, 'ev'), { class: 'ev' });
});

test('person colors: a shared event gets one stripe per person, in "people" order, side by side', () => {
  const c = { light: '#000000', dark: '#FFFFFF' };
  S.profile = { people: [{ calendar: 'Family', ...c }, { calendar: 'John', ...c }, { calendar: 'Mary', ...c }] };
  assert.deepEqual(personAttrs({ calendarName: 'John', calendars: ['John', 'Family'] }, 'ev'),
    { class: 'ev pm', style: '--st:linear-gradient(to right,var(--p0) 0px,var(--p0) 4px,transparent 4px,transparent 7px,var(--p1) 7px,var(--p1) 11px,transparent 11px,transparent 14px);--sw:11px' });
  assert.match(personAttrs({ calendarName: 'Mary', calendars: ['Mary', 'John', 'Family'] }, 'ev').style, /--sw:18px$/);
  assert.deepEqual(personAttrs({ calendarName: 'John', calendars: ['John', 'Huskers'] }, 'ev'), { class: 'ev pp', style: '--pc:var(--p1)' }); // only one is a person
});

test('visibleTo: an event is hidden only when every calendar it is on belongs to another person', () => {
  const p = (calendar) => ({ calendar, light: '#000000', dark: '#ffffff' });
  S.profile = { people: [p('Family'), p('John'), p('Mary')] };
  const ev = (title, calendarName, more) => ({ title, calendarName, ...more });
  const events = [ev('own', 'john'), ev('other', 'Mary'), ev('family', 'Family'), ev('team', 'Husker_football', { team: 'husker' }),
    ev('unlisted', 'School'), ev('both', 'Mary', { calendars: ['Mary', 'John'] }), ev('mary and family', 'Mary', { calendars: ['Mary', 'Family'] })];
  assert.deepEqual(visibleTo(events, 'John').map((e) => e.title), ['own', 'family', 'team', 'unlisted', 'both', 'mary and family']);
  assert.equal(visibleTo(events, null), events);
  assert.equal(visibleTo(events, 'Gone'), events); // removed from "people" while picked
});
