import { get, req, report } from './api.js';
import { toast, undoToast, keyOf } from './util.js';

export const S = { st: null, profile: null, skew: 0, offline: false, game: null, season: null, srv: null, fixedClock: false, lastNow: null, reads: 0 }; // reads: server states taken in (the e2e waits for one to be drawn)

// Subscribers hear 'local' (the user just changed something: redraw at once) or 'bg' (a background refresh: redraw when no finger is down).
const subs = [];
export const subscribe = (f) => subs.push(f);
const emit = (kind) => subs.forEach((f) => { try { f(kind); } catch (e) { report('view', e); } }); // one broken view must not stop the store
// The weather section with every part present, so a screen never has to ask whether it exists (the server sends an empty one when Open-Meteo is down).
export const weatherOf = (st) => ({ current: { temp: null, code: 0 }, daily: [], hourly: [], ...((st && st.weather) || {}) });
export const now = () => new Date(Date.now() + S.skew);

// What the server last told us about each list item. A failed save is undone to THIS, not to what the screen showed a moment ago
// (which may itself have been an edit that never reached the server).
const snap = (st) => {
  const o = {};
  for (const l in st.lists) { o[l] = {}; st.lists[l].items.forEach((i) => { o[l][i.id] = { content: i.content, checked: i.checked, due: i.due, sectionId: i.sectionId }; }); }
  return o;
};

// Adopt a state from the server: the page shows it, and it becomes the truth that failed saves are undone to.
export function setState(st) { if (!st || typeof st.lists !== 'object' || !st.lists) throw new Error('state has no lists'); const srv = snap(st); if (st.calendar && st.calendar.events) st.calendar.events = overlay(st.calendar.events); S.st = st; S.srv = srv; } // snap first: a malformed state throws before anything changes

// The time to set the clock to. "now" is taken before the server's upstream fetches (up to ~10 s), so a live server's updatedAt,
// stamped as the reply went out, is the better anchor. A pinned sample "now" sits far from updatedAt (real time): use the sample.
const anchor =(st) => {
  const n = Date.parse(st.now), u = Date.parse(st.updatedAt);
  return u && Math.abs(u - n) < 60000 ? u : n;
};

export async function init(display, nowParam) {
  S.profile = await get('/api/display/' + display);
  const st = await get('/api/state');
  if (!Number.isFinite(anchor(st))) throw new Error('state has no usable now'); // like refresh: before anything changes; the caller retries
  setState(st);
  // The clock follows the server and ticks locally in between. It is re-anchored on every refresh (the frame's own clock may be
  // corrected after it boots) unless ?now= forces a time or the server pins "now" (sample data returns the same value every time).
  const forced = nowParam ? Date.parse(nowParam) : NaN; // an unreadable ?now= is ignored
  S.fixedClock = Number.isFinite(forced);
  S.lastNow = S.st.now;
  S.skew = (S.fixedClock ? forced : anchor(S.st)) - Date.now();
}

// wseq changes whenever a write starts or finishes. A refresh that began before that may carry data older than the write, so it is dropped.
let busy = 0, wseq = 0, rt = null, refreshing = false, again = false;
export async function refresh() {
  if (busy || refreshing) return; // edits are still in flight, or the last refresh hasn't answered or timed out yet
  refreshing = true;
  const mine = wseq;
  try {
    const st = await get('/api/state');
    S.offline = false; // the network answered
    if (busy || wseq !== mine) return;
    // bad payload (no lists, or a "now" that gives a NaN clock): keep the old state, not "offline"; redraw so a stale offline badge clears
    const prev = S.st, prevSrv = S.srv;
    try { if (!Number.isFinite(anchor(st))) throw new Error('state has no usable now'); setState(st); } catch (e) { report('malformed state', e); emit('bg'); return; }
    // A source the server has not loaded since it restarted comes back empty (stale, asOf null): keep what this page already shows, with its real age.
    if (prev && st.stale && st.asOf) ['weather', 'calendar', 'lists'].forEach((k) => {
      if (!st.stale[k] || st.asOf[k] || !prev[k]) return;
      S.st[k] = prev[k];
      st.asOf[k] = prev.asOf ? prev.asOf[k] : null;
      if (k === 'lists') S.srv = prevSrv;
    });
    // a pinned "now" never changes: leave the local clock alone (a restart with another sample time does change it, and re-anchors)
    if (!S.fixedClock && st.now !== S.lastNow) S.skew = anchor(st) - Date.now();
    S.lastNow = st.now;
    S.reads++;
  } catch (e) { S.offline = true; } finally {
    refreshing = false;
    if (again) { again = false; refresh(); } // a write settled while this one was out, so its answer may predate the write: read again
  }
  emit('bg');
}
// after any write settles, re-read the server's truth (a repeating task, a failed save and so on)
export function refreshSoon() {
  if (rt) clearTimeout(rt);
  rt = setTimeout(() => { rt = null; if (refreshing) again = true; else refresh(); }, 900);
  if (rt && rt.unref) rt.unref(); // Node (tests): don't keep the process alive
}

