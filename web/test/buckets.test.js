import './dom-stub.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bucketByDay, addKey, eventsOn } from '../src/util.js';

test('filtering before bucketing (as the week view does) matches filtering each day after eventsOn', () => {
  const events = [
    { id: 'a', allDay: false, start: '2026-10-12T18:00:00-05:00', end: '2026-10-12T20:00:00-05:00', team: 'x' },
    { id: 'b', allDay: true, start: '2026-10-12', end: '2026-10-14' },
    { id: 'c', allDay: false, start: '2026-10-12T09:00:00-05:00', end: '2026-10-12T10:00:00-05:00' },
  ];
  const keep = (e) => !e.team;
  const buckets = bucketByDay(events.filter(keep), '2026-10-10', '2026-10-16');
  for (let i = 0; i < 7; i++) {
    const k = addKey('2026-10-10', i);
    assert.deepEqual((buckets[k] || []).map((e) => e.id), eventsOn(events, k).filter(keep).map((e) => e.id), k);
  }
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
    { id: 'h', allDay: true, start: '2026-08-20', end: '2026-12-16' }, // months long, began before the window
    { id: 'i', allDay: false, start: '2026-06-01T09:00:00-05:00', end: '2027-01-01T09:00:00-06:00' }, // timed, outlasts the window
    { id: 'j', allDay: true, start: '2026-05-01', end: '2026-10-12' }, // ended the day before the window
  ];
  const buckets = bucketByDay(events, '2026-10-10', addKey('2026-10-10', 39));
  assert.equal(Object.keys(buckets).every((k) => k >= '2026-10-10' && k <= addKey('2026-10-10', 39)), true, 'nothing outside the window');
  for (let i = 0; i < 40; i++) {
    const k = addKey('2026-10-10', i);
    assert.deepEqual((buckets[k] || []).map((e) => e.id), eventsOn(events, k).map((e) => e.id), k);
  }
});
