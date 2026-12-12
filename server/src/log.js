// The same failure repeats on every poll; log it when it first appears or changes, and again at most hourly. Messages are cut short.
const lastLog = {};
export function logProblem(source, err) {
  const msg = String(err && err.message).replace(/\s+/g, ' ').slice(0, 160);
  const prev = lastLog[source];
  if (prev && prev.msg === msg && Date.now() - prev.at < 3600e3) return;
  lastLog[source] = { msg, at: Date.now() };
  console.error(source + ':', msg);
}
// The end of a logged problem, so the journal can say when a source came back.
export function logOk(source) { if (lastLog[source]) { delete lastLog[source]; console.error(source + ': ok again'); } }
export const resetProblemLog = () => { for (const k in lastLog) delete lastLog[k]; }; // tests only
