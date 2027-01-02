import './dom-stub.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { repeatChoices, timeKey, eventForm } from '../src/views/sheets.js';
import { N } from '../src/nav.js';
import { S, setState } from '../src/store.js';

test('repeatChoices: "all" only on the day the instance was first given; "one" never to another person', () => {
  const ev = { rid: '2026-10-23T02:00:00.000Z' }; // Thu Oct 22, 9 PM CDT: the next day in UTC
  assert.deepEqual(repeatChoices(ev, false, '2026-10-22'), { one: true, all: true });
  assert.deepEqual(repeatChoices(ev, false, '2026-10-23'), { one: true, all: false }); // a new day: just this one
  assert.deepEqual(repeatChoices(ev, true, '2026-10-22'), { one: false, all: true }); // another person: the whole series
  assert.deepEqual(repeatChoices({ rid: '2026-10-22' }, false, '2026-10-22'), { one: true, all: true }); // an all-day series
});

test('timeKey: the warning before "All of them" follows a change of time, length or all-day, not of name, person or day', () => {
  const d = { title: 'Soccer', who: 'John', day: '2026-10-22', allDay: false, s: 1050, e: 1110, len: 1 };
  const t0 = timeKey(d);
  assert.equal(timeKey({ ...d, title: 'Soccer!', who: 'Mary', day: '2026-10-29' }), t0);
  assert.notEqual(timeKey({ ...d, s: 1080, e: 1140 }), t0); // later, same length
  assert.notEqual(timeKey({ ...d, e: 1125 }), t0); // 15 min longer
  assert.notEqual(timeKey({ ...d, allDay: true }), t0);
  assert.notEqual(timeKey({ ...d, allDay: true, len: 2 }), timeKey({ ...d, allDay: true }));
});

test('eventForm under the person filter: "Who" starts on the pick; only a save that would hide the event drops it', () => {
  // the little more DOM a sheet needs on top of the stub
  const make = document.createElement, find = (e, f) => (f(e) ? e : (e.kids || []).map((k) => find(k, f)).filter(Boolean)[0]);
  document.createElement = () => Object.assign(make(), { classList: { add() {} }, querySelector: () => null, focus() {}, replaceChild(a) { this.kids = [a]; } });
  globalThis.fetch = async () => new Response(JSON.stringify({ now: new Date().toISOString(), lists: {}, calendar: { events: [] } }));
  S.profile = { people: ['Family', 'John', 'Mary'].map((calendar) => ({ calendar, light: '#000', dark: '#fff' })) };
  setState({ now: new Date().toISOString(), lists: {}, calendar: { events: [] } });
  N.tapAt = 0; N.render = () => {};
  // open the form with the pick on `who`, choose `to` (null: leave it), Save; returns [who it started on, the pick afterwards]
  let asked;
  const save = (who, to, ev) => {
    let sheet;
    document.getElementById = () => ({ appendChild: (e) => { sheet = e; } });
    N.who = who; N.sheetEl = null;
    const d = ev ? null : { title: 'Piano', who: to, day: '2026-10-22', allDay: false, s: 600, e: 660, len: 1 };
    eventForm('2026-10-22', ev || null, to ? d : null, () => {}, () => {});
    const button = (t) => find(sheet, (e) => e.on && e.on.click && e.textContent === t);
    const start = find(sheet, (e) => / sel\b/.test(e.cls || '') && ['Family', 'John', 'Mary'].includes(e.textContent));
    if (ev && to) button(to).on.click();
    button('Save').on.click();
    asked = sheet; // the repeating question, if Save raised one
    return [start && start.textContent, N.who];
  };
  assert.equal(save(null, null)[0], 'Family');
  assert.equal(save('Mary', null)[0], 'Mary');
  assert.equal(save('Mary', 'Mary')[1], 'Mary');
  assert.equal(save('Mary', 'Family')[1], 'Mary');
  assert.equal(save('Mary', 'John')[1], null);
  const both = { title: 'Dinner out', calendarName: 'John', calendars: ['John', 'Mary'], uid: 'u', rid: null, start: '2026-10-22T18:00:00-05:00', end: '2026-10-22T19:00:00-05:00' };
  assert.equal(save('Mary', null, both)[1], 'Mary'); // stays on both calendars, so Mary still sees it
  assert.equal(save('John', 'Mary', both)[1], null); // moved to Mary: off John's calendar
  // a whole series moved to someone else: saveEvent redraws nothing until the server answers, so the drop redraws itself
  let drawn;
  N.render = () => { drawn = N.who; };
  const weekly = { ...both, calendarName: 'Family', calendars: undefined, rid: '2026-10-22T23:00:00.000Z' };
  assert.equal(save('Mary', 'John', weekly)[1], 'Mary'); // still asking "All of them?"
  find(asked, (e) => e.on && e.on.click && e.textContent === 'All of them').on.click();
  assert.deepEqual([N.who, drawn], [null, null]);
  document.createElement = make;
});

test('eventForm: "All day" on a timed event keeps every day it covers; ending at midnight adds none', () => {
  const make = document.createElement, find = (e, f) => (f(e) ? e : (e.kids || []).map((k) => find(k, f)).filter(Boolean)[0]);
  document.createElement = () => Object.assign(make(), { classList: { add() {} }, querySelector: () => null, focus() {}, replaceChild(a) { this.kids = [a]; } });
  S.profile = { people: [{ calendar: 'Family', light: '#000', dark: '#fff' }] };
  N.tapAt = 0; N.render = () => {};
  let sent, ends;
  globalThis.fetch = async (u, init = {}) => { if (init.method === 'PATCH') sent = JSON.parse(init.body); return new Response(JSON.stringify({ now: new Date().toISOString(), lists: {}, calendar: { events: [] } })); };
  const save = (start, end, allDay = false, taps = 1) => {
    let sheet;
    document.getElementById = () => ({ appendChild: (e) => { sheet = e; } });
    N.sheetEl = null;
    eventForm('2026-10-23', { title: 'Trip', calendarName: 'Family', uid: 'u', rid: null, allDay, start, end }, null, () => {}, () => {});
    const tap = (t) => find(sheet, (e) => e.on && e.on.click && e.textContent === t).on.click();
    for (let i = 0; i < taps; i++) tap('All day');
    ends = !!find(sheet, (e) => e.textContent === '10:00 AM Oct 25');
    tap('Save');
    return [sent.start, sent.end];
  };
  assert.deepEqual(save('2026-10-23T17:00:00-05:00', '2026-10-25T11:00:00-05:00'), ['2026-10-23', '2026-10-26']);
  assert.deepEqual(save('2026-10-23T22:00:00-05:00', '2026-10-24T00:00:00-05:00'), ['2026-10-23', '2026-10-24']);
  assert.deepEqual(save('2026-10-23', '2026-10-26', true, 2), ['2026-10-23', '2026-10-26']); // already all-day: off and on keeps its days
  // off: the timed event still ends on the last day
  assert.deepEqual(save('2026-10-23', '2026-10-26', true), ['2026-10-23T14:00:00.000Z', '2026-10-25T15:00:00.000Z']);
  assert.ok(ends, '"Ends" names the last day');
  document.createElement = make;
});
