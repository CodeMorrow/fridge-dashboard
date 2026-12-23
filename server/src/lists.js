// The list store behind /api/lists/*: in-memory sample lists, or Todoist. Same interface either way.
import { cached } from './cache.js';
import { dayStart, keyOf, addKey, hourMinOf, wallToUtc } from './tz.js';
import { apiError } from './adapters/todoist.js';
import { logProblem, logOk } from './log.js';

const notFound = () => apiError(404, 'no such item');

export function createMockLists(seed) {
  let lists, seq;
  const reset = () => { lists = structuredClone(seed); seq = 1; };
  reset();
  const find = (name, id) => { const it = lists[name].items.find((i) => i.id === id); if (!it) throw notFound(); return it; };
  return {
    names: Object.keys(seed),
    status: () => 'mock',
    reset,
    async snapshot() { return { value: lists, stale: false, at: Date.now() }; },
    async sectionOk(name, sid) { return sid === null || lists[name].sections.some((s) => s.id === sid); },
    async add(name, content, sectionId) {
      const item = { id: `${name[0]}n${seq++}`, content, checked: false, sectionId: sectionId || null, ...(name === 'todos' ? { due: null } : {}) };
      lists[name].items.push(item);
      return item;
    },
    async check(name, id, checked) { const it = find(name, id); it.checked = checked; return it; },
    async patch(name, id, p) { const it = find(name, id); if ('content' in p) it.content = p.content; if ('due' in p) it.due = p.due; if ('sectionId' in p) it.sectionId = p.sectionId; return it; },
    async remove(name, id) { lists[name].items.splice(lists[name].items.indexOf(find(name, id)), 1); },
  };
}

