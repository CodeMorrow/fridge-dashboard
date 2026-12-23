// Preload for health.test.js: every fetch returns the allday calendar fixture, or never answers when STUB_FETCH=hang.
import { readFileSync } from 'node:fs';
const ics = readFileSync(new URL('./allday.ics', import.meta.url), 'utf8');
globalThis.fetch = (url, { signal } = {}) => String(url).includes('/down.ics') ? Promise.reject(new Error('down')) : process.env.STUB_FETCH === 'hang'
  ? new Promise((_, rej) => signal?.addEventListener('abort', () => rej(new Error('aborted'))))
  : Promise.resolve(new Response(ics));