const mc = {};
export function calendar(from, to) {
  const k = from + to;
  if (!mc[k] || Date.now() - mc[k].t > 300000) {
    const keys = Object.keys(mc);
    if (keys.length >= 12) delete mc[keys[0]]; // months visited long ago are dropped
    const c = mc[k] = { t: Date.now() };
    c.p = get('/api/calendar?from=' + from + '&to=' + to).then((r) => {
      if (r.down || r.stale) c.t = Date.now() - 270000; // not a good read: ask again after 30 s, not 5 minutes
      return Object.assign(overlay(r.events), { down: !!r.down, partial: !!r.partial, stale: !!r.stale });
    });
    mc[k].p.catch(() => { delete mc[k]; });
  }
  return mc[k].p;
}

// Optimistic list edits: the page changes at once; the server call follows; a failure rolls back with a toast.
// Writes to one item run in order (a check then an uncheck can't overtake each other), and an item that is still being created
// waits for its real id before anything is sent for it.
let seq = 0;
const items = (l) => S.st.lists[l].items;
const write = (fn) => {
  busy++; wseq++;
  const done = () => { busy--; wseq++; refreshSoon(); };
  return fn().then((r) => { done(); return r; }, (e) => { done(); throw e; });
};
// A sheet opened on a new row still holds its temporary id. Row objects are replaced by every refresh, so the link lives here, not on the row.
// shortcut: moved and failedAdds are unbounded for the life of the page (a tiny string pair per add); fine because the page reloads nightly. Cap them only if a page can live for weeks.
const moved = new Map(), failedAdds = new Set();
export const find = (l, id) => { const real = moved.get(id) || id; return items(l).find((i) => i.id === real); };
// Said at most once per second per item, since one Save runs several edits in a row; silent for an add that already said it failed.
let goneId = null, goneAt = 0;
function gone(id, what) {
  if (failedAdds.has(id) || (goneId === id && Date.now() - goneAt < 1000)) return;
  goneId = id; goneAt = Date.now();
  toast("Couldn't " + what + ": that item isn't on the list any more");
}
// The row for an id, or (after one truthful toast) nothing.
export function findOrGone(l, id, what) { const it = find(l, id); if (!it) gone(id, what); return it; }
// Which edit of a thing is the newest. A Try again resends only that one: an older edit must not undo or overtake a newer one, saved or refused.
const edits = new Map(); // id -> { field: the number of its newest edit }
const stamps = (id) => { if (!edits.has(id)) edits.set(id, {}); return edits.get(id); };
const newest = (id, field) => { const o = stamps(id), n = ++seq; o[field] = n; return () => o[field] === n && !(o.gone > n); };
// Deleting an item is newer than all its edits; `undo` takes the stamp back.
const newestGone = (id) => {
  const o = stamps(id), n = ++seq, was = o.gone || 0;
  o.gone = n;
  const last = () => Object.keys(o).every((k) => o[k] <= n);
  last.undo = () => { if (o.gone === n) o.gone = was; };
  return last;
};
// The same for an event, on each calendar it is on: a change to the whole series is newer than those to its days, and the other way round.
const newestEv = (ev, all) => {
  const n = ++seq, os = [ev].concat(ev.also || []).map((r) => { const o = stamps('event ' + (r.calendar || r.calendarName) + ' ' + r.uid), k = all ? 'all' : 'day ' + r.rid, was = o[k] || 0; o[k] = n; return { o, k, was }; });
  const last = () => os.every(({ o, k }) => (all ? Object.keys(o).every((x) => o[x] <= n) : o[k] === n && !(o.all > n)));
  last.undo = () => os.forEach(({ o, k, was }) => { if (o[k] === n) o[k] = was; }); // a delete taken back: the edit before it is the newest again
  return last;
};
const isTemp = (it) => String(it.id).indexOf('tmp') === 0;
// A failed write's Try again: the same call from the start (a delete without the Undo wait). Not for a 4xx: sending it again gets the same no.
// Not for an add whose reply never came (timeout, aborted): it may have landed, and a second one would be a duplicate. A list add also
// not after a dropped connection or a 5xx: the server finds a landed Todoist add only when it can tell it apart (lists.js add), except a
// 503, which says nothing reached Todoist. An event add keeps its Try again there: the server sends its own event id twice, and a lost
// reply's duplicate is the known limit.
const retry = (e, f, add) => { const m = e && e.message; return /HTTP 4/.test(m) || (add && /timeout|aborted/.test(m)) || (add === 'list' && /network|HTTP 5(?!03)/.test(m)) ? undefined : f; };
// The one 4xx worth trying again: the server takes only so many changes a minute (index.js writeAllowed). One message for all of them, so
// one Try again resends them all; it stays for that minute, or it would be gone before the server takes changes again.
const failed = (e, msg, f, add) => (/HTTP 429/.test(e && e.message) ? toast('Too many changes in a minute. Wait a little, then try again', f, 60000) : toast(msg, retry(e, f, add)));

