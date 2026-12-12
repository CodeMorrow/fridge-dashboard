// The same failure repeats on every poll; log it when it first appears or changes, and again at most hourly. Messages are cut short.
const lastLog = {};
export function logProblem(source, err) {
  const msg = String(err && err.message).replace(/\s+/g, ' ').slice(0, 160);
  const prev = lastLog[source];
  if (prev && prev.msg === msg && Date.now() - prev.at < 3600e3) return;
  lastLog[source] = { msg, at: Date.now() };
  console.error(source + ':', msg);
}
// The end of a logged problem, so the journal can say when a source came back. Once per logged problem: a source that keeps
// flapping (one calendar window failing while another succeeds) still logs at most one problem and one "ok again" an hour.
export function logOk(source) { const p = lastLog[source]; if (p && !p.ok) { p.ok = true; console.error(source + ': ok again'); } }
export const resetProblemLog = () => { for (const k in lastLog) delete lastLog[k]; }; // tests only
