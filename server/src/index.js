import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join, normalize, extname, sep } from 'node:path';
import { config } from './config.js';
import { createData } from './data.js';
import { keyOf, addKey } from './tz.js';

const here = (p) => fileURLToPath(new URL(p, import.meta.url));
const DIST = here('../../web/dist');
const loadJson = async (p) => JSON.parse(await readFile(here(p), 'utf8'));
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.png': 'image/png' };

const mock = await loadJson('../mock/state.json');
const data = createData(config, mock);
// Sample data pins "now" to the sample week; with any live source (or MOCK_NOW=real) the real clock is used.
const MOCK_NOW = process.env.MOCK_NOW ?? (data.live ? 'real' : '2026-10-21T07:42:00-05:00');
// Phase 1 mock: lists live in memory (shared by every display, reset on restart). Phase 3 swaps this for Todoist.
let lists;
let seq;
export const resetLists = () => { lists = structuredClone(mock.lists); seq = 1; };
resetLists();

const sendJson = (res, status, body) => {
  res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
  res.end(JSON.stringify(body));
};

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > 10_000) { reject(Object.assign(new Error('too large'), { status: 413 })); req.destroy(); } else chunks.push(c);
    });
    req.on('end', () => {
      try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : {}); } catch { reject(Object.assign(new Error('bad json'), { status: 400 })); }
    });
    req.on('error', reject);
  });
}

const cleanText = (v) => (typeof v === 'string' && v.trim().length >= 1 && v.trim().length <= 200 ? v.trim() : null);
const isDate = (v) => v === null || (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v));

async function listRoute(req, res, m) {
  const [, name, id, action] = m;
  const items = lists[name].items;
  const found = id ? items.find((i) => i.id === id) : null;
  if (id && !found) return sendJson(res, 404, { error: 'no such item' });
  if (!id && req.method === 'POST') {
    const content = cleanText((await readBody(req)).content);
    if (!content) return sendJson(res, 400, { error: 'content required (1-200 chars)' });
    const item = { id: `${name[0]}n${seq++}`, content, checked: false, ...(name === 'todos' ? { due: null } : {}) };
    items.push(item);
    return sendJson(res, 201, item);
  }
  if (id && req.method === 'POST' && action) { found.checked = action === 'check'; return sendJson(res, 200, found); }
  if (id && req.method === 'PATCH') {
    const body = await readBody(req);
    if ('content' in body) { const c = cleanText(body.content); if (!c) return sendJson(res, 400, { error: 'bad content' }); found.content = c; }
    if ('due' in body) { if (name !== 'todos' || !isDate(body.due)) return sendJson(res, 400, { error: 'bad due' }); found.due = body.due; }
    return sendJson(res, 200, found);
  }
  if (id && req.method === 'DELETE') { items.splice(items.indexOf(found), 1); return sendJson(res, 200, { ok: true }); }
  return sendJson(res, 405, { error: 'method not allowed' });
}

async function sendStatic(res, pathname) {
  const rel = normalize(decodeURIComponent(pathname === '/' ? '/index.html' : pathname));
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
    const url = new URL(req.url, 'http://x');
    const { pathname } = url;
    if (req.method === 'GET' && pathname === '/api/health') return sendJson(res, 200, { ok: true, upstream: data.status });
    if (req.method === 'GET' && pathname === '/api/state') {
      const now = MOCK_NOW === 'real' ? new Date().toISOString() : MOCK_NOW;
      const today = keyOf(Date.parse(now));
      const [w, c] = await Promise.all([data.weather(), data.events(today, addKey(today, 6))]);
      return sendJson(res, 200, {
        now, weather: w.value, calendar: { events: c.value }, lists,
        dinner: mock.dinner, countdowns: mock.countdowns, headsUp: mock.headsUp,
        stale: { weather: w.stale, calendar: c.stale, lists: false },
        updatedAt: new Date().toISOString(),
      });
    }
    if (req.method === 'GET' && pathname === '/api/calendar') {
      const [from, to] = [url.searchParams.get('from'), url.searchParams.get('to')];
      const ok = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v ?? '');
      if (!ok(from) || !ok(to) || to < from || (Date.parse(to) - Date.parse(from)) / 864e5 > 42) return sendJson(res, 400, { error: 'bad range' });
      return sendJson(res, 200, { events: (await data.events(from, to)).value });
    }
    const d = pathname.match(/^\/api\/display\/([\w-]+)$/);
    if (req.method === 'GET' && d) {
      const profile = (await loadJson('../displays.json'))[d[1]];
      return profile ? sendJson(res, 200, profile) : sendJson(res, 404, { error: 'unknown display' });
    }
    const l = pathname.match(/^\/api\/lists\/(groceries|todos)\/items(?:\/([\w-]+)(?:\/(check|uncheck))?)?$/);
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