export async function addItem(list, content, sectionId, due) {
  const tmp = { id: 'tmp' + ++seq, content, checked: false, sectionId: sectionId || null, parentId: null };
  if (list === 'todos') tmp.due = null;
  items(list).push(tmp);
  emit('local');
  // the real id is set inside the chain, before anything chained on it (the date below, an edit) runs: on the frame's old engine an
  // `await` here would resume only after those, and they would still see the temporary id and send nothing
  tmp.pending = write(() => req('POST', '/api/lists/' + list + '/items', sectionId ? { content, sectionId } : { content })).then((r) => { moved.set(tmp.id, r.id); edits.set(r.id, stamps(tmp.id)); tmp.id = r.id; return r; });
  if (due) setDue(list, tmp.id, due); // sent once the add has its real id; a failed add sends nothing
  try {
    const r = await tmp.pending; // only the id (above) and date from the reply: a rename or check made while the add was out must stay on screen
    if (r.due !== undefined && !tmp.due) tmp.due = r.due; // a date set meanwhile (here or in the edit sheet) is on its way: keep it
    if (S.srv && S.srv[list]) S.srv[list][tmp.id] = { content: r.content === undefined ? content : r.content, checked: !!r.checked, due: r.due === undefined ? null : r.due, sectionId: r.sectionId === undefined ? sectionId || null : r.sectionId };
  } catch (e) {
    const arr = items(list), i = arr.indexOf(tmp);
    if (i >= 0) arr.splice(i, 1); // never splice(-1): that would remove the last real row
    failedAdds.add(tmp.id);
    failed(e, "Couldn't add " + content, () => addItem(list, content, sectionId, due), 'list');
    emit('local'); // the row goes as the toast comes, not a moment later
  }
  delete tmp.pending;
  emit('bg'); // the reply lands at any moment, maybe under a finger: a redraw then would take away the row being touched
}

