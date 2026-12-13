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
