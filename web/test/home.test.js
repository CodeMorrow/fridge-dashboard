import './dom-stub.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { S, now } from '../src/store.js';
import { weatherAlerts, chips, headerSlot, nextUp as up } from '../src/views/home.js';
import { N } from '../src/nav.js';
import { birthdays, anniversary } from '../src/birthday.js';

const nextUp = (e, d) => { const n = up(e, d); return n && { title: n.title, when: n.when }; };

const text = (e) => (e.kids || []).map((k) => k.text ?? '').join('');

test('chips: one chip only; a game day adds its logo and no chip of its own', () => {
  S.game = 'a';
  S.profile = { gameDay: { a: { label: 'Game day' } } };
  S.st = { today: '2026-10-21', headsUp: [{ label: 'Trash tonight' }], countdowns: [{ label: 'Halloween', date: '2999-10-31' }], calendar: { events: [] } };
  const c = chips();
  assert.equal(c.length, 2); // logo + one chip
  assert.equal(text(c[1]), 'Trash tonight');
  S.game = null;
  S.st.headsUp = [];
  assert.equal(chips().length, 1);
  assert.match(text(chips()[0]), /^Halloween/);
});

test('nextUp: from 2 hours before a timed event until it ends; all-day and other days skipped', () => {
  S.profile = {};
  const at = (hm) => new Date('2026-10-21T' + hm + ':00-05:00');
  const ev = (title, from, to, extra) => ({ title, start: '2026-10-21T' + from + ':00-05:00', end: '2026-10-21T' + to + ':00-05:00', ...extra });
  const evs = [ev('Soccer', '17:30', '18:30'), ev('Dentist', '12:15', '13:15'), { title: 'Day off', allDay: true, start: '2026-10-21', end: '2026-10-22' },
    { title: 'Tomorrow', start: '2026-10-22T08:00:00-05:00', end: '2026-10-22T09:00:00-05:00' }];
  assert.equal(nextUp(evs, at('10:14')), null); // 2 h 1 min away
  assert.deepEqual(nextUp(evs, at('10:15')), { title: 'Dentist', when: 'in 2 h' });
  assert.deepEqual(nextUp(evs, at('10:50')), { title: 'Dentist', when: 'in 1 h 25 min' });
  assert.deepEqual(nextUp(evs, at('11:35')), { title: 'Dentist', when: 'in 40 min' });
  assert.deepEqual(nextUp(evs, at('12:15')), { title: 'Dentist', when: 'now · until 1:15' });
  assert.deepEqual(nextUp(evs, at('13:15')), null); // ended; Soccer is still over 2 h away
  assert.deepEqual(nextUp(evs, at('16:00')), { title: 'Soccer', when: 'in 1 h 30 min' });
  assert.equal(nextUp(evs, at('23:00')), null); // tomorrow's event is not today's
});

test('chips: next up beats everything else', () => {
  S.game = null;
  S.profile = {};
  S.skew = Date.parse('2026-10-21T11:35:00-05:00') - Date.now(); // pins now() so the test never runs into tomorrow
  S.st = { headsUp: [{ label: 'A' }, { label: 'B' }], countdowns: [],
    calendar: { events: [{ title: 'Dentist', start: '2026-10-21T12:15:00-05:00', end: '2026-10-21T13:15:00-05:00' }] } };
  let c;
  try { c = chips(); } finally { S.skew = 0; }
  assert.deepEqual(c.map((e) => e.textContent), ['Dentistin 40 min']);
});

