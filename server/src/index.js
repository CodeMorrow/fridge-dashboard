import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join, normalize, extname, sep } from 'node:path';
import { config } from './config.js';

const here = (p) => fileURLToPath(new URL(p, import.meta.url));
const DIST = here('../../web/dist');
const loadJson = async (p) => JSON.parse(await readFile(here(p), 'utf8'));
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.png': 'image/png' };

const sendJson = (res, status, body) => {
  res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
  res.end(JSON.stringify(body));
};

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
    const { pathname } = new URL(req.url, 'http://x');
    if (req.method === 'GET' && pathname === '/api/health') return sendJson(res, 200, { ok: true });
    if (req.method === 'GET' && pathname === '/api/state') {
      const now = new Date().toISOString();
      return sendJson(res, 200, { now, ...(await loadJson('../mock/state.json')), updatedAt: now });
    }
    if (req.method === 'GET' && pathname === '/api/calendar') {
      const q = new URL(req.url, 'http://x').searchParams;
      const [from, to] = [q.get('from'), q.get('to')];
      const ok = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v ?? '');
      if (!ok(from) || !ok(to) || to < from || (Date.parse(to) - Date.parse(from)) / 864e5 > 42) return sendJson(res, 400, { error: 'bad range' });
      // shortcut: compares by date prefix on mock data; real adapter (Phase 2) must handle time zones and exclusive all-day ends.
      const { calendar } = await loadJson('../mock/state.json');
      return sendJson(res, 200, { events: calendar.events.filter((e) => e.start.slice(0, 10) <= to && e.end.slice(0, 10) >= from) });
    }
    const d = pathname.match(/^\/api\/display\/([\w-]+)$/);
    if (req.method === 'GET' && d) {
      const profile = (await loadJson('../displays.json'))[d[1]];
      return profile ? sendJson(res, 200, profile) : sendJson(res, 404, { error: 'unknown display' });
    }
    if (pathname.startsWith('/api/')) return sendJson(res, 404, { error: 'not found' });
    if (req.method === 'GET') return await sendStatic(res, pathname);
    sendJson(res, 405, { error: 'method not allowed' });
  } catch (err) {
    console.error(err);
    sendJson(res, 500, { error: 'server error' });
  }
});

if (import.meta.url === `file://${process.argv[1]}`) {
  server.listen(config.port, config.host, () => console.log(`fridge-dashboard on http://${config.host}:${config.port}`));
}
