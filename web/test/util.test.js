import './dom-stub.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ageText, keyOf, addKey, clockParts, fmtTime, evStartKey, evEndKey, eventsOn, dayLabel, longDate, dow, gamesByDay, deg, monthLines } from '../src/util.js';

test('Chicago dates: the date changes at Chicago midnight, not UTC midnight', () => {
  assert.equal(keyOf(Date.parse('2026-10-22T04:30:00Z')), '2026-10-21'); // 11:30 PM CDT
  assert.equal(keyOf(Date.parse('2026-10-22T05:00:00Z')), '2026-10-22'); // midnight CDT
  assert.equal(keyOf(Date.parse('2026-11-02T05:59:00Z')), '2026-11-01'); // still 11:59 PM CDT? (CST starts 06:00Z): 23:59 CST on the 1st is 05:59Z on the 2nd
  assert.equal(addKey('2026-10-31', 1), '2026-11-01');
  assert.equal(addKey('2026-03-01', -1), '2026-02-28');
  assert.equal(dow('2026-10-21'), 3); // Wednesday
  assert.equal(dayLabel('2026-10-21'), 'Wed 21');
  assert.equal(longDate('2026-10-21'), 'Wednesday, October 21');
});

test('clock: midnight shows 12:00 AM (hour12:false reports 24), noon 12:00 PM, and times are Chicago times', () => {
  assert.deepEqual(clockParts(new Date('2026-10-22T05:00:00Z')), { t: '12:00', ap: 'AM' });
  assert.deepEqual(clockParts(new Date('2026-10-21T17:05:00Z')), { t: '12:05', ap: 'PM' });
  assert.equal(fmtTime(new Date('2026-10-22T02:42:00Z')), '9:42 PM');
});

test('events: all-day end is exclusive, timed events ending at midnight stay on their day', () => {
  const book = { allDay: true, start: '2026-10-07', end: '2026-10-08' };
  const brk = { allDay: true, start: '2026-10-12', end: '2026-10-15' };
  const late = { allDay: false, start: '2026-10-21T23:00:00-05:00', end: '2026-10-22T00:00:00-05:00' };
  const overnight = { allDay: false, start: '2026-10-21T22:00:00-05:00', end: '2026-10-22T02:00:00-05:00' };
  assert.equal(evEndKey(book), '2026-10-07');
  assert.equal(evEndKey(brk), '2026-10-14');
  assert.equal(evEndKey(late), '2026-10-21');
  assert.equal(evEndKey(overnight), '2026-10-22');
  assert.equal(evStartKey(overnight), '2026-10-21');
  assert.deepEqual(eventsOn([brk], '2026-10-14').length, 1);
  assert.deepEqual(eventsOn([brk], '2026-10-15').length, 0);
  assert.equal(eventsOn([late], '2026-10-22').length, 0);
  assert.equal(eventsOn([overnight], '2026-10-22').length, 1);
});

test('events on a day: all-day first, then by start time', () => {
  const a = { id: 'a', allDay: false, start: '2026-10-21T17:00:00-05:00', end: '2026-10-21T18:00:00-05:00' };
  const b = { id: 'b', allDay: false, start: '2026-10-21T09:00:00-05:00', end: '2026-10-21T10:00:00-05:00' };
  const c = { id: 'c', allDay: true, start: '2026-10-21', end: '2026-10-22' };
  assert.deepEqual(eventsOn([a, b, c], '2026-10-21').map((e) => e.id), ['c', 'b', 'a']);
});

test('game days: by local start day, lower priority first, schedule merged, unknown or missing teams ignored', () => {
  const teams = [{ id: 'packer', priority: 2 }, { id: 'husker', priority: 1 }];
  const ev = (team, start, end) => ({ team, allDay: false, start, end });
  const events = [
    ev('packer', '2026-10-31T19:15:00-05:00', '2026-10-31T22:30:00-05:00'),
    ev('husker', '2026-10-31T14:30:00-05:00', '2026-10-31T18:00:00-05:00'),
    ev('husker', '2026-10-24T19:00:00-05:00', '2026-10-24T22:30:00-05:00'), // 00:00Z on the 25th: still Saturday's game in Chicago
    ev('cubs', '2026-10-26T18:00:00-05:00', '2026-10-26T21:00:00-05:00'), // not a team of this display
    { allDay: false, start: '2026-10-27T18:00:00-05:00', end: '2026-10-27T19:00:00-05:00' }, // an ordinary event
  ];
  const schedule = [{ date: '2026-10-25', team: 'packer' }, { date: '2026-10-24', team: 'husker' }, { date: '2026-10-28', team: 'toString' }];
  assert.deepEqual(gamesByDay(events, teams, schedule), { '2026-10-31': ['husker', 'packer'], '2026-10-24': ['husker'], '2026-10-25': ['packer'] });
  assert.deepEqual(gamesByDay(events, [], schedule), {});
  assert.deepEqual(gamesByDay([], teams, [{ date: '2026-11-28', team: 'husker' }]), { '2026-11-28': ['husker'] }); // the fallback alone
});

test('out-of-date note: the real age of the data, not the time of the page', () => {
  const now = new Date('2026-10-21T17:00:00Z'); // noon Chicago
  assert.equal(ageText('2026-10-21T15:30:00Z', now), '10:30 AM');
  assert.equal(ageText('2026-10-19T14:05:00Z', now), 'Oct 19 9:05 AM');
  assert.equal(ageText(null, now), 'no data yet');
});

test('deg: a missing temperature is a dash, zero and negatives are real readings', () => {
  assert.deepEqual([null, undefined, 0, -3, 71].map(deg), ['–', '–', '0°', '-3°', '71°']);
});

test('monthLines: "+N more" takes a line of its own and is never cut off', () => {
  assert.deepEqual(monthLines(5, 0, 2), { shown: 2, more: 0 }); // fits, no "more"
  assert.deepEqual(monthLines(5, 0, 3), { shown: 1, more: 2 }); // 1 event + "+2 more" = 2 lines
  assert.deepEqual(monthLines(5, 1, 1), { shown: 1, more: 0 }); // game tag + one event
  assert.deepEqual(monthLines(5, 1, 2), { shown: 0, more: 2 }); // tag + "+2 more"
  assert.deepEqual(monthLines(5, 2, 3), { shown: 0, more: 0 }); // two tags fill the cell: neither fits
  assert.deepEqual(monthLines(6, 0, 1), { shown: 1, more: 0 }); // a 6-row month has one line
  assert.deepEqual(monthLines(6, 0, 2), { shown: 0, more: 2 });
  assert.deepEqual(monthLines(6, 1, 1), { shown: 0, more: 0 });
  assert.deepEqual(monthLines(4, 0, 4), { shown: 2, more: 2 }); // 4 rows: three lines
  assert.deepEqual(monthLines(5, 0, 0), { shown: 0, more: 0 });
});