test('nextUp: one about to start beats one going on; midnight does not cut the window; a running event must end today', () => {
  S.profile = {};
  const ev = (title, start, end) => ({ title, start, end });
  const work = ev('Work', '2026-10-21T09:00:00-05:00', '2026-10-21T17:00:00-05:00');
  const dentist = ev('Dentist', '2026-10-21T12:15:00-05:00', '2026-10-21T13:15:00-05:00');
  assert.deepEqual(nextUp([work, dentist], new Date('2026-10-21T12:00:00-05:00')), { title: 'Dentist', when: 'in 15 min' });
  assert.deepEqual(nextUp([work, dentist], new Date('2026-10-21T12:30:00-05:00')), { title: 'Dentist', when: 'now · until 1:15' }); // latest started
  const late = ev('Late show', '2026-10-21T23:00:00-05:00', '2026-10-22T01:00:00-05:00');
  assert.deepEqual(nextUp([late], new Date('2026-10-22T00:30:00-05:00')), { title: 'Late show', when: 'now · until 1:00' });
  assert.deepEqual(nextUp([late], new Date('2026-10-21T21:30:00-05:00')), { title: 'Late show', when: 'in 1 h 30 min' });
  const toMidnight = ev('Movie', '2026-10-21T22:00:00-05:00', '2026-10-22T00:00:00-05:00'); // end is exclusive: it ends on the 21st
  assert.deepEqual(nextUp([toMidnight], new Date('2026-10-21T22:30:00-05:00')), { title: 'Movie', when: 'now · until 12:00' });
  const trip = ev('Trip', '2026-10-21T15:00:00-05:00', '2026-10-23T15:00:00-05:00');
  assert.equal(nextUp([trip], new Date('2026-10-22T10:00:00-05:00')), null);
  assert.equal(nextUp([trip], new Date('2026-10-23T10:00:00-05:00')), null); // over 4 h: not shown while it runs
});

test('nextUp: a running event over 4 hours is skipped; up to 4 hours it shows; before it starts it always shows', () => {
  S.profile = {};
  const ev = (title, start, end) => ({ title, start, end });
  const work = ev('Work', '2026-10-21T09:00:00-05:00', '2026-10-21T17:00:00-05:00');
  const party = ev('Party', '2026-10-21T13:00:00-05:00', '2026-10-21T17:00:00-05:00'); // exactly 4 h
  const longer = ev('Longer', '2026-10-21T13:00:00-05:00', '2026-10-21T17:01:00-05:00');
  assert.deepEqual(nextUp([work], new Date('2026-10-21T08:20:00-05:00')), { title: 'Work', when: 'in 40 min' });
  assert.equal(nextUp([work], new Date('2026-10-21T10:00:00-05:00')), null);
  assert.deepEqual(nextUp([party], new Date('2026-10-21T14:00:00-05:00')), { title: 'Party', when: 'now · until 5:00' });
  assert.equal(nextUp([longer], new Date('2026-10-21T14:00:00-05:00')), null);
  assert.deepEqual(nextUp([work, party], new Date('2026-10-21T14:00:00-05:00')), { title: 'Party', when: 'now · until 5:00' }); // the long one doesn't hide it
});

test('problems: stale data first, then every attention note from the server; none, nothing', async () => {
  const { problems, attentionNotes } = await import('../src/views/shared.js');
  S.offline = false;
  S.st = { stale: {}, attention: [] }; assert.deepEqual(problems(), []); assert.deepEqual(attentionNotes(), []);
  S.st = { stale: {} }; assert.deepEqual(problems(), []); // an older server sends no attention
  const two = ["Can't add or change events here", "The nightly backup didn't run"];
  S.st = { stale: {}, attention: two }; assert.deepEqual(problems(), two); assert.deepEqual(attentionNotes().map((x) => x.textContent), two);
  S.st = { stale: {}, partial: { calendar: true }, attention: two.slice(1) }; assert.deepEqual(problems(), ['Some events missing', two[1]]);
});

