// Dinners: one small JSON file of { "YYYY-MM-DD": "Tacos" }, written whenever someone sets a dinner on the dashboard.
import { readFile, open, rename, mkdir } from 'node:fs/promises';
import { readdirSync } from 'node:fs';
import { dirname, basename } from 'node:path';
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
  let map = null, loading = null, chain = Promise.resolve();
  async function read() {
    let text;
    try { text = await readFile(file, 'utf8'); } catch (e) {
      if (e.code === 'ENOENT') return {};
      throw e; // unreadable (permissions, a folder): fail loudly rather than start empty and overwrite it on the next save
    }
    let j;
    try { j = JSON.parse(text); } catch (e) { j = null; logProblem('dinners', e); }
    // keep a damaged file instead of overwriting it; a stamped name so a second corruption keeps the first copy, and a failed rename fails loudly like an unreadable file
    if (!j || typeof j !== 'object' || Array.isArray(j)) { await rename(file, `${file}.bad-${new Date().toISOString().replace(/[:.]/g, '-')}`); return {}; }
    const kept = clean(j), dropped = Object.keys(j).length - Object.keys(kept).length;
    // left out of the map, so the next save writes the file without them: say so in the journal (the nightly backup still has them)
    if (dropped) logProblem('dinners', { message: dropped + ' entries not of the form "YYYY-MM-DD": "name" were left out' });
    return kept;
  }
  // one shared read, so a state request and a first save cannot each load and clobber the other
  const load = () => (map ? Promise.resolve(map) : (loading ??= read().then((m) => { map = m; loading = null; return m; }, (e) => { loading = null; throw e; })));
  return {
    // a damaged file was moved aside: the frame says so until someone removes the kept copy, across restarts
    damaged() {
      try { return readdirSync(dirname(file)).some((n) => n.startsWith(basename(file) + '.bad-')); } catch { return false; } // no folder yet: nothing was ever saved
    },
    async all() { return { ...(await load()) }; },
    // name null/empty clears the day. One write at a time; the file is replaced atomically so a power cut leaves the old or the new one.
    set(date, name) {
      const run = async () => {
        const next = { ...(await load()) };
        if (name) next[date] = name; else delete next[date];
        await mkdir(dirname(file), { recursive: true });
        const fh = await open(file + '.tmp', 'w', 0o600);
        try { await fh.writeFile(JSON.stringify(next, null, 1) + '\n'); await fh.sync(); } finally { await fh.close(); } // flushed before the rename, so a power cut keeps the old or the new file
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
