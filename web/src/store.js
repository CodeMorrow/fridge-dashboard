import { get, req } from './api.js';
import { toast } from './util.js';

export const S = { st: null, profile: null, skew: 0, offline: false, game: null };

// Subscribers hear 'local' (the user just changed something: redraw at once) or 'bg' (a background refresh: redraw when no finger is down).
const subs = [];
export const subscribe = (f) => subs.push(f);
const emit = (kind) => subs.forEach((f) => { try { f(kind); } catch (e) { console.error(e); } }); // one broken view must not stop the store
// The weather section with every part present, so a screen never has to ask whether it exists (the server sends an empty one when Open-Meteo is down).
export const weatherOf = (st) => ({ current: { temp: null, code: 0, text: '', hi: null, lo: null }, daily: [], hourly: [], ...((st && st.weather) || {}) });
export const now = () => new Date(Date.now() + S.skew);

export async function init(display, nowParam) {
  S.profile = await get('/api/display/' + display);
  S.st = await get('/api/state');
  // The clock follows the server's "now" once at boot, then ticks locally (mock mode pins "now" to the sample week).
  S.skew = (nowParam ? Date.parse(nowParam) : Date.parse(S.st.now)) - Date.now();
}

// wseq changes whenever a write starts or finishes. A refresh that began before that may carry data older than the write, so it is dropped.
let busy = 0, wseq = 0, rt = null;
export async function refresh() {
  if (busy) return; // edits are still in flight
  const mine = wseq;
  try {
    const st = await get('/api/state');
    if (busy || wseq !== mine) return;
    S.st = st;
    S.offline = false;
  } catch (e) { S.offline = true; }
  emit('bg');
}
// after any write settles, re-read the server's truth (a repeating task, a failed save and so on)
function refreshSoon() {
  if (rt) clearTimeout(rt);
  rt = setTimeout(() => { rt = null; refresh(); }, 900);
  if (rt && rt.unref) rt.unref(); // Node (tests): don't keep the process alive
}

const mc = {};
export function calendar(from, to) {
  const k = from + to;
  if (!mc[k] || Date.now() - mc[k].t > 300000) {
    const keys = Object.keys(mc);
    if (keys.length >= 12) delete mc[keys[0]]; // months visited long ago are dropped
    mc[k] = { t: Date.now(), p: get('/api/calendar?from=' + from + '&to=' + to).then((r) => r.events) };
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
const isTemp = (it) => String(it.id).indexOf('tmp') === 0;

export async function addItem(list, content, sectionId) {
  const tmp = { id: 'tmp' + ++seq, content, checked: false, sectionId: sectionId || null, parentId: null };
  if (list === 'todos') tmp.due = null;
  items(list).push(tmp);
  emit('local');
  tmp.pending = write(() => req('POST', '/api/lists/' + list + '/items', sectionId ? { content, sectionId } : { content }));
  try { Object.assign(tmp, await tmp.pending); } catch (e) {
    const arr = items(list), i = arr.indexOf(tmp);
    if (i >= 0) arr.splice(i, 1); // never splice(-1): that would remove the last real row
    toast("Couldn't add " + content);
  }
  delete tmp.pending;
  emit('local');
}

async function change(list, id, patch, call) {
  const it = items(list).find((i) => i.id === id);
  if (!it) return null;
  const old = {};
  for (const k in patch) { old[k] = it[k]; it[k] = patch[k]; }
  emit('local');
  const prev = it.chain || it.pending || Promise.resolve();
  const task = prev.catch(() => {}).then(() => (it.removed || isTemp(it) ? null : write(() => call(it.id)))); // a failed add leaves a temp id: nothing to send
  it.chain = task.catch(() => {});
  try { return await task; } catch (e) {
    for (const k in old) if (it[k] === patch[k]) it[k] = old[k]; // only undo if a later edit hasn't already replaced it
    toast("Couldn't save that change");
    emit('local');
    return null;
  }
}
const url = (l, id, tail) => '/api/lists/' + l + '/items/' + id + (tail || '');

export async function setChecked(l, id, checked) {
  const r = await change(l, id, { checked }, (i) => req('POST', url(l, i, checked ? '/check' : '/uncheck')));
  const it = items(l).find((i) => i.id === id);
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

export async function remove(list, id) {
  const arr = items(list);
  const it = arr.find((x) => x.id === id);
  if (!it) return;
  const at = arr.indexOf(it);
  arr.splice(at, 1);
  it.removed = true; // queued edits for this item are dropped
  emit('local');
  const prev = it.chain || it.pending || Promise.resolve();
  try {
    await prev.catch(() => {});
    if (isTemp(it)) return; // its add never succeeded: nothing exists to delete
    await write(() => req('DELETE', url(list, it.id)));
  } catch (e) {
    it.removed = false;
    const cur = items(list);
    if (cur.indexOf(it) < 0) cur.splice(Math.min(at, cur.length), 0, it); // put it back where it was
    toast("Couldn't delete " + it.content);
    emit('local');
  }
}
