// Dinners: one small JSON file of { "YYYY-MM-DD": "Tacos" }, written whenever someone sets a dinner on the dashboard.
import { readFile, writeFile, rename, mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';
import { logProblem } from './log.js';

const clean = (m) => Object.fromEntries(Object.entries(m && typeof m === 'object' && !Array.isArray(m) ? m : {})
  .filter(([k, v]) => /^\d{4}-\d{2}-\d{2}$/.test(k) && typeof v === 'string' && v.trim()));

// Distinct dinner names, most recently planned first: the quick-pick chips.
export const recentDinners = (map, n = 8) => {
  const out = [];
  Object.keys(map).sort().reverse().forEach((k) => { if (out.length < n && out.indexOf(map[k]) < 0) out.push(map[k]); });
  return out;
};

export function createDinners(file) {
  let map = null, chain = Promise.resolve();
  async function load() {
    if (map) return map;
    try { map = clean(JSON.parse(await readFile(file, 'utf8'))); } catch (e) {
      map = {};
      if (e.code !== 'ENOENT') { logProblem('dinners', e); await rename(file, file + '.bad').catch(() => {}); } // keep a damaged file instead of overwriting it
    }
    return map;
  }
  return {
    async all() { return { ...(await load()) }; },
    // name null/empty clears the day. One write at a time; the file is replaced atomically so a power cut leaves the old or the new one.
    set(date, name) {
      const run = async () => {
        const next = { ...(await load()) };
        if (name) next[date] = name; else delete next[date];
        await mkdir(dirname(file), { recursive: true });
        await writeFile(file + '.tmp', JSON.stringify(next, null, 1) + '\n', { mode: 0o600 });
        await rename(file + '.tmp', file);
        map = next;
        return name || null;
      };
      const p = chain.then(run, run);
      chain = p.catch(() => {});
      return p;
    },
  };
}
