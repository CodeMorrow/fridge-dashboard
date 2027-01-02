import './dom-stub.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ageText, keyOf, addKey, clockParts, fmtTime, evStartKey, evEndKey, eventsOn, dayLabel, longDate, dow, gamesByDay, deg, monthLines, gameStarts, dayEntries, cardLines, monthCell, cardTimes, gameSports } from '../src/util.js';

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

test('gameStarts: the earliest timed start per team per day; all-day and team-less events have none', () => {
  const ev = (start, team, allDay) => ({ start, team, allDay: !!allDay });
  const r = gameStarts([
    ev('2026-10-24T19:00:00-05:00', 'husker'), ev('2026-10-24T14:00:00-05:00', 'husker'), // two kickoffs: the earlier
    ev('2026-10-25T12:00:00-05:00', 'packer'), ev('2026-10-25T10:30:00-05:00'), // not a game
    ev('2026-10-31', 'husker', true), // all day
  ]);
  assert.deepEqual(r, { '2026-10-24|husker': '2026-10-24T14:00:00-05:00', '2026-10-25|packer': '2026-10-25T12:00:00-05:00' });
  assert.deepEqual(gameStarts(), {});
});

test('dayEntries: games and events in time order; all-day and untimed games first, a game before an event at the same minute', () => {
  const ev = (title, start, allDay) => ({ title, start, allDay: !!allDay });
  const k = '2026-10-24';
  const evs = [ev('Birthday party', '2026-10-24T14:00:00-05:00'), ev('Farmers market', '2026-10-24T09:00:00-05:00'), ev('Holiday', k, true)];
  const kick = { [k + '|husker']: '2026-10-24T11:30:00-05:00' };
  const name = (x) => x.game || x.ev.title;
  assert.deepEqual(dayEntries(k, evs, ['husker'], kick).map(name), ['Holiday', 'Farmers market', 'husker', 'Birthday party']); // a game in the middle of the day
  assert.deepEqual(dayEntries(k, evs, ['husker', 'packer'], kick).map(name), ['packer', 'Holiday', 'Farmers market', 'husker', 'Birthday party']); // packer has no time: first
  assert.deepEqual(dayEntries(k, [ev('Same minute', '2026-10-24T11:30:00-05:00')], ['husker'], kick).map(name), ['husker', 'Same minute']);
  assert.deepEqual(dayEntries(k, [], [], {}), []);
});

