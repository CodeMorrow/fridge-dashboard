// Runs in a worker thread so a runaway ical.js loop can be killed from outside (see expandBounded in calendar-ics.js).
import { parentPort, workerData } from 'node:worker_threads';
import { parseIcs, expand, uidOf } from './calendar-ics.js';

console.warn = (m) => parentPort.postMessage({ warn: String(m) }); // the main thread prints each problem once, not once per worker
const { text, fromKey, toKey, calName, skip, slot } = workerData;
const events = parseIcs(text);
parentPort.postMessage({ uids: events.map((e) => uidOf(e.component)) });
parentPort.postMessage({ out: fromKey ? expand(events, fromKey, toKey, calName, { skip: new Set(skip), onEach: (i) => Atomics.store(slot, 0, i + 1) }) : [] });