async function change(list, id, patch, call, why = 'local') {
  const it = findOrGone(list, id, 'save that change');
  if (!it) return null;
  const last = Object.keys(patch).map((k) => newest(it.id, k));
  const old = {};
  for (const k in patch) { old[k] = it[k]; it[k] = patch[k]; }
  emit(why);
  const prev = it.chain || it.pending || Promise.resolve();
  const task = prev.catch(() => {}).then(() => (it.removed || isTemp(it) ? null : write(() => call(it.id)))); // a failed add leaves a temp id: nothing to send
  it.chain = task.catch(() => {});
  try {
    const r = await task;
    const s = r !== null && S.srv && S.srv[list] && S.srv[list][it.id];
    if (s) { // the server has it now, as it answered (a repeating task comes back unchecked with a new date)
      Object.assign(s, patch);
      const due = s.due;
      ['checked', 'due', 'content'].forEach((k) => { if (r && r[k] !== undefined) s[k] = r[k]; });
      if (r && r.checked && r.due === null && !('due' in patch)) s.due = due; // a completed record carries due:null; its date still stands
    }
    return r;
  } catch (e) {
    const truth = (S.srv && S.srv[list] && S.srv[list][it.id]) || old;
    for (const k in old) if (it[k] === patch[k]) it[k] = k in truth ? truth[k] : old[k]; // only undo if a later edit hasn't already replaced it; undo to what the server has
    const was = {};
    for (const k in patch) was[k] = it[k];
    // Try again only while nothing newer has replaced it: a later edit that saved must not be undone by an old retry
    failed(e, "Couldn't save that change", () => { const cur = find(list, id); if (cur && last.every((f) => f()) && Object.keys(was).every((k) => cur[k] === was[k])) change(list, id, patch, call); });
    emit('local');
    return null;
  }
}
const url = (l, id, tail) => '/api/lists/' + l + '/items/' + id + (tail || '');

export async function setChecked(l, id, checked, why) {
  const r = await change(l, id, { checked }, (i) => req('POST', url(l, i, checked ? '/check' : '/uncheck')), why);
  const it = find(l, id);
  if (r && it && checked && r.checked === false) { // a repeating task: Todoist rescheduled it instead of completing it
    it.checked = false;
    if (r.due !== undefined) it.due = r.due;
    toast('That one repeats, so it is back on the list with its next date');
    emit('local');
  }
}
export const rename = (l, id, content) => change(l, id, { content }, (i) => req('PATCH', url(l, i), { content }));
export const setSection = (l, id, sectionId) => change(l, id, { sectionId }, (i) => req('PATCH', url(l, i), { sectionId }));
export const setDue = (l, id, due) => change(l, id, { due }, (i) => req('PATCH', url(l, i), { due }));

// Set (or, with '', clear) a day's dinner. On screen at once; if the save fails the old one comes back.
export async function setDinner(date, name) {
  const d = S.st.dinner, id = 'dinner ' + date, o = stamps(id), last = newest(id, 'name');
  if (!o.out) o.saved = (d.week || (d.week = {}))[date]; // what the server has: with saves still out, the screen shows something newer
  o.out = (o.out || 0) + 1;
  const apply = (v) => { if (v) d.week[date] = v; else delete d.week[date]; if (date === keyOf(now())) d.tonight = v || null; };
  apply(name);
  if (name) d.recent = [name].concat((d.recent || []).filter((x) => x !== name)).slice(0, 8);
  emit('local');
  try { await write(() => req('PUT', '/api/dinner/' + date, { name })); o.saved = name || undefined; } catch (e) {
    const was = o.saved;
    if (last()) apply(was);
    failed(e, "Couldn't save that dinner", () => { if (last() && (S.st.dinner.week || {})[date] === was) setDinner(date, name); }); // Try again: not over a newer dinner
    emit('local');
  } finally { o.out--; }
}