// Todoist: active tasks plus today's completed ones (shown struck through so a mis-tap is easy to undo, even if the
// check-off happened on a phone). 55 s cache, refetched right after any write, last good copy served if Todoist is down.
export function createTodoistLists(td, projects, now = Date.now, limitsIn = {}) {
  const limits = { addMs: 19_000, baselineMs: 4_000, recoverMs: 4_000, sectionMs: 2_000, ...limitsIn };
  const names = Object.keys(projects);
  let status = 'down';
  const refused = new Set(); // lists whose last read Todoist refused (401/403: logged out, revoked, unshared): the frame says so
  // a datetime with Z or an offset is an instant: its date is the local one (20:00 Chicago is already the next day in UTC); plain dates and floating times keep their own date
  const instant = (s) => (/T.*(Z|[+-]\d\d:?\d\d)$/i.test(s) ? Date.parse(s) : NaN);
  const dueKey = (s) => { const ms = instant(s); return Number.isNaN(ms) ? s.slice(0, 10) : keyOf(ms); }; // NaN (e.g. offset +25:99): keep the written date, never throw
  const toItem = (t) => ({ id: t.id, content: t.content, checked: false, due: (t.due && t.due.date && dueKey(t.due.date)) || null, sectionId: t.section_id || null, parentId: t.parent_id || null, order: t.child_order || 0 });

  // Project layout (list / board / calendar) and sections change rarely: cached for 5 minutes, refetched early if a task points at an unknown section.
  const meta = {};
  names.forEach((n) => {
    meta[n] = cached(5 * 60_000, async () => {
      const [p, secs] = await Promise.all([td.project(projects[n]), td.sections(projects[n])]);
      return { viewStyle: p.view_style || 'list', sections: secs.filter((x) => !x.is_archived && !x.is_deleted).sort((x, y) => x.section_order - y.section_order).map((x) => ({ id: x.id, name: x.name })) };
    });
  });
  // throws if the layout/sections have never loaded: display falls back to a plain list, but WRITES that name a section must not be judged against nothing
  const getMeta = async (n) => (await meta[n]()).value;

  async function load(name) {
    const today = keyOf(now());
    // completed-today may be refused (e.g. 403 on a free account): open tasks still show, just without struck-through ones
    let doneErr = null;
    const donePromise = td.completedBetween(projects[name], dayStart(today), dayStart(addKey(today, 1))).catch((e) => { doneErr = e; return []; });
    let active;
    try { active = await td.activeTasks(projects[name]); refused.delete(name); } catch (e) { if (e.status === 401 || e.status === 403) refused.add(name); throw e; }
    const done = await donePromise;
    if (doneErr) logProblem('todoist done ' + name, doneErr); else logOk('todoist done ' + name); // not when open tasks failed too: that failure is already logged
    let m;
    try { m = await getMeta(name); } catch { m = { viewStyle: 'list', sections: [] }; } // shown as one plain list until the layout loads
    // a task in a section we don't know (created on a phone): refetch the sections, but at most every 30 s (an archived section would repeat this forever)
    if (active.some((t) => t.section_id && !m.sections.some((s) => s.id === t.section_id)) && mayForce('meta:' + name)) {
      meta[name].reset();
      try { m = await getMeta(name); } catch { /* keep what we had */ }
    }
    const rank = (sid) => { const i = m.sections.findIndex((s) => s.id === sid); return i < 0 ? 999 : i; };
    const open = active.map(toItem).sort((a, b) => rank(a.sectionId) - rank(b.sectionId) || a.order - b.order);
    const seen = new Set(open.map((i) => i.id));
    // a completed item may carry the task id as task_id (completion record) or id; a recurring task that was closed is open again, so skip it
    const closed = done.map((c) => ({ id: c.task_id || c.id, content: c.content, checked: true, due: null, sectionId: c.section_id || null, parentId: null })).filter((c) => !seen.has(c.id));
    return { projectId: projects[name], viewStyle: m.viewStyle, sections: m.sections, items: open.map(({ order, ...rest }) => rest).concat(closed) };
  }
  const caches = {};
  // 55 s: just under the page's 60 s poll, so several displays polling in the same minute share one fetch. Budget: about 4 Todoist
  // requests a minute per list pair (tasks + completed-today for 2 lists), far below Todoist's published limits.
  names.forEach((n) => { caches[n] = cached(55_000, () => load(n)); });

  // translate upstream failures: a missing task is a 404, anything else is "bad gateway" (the page rolls back and shows a toast)
  // 503: Todoist surely has nothing new (the page may offer Try again on an add); 502: it may have (the page must not).
  const wrap = async (fn) => { try { return await fn(); } catch (e) { throw apiError(e.status === 404 ? 404 : e.unsent ? 503 : 502, e.status === 404 ? 'no such item' : 'todoist: ' + e.message); } };
  const has = (r, id) => r.value.items.some((i) => i.id === id);
  // A miss may mean another phone just added the task, so we refetch once. At most one forced refetch per list every 30 s:
  // otherwise a client sending made-up ids could burn the family's Todoist request budget.
  const forced = {};
  const mayForce = (key) => { const t = Date.now(); if (forced[key] && t - forced[key] < 30_000) return false; forced[key] = t; return true; };
  // only touch tasks that belong to the list in the URL
  async function ensure(name, id) {
    let r = await caches[name]();
    if (!has(r, id) && mayForce('items:' + name)) { caches[name].reset(); r = await caches[name](); }
    if (!has(r, id)) throw notFound();
  }

  // A new date for a to-do. A plain due_date ends a repeating task's repeat, so that one is sent back with its rule (and time of day):
  // only this occurrence moves (checked against a real account). Read fresh: the rule may just have changed on a phone.
  async function setDue(id, day) {
    const { due } = await td.task(id);
    if (!due || !due.is_recurring) return td.update(id, { due_date: day });
    const ms = instant(due.date); // a fixed-timezone task: the same local time on the new day, also across a clock change
    const at = Number.isNaN(ms) ? day + due.date.slice(10) : new Date(wallToUtc(...day.split('-').map(Number), ...hourMinOf(ms))).toISOString();
    return td.update(id, { due_string: due.string, due_lang: due.lang, [at.length > 10 ? 'due_datetime' : 'due_date']: at });
  }

  return {
    names,
    status: () => status,
    signedOut: () => refused.size > 0,
    async snapshot() {
      const results = await Promise.allSettled(names.map((n) => caches[n]()));
      const lists = {};
      let bad = 0, stale = false;
      results.forEach((r, i) => {
        if (r.status === 'fulfilled') { lists[names[i]] = r.value.value; stale = stale || r.value.stale; if (!r.value.stale) logOk('todoist ' + names[i]); } else { bad++; lists[names[i]] = { projectId: projects[names[i]], viewStyle: 'list', sections: [], items: [] }; logProblem('todoist ' + names[i], r.reason); }
      });
      status = bad === names.length ? 'down' : bad || stale ? 'stale' : 'ok';
      const ats = results.filter((r) => r.status === 'fulfilled').map((r) => r.value.at).filter(Boolean);
      return { value: lists, stale: bad > 0 || stale, at: ats.length ? Math.min(...ats) : null }; // null only when no list loaded: the frame keeps its own copy then (store.js refresh)
    },
    // Runs before an add or move, so it gets its own short budget (sectionMs + addMs stays well inside the page's 25 s). A slow refresh
    // carries on in the background and fills the cache for the next try.
    async sectionOk(name, sid) {
      if (sid === null) return true;
      const late = AbortSignal.timeout(limits.sectionMs);
      const inTime = (p) => Promise.race([p, new Promise((_, rej) => { late.throwIfAborted(); late.addEventListener('abort', () => rej(late.reason)); })]);
      let m;
      try { m = await inTime(getMeta(name)); } catch (e) { throw apiError(503, 'sections unavailable: ' + e.message); } // not "unknown section": we simply can't tell right now; 503: nothing was sent
      if (!m.sections.some((s) => s.id === sid) && mayForce('sectionOk:' + name)) { meta[name].reset(); try { m = await inTime(getMeta(name)); } catch { /* keep what we had */ } }
      return m.sections.some((s) => s.id === sid);
    },
    // If the request may have reached Todoist even though no answer came back (timeout, dropped connection, 5xx), look for the new task
    // before reporting failure: a retry would otherwise create a duplicate. We only ever answer with a task we can tell is NEW (not in a
    // fresh list taken just before the add) and that is the only match; with no baseline, or several look-alikes, we report failure
    // rather than guess. A 4xx means Todoist refused it, so there is nothing to find.
    // Both reads go straight to Todoist: the cache would hand back an old copy when Todoist is unreachable, and an old copy as the
    // baseline would make a task a phone added meanwhile look like ours.
    // The page gives up after 25 s, so the whole add fits in addMs (plus sectionMs for the section check before it): baseline and POST
    // share a deadline that keeps recoverMs back for the recovery read (which gets its own clock, so a POST cut off at its deadline can
    // still be found). Nothing waits out a 429: on the POST it means nothing was created, so failing fast is safe.
    add: (name, content, sectionId) => wrap(async () => {
      const deadline = AbortSignal.timeout(limits.addMs - limits.recoverMs);
      let known = null;
      try { known = new Set((await td.activeTasks(projects[name], { signal: AbortSignal.any([deadline, AbortSignal.timeout(limits.baselineMs)]) })).map((t) => t.id)); } catch { /* no baseline: no recovery */ }
      let t;
      try { t = await td.add(content, projects[name], sectionId, { signal: deadline }); } catch (e) {
        if (e.status === 429) e.unsent = true; // Todoist refused it: nothing was created
        if ((e.status >= 400 && e.status < 500) || !known) throw e;
        let mine = [];
        try { mine = (await td.activeTasks(projects[name], { signal: AbortSignal.timeout(limits.recoverMs) })).filter((x) => x.content === content && (x.section_id || null) === (sectionId || null) && !known.has(x.id)); } catch { /* still unreachable */ }
        if (mine.length !== 1) throw e;
        t = { id: mine[0].id, content: mine[0].content };
      } finally { caches[name].reset(); }
      return { id: t.id, content: t.content, checked: false, due: null, sectionId: sectionId || null, parentId: null };
    }),
    // Returns what Todoist says afterwards: closing a repeating task reschedules it, so it stays open with its next due date.
    check: (name, id, checked) => wrap(async () => {
      await ensure(name, id);
      try { await (checked ? td.close(id) : td.reopen(id)); } finally { caches[name].reset(); } // even a failed call may have taken effect
      let it;
      // a stale copy predates this change, so it would contradict it: then (or if the read fails) answer from what we asked for
      try { const r = await caches[name](); if (!r.stale) it = r.value.items.find((i) => i.id === id); } catch { /* as above */ }
      return { id, checked: it ? it.checked : checked, due: it ? it.due : null };
    }),
    patch: (name, id, p) => wrap(async () => {
      if (!Object.keys(p).length) return { id }; // nothing to change: no Todoist calls, no cache flush
      await ensure(name, id);
      // Several Todoist calls, so it can fail halfway (content saved, move failed). Whatever happened, the next read must come from Todoist.
      try {
        if ('content' in p) await td.update(id, { content: p.content });
        if ('due' in p) await (p.due ? setDue(id, p.due) : td.clearDue(id));
        if ('sectionId' in p) await td.move(id, p.sectionId ? { section_id: p.sectionId } : { project_id: projects[name] });
      } finally { caches[name].reset(); }
      return { id, ...p };
    }),
    remove: (name, id) => wrap(async () => { await ensure(name, id); try { await td.remove(id); } finally { caches[name].reset(); } }),
  };
}
