import { createServer } from 'node:http';
import { countdownsFor } from './holidays.js';
import { createDinners, recentDinners } from './dinners.js';
import { logProblem } from './log.js';
import { readFile } from 'node:fs/promises';
import { statSync, lstatSync, existsSync, realpathSync, rmSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { join, normalize, extname, sep } from 'node:path';
import { tmpdir } from 'node:os';
import { config, parseTeams, teamFeeds, googleCalendarId } from './config.js';
import { createData } from './data.js';
import { createMockLists, createTodoistLists } from './lists.js';
import { createTodoist } from './adapters/todoist.js';
import { createGcal } from './adapters/gcal.js';
import { EMPTY_WEATHER } from './adapters/weather.js';
import { createMockEvents, createGoogleEvents, updateCopies, removeCopies } from './events.js';
import { keyOf, addKey } from './tz.js';

// Only the last ~400 days (and all future ones) go to the screen so the poll stays small; the file keeps everything.
// shortcut: a day further back shows "Nothing planned" and a save there replaces its stored dinner; send that day's dinner on demand if anyone pages back over a year.
const sentWeek = (m, today) => { const from = addKey(today, -400); return Object.fromEntries(Object.entries(m).filter(([k]) => k >= from)); };
const here = (p) => fileURLToPath(new URL(p, import.meta.url));
const DIST = here('../../web/dist');
const LOGOS = here('../team-logos');
const testDinners = process.env.NODE_ENV === 'test' && join(tmpdir(), 'fridge-dinners-' + process.pid + '.json');
if (testDinners) rmSync(testDinners, { force: true }); // an earlier run with the same process id leaves its file behind
const dinners = createDinners(process.env.DINNERS_FILE || testDinners || here('../data/dinners.json')); // tests never touch server/data
const loadJson = async (p) => JSON.parse(await readFile(here(p), 'utf8'));
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.png': 'image/png', '.txt': 'text/plain; charset=utf-8' };

// displays.json is re-read on every display request (a reload picks up edits). A copy that no longer reads or validates is
// ignored, logged once, and the last good one keeps being served: a typo must not blank the fridge. The first read must succeed.
export function lastGood(load, log = console.error) {
  let good = null, said = '';
  return async () => {
    try { const p = await load(); teamFeeds(p); good = p; said = ''; } catch (e) {
      const why = e instanceof SyntaxError ? 'not valid JSON' : e.message; // a JSON error message quotes the file's text
      if (!good) throw new Error('cannot start: displays.json: ' + why); // the first line of a crash-looping service's log
      if (why !== said) { said = why; log('displays.json ignored, serving the last good copy: ' + why); }
    }
    return good;
  };
}
const profiles = lastGood(() => loadJson('../displays.json'));
const mock = await loadJson('../mock/state.json');
// Team feeds are read once at start (a bad "teams" list stops the server with a clear message); changing them needs a restart.
const teams = teamFeeds(await profiles().catch((e) => { console.error(e.message); process.exit(1); })); // one line, no stack trace
// lower-cased calendar names the frame can edit (a profile's "people")
const peopleNames = [...new Set(Object.values(await profiles()).flatMap((p) => (Array.isArray(p.people) ? p.people : []).map((x) => (x && typeof x.calendar === 'string' ? x.calendar.trim().toLowerCase() : null)).filter(Boolean)))];
const data = createData({ ...config, teams, people: new Set(peopleNames) }, mock);
// Sample data pins "now" to the sample week; with any live source (or MOCK_NOW=real) the real clock is used.
const MOCK_NOW = process.env.MOCK_NOW ?? (data.live || config.todoist ? 'real' : '2026-10-21T07:42:00-05:00');
// Lists: Todoist when configured, otherwise in-memory sample lists (shared by every display, reset on restart).
const lists = config.todoist ? createTodoistLists(createTodoist(config.todoist), config.todoist.lists) : createMockLists(mock.lists);
export const resetLists = () => lists.reset && lists.reset();
// Calendar edits reach only the calendars named in a profile's "people" (never team schedules). Sample events without a live calendar;
// Google with a live one, if signed in (each person's Google calendar ID comes from their secret iCal address); otherwise none.
const gcalIds = new Map(config.ical.filter((c) => peopleNames.includes(c.name.toLowerCase())).map((c) => [c.name, googleCalendarId(c.url)]).filter(([, id]) => id));
const gcal = config.ical.length && config.google ? createGcal(config.google) : null;
const events = !config.ical.length ? createMockEvents(mock.calendar, [...new Set(mock.calendar.events.map((e) => e.calendarName))].filter((n) => peopleNames.includes(n.toLowerCase())))
  : gcal ? createGoogleEvents(gcal, gcalIds, [...gcalIds.keys()], data.refresh) : null;
if (gcal) { gcal.check(); setInterval(gcal.check, 6 * 36e5).unref(); }
// Problems a person has to fix, shown on the frame (there are no other alerts, by choice: nothing leaves the house).
// deploy/backup.sh touches this after every good nightly run (03:30); older than 26 h means last night's run failed or never ran.
// shortcut: no stamp at all (fresh install, laptop, tests) shows nothing, so a backup timer that never once ran stays silent; add a "never ran" check if that ever happens.
const BACKUP_STAMP = process.env.BACKUP_STAMP || (process.env.NODE_ENV === 'test' ? '' : here('../data/last-backup'));
// lstat: a link at the stamp (which fails the backup) must age, not follow its target.
function backupNote() {
  let age;
  try { age = Date.now() - lstatSync(BACKUP_STAMP).mtimeMs; } catch { return null; }
  return age > 26 * 36e5 ? "The nightly backup didn't run" : null;
}
export const attention = () => [gcal && gcal.signedIn() === 'expired' ? "Can't add or change events here" : null, lists.signedOut && lists.signedOut() ? 'Lists may be behind your phone' : null, data.alertsLate() ? 'Weather alerts not loading' : null, dinners.damaged() ? 'Saved dinners were lost' : null, backupNote()].filter(Boolean);
// A thrown 502 or 503 carries Google's or Todoist's own text (it can quote a calendar id, derived from the secret iCal address): journal only, fixed text to the LAN.
export const publicError = (err) => { if (err.status !== 502 && err.status !== 503) return err.message; logProblem('upstream', err); return "Google or Todoist didn't answer"; };
export const resetEvents = () => events && events.reset && events.reset();

const sendJson = (res, status, body) => {
  res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
  res.end(JSON.stringify(body));
};

function readBody(req) {
  return new Promise((resolve, reject) => {
    const declared = Number(req.headers['content-length']) > 0 || !!req.headers['transfer-encoding']; // also chunked bodies
    if (declared && !/^application\/json/i.test(req.headers['content-type'] || '')) return reject(Object.assign(new Error('JSON body required'), { status: 415 }));
    let size = 0, over = false;
    const chunks = [];
    req.on('data', (c) => {
      if (over) return;
      size += c.length;
      if (size > 10_000) { over = true; reject(Object.assign(new Error('too large'), { status: 413 })); } else chunks.push(c);
    });
    req.on('end', () => {
      if (over) return;
      try {
        const j = chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : {};
        if (typeof j !== 'object' || j === null || Array.isArray(j)) throw new Error('not an object');
        resolve(j);
      } catch { reject(Object.assign(new Error('bad json'), { status: 400 })); }
    });
    req.on('error', reject);
  });
}

// Host check: a request addressed to a host NAME we don't know is refused (DNS rebinding). IP literals and localhost are fine.
const allowedHost = (header) => {
  const m = header && header.match(/^(\[[0-9a-fA-F:.]+\]|[^\s:/[\]@?#]+)(?::\d{1,5})?$/); // junk such as "[x]evil.com" does not parse
  if (!m) return false;
  const name = m[1].toLowerCase();
  return name === 'localhost' || name.startsWith('[') || /^\d{1,3}(\.\d{1,3}){3}$/.test(name) || config.allowedHosts.includes(name);
};
const validKey = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v ?? '') && v >= '1970-01-01' && v <= '2999-12-31' && addKey(v, 0) === v; // real calendar dates only; the year cap keeps addKey/dayStart from overflowing to a six-digit year

const iso = (ms) => (ms ? new Date(ms).toISOString() : null);
const cleanText = (v) => (typeof v === 'string' && v.trim().length >= 1 && v.trim().length <= 200 ? v.trim() : null);
const isDate = (v) => v === null || validKey(v); // a real calendar date (2026-02-31 is not)

// Anyone on the LAN can change the lists (no login, by design). A cheap brake: at most config.writeLimit changes a minute per client.
// ranges: the same brake, counted apart and twice as loose, on /api/calendar windows (each new one costs a worker thread and a feed
// parse; the Day view asks one day at a time, so flipping through days quickly must not hit it).
const writes = new Map(), ranges = new Map(), pageLogs = new Map();
export function writeAllowed(ip, m = writes, limit = config.writeLimit) {
  const t = performance.now(); // monotonic: a wall clock stepped back (NTP, DST fix) must not lock clients out
  // Map order is the order of each client's latest write, so idle clients sit at the front: drop them from there and stop at the first active one.
  for (const [k, v] of m) { if (t - v[v.length - 1] < 60_000) break; m.delete(k); }
  const recent = (m.get(ip) || []).filter((x) => t - x < 60_000);
  if (recent.length >= limit) { m.set(ip, recent); return false; } // latest write unchanged: keeps its place
  recent.push(t);
  m.delete(ip); // re-insert at the end
  m.set(ip, recent);
  return true;
}

export const resetWriteBudget = () => { writes.clear(); ranges.clear(); pageLogs.clear(); }; // tests only
export const writeBudgetSize = () => writes.size; // tests only

// PUT /api/dinner/<date> { name }: set that day's dinner; an empty or missing name clears it.
async function dinnerRoute(req, res, date) {
  if (req.method !== 'PUT') return sendJson(res, 405, { error: 'method not allowed' });
  if (!validKey(date)) return sendJson(res, 400, { error: 'bad date' });
  const body = await readBody(req);
  const raw = typeof body.name === 'string' ? body.name.trim() : '';
  if (body.name != null && typeof body.name !== 'string') return sendJson(res, 400, { error: 'bad name' });
  if (raw.length > 80) return sendJson(res, 400, { error: 'name too long (80 chars)' });
  return sendJson(res, 200, { date, name: await dinners.set(date, raw || null) });
}

// POST /api/events adds, PATCH edits, DELETE deletes. Body: calendar (a "people" name), title, allDay, start, end (all-day: dates, end
// exclusive; timed: ISO instants). PATCH and DELETE also name the event: uid, rid (one of a repeating series), scope ("one" | "all");
// PATCH may give "to", another person's calendar to move the event to, and leaves out a title that didn't change. A shared event also lists its other copies in "also"
// ([{ calendar, uid, rid }]): an edit or delete reaches every copy, and a move to one person leaves only that person's copy.
// Deletes are not undone here: the page waits out its Undo toast first.
const instantOk = (v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}T.*(Z|[+-]\d\d:?\d\d)$/i.test(v) && !Number.isNaN(Date.parse(v)) && validKey(v.slice(0, 10)); // a real date: V8 reads Feb 31 as Mar 3. With a zone: a bare time would be read in the server's own
async function eventsRoute(req, res) {
  if (!['POST', 'PATCH', 'DELETE'].includes(req.method)) return sendJson(res, 405, { error: 'method not allowed' });
  if (!events) return sendJson(res, 503, { error: 'calendar edits are not set up' });
  const b = await readBody(req);
  const cal = (v) => (typeof v === 'string' && events.names.find((n) => n.toLowerCase() === v.trim().toLowerCase())) || null;
  const scope = b.scope ?? null;
  if (scope !== null && scope !== 'one' && scope !== 'all') return sendJson(res, 400, { error: 'bad scope' });
  const badRef = (r) => (!r.calendar ? 'unknown calendar' : typeof r.uid !== 'string' || !r.uid || r.uid.length > 1000 ? 'bad uid'
    : r.rid !== null && !validKey(r.rid) && !instantOk(r.rid) ? 'bad rid' : null);
  let ref = null, also = [];
  if (req.method !== 'POST') {
    ref = { calendar: cal(b.calendar), uid: b.uid, rid: b.rid ?? null };
    if (badRef(ref)) return sendJson(res, 400, { error: badRef(ref) });
    // `also`: the other copies of a shared event (data.js foldShared). Copies on a calendar the frame can't edit (a team or
    // pickup feed) are left alone.
    if (b.also != null && (!Array.isArray(b.also) || b.also.length > 10)) return sendJson(res, 400, { error: 'bad also' });
    for (const x of b.also || []) {
      const r = { calendar: cal(x && x.calendar), uid: x && x.uid, rid: (x && x.rid) ?? null };
      if (!r.calendar) continue;
      if (badRef(r)) return sendJson(res, 400, { error: badRef(r) });
      if (r.calendar !== ref.calendar && !also.some((a) => a.calendar === r.calendar && a.uid === r.uid)) also.push(r);
    }
  }
  if (req.method === 'DELETE') {
    await removeCopies(events, [ref, ...also], scope);
    return sendJson(res, 200, { ok: true });
  }
  const keep = req.method === 'PATCH' && b.title === undefined; // an edit that leaves the name alone doesn't send it
  const v = { calendar: cal(b.to ?? b.calendar), ...(keep ? {} : { title: cleanText(b.title) }), allDay: b.allDay, start: b.start, end: b.end };
  if (!v.calendar) return sendJson(res, 400, { error: 'unknown calendar' });
  if (!keep && !v.title) return sendJson(res, 400, { error: 'title required (1-200 chars)' });
  if (typeof v.allDay !== 'boolean') return sendJson(res, 400, { error: 'allDay must be true or false' });
  const ok = v.allDay ? validKey(v.start) && validKey(v.end) : instantOk(v.start) && instantOk(v.end);
  const days = ok && (Date.parse(v.end) - Date.parse(v.start)) / 864e5;
  if (!ok || days <= 0 || days > 366) return sendJson(res, 400, { error: 'bad start or end' }); // a timed event may not end where it starts: the page steps in 15 minutes
  if (req.method === 'POST') { await events.add(v); return sendJson(res, 201, { ok: true }); }
  if (v.calendar === ref.calendar) { // same person: every copy gets the change
    await updateCopies(events, [ref, ...also], v, scope);
  } else if (scope === 'one') {
    return sendJson(res, 400, { error: 'one instance of a repeating event cannot move to another person' });
  } else { // another person: their copy (or the first, moved to them) is kept; the rest go, after the save so a failure loses nothing
    const keep = also.find((r) => r.calendar === v.calendar) || ref;
    await events.update(keep, v, scope);
    await removeCopies(events, [ref, ...also].filter((r) => r !== keep), scope);
  }
  return sendJson(res, 200, { ok: true });
}

const sectionValid = async (name, sid) => sid === null || (typeof sid === 'string' && (await lists.sectionOk(name, sid)));

async function listRoute(req, res, m) {
  const [, name, id, action] = m;
  if (!lists.names.includes(name)) return sendJson(res, 404, { error: 'no such list' });
  if (!id && req.method === 'POST') {
    const body = await readBody(req);
    const content = cleanText(body.content);
    if (!content) return sendJson(res, 400, { error: 'content required (1-200 chars)' });
    const sectionId = body.sectionId ?? null;
    if (!(await sectionValid(name, sectionId))) return sendJson(res, 400, { error: 'unknown section' });
    return sendJson(res, 201, await lists.add(name, content, sectionId));
  }
  if (id && req.method === 'POST' && action) return sendJson(res, 200, await lists.check(name, id, action === 'check'));
  if (id && req.method === 'PATCH') {
    const body = await readBody(req);
    const p = {};
    if ('content' in body) { const c = cleanText(body.content); if (!c) return sendJson(res, 400, { error: 'bad content' }); p.content = c; }
    if ('due' in body) { if (name !== 'todos' || !isDate(body.due)) return sendJson(res, 400, { error: 'bad due' }); p.due = body.due; }
    if ('sectionId' in body) { if (!(await sectionValid(name, body.sectionId))) return sendJson(res, 400, { error: 'unknown section' }); p.sectionId = body.sectionId; }
    if (!Object.keys(p).length) return sendJson(res, 400, { error: 'nothing to change' });
    return sendJson(res, 200, await lists.patch(name, id, p));
  }
  if (id && req.method === 'DELETE') { await lists.remove(name, id); return sendJson(res, 200, { ok: true }); }
  return sendJson(res, 405, { error: 'method not allowed' });
}

async function sendStatic(res, pathname) {
  let rel;
  try { rel = normalize(decodeURIComponent(pathname === '/' ? '/index.html' : pathname)); } catch { return sendJson(res, 400, { error: 'bad path' }); }
  const file = join(DIST, rel);
  if (file !== DIST && !file.startsWith(DIST + sep)) return sendJson(res, 403, { error: 'forbidden' });
  try {
    const body = await readFile(file);
    // Vite's assets/ names carry a content hash, so they never change: cache them for good; anything else (index.html) is checked each load.
    // No framing (another page on the LAN could overlay the frame's buttons) and no type sniffing.
    res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream', 'cache-control': rel.startsWith(sep + 'assets' + sep) ? 'max-age=31536000, immutable' : 'no-cache',
      'x-content-type-options': 'nosniff', 'x-frame-options': 'DENY', 'content-security-policy': "frame-ancestors 'none'" });
    res.end(body);
  } catch {
    sendJson(res, 404, { error: 'not found' });
  }
}

// Team logos are the owner's own files (git-ignored): server/team-logos/<team id>.png. The type comes from the file's first bytes,
// since a logo saved from the web is often WebP under a .png name. A team without a file is a 404 and the screen just omits the logo.
export function logoType(b) {
  const head = b.subarray(0, 12).toString('latin1');
  if (head.startsWith('RIFF') && head.slice(8) === 'WEBP') return 'image/webp';
  if (head.startsWith('\x89PNG')) return 'image/png';
  if (head.startsWith('\xff\xd8\xff')) return 'image/jpeg';
  if (/^(\xef\xbb\xbf)?\s*<(\?xml|svg)/.test(b.subarray(0, 64).toString('latin1'))) return 'image/svg+xml';
  return 'application/octet-stream';
}
async function sendLogo(res, id) {
  let body;
  try { body = await readFile(join(LOGOS, id + '.png')); } catch { res.writeHead(404, { 'cache-control': 'max-age=3600' }); return res.end(); } // cached like a found one: redraws must not re-ask
  res.writeHead(200, { 'content-type': logoType(body), 'cache-control': 'max-age=3600', 'x-content-type-options': 'nosniff', 'content-security-policy': 'sandbox' });
  res.end(body);
}

// Read per request by /api/state only, so a malformed MOCK_NOW cannot break other API calls (health included).
// The night before a pickup. The dates come from the calendar named Trash (the city's feed), so holiday shifts follow it.
// calendars: a same-titled event on another calendar is folded into one, under either name.
const isTrash = (e) => (e.calendars || [e.calendarName]).some((n) => n?.toLowerCase() === 'trash');
// The feed also lists "Cleanup" and "Tires collection" days: only a title starting "Garbage" (or "Trash") is a curb night.
export function headsUpFor(today, events) {
  const next = events.filter((e) => isTrash(e) && e.start === addKey(today, 1) && /^(garbage|trash)/i.test(e.title)).map((e) => e.title).join(' ');
  if (!next) return [];
  const rec = /recycl/i.test(next), yard = /yard ?waste/i.test(next);
  const what = rec && yard ? 'Trash, recycling + yard waste' : rec ? 'Trash + recycling' : yard ? 'Trash + yard waste' : 'Trash';
  // label: the header chip; banner: the night screen's line
  return [{ label: what + ' tonight', banner: what === 'Trash' ? 'Put the trash out tonight' : what + (rec && yard ? ' tonight' : ' out tonight') }];
}
// After a restart a source has nothing cached, so /api/state waits for its upstream (up to 10 s), and the frame gives up at 15 s.
// Until a source's first answer, past STATE_MS the reply goes out with it empty, stale and down, and the fetch fills the cache for the next poll.
// down: an empty calendar must read "not loading", not "nothing planned", however long the upstream hangs.
// Later reads are not capped: a slow refetch after a write must bring the written data, not an older copy (the frame keeps its own until then).
const STATE_MS = 6000;
const answered = new Set();
export const capped = (key, p, empty, ms = STATE_MS) => {
  const mine = p.then((r) => { if (r.at) answered.add(key); return r; }); // a failure (at: null) is not an answer: the next poll is capped again
  if (answered.has(key)) return mine;
  let t;
  const late = new Promise((r) => { t = setTimeout(r, ms, { value: empty, stale: true, at: null, down: true }); });
  return Promise.race([mine, late]).finally(() => clearTimeout(t));
};
const emptyLists = () => Object.fromEntries(lists.names.map((n) => [n, { viewStyle: 'list', sections: [], items: [] }]));
const clock = () => {
  const now = MOCK_NOW === 'real' ? new Date().toISOString() : MOCK_NOW;
  return { now, today: keyOf(Date.parse(now)) };
};

export const server = createServer({ connectionsCheckingInterval: 2000 }, async (req, res) => {
  try {
    if (!allowedHost(req.headers.host)) return sendJson(res, 403, { error: 'bad host' });
    let url;
    try { url = new URL(req.url, 'http://x'); } catch { return sendJson(res, 400, { error: 'bad path' }); } // e.g. GET //
    const { pathname } = url;
    // Writes need a custom header: a web page on another site can't send it without a CORS preflight, which we never grant (CSRF).
    const isWrite = req.method !== 'GET' && req.method !== 'HEAD';
    if (isWrite && req.headers['x-dashboard'] !== '1') return sendJson(res, 403, { error: 'missing x-dashboard header' });
    // clientlog has its own brake below: a page stuck in an error loop must not use up the household's saves
    if (isWrite && !(req.method === 'POST' && pathname === '/api/clientlog') && !writeAllowed(req.socket.remoteAddress)) return sendJson(res, 429, { error: 'Too many changes, wait a moment' });
    if (req.method === 'GET' && pathname === '/api/health') {
      const today = keyOf(Date.now()); // real date: the point is to warm the caches, MOCK_NOW is not involved
      // The statuses are set when a source is read, so read each one (cached, so cheap): right after a restart they would otherwise say "down" until a display polls.
      // Capped at 3 s: the page's own health check (before the 3 AM reload) gives up at 5 s, and a slow upstream must not look like a dead server.
      await Promise.race([Promise.allSettled([data.weather(), data.alerts(), data.events(today, addKey(today, 6)), lists.snapshot()]), new Promise((r) => setTimeout(r, 3000).unref())]);
      return sendJson(res, 200, { ok: true, upstream: { ...data.status, lists: lists.status(), google: gcal ? gcal.signedIn() : 'off' }, attention: attention() });
    }
    if (req.method === 'GET' && pathname === '/api/state') {
      const { now, today } = clock();
      const [w, al, c, l, dmap, far] = await Promise.all([capped('weather', data.weather(), EMPTY_WEATHER), capped('alerts', data.alerts(), []), capped('calendar', data.events(today, addKey(today, 6)), []), capped('lists', lists.snapshot(), emptyLists()), dinners.all().catch((e) => { logProblem('dinners', e); return {}; }),
        // events 30 days out for #countdown entries; if it fails the chips are just the holidays
        // quiet (no health change); and the screen never waits more than 2 s for it, the next poll picks the entries up from the cache
        Promise.race([data.events(today, addKey(today, 30), true).then((r) => r.value, (e) => { logProblem('countdowns', e); return []; }), new Promise((r) => setTimeout(r, 2000, []).unref())])]); // an unreadable dinners file must not take the whole screen down
      return sendJson(res, 200, {
        now, weather: w.value, alerts: al.value, calendar: { events: c.value }, lists: l.value,
        dinner: { tonight: dmap[today] ?? null, week: sentWeek(dmap, today), recent: recentDinners(dmap) }, countdowns: countdownsFor(today, far), headsUp: headsUpFor(today, c.value), attention: attention(),
        stale: { weather: w.stale, calendar: c.stale, lists: l.stale },
        partial: { calendar: !!(c.partial || c.missing) }, // a series was dropped (too slow to expand) or a calendar gave nothing, so some events are missing
        down: { calendar: !!c.down }, // no calendar could be read (down since the server started, or its last copy is over a day old): no events at all
        // when each source's data was really fetched (null: never) so an out-of-date note can show its true age
        asOf: { weather: iso(w.at), calendar: iso(c.at), lists: iso(l.at) },
        updatedAt: new Date().toISOString(),
      });
    }
    if (req.method === 'GET' && pathname === '/api/calendar') {
      const [from, to] = [url.searchParams.get('from'), url.searchParams.get('to')];
      if (!validKey(from) || !validKey(to) || to < from || (Date.parse(to) - Date.parse(from)) / 864e5 > 41) return sendJson(res, 400, { error: 'bad range' }); // at most 42 days
      if (!writeAllowed(req.socket.remoteAddress, ranges, 2 * config.writeLimit)) return sendJson(res, 429, { error: 'Too many calendar requests, wait a moment' });
      const r = await data.events(from, to);
      return sendJson(res, 200, { events: r.value, down: !!r.down, partial: !!(r.partial || r.missing), stale: !!r.stale }); // Month and Day say so: a missing calendar must not read as free days
    }
    const d = pathname.match(/^\/api\/display\/([\w-]+)$/);
    if (req.method === 'GET' && d) {
      const all = await profiles();
      const profile = Object.hasOwn(all, d[1]) ? all[d[1]] : undefined; // own keys only: "constructor" must 404
      return profile ? sendJson(res, 200, { ...profile, place: config.place, teams: parseTeams(profile, d[1]).filter((t, i, all) => all.findIndex((u) => u.id === t.id) === i).map(({ id, priority }) => ({ id, priority })) }) : sendJson(res, 404, { error: 'unknown display' });
    }
    // POST /api/clientlog { msg, src, line, view }: an error on a page, into the server log (journalctl); the frame's console is unread.
    // A write (header, JSON; not the household's write budget); logProblem cuts it to 160 characters and drops repeats within the hour.
    if (req.method === 'POST' && pathname === '/api/clientlog') {
      // its own brake as well: a page sends at most 5 a load, so more is a loop or another device filling the journal
      if (!writeAllowed(req.socket.remoteAddress, pageLogs, 5)) return sendJson(res, 429, { error: 'too many page errors, wait a moment' });
      const b = await readBody(req);
      const s = (v, n) => String(v ?? '').replace(/[\x00-\x1f\x7f]/g, ' ').slice(0, n); // LAN input: no control characters in the log
      logProblem('page', { message: `[${s(b.view, 20)} ${s(b.src, 60)}:${s(b.line, 12)}] ${s(b.msg, 160)}` });
      return sendJson(res, 200, { ok: true });
    }
    if (pathname === '/api/events') return await eventsRoute(req, res);
    const dn = pathname.match(/^\/api\/dinner\/(\d{4}-\d{2}-\d{2})$/);
    if (dn) return await dinnerRoute(req, res, dn[1]);
    const l = pathname.match(/^\/api\/lists\/([a-z0-9_-]+)\/items(?:\/([\w-]+)(?:\/(check|uncheck))?)?$/);
    if (l) return await listRoute(req, res, l);
    const logo = pathname.match(/^\/team-logos\/([a-z0-9_-]+)\.png$/);
    if (req.method === 'GET' && logo) return await sendLogo(res, logo[1]);
    if (pathname.startsWith('/api/')) return sendJson(res, 404, { error: 'not found' });
    if (req.method === 'GET') return await sendStatic(res, pathname);
    sendJson(res, 405, { error: 'method not allowed' });
  } catch (err) {
    if (err.code === 'ECONNRESET' || res.destroyed || (res.socket && res.socket.destroyed)) return; // the client went away mid-request: nothing to answer, nothing to log
    if (err.status === 413) { res.setHeader('connection', 'close'); res.once('finish', () => req.destroy()); } // stop reading the rest of a body we refused
    if (err.status) return sendJson(res, err.status, { error: publicError(err) });
    console.error(err);
    sendJson(res, 500, { error: 'server error' });
  }
});

// A LAN client that opens a request and never finishes it must not hold a socket for Node's default five minutes.
server.headersTimeout = 10_000;
server.requestTimeout = 15_000;
server.maxConnections = 200;

// Run directly (not imported by a test). Both sides as real file URLs: a space in the path or a linked folder must not leave it not listening.
if (process.argv[1] && existsSync(process.argv[1]) && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  // A HOST this machine does not (yet) have, or a taken port: one clear line, then systemd retries with a growing wait.
  server.once('error', (e) => { console.error(`cannot start: listen on ${config.host}:${config.port} failed (${e.code}): ${e.code === 'EADDRNOTAVAIL' ? "HOST is not one of this machine's addresses (yet); check HOST in server/.env and the router's DHCP reservation" : e.code === 'EADDRINUSE' ? 'something else is using this port' : e.message}`); process.exit(1); });
  server.listen(config.port, config.host, () => console.log(`fridge-dashboard on http://${config.host}:${config.port}; weather ${config.weatherLive ? 'live' : 'sample'}, calendars ${config.ical.map((c) => c.name).join(', ') || 'sample'}, lists ${config.todoist ? 'Todoist' : 'sample'}, calendar edits ${gcal ? 'Google' : events ? 'sample' : 'off'}`)); // names only, never the secret addresses
}
