import './dom-stub.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { S } from '../src/store.js';
import { comingUp } from '../src/views/night.js';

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
  const rows = (events) => { S.st = { calendar: { events } }; return comingUp(new Date('2026-10-24T18:00:00-05:00')).rows.map(text); };
  const today = (n) => Array.from({ length: n }, (_, i) => ev('T' + i, 24, 19 + i));
  const tm = [ev('Swim', 25, '09'), ev('Lunch', 25, 12), ev('Dinner', 25, 18)];
  assert.deepEqual(rows([...today(1), ev('Swim', 25, '09')]).map((r) => r.replace(/^.*(AM|PM)/, '')), ['T0', 'Tomorrow, Sunday', 'Swim']);
  assert.equal(rows([...today(1), ...tm]).length, 5); // all three fit
  assert.equal(rows([...today(2), ...tm])[2], 'Tomorrow, Sunday · +1 more');
  assert.equal(rows([...today(3), ...tm])[3], 'Tomorrow, Sunday · +2 more');
  assert.equal(rows([...today(4), ...tm]).length, 4); // no room
  assert.equal(rows([...today(5), ...tm]).length, 3); // today itself is cut
  assert.equal(rows(today(1)).length, 1);
});
