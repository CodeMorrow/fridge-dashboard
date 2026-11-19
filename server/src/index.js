import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join, normalize, extname, sep } from 'node:path';
import { config } from './config.js';
import { createData } from './data.js';
import { createMockLists, createTodoistLists } from './lists.js';
import { createTodoist } from './adapters/todoist.js';
import { keyOf, addKey } from './tz.js';

const here = (p) => fileURLToPath(new URL(p, import.meta.url));
const DIST = here('../../web/dist');
const loadJson = async (p) => JSON.parse(await readFile(here(p), 'utf8'));
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.png': 'image/png' };

const mock = await loadJson('../mock/state.json');
const data = createData(config, mock);
// Sample data pins "now" to the sample week; with any live source (or MOCK_NOW=real) the real clock is used.
const MOCK_NOW = process.env.MOCK_NOW ?? (data.live || config.todoist ? 'real' : '2026-10-21T07:42:00-05:00');
// Lists: Todoist when configured, otherwise in-memory sample lists (shared by every display, reset on restart).
const lists = config.todoist ? createTodoistLists(createTodoist(config.todoist), config.todoist.lists) : createMockLists(mock.lists);
export const resetLists = () => lists.reset && lists.reset();

const sendJson = (res, status, body) => {
  res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
  res.end(JSON.stringify(body));
};

function readBody(req) {
  return new Promise((resolve, reject) => {
    if (req.headers['content-length'] && !/^application\/json/i.test(req.headers['content-type'] || '')) return reject(Object.assign(new Error('JSON body required'), { status: 415 }));
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > 10_000) { reject(Object.assign(new Error('too large'), { status: 413 })); req.destroy(); } else chunks.push(c);
    });
    req.on('end', () => {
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
  if (!header) return false;
  const name = (header.startsWith('[') ? header.slice(0, header.indexOf(']') + 1) : header.split(':')[0]).toLowerCase();
  return name === 'localhost' || name.startsWith('[') || /^\d{1,3}(\.\d{1,3}){3}$/.test(name) || config.allowedHosts.includes(name);
};
const validKey = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v ?? '') && addKey(v, 0) === v; // real calendar dates only

const iso = (ms) => (ms ? new Date(ms).toISOString() : null);
const cleanText = (v) => (typeof v === 'string' && v.trim().length >= 1 && v.trim().length <= 200 ? v.trim() : null);
const isDate = (v) => v === null || (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v));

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
    res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' });
    res.end(body);
  } catch {
    sendJson(res, 404, { error: 'not found' });
  }
}

export const server = createServer(async (req, res) => {
  try {
    if (!allowedHost(req.headers.host)) return sendJson(res, 403, { error: 'bad host' });
    const url = new URL(req.url, 'http://x');
    const { pathname } = url;
    // Writes need a custom header: a web page on another site can't send it without a CORS preflight, which we never grant (CSRF).
    if (req.method !== 'GET' && req.method !== 'HEAD' && req.headers['x-dashboard'] !== '1') return sendJson(res, 403, { error: 'missing x-dashboard header' });
    if (req.method === 'GET' && pathname === '/api/health') return sendJson(res, 200, { ok: true, upstream: { ...data.status, lists: lists.status() } });
    if (req.method === 'GET' && pathname === '/api/state') {
      const now = MOCK_NOW === 'real' ? new Date().toISOString() : MOCK_NOW;
      const today = keyOf(Date.parse(now));
      const [w, c, l] = await Promise.all([data.weather(), data.events(today, addKey(today, 6)), lists.snapshot()]);
      return sendJson(res, 200, {
        now, weather: w.value, calendar: { events: c.value }, lists: l.value,
        dinner: mock.dinner, countdowns: mock.countdowns, headsUp: mock.headsUp,
        stale: { weather: w.stale, calendar: c.stale, lists: l.stale },
        // when each source's data was really fetched (null: never) so an out-of-date note can show its true age
        asOf: { weather: iso(w.at), calendar: iso(c.at), lists: iso(l.at) },
        updatedAt: new Date().toISOString(),
      });
    }
    if (req.method === 'GET' && pathname === '/api/calendar') {
      const [from, to] = [url.searchParams.get('from'), url.searchParams.get('to')];
      if (!validKey(from) || !validKey(to) || to < from || (Date.parse(to) - Date.parse(from)) / 864e5 > 41) return sendJson(res, 400, { error: 'bad range' }); // at most 42 days
      return sendJson(res, 200, { events: (await data.events(from, to)).value });
    }
    const d = pathname.match(/^\/api\/display\/([\w-]+)$/);
    if (req.method === 'GET' && d) {
      const profile = (await loadJson('../displays.json'))[d[1]];
      return profile ? sendJson(res, 200, profile) : sendJson(res, 404, { error: 'unknown display' });
    }
    const l = pathname.match(/^\/api\/lists\/([a-z0-9_-]+)\/items(?:\/([\w-]+)(?:\/(check|uncheck))?)?$/);
    if (l) return await listRoute(req, res, l);
    if (pathname.startsWith('/api/')) return sendJson(res, 404, { error: 'not found' });
    if (req.method === 'GET') return await sendStatic(res, pathname);
    sendJson(res, 405, { error: 'method not allowed' });
  } catch (err) {
    if (err.status) return sendJson(res, err.status, { error: err.message });
    console.error(err);
    sendJson(res, 500, { error: 'server error' });
  }
});

if (import.meta.url === `file://${process.argv[1]}`) {
  server.listen(config.port, config.host, () => console.log(`fridge-dashboard on http://${config.host}:${config.port}`));
}
