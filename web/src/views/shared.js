import { h, ageText, keyOf, addKey, DAYS, dow, monthDay } from '../util.js';
import { ic, wxic } from '../icons.js';
import { S, now, calendar, calVersion } from '../store.js';
import { N } from '../nav.js';

export const ico = (n, s, w) => h('span', { class: 'ico', html: ic(n, s, w) });
export const wico = (n, s) => h('span', { class: 'ico', html: wxic(n, s) }); // a weather picture
export const clock = () => h('div', { class: 'clock js-clock' }, h('span', { class: 'js-t' }), h('small', { class: 'js-ap' }));
export const pill = (icon, label, fn) => h('button', { class: 'btn pill', type: 'button', onclick: fn }, icon && ico(icon, 24, 2.4), label);
// a choice chip: its state is the fill and aria-pressed, so a screen reader hears it too
export const chip = (sel, label, fn, style) => h('button', { class: 'btn chip2' + (sel ? ' sel' : ''), 'aria-pressed': String(!!sel), type: 'button', style, onclick: fn }, label);
export const roundBtn = (icon, label, fn) => h('button', { class: 'btn round', type: 'button', 'aria-label': label, onclick: fn }, ico(icon, 24, 2.4));
export const box = (done, big) => h('span', { class: 'cb' + (big ? ' big' : '') + (done ? ' on' : '') }, done && ico('check', big ? 26 : 20, 3.2));

export const openItems = (list) => S.st.lists[list].items.filter((i) => !i.checked);
export const sectionsOf = (list) => S.st.lists[list].sections || [];
const rank = (list, sid) => { const i = sectionsOf(list).findIndex((s) => s.id === sid); return i < 0 ? 999 : i; };
// open items grouped by section (in the project's section order), to-dos soonest-due first inside that; otherwise Todoist's own order
export const sortedOpen = (list) => {
  const due = (i) => (list === 'todos' ? i.due || '9' : '');
  return openItems(list).map((it, i) => ({ it, i }))
    .sort((a, b) => rank(list, a.it.sectionId) - rank(list, b.it.sectionId) || (due(a.it) < due(b.it) ? -1 : due(a.it) > due(b.it) ? 1 : 0) || a.i - b.i)
    .map((x) => x.it);
};
// open to-dos with a date, soonest first: home moves them into its two rows. The night screen names only those due by tomorrow.
// the index breaks ties: Chrome 61's sort is not stable past 10 items
export const dated = () => sortedOpen('todos').filter((i) => i.due).map((it, i) => ({ it, i }))
  .sort((a, b) => (a.it.due < b.it.due ? -1 : a.it.due > b.it.due ? 1 : a.i - b.i))
  .map((x) => x.it);
export const dueSoon = () => { const t = addKey(keyOf(now()), 1); return dated().filter((i) => i.due <= t); };
export const doneItems = (list) => S.st.lists[list].items.filter((i) => i.checked);

// Shown when something is out of date or the server can't be reached. The age is when the OLDEST affected data was really fetched.
// Calendar not loading (calDownText) and missing events (missingText) have their own notes, so the calendar is not also out of date here.
export function staleText() {
  const st = S.st;
  const bad = ['weather', 'calendar', 'lists'].filter((k) => st.stale[k] && !(k === 'calendar' && (calDown() || missingText())));
  if (!S.offline && !bad.length) return null;
  const times = (S.offline ? ['weather', 'calendar', 'lists'] : bad).map((k) => (st.asOf && st.asOf[k]) || null);
  const oldest = times.some((t) => !t) ? null : times.sort()[0];
  // name the sources when only some are out of date: "Weather out of date", "Calendar and lists out of date"
  const what = S.offline ? 'Offline' : bad.length === 3 ? 'Out of date' : bad.map((k, i) => (i ? k : k[0].toUpperCase() + k.slice(1))).join(' and ') + ' out of date';
  return what + ' · ' + (oldest ? 'updated ' + ageText(oldest, now()) : 'no data yet');
}