// Delete is instant on screen, but the server call waits `ms` so Undo can cancel it. Refreshes are held off meanwhile (busy), else
// the next poll would bring the row back. A second delete makes the first final.
const UNDO_MS = 6000;
let held = null;
// The Undo wait both deletes share: sends after `ms` unless Undo is tapped (then `restore`). send(release) must call release()
// once nothing it waits for can bring the row back (refreshes stay held off until then).
function undoable(label, ms, send, restore) {
  busy++; wseq++;
  const release = () => { busy--; wseq++; };
  return new Promise((resolve) => {
    let timer, bar;
    const commit = async () => {
      if (held === commit) held = null;
      clearTimeout(timer);
      if (bar) bar.close();
      try { await send(release); } finally { resolve(); }
    };
    if (!ms) return commit();
    held = commit;
    timer = setTimeout(commit, ms);
    bar = undoToast(label, () => {
      if (held === commit) held = null;
      clearTimeout(timer); bar.close(); release(); restore(); emit('local'); resolve();
    }, ms);
  });
}
export function remove(list, id, ms = UNDO_MS) {
  if (held) held();
  const arr = items(list);
  const it = findOrGone(list, id, 'delete');
  if (!it) return Promise.resolve();
  const last = newestGone(it.id);
  const at = arr.indexOf(it);
  arr.splice(at, 1);
  it.removed = true; // queued edits for this item are dropped
  emit('local');
  const restore = () => {
    it.removed = false;
    const cur = items(list);
    if (!failedAdds.has(it.id) && cur.indexOf(it) < 0) cur.splice(Math.min(at, cur.length), 0, it); // put it back where it was (not a row whose add failed: it doesn't exist)
  };
  return undoable('Deleted \u201c' + it.content + '\u201d', ms, async (release) => {
    try {
      await (it.chain || it.pending || Promise.resolve()).catch(() => {});
      release(); // write() takes its own hold
      if (isTemp(it)) return; // its add never succeeded: nothing exists to delete
      await write(() => req('DELETE', url(list, it.id)));
    } catch (e) {
      restore();
      failed(e, "Couldn't delete " + it.content, () => { if (last() && find(list, id)) remove(list, id, 0); });
      emit('local');
    }
  }, () => { last.undo(); restore(); });
}

// Home rows check off on one tap, and the row leaves the screen: same Undo wait as a delete. Nothing is sent until it ends, so
// Undo also works on a repeating task (the server would move its date, which an uncheck does not bring back).
export function checkOff(list, id, ms = UNDO_MS) {
  if (held) held();
  const it = findOrGone(list, id, 'save that change');
  if (!it) return Promise.resolve();
  it.checked = true;
  emit('local');
  const last = newest(it.id, 'checked'); // a check or uncheck on the list screen during the wait takes over
  const uncheck = () => { const cur = find(list, id); if (cur && last()) cur.checked = false; };
  return undoable('Checked off \u201c' + it.content + '\u201d', ms, async (release) => {
    release(); // write() takes its own hold
    const cur = find(list, id);
    if (!cur || !last()) return; // taken over, or deleted, during the wait
    cur.checked = false; // so a refused save rolls back to unchecked
    await setChecked(list, id, true, 'bg'); // it looks no different: never redraw under a finger
  }, uncheck);
}