test('cardLines: games always show, the earliest events fill the rest, "+N more" counts only events', () => {
  const g = (id) => ({ game: id }), e = (t) => ({ ev: { title: t } });
  const names = (r) => r.shown.map((x) => x.game || x.ev.title);
  assert.deepEqual(names(cardLines([e('a'), e('b'), e('c')])), ['a', 'b', 'c']); // 3 events fit
  assert.equal(cardLines([e('a'), e('b'), e('c'), e('d')]).hidden, 1); // 4 events: 3 show, +1
  assert.deepEqual(names(cardLines([e('a'), g('h'), e('b'), e('c')])), ['a', 'h', 'b', 'c']); // game + 3 events fit (4 lines)
  const late = cardLines([e('a'), e('b'), e('c'), g('h')].concat(e('d'))); // a late game among 4 events
  assert.deepEqual(names(late), ['a', 'b', 'h']); assert.equal(late.hidden, 2); // 3 lines: the game keeps its place, the earliest events fill the rest
  const two = cardLines([e('a'), g('p'), e('b'), g('h'), e('c')]); // two games and 3 events
  assert.deepEqual(names(two), ['a', 'p', 'h']); assert.equal(two.hidden, 2);
  assert.deepEqual(names(cardLines([g('p'), g('h'), g('x'), g('y')])), ['p', 'h', 'x', 'y']); // four games: all show, no "more"
  assert.deepEqual(cardLines([]), { shown: [], hidden: 0 });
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

test('dayEntries: an unreadable time counts as unknown, not as a broken sort', () => {
  const k = '2026-10-24', ev = (title, start) => ({ title, start, allDay: false });
  const names = dayEntries(k, [ev('Bad', 'nonsense'), ev('Late', '2026-10-24T14:00:00-05:00')], ['husker'], { [k + '|husker']: 'also nonsense' }).map((x) => x.game || x.ev.title);
  assert.deepEqual(names, ['husker', 'Bad', 'Late']);
});

test('monthCell: games always show, events fill the room in time order with them, the rest is "+N more"', () => {
  const k = '2026-10-24', ev = (title, start, allDay) => ({ title, start, allDay: !!allDay });
  const evs = [ev('Ten', '2026-10-24T10:00:00-05:00'), ev('Holiday', k, true), ev('Evening', '2026-10-24T19:00:00-05:00')];
  const kick = { [k + '|husker']: '2026-10-24T12:00:00-05:00' };
  const name = (x) => x.game || x.ev.title;
  const c = monthCell(4, k, evs, ['husker'], kick); // 3 lines: the game and two events
  assert.deepEqual(c.lines.map(name), ['Holiday', 'husker']);
  assert.equal(c.more, 2);
  const d = monthCell(4, k, evs.slice(0, 2), ['husker'], kick); // all fit: all-day, 10:00, then the 12:00 game
  assert.deepEqual(d.lines.map(name), ['Holiday', 'Ten', 'husker']);
  assert.equal(d.more, 0);
  assert.deepEqual(monthCell(5, k, evs, ['husker', 'packer'], {}).lines.map(name), ['husker', 'packer']); // tags fill the cell: no events, no "more"
  // a 6-row month: one entry shows as it is; more than one, games counted, is only "N events"
  const one = monthCell(6, k, evs.slice(0, 1), [], {});
  assert.deepEqual([one.lines.map(name), one.more, one.all], [['Ten'], 0, undefined]);
  assert.deepEqual(monthCell(6, k, [], ['husker'], kick).lines.map(name), ['husker']);
  for (const [e, g] of [[evs.slice(0, 2), []], [[], ['husker', 'packer']], [evs.slice(0, 1), ['husker']], [evs, ['husker']]])
    assert.deepEqual(monthCell(6, k, e, g, kick), { lines: [], more: e.length + g.length, all: true });
});

test('wallTime: a Chicago day and minutes become the right instant, across daylight saving and past midnight', async () => {
  const { wallTime } = await import('../src/util.js');
  assert.equal(wallTime('2026-10-22', 16 * 60).toISOString(), '2026-10-22T21:00:00.000Z'); // CDT
  assert.equal(wallTime('2026-12-01', 9 * 60).toISOString(), '2026-12-01T15:00:00.000Z'); // CST
  assert.equal(wallTime('2026-11-01', 12 * 60).toISOString(), '2026-11-01T18:00:00.000Z'); // the fall-back day, after the change
  assert.equal(wallTime('2026-03-08', 9 * 60 + 15).toISOString(), '2026-03-08T14:15:00.000Z'); // the spring-forward day
  assert.equal(wallTime('2026-10-22', 24 * 60 + 30).toISOString(), '2026-10-23T05:30:00.000Z'); // 12:30 AM the next day
});

test('cardTimes: AM/PM only on the first time and where it switches', () => {
  assert.deepEqual(cardTimes(['All day', '9:00 AM', '11:30 AM', null, '5:00 PM', '5:30 PM', '7:00 PM']), ['All day', '9:00 AM', '11:30', null, '5:00 PM', '5:30', '7:00']);
  assert.deepEqual(cardTimes(['7:00 PM']), ['7:00 PM']);
  assert.deepEqual(cardTimes(['11:30 AM', '12:00 PM', '12:30 PM', '12:00 AM', undefined]), ['11:30 AM', '12:00 PM', '12:30', '12:00 AM', undefined]); // noon, and back to AM
  assert.deepEqual(cardTimes([]), []);
});

test('gamesByDay: two feeds of one team rank by the feed that plays that day', () => {
  const teams = [{ id: 'husker', priority: 1 }, { id: 'packer', priority: 2 }];
  const ev = (team, teamRank) => ({ team, teamRank, start: '2026-11-22', allDay: true });
  assert.deepEqual(gamesByDay([ev('husker', 3), ev('packer', 2)], teams)['2026-11-22'], ['packer', 'husker']); // basketball ranks below
  assert.deepEqual(gamesByDay([ev('husker', 3), ev('packer', 2), ev('husker', 1)], teams)['2026-11-22'], ['husker', 'packer']); // football that day too
});

test('gameSports: the emoji of a day\'s game events, each once per team per day; none for an event without one', () => {
  const ev = (team, sport) => ({ team, sport, start: '2026-10-24T19:00:00', allDay: false });
  const r = gameSports([ev('husker', '🏈'), ev('husker', '🏈'), ev('husker', '🏀'), ev('packer'), ev(undefined, '🏈')]);
  assert.deepEqual(r, { '2026-10-24|husker': '🏈🏀' });
  // real server times are UTC: an evening kickoff stays on its local day
  const late = { ...ev('husker', '🏈'), start: new Date(2026, 9, 24, 23, 30).toISOString() };
  assert.deepEqual(gameSports([late]), { '2026-10-24|husker': '🏈' });
});
