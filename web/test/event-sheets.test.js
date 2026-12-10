import './dom-stub.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { repeatChoices } from '../src/views/sheets.js';

test('repeatChoices: "all" only on the day the instance was first given; "one" never to another person', () => {
  const ev = { rid: '2026-10-23T02:00:00.000Z' }; // Thu Oct 22, 9 PM CDT: the next day in UTC
  assert.deepEqual(repeatChoices(ev, false, '2026-10-22'), { one: true, all: true });
  assert.deepEqual(repeatChoices(ev, false, '2026-10-23'), { one: true, all: false }); // a new day: just this one
  assert.deepEqual(repeatChoices(ev, true, '2026-10-22'), { one: false, all: true }); // another person: the whole series
  assert.deepEqual(repeatChoices({ rid: '2026-10-22' }, false, '2026-10-22'), { one: true, all: true }); // an all-day series
});