test('a missing calendar says so even when the calendar is also stale; other stale sources keep their own note', async () => {
  const { problems, staleNote } = await import('../src/views/shared.js');
  const { ageText } = await import('../src/util.js');
  S.offline = false;
  const at = new Date().toISOString();
  S.st = { stale: { calendar: true }, partial: { calendar: true }, asOf: { calendar: at, lists: at } };
  assert.deepEqual(problems(), ['Some events missing']);
  assert.deepEqual(staleNote().map((x) => x.textContent), ['Some events missing']); // night
  S.offline = true; assert.ok(problems().every((t) => t.startsWith('Offline'))); S.offline = false;
  S.st.stale.lists = true;
  assert.deepEqual(problems(), ['Some events missing', 'Lists out of date · updated ' + ageText(at, now())]);
  S.st.down = { calendar: true }; // all feeds down: only "not loading" for the calendar
  assert.deepEqual(problems(), ['Calendar not loading since ' + ageText(at, now()), 'Lists out of date · updated ' + ageText(at, now())]);
});

test('calendar not loading: its own note with since when (or none known), not also "out of date"; offline keeps the usual note', async () => {
  const { problems, calDown } = await import('../src/views/shared.js');
  const { ageText } = await import('../src/util.js');
  const at = new Date(Date.now() - 30 * 36e5).toISOString();
  S.offline = false;
  S.st = { stale: { calendar: true }, down: { calendar: true }, asOf: { calendar: at } };
  assert.deepEqual(problems(), ['Calendar not loading since ' + ageText(at, now())]);
  assert.equal(calDown(), true);
  const { oldSince } = await import('../src/views/shared.js');
  assert.equal(oldSince(), null); // no events shown, so nothing fades: the empty days say "Calendar not loading"
  S.st.calendar = { events: [{ title: 'kept by the page' }] };
  assert.equal(oldSince(), at); // events kept from before the server restarted: those fade as usual
  S.st = { stale: { calendar: true, lists: true }, down: { calendar: true }, asOf: { calendar: null, lists: at } };
  assert.deepEqual(problems(), ['Calendar not loading', 'Lists out of date · updated ' + ageText(at, now())]);
  S.offline = true;
  assert.equal(calDown(), false);
  assert.match(problems()[0], /^Offline/);
  S.offline = false;
});

test('too old: a stale source (or offline) older than 6 h fades the screen with one message; fresher or no data yet, nothing', async () => {
  const { oldSince, oldNote } = await import('../src/views/shared.js');
  const ago = (h) => new Date(Date.now() - h * 36e5).toISOString();
  S.offline = false;
  S.st = { stale: {}, asOf: { weather: ago(9), calendar: ago(9), lists: ago(9) } }; assert.equal(oldSince(), null); // old but not stale: a quiet source
  S.st = { stale: { calendar: true }, asOf: { weather: ago(9), calendar: ago(5), lists: ago(9) } }; assert.equal(oldSince(), null); // stale for 5 h only
  S.st = { stale: { calendar: true }, asOf: { weather: ago(1), calendar: ago(7), lists: ago(1) } }; assert.equal(oldSince(), S.st.asOf.calendar);
  assert.ok(/^Not updated since .*may be wrong/.test(oldNote().textContent));
  S.offline = true; S.st = { stale: {}, asOf: { weather: ago(2), calendar: ago(8), lists: ago(2) } }; assert.equal(oldSince(), S.st.asOf.calendar); // offline: the oldest of all
  S.st = { stale: {}, asOf: {} }; assert.equal(oldSince(), null); // no data yet
  S.offline = false;
});

test('weather alone out of date: the note names it, and only the temperatures fade, never the events and lists', async () => {
  const { oldSince, weatherOld, staleText } = await import('../src/views/shared.js');
  const ago = (h) => new Date(Date.now() - h * 36e5).toISOString();
  S.offline = false;
  S.st = { stale: { weather: true }, asOf: { weather: ago(9), calendar: ago(0), lists: ago(0) } };
  assert.equal(oldSince(), null); assert.equal(weatherOld(), true); assert.ok(/^Weather out of date · updated /.test(staleText()));
  S.st = { stale: { weather: true }, asOf: { weather: ago(2), calendar: ago(0), lists: ago(0) } }; assert.equal(weatherOld(), false);
  S.st = { stale: { weather: true, lists: true }, asOf: { weather: ago(1), calendar: ago(0), lists: ago(1) } }; assert.ok(/^Weather and lists out of date/.test(staleText()));
  S.st = { stale: { calendar: true, lists: true }, asOf: { weather: ago(0), calendar: ago(1), lists: ago(1) } }; assert.ok(/^Calendar and lists out of date/.test(staleText()));
  S.st = { stale: { weather: true, calendar: true, lists: true }, asOf: { weather: ago(1), calendar: ago(1), lists: ago(1) } }; assert.ok(/^Out of date · /.test(staleText()));
  S.offline = true; assert.ok(/^Offline · /.test(staleText())); S.offline = false;
});