// Calendar edits (/api/events). A saved event shows at once (it pulses: see theme.js pulse) and stays on screen until the feed has
// it (about 1 s on Google, but its iCal feed can lag) or for HOLD_MS; the event it replaces stays hidden as long. A deleted event stays
// hidden the same way. HOLD_MS outlasts the server's 5 min feed cache, so a lagging feed can't flip a change back meanwhile. A failed save rolls back with a toast.
// A new time for a whole series ("all") changes days that aren't drawn here: that one still waits for the feed.
// One edit is several Google calls in a row (up to 10 s each, per copy of a shared event): the page waits up to 90 s, not the
// usual 25 s, so a slow save that then succeeds is not rolled back with "Couldn't save" (a retry would add a duplicate). The event is already on screen meanwhile.
const EVENT_MS = 90000;
function evFail(e, what, again, add) {
  if (/503/.test(e.message)) return toast("Calendar edits aren't set up yet. Get this looked at.");
  failed(e, "Couldn't " + what, again, add);
}
let calV = 0;
export const calVersion = () => calV; // bumped after a calendar edit: the month view reads its events again
const forgetMonths = () => { calV++; for (const k in mc) delete mc[k]; };
const HOLD_MS = 8 * 60000; // the feed may be re-read up to a minute after the write, then cached 5 min
let pend = [], hidden = []; // hidden: deletes the feed may still show ({ hit, at })
// b is the saved copy; a feed event folded from several calendars (data.js foldShared) lists them all in `calendars`
const sameEv = (a, b) => a.title === b.title && (a.calendars || [a.calendarName]).indexOf(b.calendarName) >= 0 && !!a.allDay === !!b.allDay && Date.parse(a.start) === Date.parse(b.start) && Date.parse(a.end) === Date.parse(b.end);
const sameId = (a, b) => !!a.uid && a.uid === b.uid && a.calendarName === b.calendarName && (a.rid || null) === (b.rid || null);
// Lays the saves still waiting for the feed over a list of events from the server.
export const resetHolds = () => { pend = []; hidden = []; forgetMonths(); }; // tests: each starts with nothing held
export function overlay(events) {
  const t = Date.now();
  // a shared event moved to one person is done only when the feed no longer shows it shared (the old copies are deleted)
  const done = (e, p) => sameEv(e, p.ev) && !(p.old && p.old.calendars && !p.ev.calendars && e.calendars);
  pend = pend.filter((p) => t - p.at < HOLD_MS && !events.some((e) => done(e, p)));
  hidden = hidden.filter((d) => t - d.at < HOLD_MS); // by age only: a day or month without the event says nothing about the feed
  if (!pend.length && !hidden.length) return events;
  return events.filter((e) => !pend.some((p) => p.old && sameId(e, p.old)) && !hidden.some((d) => d.hit(e))).concat(pend.map((p) => p.ev));
}
// The name to send with an edit: none if it didn't change, as the one shown may not be the real one ("(No title)" stands for none, a very
// long one is cut). But a copy whose own new name may still fail to save (`named`) sends it again.
export const titleToSend = (old, title) => (title === old.title.trim() && !old.named ? undefined : title);
// `arrays` are the event lists on screen (as for removeEvent); `old` is the event being changed (none for an add).
export async function saveEvent(method, body, arrays, old) {
  const last = old ? newestEv(old, body.scope === 'all') : () => true; // an add stands alone
  const title = body.title === undefined ? old.title : body.title; // left out: the name didn't change (sheets.js)
  let undo = null, entry = null; // entry: this save's overlay (not the delete hold `held` above)
  if (body.scope !== 'all') {
    const ev = Object.assign({}, old, { title, allDay: body.allDay, start: body.start, end: body.end, saved: Date.now() });
    if (body.title !== undefined) ev.named = true;
    ev.calendarName = old ? body.to || old.calendarName : body.calendar;
    if (!old || ev.calendarName !== old.calendarName) { // a shared event moved to one person: the server keeps that person's own copy if any
      const own = old && (old.also || []).filter((r) => r.calendar === ev.calendarName)[0];
      if (own) { ev.uid = own.uid; ev.rid = own.rid; }
      delete ev.calendars; delete ev.also;
    }
    const prev = old && pend.filter((x) => x.ev === old)[0]; // editing an edit still waiting for the feed: it replaces that one
    const p = { ev, old: prev ? prev.old : old, prev, at: Date.now() };
    if (prev) { prev.next = p; pend = pend.filter((x) => x !== prev); }
    const lists = [S.st.calendar.events].concat(arrays || []).filter((a, i, all) => a && all.indexOf(a) === i);
    const taken = [];
    lists.forEach((a) => {
      if (old) for (let i = a.length - 1; i >= 0; i--) if (sameId(a[i], old)) taken.push([a, a.splice(i, 1)[0]]);
      a.push(ev); // the views sort by time
    });
    p.orig = prev ? prev.orig : taken; // the copies as the feed had them, before any of these edits
    pend.push(p);
    entry = p;
    undo = () => {
      // a later edit already replaced this one (each sends the whole event): nothing on screen to take back
      // or it was deleted meanwhile (removeEvent): the delete decides what shows
      if (p.next || p.gone) { p.failed = true; return; }
      let q = prev;
      while (q && q.failed) q = q.prev; // back to the last edit that didn't fail, else the feed's own copy
      pend = pend.filter((x) => x !== p).concat(q ? [q] : []);
      lists.forEach((a) => { const i = a.indexOf(ev); if (i >= 0) a.splice(i, 1); });
      if (q) q.next = null;
      (q ? lists.map((a) => [a, q.ev]) : p.orig).forEach((t) => { if (t[0].indexOf(t[1]) < 0) t[0].push(t[1]); });
    };
    emit('local');
  }
  try { await write(() => req(method, '/api/events', body, EVENT_MS)); } catch (e) { if (undo) { undo(); forgetMonths(); emit('local'); } evFail(e, 'save ' + title, () => { if (last()) saveEvent(method, body, arrays, old); }, method === 'POST'); return; } // a month read meanwhile holds the failed event
  if (entry) entry.at = Date.now(); // the wait for the feed (HOLD_MS) starts once Google has the change, however slow the save was
  forgetMonths();
  toast('Saved ' + title);
}

