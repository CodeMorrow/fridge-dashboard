import './dom-stub.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { S } from '../src/store.js';
import { applyTheme, teamTint } from '../src/theme.js';
import { SEASONS, seasonIdFor, seasonFor, holidayIdFor, HOLIDAY_NAMES } from '../src/season.js';
import { SEASON_ICONS } from '../src/season-icons.js';
import { HOLIDAYS } from '../../server/src/holidays.js';

test('Christmas is Dec 1-25, New Year Dec 26-Jan 7', () => {
  assert.equal(seasonIdFor('2026-11-30'), null);
  assert.equal(seasonIdFor('2026-12-01'), 'christmas');
  assert.equal(seasonIdFor('2026-12-25'), 'christmas');
  assert.equal(seasonIdFor('2026-12-26'), 'newyear');
  assert.equal(seasonIdFor('2027-01-01'), 'newyear');
  assert.equal(seasonIdFor('2027-01-07'), 'newyear');
  assert.equal(seasonIdFor('2027-01-08'), null);
});

test('Thanksgiving week runs Monday to Saturday around the 4th Thursday', () => {
  // 2026: Thanksgiving is Nov 26
  assert.deepEqual(['22', '23', '26', '28', '29'].map((d) => seasonIdFor('2026-11-' + d)), [null, 'thanksgiving', 'thanksgiving', 'thanksgiving', null]);
  // 2024: Thanksgiving is Nov 28, so the week ends Nov 30 and Christmas starts the next day
  assert.deepEqual(['24', '25', '30'].map((d) => seasonIdFor('2024-11-' + d)), [null, 'thanksgiving', 'thanksgiving']);
  assert.equal(seasonIdFor('2024-12-01'), 'christmas');
});

test('every other holiday is themed on its own day only', () => {
  const want = { '2027-02-14': 'valentines', '2027-03-28': 'easter', '2027-05-09': 'mothers', '2027-05-31': 'memorial', '2027-06-20': 'fathers',
    '2027-07-04': 'july4', '2027-09-06': 'labor', '2027-10-31': 'halloween' };
  Object.keys(want).forEach((k) => assert.equal(seasonIdFor(k), want[k], k));
  assert.equal(seasonIdFor('2027-02-13'), null);
  assert.equal(seasonIdFor('2027-02-15'), null);
});

test('exactly the right days are themed in a year: 52 (Dec 1-31, Jan 1-7, Thanksgiving week, 8 single days)', () => {
  for (let y = 2026; y <= 2036; y++) {
    let n = 0;
    for (let t = Date.UTC(y, 0, 1); t < Date.UTC(y + 1, 0, 1); t += 864e5) if (seasonIdFor(new Date(t).toISOString().slice(0, 10))) n++;
    assert.equal(n, 31 + 7 + 6 + 8, String(y)); // Dec has 31 days, all themed
  }
});

test('the page rules agree with the server holiday list (the chip countdowns) for ten years', () => {
  const id = Object.fromEntries(Object.entries(HOLIDAY_NAMES).map(([k, v]) => [v, k])); // the month cell speaks these names
  assert.equal(HOLIDAYS.length, Object.keys(id).length); // a holiday added to the server needs a theme, or a decision to skip it
  for (let y = 2026; y <= 2035; y++) HOLIDAYS.forEach(([label, f]) => assert.equal(seasonIdFor(f(y)), id[label], label + ' ' + y));
  for (let y = 2026; y <= 2035; y++) { // the month view marks exactly the holidays themselves, not every day of a long season
    const marked = [];
    for (let t = Date.UTC(y, 0, 1); t < Date.UTC(y + 1, 0, 1); t += 864e5) { const k = new Date(t).toISOString().slice(0, 10); if (holidayIdFor(k)) marked.push(k + ' ' + holidayIdFor(k)); }
    assert.deepEqual(marked, HOLIDAYS.map(([label, f]) => f(y) + ' ' + id[label]).sort(), String(y));
  }
});

