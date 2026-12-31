import './dom-stub.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { S, now } from '../src/store.js';
import { keyOf, addKey } from '../src/util.js';
import { night, comingUp } from '../src/views/night.js';

const text = (e) => (e.kids || []).map((k) => (k.text ?? text(k))).join('');

test('night next up: a game shows as its team tag, not the feed title; a team without colors keeps its title', () => {
  S.profile = { teams: [{ id: 'husker', calendar: 'Huskers', priority: 1 }], gameDay: { husker: { label: 'Husker game day', tag: 'Husker game' } } };
  const at = (hm) => '2026-10-24T' + hm + ':00-05:00';
  S.st = { calendar: { events: [
    { title: 'Nebraska vs. Iowa (W 24-21)', start: at('19:00'), end: at('22:30'), team: 'husker' },
    { title: 'Cubs at Cardinals', start: at('20:00'), end: at('23:00'), team: 'cubs' },
  ] } };
  const rows = comingUp(new Date(at('18:00'))).rows.map(text);
  assert.equal(rows.length, 2);
  assert.match(rows[0], /Husker game$/);
  assert.match(rows[1], /Cubs at Cardinals$/);
});

test('night next up: tomorrow follows today\'s events while it fits', () => {
  const ev = (title, day, h) => ({ title, start: `2026-10-${day}T${h}:00:00-05:00`, end: `2026-10-${day}T${h}:30:00-05:00` });
  const at = (events, notes) => { S.st = { calendar: { events } }; return comingUp(new Date('2026-10-24T18:00:00-05:00'), notes); };
  const names = (events, notes) => at(events, notes).rows.map((r) => text(r).replace(/^.*(AM|PM)/, ''));
  const today = (n) => Array.from({ length: n }, (_, i) => ev('T' + i, 24, 19 + i));
  const tm = [ev('Swim', 25, '09'), ev('Lunch', 25, 12), ev('Vet', 25, 18)];
  assert.deepEqual(names([...today(1), ...tm]), ['T0', 'Tomorrow, Sunday', 'Swim', 'Lunch', 'Vet']); // exact fit: no count
  assert.deepEqual(names([...today(2), ...tm]), ['T0', 'T1', 'Tomorrow, Sunday · +1 more', 'Swim', 'Lunch']);
  assert.deepEqual(names([...today(3), ...tm]), ['T0', 'T1', 'T2', 'Tomorrow, Sunday · +2 more', 'Swim']);
  assert.equal(names([...today(4), ...tm]).length, 4); // no room
  assert.equal(at([...today(4), ...tm]).more, 0);
  assert.equal(names([...today(5), ...tm]).length, 3); // today itself is cut
  assert.equal(names(today(1)).length, 1);
  // header notes shrink the card
  assert.deepEqual(names([...today(1), ...tm], 1), ['T0', 'Tomorrow, Sunday · +1 more', 'Swim', 'Lunch']);
  assert.deepEqual(names([...today(1), ...tm], 3), ['T0', 'Tomorrow, Sunday · +2 more', 'Swim']);
  assert.deepEqual(names([...today(3), ...tm], 1), ['T0', 'T1', 'T2']);
});

test('night coming up: header notes shrink the list', () => {
  const ev = (day, h) => ({ title: 'E' + day + h, start: `2026-10-${day}T${h}:00:00-05:00`, end: `2026-10-${day}T${h}:30:00-05:00` });
  const at = (events, notes, hm = '18:00') => { S.st = { calendar: { events } }; const u = comingUp(new Date(`2026-10-24T${hm}:00-05:00`), notes); return [u.rows.length, u.more]; };
  const two = [ev(25, '09'), ev(25, 12), ev(26, '09'), ev(26, 12), ev(27, '09')];
  assert.deepEqual(at(two, 0), [5, 2]);
  assert.deepEqual(at(two, 1), [3, 3]); // a second date line goes in only with room for its event
  const one = [ev(25, '09'), ev(26, '09'), ev(27, '09')];
  assert.deepEqual(at(one, 0), [6, 0]);
  assert.deepEqual(at(one, 1), [6, 0]); // exact fit: no "+N more"
  assert.deepEqual(at(one, 2), [4, 1]);
  assert.deepEqual(at(one, 3), [2, 2]);
  const today = [ev(24, 19), ev(24, 20), ev(24, 21), ev(24, 22)]; // "Next up" is cut by notes too
  assert.deepEqual(at(today, 2), [4, 0]);
  assert.deepEqual(at(today, 3), [2, 2]);
  assert.deepEqual(at(today.slice(1), 3), [3, 0]);
});

test('night: the trash banner says what the server sends, and the events card gives up rows for it', () => {
  const today = keyOf(now()); // night() reads the real clock; all-day events stay "later today" at any hour
  const all = [0, 1, 2, 3, 4].map((i) => ({ title: 'T' + i, start: today, end: addKey(today, 1), allDay: true }));
  const draw = (headsUp) => {
    S.st = { today, headsUp, calendar: { events: all }, dinner: { week: {}, tonight: null }, stale: {}, lists: { groceries: { items: [] }, todos: { items: [] } }, weather: { current: {}, daily: [] } };
    return text(night());
  };
  const events = (out) => (out.match(/T\d/g) || []).length;
  const banner = 'Trash + recycling out tonight';
  const withTrash = draw([{ label: 'Trash + recycling tonight', banner }]), without = draw([]);
  assert.ok(withTrash.includes(banner));
  assert.ok(!without.includes('out tonight'));
  assert.ok(events(without) > 0);
  assert.ok(events(withTrash) < events(without));
});

test('night: a warning is a banner, a watch a chip', () => {
  const at = { onset: '2000-01-01T00:00:00Z', ends: '2999-01-01T00:00:00Z' };
  const seen = (event) => {
    S.st = { today: '2026-10-21', headsUp: [], alerts: [{ event, ...at }], calendar: { events: [] }, dinner: { week: {}, tonight: null }, stale: {}, lists: { groceries: { items: [] }, todos: { items: [] } }, weather: { current: {}, daily: [] } };
    return text(night());
  };
  assert.match(seen('Tornado Warning'), /Tornado warning.*Go to the basement now/);
  assert.match(seen('Tornado Watch'), /Tornado watchuntil/);
});

test('night: a warning and a watch chip take rows from the card, and one event always stays', () => {
  const today = keyOf(now());
  const all = [0, 1, 2, 3, 4].map((i) => ({ title: 'T' + i, start: today, end: addKey(today, 1), allDay: true }));
  const draw = (events, more = {}) => {
    S.st = { today, headsUp: [], alerts: events.map((event) => ({ event, onset: '2000-01-01T00:00:00Z', ends: '2999-01-01T00:00:00Z' })), calendar: { events: all }, dinner: { week: {}, tonight: null }, stale: {}, lists: { groceries: { items: [] }, todos: { items: [] } }, weather: { current: {}, daily: [] }, ...more };
    return text(night());
  };
  const count = (out) => (out.match(/T\d/g) || []).length;
  assert.ok(count(draw(['Tornado Warning'])) < count(draw([])));
  const trash = { headsUp: [{ label: 'Trash tonight', banner: 'Put the trash out tonight' }] };
  assert.ok(count(draw(['Tornado Watch'], trash)) < count(draw([], trash)));
  const full = draw(['Tornado Warning'], { attention: ['a', 'b'], headsUp: [{ label: 'Trash tonight', banner: 'Put the trash out tonight' }] });
  assert.equal(count(full), 1);
  assert.match(full, /Next up · \+4 more/);
  assert.match(full, /Put the trash out tonight/);
});