// Like a list delete: gone from the screen at once, sent after the Undo toast runs out. `arrays` are the event lists on screen
// (the state's, and the month view's own); every copy of the event in them hides: one instance, or the whole series with "all".
export function removeEvent(ev, scope, arrays, ms = UNDO_MS) {
  if (held) held();
  const last = newestEv(ev, scope === 'all');
  const hit = (e) => e.calendarName === ev.calendarName && e.uid === ev.uid && (scope === 'all' || e.rid === ev.rid);
  // after the delete: any copy of a shared event (a lagging feed may fold them with another copy first, or show one alone)
  const copies = [{ calendar: ev.calendarName, uid: ev.uid, rid: ev.rid }].concat(ev.also || []);
  const hitAny = (e) => copies.some((r) => e.calendarName === r.calendar && e.uid === r.uid && (scope === 'all' || (e.rid || null) === (r.rid || null)));
  const hold = { hit: hitAny, at: Date.now() }; // hidden from the tap, not once sent: a day or month read landing during the Undo wait must not draw it again
  hidden.push(hold);
  const taken = [];
  arrays.filter((a, i) => a && arrays.indexOf(a) === i).forEach((a) => { for (let i = a.length - 1; i >= 0; i--) if (hit(a[i])) taken.push([a, a.splice(i, 1)[0]]); });
  const dropped = pend.filter((p) => hit(p.ev)); // a saved event still waiting for the feed: the overlay would draw it again
  pend = pend.filter((p) => !hit(p.ev));
  dropped.forEach((p) => { p.gone = true; });
  const restore = () => { // the views sort by time; a save that failed during the wait isn't drawn again
    hidden = hidden.filter((d) => d !== hold);
    const back = (t) => { if (t[0].indexOf(t[1]) < 0) t[0].push(t[1]); };
    taken.forEach((t) => { // a copy whose save failed meanwhile: the original goes back instead
      const f = dropped.filter((p) => p.failed && p.ev === t[1])[0];
      if (f) f.orig.filter((o) => o[0] === t[0]).forEach(back); else back(t);
    });
    dropped.forEach((p) => { p.gone = false; });
    pend = pend.concat(dropped.filter((p) => !p.failed));
  };
  emit('local');
  const body = { calendar: ev.calendarName, uid: ev.uid, rid: ev.rid || null, scope: ev.rid ? scope : null, also: ev.also }; // a shared event: every copy
  return undoable('Deleted “' + ev.title + '”', ms, async (release) => {
    release();
    try { await write(() => req('DELETE', '/api/events', body, EVENT_MS)); hold.at = Date.now(); if (hidden.indexOf(hold) < 0) hidden.push(hold); forgetMonths(); } catch (e) { restore(); evFail(e, 'delete ' + ev.title, () => { if (last()) removeEvent(ev, scope, arrays, 0); }); emit('local'); } // the hold restarts once Google has it
  }, () => { last.undo(); restore(); });
}