test('birthdays: "Name\'s birthday" on the day, once; a party is not one', () => {
  S.profile = {};
  const day = (title, start, end) => ({ title, allDay: true, start, end });
  const evs = [day("Mary's birthday", '2026-10-21', '2026-10-22'), day('Mary’s 40th Birthday', '2026-10-21', '2026-10-22'),
    day("Sam's birthday party", '2026-10-21', '2026-10-22'), day("Jo's birthday", '2026-10-22', '2026-10-23')];
  assert.deepEqual(birthdays(evs, '2026-10-21'), ['Mary']);
  assert.deepEqual(birthdays(evs, '2026-10-20'), []);
  assert.deepEqual(birthdays(evs, '2026-10-23'), []); // past: no longer celebrated
  const on = (title) => birthdays([day(title, '2026-10-20', '2026-10-23')], '2026-10-21'); // a multi-day event counts on each day
  assert.deepEqual(["James' birthday", 'Sam’s 40th Birthday!', "Mary and Jo's birthday 🎂"].map(on), [['James'], ['Sam'], ['Mary and Jo']]);
  assert.deepEqual(["Order cake for Sam's birthday", "Dinner for Mom's birthday", "No school - MLK's birthday"].map(on), [[], [], []]);
});

test('anniversary: only "Our anniversary", on its day, with a gold chip', () => {
  S.game = null;
  S.profile = {};
  const day = (title) => ({ title, allDay: true, start: '2026-10-21', end: '2026-10-22' });
  const on = (title, k = '2026-10-21') => !!anniversary([day(title)], k);
  const words = (notes) => anniversary([{ ...day('Our anniversary'), notes }], '2026-10-21');
  assert.deepEqual([2025, 2024, 2023, 2022, 2015, 2014, 2013, 2005].map((y) => words('#countdown Since ' + y)),
    ['1st', '2nd', '3rd', '4th', '11th', '12th', '13th', '21st'].map((n) => 'Happy ' + n + ' anniversary!'));
  assert.deepEqual([undefined, '#countdown', 'since 2026', 'Since 2030', 'Since 20234'].map(words), Array(5).fill('Happy anniversary!'));
  assert.deepEqual(['Our anniversary', 'our Anniversary ❤️', 'Our 10th anniversary!'].map((t) => on(t)), [true, true, true]);
  assert.deepEqual(["Sam and Alex's anniversary", 'Our anniversary dinner', 'Buy a gift: our anniversary'].map((t) => on(t)), [false, false, false]);
  assert.deepEqual(['2026-10-20', '2026-10-22'].map((k) => on('Our anniversary', k)), [false, false]);
  S.skew = Date.parse('2026-10-21T08:00:00-05:00') - Date.now();
  S.st = { headsUp: [], countdowns: [], calendar: { events: [day("Mary's birthday"), day('Our anniversary')] } };
  let c;
  try { c = chips(); } finally { S.skew = 0; }
  assert.deepEqual(c.map(text), ['Happy anniversary!']); // the gold itself is checked in e2e (the stub drops classes)
});

