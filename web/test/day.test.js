import './dom-stub.js';
import { loadCalendar } from '../src/views/shared.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dayLayout } from '../src/views/day.js';

// Chicago is UTC-5 on Oct 22 2026
const ev = (title, start, end, more) => ({ title, start: start + '-05:00', end: end + '-05:00', ...more });
const K = '2026-10-22';

test('dayLayout: 7 AM-10 PM by default; side by side only where boxes overlap', () => {
  const r = dayLayout([ev('A', K + 'T09:00', K + 'T11:00'), ev('B', K + 'T10:00', K + 'T12:00'), ev('C', K + 'T16:00', K + 'T18:00')], K);
  assert.equal(r.h0, 420); assert.equal(r.h1, 1320);
  assert.deepEqual(r.boxes.map((x) => [x.e.title, x.col, x.cols]), [['A', 0, 2], ['B', 1, 2], ['C', 0, 1]]);
});

test('dayLayout: a short event is drawn a tap target tall, so the one right after it sits beside it', () => {
  const r = dayLayout([ev('A', K + 'T09:00', K + 'T09:15'), ev('B', K + 'T09:30', K + 'T10:30')], K);
  assert.ok(r.boxes[0].v - r.boxes[0].a >= (r.h1 - r.h0) * 56 / 560);
  assert.deepEqual(r.boxes.map((x) => x.cols), [2, 2]);
});

test('dayLayout: early and late events widen the scale; cut at midnight; all-day and whole-day trips go aside', () => {
  const r = dayLayout([
    ev('Late', K + 'T22:30', '2026-10-23T01:00'),
    ev('Early', '2026-10-21T23:00', K + 'T05:30'),
    ev('Trip', '2026-10-21T08:00', '2026-10-24T08:00'),
    { title: 'Picture day', allDay: true, start: K, end: '2026-10-23' },
  ], K);
  assert.equal(r.h0, 0); assert.equal(r.h1, 1440);
  assert.deepEqual(r.boxes.map((x) => [x.e.title, x.a, x.b]), [['Early', 0, 330], ['Late', 1350, 1440]]);
  assert.deepEqual(r.allDay.map((e) => e.title).sort(), ['Picture day', 'Trip']);
});

test('dayLayout: a short event in the last hour is drawn upward, inside the scale', () => {
  const r = dayLayout([ev('Late', K + 'T21:45', K + 'T22:00'), ev('Zero', K + 'T21:50', K + 'T21:50')], K);
  assert.equal(r.h1, 1320);
  r.boxes.forEach((x) => { assert.ok(x.top >= r.h0 && x.v <= r.h1, JSON.stringify([x.top, x.v])); assert.ok(x.v - x.top >= (r.h1 - r.h0) * 56 / 560 - 1e-9); });
  assert.deepEqual(r.boxes.map((x) => x.cols), [2, 2]);
});

test('loadCalendar: a "down" or stale read is due again in 30 s, a good one in 5 minutes', async () => {
  const real = globalThis.fetch;
  try {
    for (const [i, flags, due] of [[1, { down: true }, 30000], [2, { stale: true }, 30000], [3, {}, 300000]]) {
      globalThis.fetch = async () => new Response(JSON.stringify({ events: [], ...flags }));
      const p = {};
      loadCalendar(p, '2028-0' + i + '-01', '2028-0' + i + '-28');
      while (p.loading) await new Promise((r) => setTimeout(r, 1));
      const left = p.at + 300000 - Date.now();
      assert.ok(left > due - 5000 && left <= due, JSON.stringify(flags) + ' due in ' + left);
    }
  } finally { globalThis.fetch = real; }
});
