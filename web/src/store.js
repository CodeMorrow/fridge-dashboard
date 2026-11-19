import { get, req } from './api.js';
import { toast } from './util.js';

export const S = { st: null, profile: null, skew: 0, offline: false, game: null };
const subs = [];
export const subscribe = (f) => subs.push(f);
const emit = () => subs.forEach((f) => f());
export const now = () => new Date(Date.now() + S.skew);

export async function init(display, nowParam) {
  S.profile = await get('/api/display/' + display);
  S.st = await get('/api/state');
  // The clock follows the server's "now" once at boot, then ticks locally (mock mode pins "now" to the sample week).
  S.skew = (nowParam ? Date.parse(nowParam) : Date.parse(S.st.now)) - Date.now();
}

let busy = 0;
export async function refresh() {
  if (busy) return; // don't clobber optimistic edits that are still in flight
  try { S.st = await get('/api/state'); S.offline = false; } catch (e) { S.offline = true; }
  emit();
}

const mc = {};
export function calendar(from, to) {
  const k = from + to;
  if (!mc[k] || Date.now() - mc[k].t > 300000) {
    mc[k] = { t: Date.now(), p: get('/api/calendar?from=' + from + '&to=' + to).then((r) => r.events) };
    mc[k].p.catch(() => { delete mc[k]; });
  }
  return mc[k].p;
}

// Optimistic list edits: update the page now, roll back with a toast if the server call fails.
let seq = 0;
const items = (l) => S.st.lists[l].items;
const write = (fn) => { busy++; return fn().then((r) => { busy--; return r; }, (e) => { busy--; throw e; }); };

export async function addItem(list, content, sectionId) {
  const tmp = { id: 'tmp' + ++seq, content, checked: false, sectionId: sectionId || null, parentId: null };
  if (list === 'todos') tmp.due = null;
  items(list).push(tmp);
  emit();
  tmp.pending = write(() => req('POST', '/api/lists/' + list + '/items', sectionId ? { content, sectionId } : { content }));
  try { Object.assign(tmp, await tmp.pending); } catch (e) { items(list).splice(items(list).indexOf(tmp), 1); toast("Couldn't add " + content); }
  delete tmp.pending;
  emit();
}

async function change(list, id, patch, call) {
  const it = items(list).find((i) => i.id === id);
  if (!it) return;
  if (it.pending) { try { await it.pending; } catch (e) { return; } }
  const old = {};
  for (const k in patch) { old[k] = it[k]; it[k] = patch[k]; }
  emit();
  try { await write(() => call(it.id)); } catch (e) { Object.assign(it, old); toast("Couldn't save that change"); emit(); }
}
const url = (l, id, tail) => '/api/lists/' + l + '/items/' + id + (tail || '');
export const setChecked = (l, id, checked) => change(l, id, { checked }, (i) => req('POST', url(l, i, checked ? '/check' : '/uncheck')));
export const rename = (l, id, content) => change(l, id, { content }, (i) => req('PATCH', url(l, i), { content }));
export const setSection = (l, id, sectionId) => change(l, id, { sectionId }, (i) => req('PATCH', url(l, i), { sectionId }));
export const setDue = (l, id, due) => change(l, id, { due }, (i) => req('PATCH', url(l, i), { due }));

export async function remove(list, id) {
  const arr = items(list);
  let it = arr.find((x) => x.id === id);
  if (!it) return;
  if (it.pending) { try { await it.pending; } catch (e) { return; } }
  const at = arr.indexOf(it);
  if (at < 0) return;
  arr.splice(at, 1);
  emit();
  try { await write(() => req('DELETE', url(list, it.id))); } catch (e) { arr.splice(Math.min(at, arr.length), 0, it); toast("Couldn't delete " + it.content); emit(); }
}