test('chips: a game counts down, unless an event comes first; from 7 PM tomorrow\'s first event shows', () => {
  S.game = null;
  S.profile = { teams: [{ id: 'a' }], gameDay: { a: { tag: 'Packer game' } } };
  const ev = (title, start, extra) => ({ title, start, end: start, ...extra });
  const game = ev('Packers', '2026-10-21T15:30:00-05:00', { team: 'a' });
  const early = ev('Dentist', '2026-10-21T14:00:00-05:00', { end: '2026-10-21T14:30:00-05:00' });
  const swim = ev('Swim', '2026-10-22T09:00:00-05:00');
  const texts = (hm, events, headsUp = []) => {
    S.skew = Date.parse('2026-10-21T' + hm + ':00-05:00') - Date.now();
    S.st = { headsUp, countdowns: [], calendar: { events } };
    try { return chips().map((e) => e.textContent); } finally { S.skew = 0; }
  };
  assert.deepEqual(texts('13:15', [game]), ['Packer game in 2 h 15 min']);
  assert.deepEqual(texts('13:15', [game, early]), ['Dentistin 45 min']);
  const later = ev('Dentist', '2026-10-21T16:00:00-05:00'), trash = [{ label: 'Trash tonight' }];
  assert.deepEqual(texts('14:30', [game, later], trash), ['Packer game in 1 h']); // neither the game nor the event is hidden by trash
  assert.deepEqual(texts('13:15', [game, early], trash), ['Dentistin 45 min']);
  assert.deepEqual(texts('10:00', [game], trash), ['Trash tonight']); // hours off: the heads-up first
  assert.deepEqual(texts('15:30', [game]), []); // started: no countdown
  assert.deepEqual(texts('20:00', [ev('Holiday', '2026-10-22', { allDay: true, end: '2026-10-23' }), swim]), ['Swimtomorrow 9:00 AM']); // timed before all-day
  assert.deepEqual(texts('20:00', [ev('Holiday', '2026-10-22', { allDay: true, end: '2026-10-23' })]), ['Holidaytomorrow']);
  assert.deepEqual(texts('18:59', [swim]), []);
  assert.deepEqual(texts('19:00', [swim]), ['Swimtomorrow 9:00 AM']);
});

test('weather alerts: a warning is the banner, a watch or advisory the chip, and an ended one is gone', () => {
  const d = new Date('2026-10-21T20:05:00-05:00');
  const a = (event, ends, onset) => ({ event, ends, onset: onset || '2026-10-21T19:00:00-05:00' });
  const tornado = a('Tornado Warning', '2026-10-21T20:45:00-05:00');
  const both = weatherAlerts([tornado, a('Tornado Watch', '2026-10-21T23:00:00-05:00')], d);
  assert.deepEqual([both.banner.title, both.banner.when, both.banner.advice, both.chip], ['Tornado warning', 'until 8:45 PM', 'Go to the basement now', null]);
  assert.deepEqual(weatherAlerts([tornado], new Date('2026-10-21T20:46:00-05:00')), { banner: null, chip: null });
  const later = weatherAlerts([a('Blizzard Warning', '2026-10-23T12:00:00-05:00', '2026-10-22T06:00:00-05:00')], d).banner;
  assert.deepEqual([later.when, later.advice], ['from Thu 6:00 AM', '']);
  assert.equal(weatherAlerts([a('Winter Weather Advisory', '2026-10-22T06:00:00-05:00')], d).chip.when, 'until Thu 6:00 AM');
  assert.deepEqual(weatherAlerts(undefined, d), { banner: null, chip: null });
});

test('weather alerts: a watch beats an advisory, and a warning in force beats a later one', () => {
  const d = new Date('2026-10-21T20:05:00-05:00');
  const a = (event, onset) => ({ event, onset: onset || '2026-10-21T19:00:00-05:00', ends: '2026-10-30T00:00:00-05:00' });
  const soon = '2026-10-23T00:00:00-05:00';
  assert.equal(weatherAlerts([a('Winter Weather Advisory'), a('Winter Storm Watch', soon)], d).chip.title, 'Winter storm watch');
  const two = weatherAlerts([a('Extreme Cold Warning', soon), a('Blizzard Warning'), a('Tornado Watch')], d);
  assert.deepEqual([two.banner.title, two.chip], ['Blizzard warning', null]);
  const later = weatherAlerts([a('Extreme Cold Warning', soon), a('Tornado Watch')], d);
  assert.deepEqual([later.banner.title, later.chip.title], ['Extreme cold warning', 'Tornado watch']);
});

