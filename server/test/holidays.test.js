import { test } from 'node:test';
import assert from 'node:assert/strict';
import { upcomingHolidays, calendarCountdowns, countdownsFor } from '../src/holidays.js';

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

const ev = (title, start, notes, allDay = false) => ({ title, start, notes, allDay });

test('calendar entries count down only when the notes say #countdown', () => {
  const events = [
    ev('Beach trip', '2026-12-10', 'Pack sunscreen #countdown', true),
    ev('Dentist', '2026-12-02T15:00:00.000Z', 'Bring card'),
    ev('Anniversary', '2026-12-05T01:00:00.000Z', '#Countdown'), // case does not matter; 01:00Z is still Dec 4 in Chicago
    ev('Nope', '2026-12-06', '#countdowns and more', true), // a different word
    ev('Old', '2026-11-20', '#countdown', true), // already past
    ev('Far', '2027-02-01', '#countdown', true), // beyond 30 days
    { title: 'No notes', start: '2026-12-03', allDay: true },
  ];
  assert.deepEqual(calendarCountdowns(events, '2026-11-30'), [{ label: 'Beach trip', date: '2026-12-10' }, { label: 'Anniversary', date: '2026-12-04' }]);
});

test('a repeating series counts down to its next occurrence only', () => {
  const events = [ev('Trash day', '2026-12-08', '#countdown', true), ev('Trash day', '2026-12-01', '#countdown', true), ev('Trash day', '2026-12-15', '#countdown', true)];
  assert.deepEqual(calendarCountdowns(events, '2026-11-30'), [{ label: 'Trash day', date: '2026-12-01' }]);
});

test('holidays and calendar entries are merged, nearest first', () => {
  const events = [ev('Beach trip', '2026-12-10', '#countdown', true)];
  assert.deepEqual(countdownsFor('2026-12-01', events).map((c) => c.label), ['Beach trip', 'Christmas']);
  assert.deepEqual(countdownsFor('2026-12-01', undefined).map((c) => c.label), ['Christmas']);
  const same = [ev("Sam's birthday", '2026-12-25', '#countdown', true)];
  assert.deepEqual(countdownsFor('2026-12-01', same).map((c) => c.label), ["Sam's birthday", 'Christmas']);
});

test('odd titles are fine as labels', () => {
  assert.deepEqual(calendarCountdowns([ev('constructor', '2026-12-02', '#countdown', true), ev('__proto__', '2026-12-03', '#countdown', true)], '2026-12-01').map((c) => c.label), ['constructor', '__proto__']);
});
