import './dom-stub.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bucketByDay, addKey, eventsOn } from '../src/util.js';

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
