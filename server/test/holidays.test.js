import { test } from 'node:test';
import assert from 'node:assert/strict';
import { upcomingHolidays } from '../src/holidays.js';

const at = (today, days) => upcomingHolidays(today, days).map((h) => h.label + ' ' + h.date);

test('holidays land on the right dates (2026 and 2027)', () => {
  assert.deepEqual(at('2026-01-01', 365), [
    "New Year's Day 2026-01-01", "Valentine's Day 2026-02-14", 'Easter 2026-04-05', "Mother's Day 2026-05-10", 'Memorial Day 2026-05-25', "Father's Day 2026-06-21",
    'Fourth of July 2026-07-04', 'Labor Day 2026-09-07', 'Halloween 2026-10-31', 'Thanksgiving 2026-11-26', 'Christmas 2026-12-25', "New Year's Day 2027-01-01"]);
  assert.deepEqual(at('2027-03-01', 40), ['Easter 2027-03-28']);
});

test('only the next 30 days, today included, nearest first', () => {
  assert.deepEqual(at('2026-11-24', 30), ['Thanksgiving 2026-11-26']); // Christmas is 31 days out
  assert.deepEqual(at('2026-11-25', 30), ['Thanksgiving 2026-11-26', 'Christmas 2026-12-25']); // exactly 30 days out
  assert.deepEqual(at('2026-11-27', 30), ['Christmas 2026-12-25']);
  assert.deepEqual(at('2026-12-26', 30), ["New Year's Day 2027-01-01"]); // crosses the year
  assert.deepEqual(at('2026-12-25', 0), ['Christmas 2026-12-25']);
  assert.deepEqual(at('2026-03-01', 20), []);
});
