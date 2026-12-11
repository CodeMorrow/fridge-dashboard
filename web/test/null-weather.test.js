import './dom-stub.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { S } from '../src/store.js';
import { forecast } from '../src/views/forecast.js';
import { home } from '../src/views/home.js';
import { night } from '../src/views/night.js';

const text = (e) => (e == null ? '' : e.text !== undefined ? String(e.text) : (e.kids || []).map(text).join(''));
const NOW = '2026-10-22T09:00:00-05:00';

// Open-Meteo can send nulls for a missing reading; a view must show a dash, never "null" or a throw.
test('views: null temperatures render as dashes, not "null" or a crash', () => {
  S.skew = Date.parse(NOW) - Date.now();
  S.game = null;
  S.profile = {};
  S.st = {
    now: NOW, today: '2026-10-22', headsUp: [], countdowns: [], calendar: { events: [] }, dinner: { week: {}, tonight: null }, stale: {}, lists: { groceries: { items: [] }, todos: { items: [] } },
    weather: {
      current: { temp: null, code: 0, text: '', hi: null, lo: null },
      daily: ['22', '23', '24', '25', '26'].map((d) => ({ date: '2026-10-' + d, code: 61, hi: null, lo: null, precipChance: null, sunrise: '2026-10-' + d + 'T07:31', sunset: '2026-10-' + d + 'T18:14' })), // several days: night's strip and home's week cards read days after today
      hourly: [{ time: '2026-10-22T10:00', temp: null, code: 0, precipChance: null }],
    },
  };
  for (const [name, view] of [['forecast', forecast], ['home', () => home(false)], ['night', night]]) {
    let out;
    assert.doesNotThrow(() => { out = text(view()); }, name);
    assert.equal(/null|NaN|undefined/.test(out), false, name + ': ' + out);
  }
});

// Weather fetched before midnight still starts with yesterday; night must read today's high/low and the days after it by date.
test('night: high/low and the 3-day strip are picked by date, not position', () => {
  S.skew = Date.parse(NOW) - Date.now();
  S.game = null;
  S.profile = {};
  S.st = { now: NOW, today: '2026-10-22', headsUp: [], countdowns: [], calendar: { events: [] }, dinner: { week: {}, tonight: null }, stale: {}, lists: { groceries: { items: [] }, todos: { items: [] } } };
  S.st.weather = {
    current: { temp: 50, code: 0, text: '', hi: 1, lo: 2 }, // yesterday's, as sent before midnight
    daily: ['21', '22', '23', '24', '25'].map((d) => ({ date: '2026-10-' + d, code: 0, hi: Number(d), lo: Number(d) - 10, sunrise: '2026-10-' + d + 'T07:31', sunset: '2026-10-' + d + 'T18:14' })),
    hourly: [],
  };
  const out = text(night());
  assert.match(out, /High 22° · Low 12°/);
  assert.match(out, /23°.*24°.*25°/);
  assert.doesNotMatch(out, /21°|High 1°/);
});
