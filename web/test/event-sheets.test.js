import './dom-stub.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { repeatChoices, timeKey } from '../src/views/sheets.js';

test('repeatChoices: "all" only on the day the instance was first given; "one" never to another person', () => {
  const ev = { rid: '2026-10-23T02:00:00.000Z' }; // Thu Oct 22, 9 PM CDT: the next day in UTC
  assert.deepEqual(repeatChoices(ev, false, '2026-10-22'), { one: true, all: true });
  assert.deepEqual(repeatChoices(ev, false, '2026-10-23'), { one: true, all: false }); // a new day: just this one
  assert.deepEqual(repeatChoices(ev, true, '2026-10-22'), { one: false, all: true }); // another person: the whole series
  assert.deepEqual(repeatChoices({ rid: '2026-10-22' }, false, '2026-10-22'), { one: true, all: true }); // an all-day series
});

test('timeKey: the warning before "All of them" follows a change of time, length or all-day, not of name, person or day', () => {
  const d = { title: 'Soccer', who: 'John', day: '2026-10-22', allDay: false, s: 1050, e: 1110, len: 1 };
  const t0 = timeKey(d);
  assert.equal(timeKey({ ...d, title: 'Soccer!', who: 'Mary', day: '2026-10-29' }), t0);
  assert.notEqual(timeKey({ ...d, s: 1080, e: 1140 }), t0); // later, same length
  assert.notEqual(timeKey({ ...d, e: 1125 }), t0); // 15 min longer
  assert.notEqual(timeKey({ ...d, allDay: true }), t0);
  assert.notEqual(timeKey({ ...d, allDay: true, len: 2 }), timeKey({ ...d, allDay: true }));
});