// Something on the mini a person has to fix (server attention(), e.g. an expired Google sign-in): there is no other alert.
export const staleNote = () => [calDownText(), missingText(), staleText()].filter(Boolean).map((t) => h('span', { class: 'stale' }, t));
// Some calendar events are not on screen (a feed gave nothing, or a series was dropped): a free-looking day may not be free.
const missingText = () => !S.offline && !calDown() && !!(S.st.partial && S.st.partial.calendar) && 'Some events missing';
// The server could read no calendar at all (data.js down): empty days are not free days. Offline: the page keeps what it last had.
export const calDown = () => !S.offline && !!(S.st.down && S.st.down.calendar);
export const calDownText = () => calDown() && 'Calendar not loading' + (S.st.asOf && S.st.asOf.calendar ? ' since ' + ageText(S.st.asOf.calendar, now()) : '');

// Everything a person may need to know is wrong: stale data first, then the server's attention() notes (e.g. an expired Google sign-in,
// a failed backup). There is no other alert, so none of them may hide behind another.
export const problems = () => [calDownText(), missingText(), staleText()].concat(S.st.attention || []).filter(Boolean);
// night only: it has no problem sheet, and a missed warning is the one note with something to do right away
export const attentionNotes = () => (S.st.attention || []).map((t) => h('div', { class: 'stale' }, /^Weather alerts not loading/.test(t) ? t + ' \u00b7 check a weather app' : t));

// Data this old (a source stale, or the mini offline) is likely wrong: home and night fade and say since when, rather than look current.
// Old weather alone leaves the events and lists alone: only home's temperatures fade (weatherOld).
const OLD_MS = 6 * 36e5;
// A calendar that is not loading with no events to show has nothing to fade: its empty days say so instead (home dayCard). Events the
// page kept from before (store.js refresh, after a server restart mid-outage) do fade.
function oldOf(keys) {
  const st = S.st;
  const t = (S.offline ? keys : keys.filter((k) => st.stale && st.stale[k] && !(k === 'calendar' && calDown() && !(st.calendar && st.calendar.events.length)))).map((k) => Date.parse((st.asOf && st.asOf[k]) || '')).filter((x) => x === x); // no data yet: nothing to fade
  if (!t.length) return null;
  const oldest = Math.min.apply(null, t);
  return now() - oldest > OLD_MS ? new Date(oldest).toISOString() : null;
}
export const oldSince = () => oldOf(S.offline ? ['weather', 'calendar', 'lists'] : ['calendar', 'lists']);
export const weatherOld = () => !!oldOf(['weather']);
export function oldNote() {
  const since = oldSince();
  return since && h('div', { class: 'oldmsg' }, h('b', null, 'Not updated since ' + ageText(since, now())), h('div', null, "These events and lists may be wrong. If it's still like this tomorrow, get it looked at."));
}

// due date chip for a to-do: [label, highlight?]
export function dueLabel(due) {
  const today = keyOf(now());
  if (!due) return null;
  if (due < today) return ['Overdue', true];
  if (due === today) return ['Today', true];
  if (due === addKey(today, 1)) return ['Tomorrow', true];
  return [due <= addKey(today, 6) ? DAYS[dow(due)] : monthDay(due), false];
}

// The Day and Month views' own calendar read, kept on the view's params (p): read again after 5 minutes or a calendar edit; a failure
// keeps what was shown (p.failed says so). A failure, "down" or "stale" is retried after 30 s, not at once. The view redraws when the answer lands, if still open.
export function loadCalendar(p, from, to) {
  if (p.loading || (p.at && Date.now() - p.at <= 300000 && p.v === calVersion())) return;
  p.v = calVersion();
  p.loading = true;
  const done = (ev, failed) => { p.loading = false; p.at = failed || ev.down || ev.stale ? Date.now() - 270000 : Date.now(); p.events = ev; p.failed = failed; p.note = ev && (ev.down ? 'Calendar not loading' : ev.partial ? 'Some events missing' : ev.stale ? 'Calendar out of date' : null); if (N.params === p) (N.touching ? N.softRender : N.render)(); }; // a finger down: wait it out, or the button under it may change
  calendar(from, to).then((ev) => done(ev, false), () => done(p.events, true));
}