test('header: the problem pill is a dot only when a weather chip shows beside it; its words stay as the accessible name', () => {
  S.game = null;
  S.profile = {};
  S.skew = Date.parse('2026-10-21T08:00:00-05:00') - Date.now();
  const watch = { event: 'Severe Thunderstorm Watch', onset: '2026-10-21T07:00:00-05:00', ends: '2026-10-21T23:00:00-05:00' };
  const slot = (alerts, attention) => {
    S.st = { alerts, attention, stale: {}, headsUp: [], countdowns: [], calendar: { events: [] } };
    const [p] = headerSlot();
    return p && { compact: / compact$/.test(p.className), label: p.attrs['aria-label'], text: p.textContent };
  };
  try {
    assert.deepEqual(slot([watch], ['Backup failed']), { compact: true, label: 'Backup failed', text: '' });
    assert.deepEqual(slot([{ ...watch, event: 'Winter Weather Advisory' }], ['Backup failed', 'Sign-in expired']), { compact: true, label: '2 problems', text: '' });
    assert.deepEqual(slot([], ['Backup failed']), { compact: false, label: undefined, text: 'Backup failed›' });
    assert.equal(slot([watch], []), false); // nothing wrong: no pill
    // an advisory that is not the chip shown (the next event is) leaves the pill whole
    const events = [{ title: 'Dentist', start: '2026-10-21T08:30:00-05:00', end: '2026-10-21T09:00:00-05:00' }];
    S.st = { alerts: [{ ...watch, event: 'Winter Weather Advisory' }], attention: ['Backup failed'], stale: {}, headsUp: [], countdowns: [], calendar: { events } };
    assert.equal(headerSlot()[0].textContent, 'Backup failed›');
  } finally { S.skew = 0; }
});

test('person filter: chips skip the other person, but their anniversary still shows', () => {
  const p = (calendar) => ({ calendar, light: '#000000', dark: '#ffffff' });
  S.game = null;
  S.profile = { people: [p('Family'), p('John'), p('Mary')] };
  S.skew = Date.parse('2026-10-21T11:35:00-05:00') - Date.now();
  const at = (title, hm, calendarName) => ({ title, calendarName, start: '2026-10-21T' + hm + ':00-05:00', end: '2026-10-21T13:15:00-05:00' });
  S.st = { headsUp: [], countdowns: [], calendar: { events: [at('Dentist', '12:15', 'Mary')] } };
  try {
    N.who = 'John';
    assert.deepEqual(chips(), []);
    N.who = 'Mary';
    assert.equal(chips()[0].textContent, 'Dentistin 40 min');
    N.who = 'John';
    S.st.calendar.events = [{ title: 'Our anniversary', calendarName: 'Mary', allDay: true, start: '2026-10-21', end: '2026-10-22' }];
    assert.equal(chips()[0].textContent, 'Happy anniversary!');
    S.st.calendar.events = [{ title: "Sam's birthday", calendarName: 'Mary', allDay: true, start: '2026-10-21', end: '2026-10-22' }];
    assert.equal(chips()[0].textContent, 'Happy birthday, Sam!');
    S.skew = Date.parse('2026-10-21T20:00:00-05:00') - Date.now(); // from 7 PM: tomorrow's first
    S.st.calendar.events = [{ title: 'Yoga', calendarName: 'Mary', start: '2026-10-22T08:00:00-05:00', end: '2026-10-22T09:00:00-05:00' }];
    assert.deepEqual(chips(), []);
    N.who = 'Mary';
    assert.match(chips()[0].textContent, /^Yogatomorrow/);
  } finally { S.skew = 0; N.who = null; }
});
