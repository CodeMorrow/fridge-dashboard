import './dom-stub.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bucketByDay, keyOf, addKey, clockParts, fmtTime, evStartKey, evEndKey, eventsOn, dayLabel, longDate, dow } from '../src/util.js';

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

test('month buckets give exactly what asking day by day gives (multi-day, overnight, midnight, all-day, ordering)', () => {
  const events = [
    { id: 'a', allDay: true, start: '2026-10-12', end: '2026-10-15' }, // Oct 12, 13, 14
    { id: 'b', allDay: false, start: '2026-10-21T22:00:00-05:00', end: '2026-10-22T02:00:00-05:00' }, // overnight
    { id: 'c', allDay: false, start: '2026-10-22T00:00:00-05:00', end: '2026-10-22T01:00:00-05:00' }, // starts at midnight
    { id: 'd', allDay: false, start: '2026-10-21T23:00:00-05:00', end: '2026-10-22T00:00:00-05:00' }, // ends at midnight
    { id: 'e', allDay: true, start: '2026-10-22', end: '2026-10-23' },
    { id: 'f', allDay: false, start: '2026-10-22T09:00:00-05:00', end: '2026-10-22T10:00:00-05:00' },
    { id: 'g', allDay: false, start: '2026-11-01T01:30:00-05:00', end: '2026-11-01T01:30:00-05:00' }, // zero length, DST night
  ];
  const buckets = bucketByDay(events);
  for (let i = 0; i < 40; i++) {
    const k = addKey('2026-10-10', i);
    assert.deepEqual((buckets[k] || []).map((e) => e.id), eventsOn(events, k).map((e) => e.id), k);
  }
});