test('every theme has colors and a picture', () => {
  Object.keys(SEASONS).forEach((k) => {
    assert.match(SEASONS[k].light, /^#[0-9A-F]{6}$/);
    assert.match(SEASONS[k].dark, /^#[0-9A-F]{6}$/);
    assert.match(SEASON_ICONS[k], /^<svg /, k);
    assert.equal(SEASONS[k].id, k);
  });
  assert.deepEqual(Object.keys(SEASON_ICONS).sort(), Object.keys(SEASONS).sort());
  assert.equal(seasonFor('2026-12-07'), SEASONS.christmas);
  assert.equal(seasonFor('2026-10-20'), null);
});

const stage = () => ({ className: '', style: { p: {}, setProperty(k, v) { this.p[k] = v; }, removeProperty(k) { delete this.p[k]; } } });
const profile = () => ({ accent: { light: '#1D5FD6', dark: '#82ADFF' }, gameDay: { husker: { light: '#D0112B', dark: '#FF5F73' } } });

test('a holiday sets the accent (beating a game day) and its neutrals; no holiday clears them', () => {
  S.profile = profile();
  S.game = 'husker';
  const s = stage();
  applyTheme(s, false);
  assert.equal(s.style.p['--ac'], '#D0112B'); // game day, no holiday
  S.season = SEASONS.christmas;
  applyTheme(s, false);
  assert.equal(s.style.p['--ac'], '#B3202A');
  assert.equal(s.style.p['--soft'], '#FBE3E2');
  assert.equal(s.style.p['--bg'], '#F3F0E8');
  assert.equal(s.style.p['--gc-husker'], '#D0112B'); // the week's other game cards keep their team colors
  applyTheme(s, true);
  assert.equal(s.style.p['--ac'], '#5FCB8A');
  assert.equal(s.style.p['--bg'], '#15110F'); // the long seasons have dark neutrals too
  assert.equal(s.style.p['--sf'], '#1F1A17');
  applyTheme(s, false);
  assert.equal('--sf' in s.style.p, false); // light keeps its white cards
  S.season = SEASONS.valentines; // a single-day holiday changes the accent only
  applyTheme(s, false);
  assert.equal(s.style.p['--ac'], '#C2185B');
  assert.equal('--bg' in s.style.p, false);
  S.season = null;
  applyTheme(s, false);
  assert.equal(s.style.p['--ac'], '#D0112B');
  S.game = null;
});

test('today on a holiday keeps its logo but not its team colors; other days and non-holidays keep them', () => {
  S.season = null;
  assert.equal(teamTint(['husker'], true), true); // game day, no holiday
  assert.equal(teamTint([], true), false); // no game
  S.season = SEASONS.christmas;
  assert.equal(teamTint(['husker'], true), false); // today on a holiday: the holiday's colors
  assert.equal(teamTint(['husker'], false), true); // a later day's game card keeps its team colors
  assert.equal(teamTint([], false), false);
  S.season = null;
});

test('every theme is readable: text on the accent, accent on its tint, the page and a card, muted text on the tint and a card, 4.5:1 or better', () => {
  const lum = (x) => { const c = [1, 3, 5].map((i) => parseInt(x.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4))); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
  const ratio = (a, b) => (Math.max(lum(a), lum(b)) + 0.05) / (Math.min(lum(a), lum(b)) + 0.05);
  const base = { false: { bg: '#EEF1F6', sf: '#FFFFFF', mu: '#4C586C' }, true: { bg: '#0E1519', sf: '#18222A', mu: '#A5B3BD' } }; // the .t-light / .t-dark values in app.css
  S.profile = profile();
  S.game = null;
  for (const id in SEASONS) for (const dark of [false, true]) {
    S.season = SEASONS[id];
    const s = stage();
    applyTheme(s, dark);
    const p = s.style.p, bg = p['--bg'] || base[dark].bg, sf = p['--sf'] || base[dark].sf, mu = p['--mu'] || base[dark].mu, what = id + (dark ? ' dark' : ' light');
    assert.ok(ratio(p['--on'], p['--ac']) >= 4.5, what + ' text on accent');
    assert.ok(ratio(p['--ac'], p['--soft']) >= 4.5, what + ' accent on tint');
    assert.ok(ratio(p['--ac'], bg) >= 4.5, what + ' accent on page');
    assert.ok(ratio(p['--ac'], sf) >= 4.5, what + ' accent on a card');
    assert.ok(ratio(mu, p['--soft']) >= 4.5, what + ' muted on tint');
    assert.ok(ratio(mu, sf) >= 4.5, what + ' muted on a card');
  }
  S.season = null;
});

test('night layout: no filter, a darker palette; text, muted, red notes and every accent stay 4.5:1 on a card', async () => {
  const { readFileSync } = await import('node:fs');
  const css = readFileSync(new URL('../src/styles/app.css', import.meta.url), 'utf8');
  assert.ok(!/filter:\s*brightness/.test(css), 'no brightness filter on the stage');
  const block = css.match(/\.t-dark\.dim \{([^}]*)\}/)[1];
  const v = (n) => block.match(new RegExp('--' + n + ':\\s*(#[0-9A-Fa-f]{6})'))[1];
  const lum = (x) => { const c = [1, 3, 5].map((i) => parseInt(x.slice(i, i + 2), 16) / 255).map((q) => (q <= 0.03928 ? q / 12.92 : Math.pow((q + 0.055) / 1.055, 2.4))); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
  const ratio = (a, b) => (Math.max(lum(a), lum(b)) + 0.05) / (Math.min(lum(a), lum(b)) + 0.05);
  for (const n of ['tx', 'mu', 'dg']) for (const bg of ['sf', 'bg']) assert.ok(ratio(v(n), v(bg)) >= 4.5, n + ' on ' + bg);
  S.profile = profile();
  S.game = 'husker';
  for (const id of [null].concat(Object.keys(SEASONS))) {
    S.season = id ? SEASONS[id] : null;
    const s = stage();
    applyTheme(s, true, true);
    assert.equal(s.className, 't-dark dim');
    assert.equal('--bg' in s.style.p || '--sf' in s.style.p || '--mu' in s.style.p, false, (id || 'game day') + ': the night neutrals win');
    assert.ok(ratio(s.style.p['--ac'], v('sf')) >= 4.5, (id || 'game day') + ' accent on a night card');
    assert.ok(ratio(s.style.p['--on'], s.style.p['--ac']) >= 4.5, (id || 'game day') + ' text on the night accent');
    assert.ok(ratio(s.style.p['--ac'], s.style.p['--soft']) >= 4.5 && ratio(v('mu'), s.style.p['--soft']) >= 4.5, (id || 'game day') + ' accent and muted on the night tint');
    applyTheme(s, false, true);
    assert.equal(s.className, 't-light', 'night only darkens the dark theme');
  }
  S.season = null;
  S.game = null;
});
