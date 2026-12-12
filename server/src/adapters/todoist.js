// Todoist API v1 over raw fetch (REST v2 and Sync v9 are shut down). The token is a credential: never log it or put it in an error.
export const apiError = (status, message) => Object.assign(new Error(message), { status });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function createTodoist({ token, base = 'https://api.todoist.com/api/v1', fetchFn = fetch }) {
  // opts.signal: an extra deadline from the caller. A 429 is waited out once, except for a create (a retry could add a duplicate)
  // or a call with its own deadline (the wait would eat its budget): those fail at once instead.
  async function call(method, path, body, opts = {}, retried) {
    let res;
    try {
      res = await fetchFn(base + path, {
        method,
        headers: { authorization: 'Bearer ' + token, ...(body ? { 'content-type': 'application/json' } : {}) },
        body: body ? JSON.stringify(body) : undefined,
        signal: opts.signal ? AbortSignal.any([AbortSignal.timeout(10_000), opts.signal]) : AbortSignal.timeout(10_000),
      });
    } catch { throw apiError(0, 'todoist unreachable'); }
    if (res.status === 204) return null;
    const text = await res.text();
    let json = null;
    try { json = text ? JSON.parse(text) : null; } catch { /* non-JSON error body */ }
    if (res.status === 429 && !retried && !opts.signal && !(method === 'POST' && path === '/tasks')) { // shortcut: one short retry; the docs don't specify the 429 shape for REST yet
      await sleep(Math.min(((json && json.error_extra && json.error_extra.retry_after) || 1) * 1000, 3000)); // short enough to finish inside the page's own timeout
      return call(method, path, body, opts, true);
    }
    if (!res.ok) throw apiError(res.status, (json && json.error) || 'HTTP ' + res.status);
    return json;
  }

  // cursor pagination: results / next_cursor for active tasks, items / (omitted) next_cursor for completed ones
  async function pages(path, key, opts) {
    const out = [];
    let cursor = null;
    for (let i = 0; i < 10; i++) { // 10 x 200 tasks is far beyond the 300-per-project cap
      const j = await call('GET', path + (cursor ? '&cursor=' + encodeURIComponent(cursor) : ''), null, opts);
      out.push(...(j[key] || []));
      cursor = j.next_cursor;
      if (!cursor) break;
    }
    return out;
  }

  const id = encodeURIComponent;
  return {
    projects: () => pages('/projects?limit=200', 'results'),
    project: (projectId) => call('GET', '/projects/' + id(projectId)),
    sections: (projectId) => pages('/sections?limit=200&project_id=' + id(projectId), 'results'),
    addSection: (name, projectId) => call('POST', '/sections', { name, project_id: projectId }),
    renameSection: (sectionId, name) => call('POST', '/sections/' + id(sectionId), { name }),
    // WARNING: deleting a section deletes every task in it (Todoist docs). Never wire this to a route; setup scripts only.
    removeSection: (sectionId) => call('DELETE', '/sections/' + id(sectionId)),
    activeTasks: (projectId, opts) => pages('/tasks?limit=200&project_id=' + id(projectId), 'results', opts),
    // completed between two instants (the API caps this at 3 months; we only ever ask for today)
    completedBetween: (projectId, fromMs, toMs) =>
      pages('/tasks/completed/by_completion_date?limit=200&project_id=' + id(projectId) + '&since=' + id(new Date(fromMs).toISOString()) + '&until=' + id(new Date(toMs).toISOString()), 'items'),
    add: (content, projectId, sectionId, opts) => call('POST', '/tasks', { content, project_id: projectId, ...(sectionId ? { section_id: sectionId } : {}) }, opts),
    // move between sections (target { section_id } or, to leave all sections, { project_id })
    move: (taskId, target) => call('POST', '/tasks/' + id(taskId) + '/move', target),
    update: (taskId, patch) => call('POST', '/tasks/' + id(taskId), patch),
    close: (taskId) => call('POST', '/tasks/' + id(taskId) + '/close'),
    reopen: (taskId) => call('POST', '/tasks/' + id(taskId) + '/reopen'),
    remove: (taskId) => call('DELETE', '/tasks/' + id(taskId)),
    // Clearing a due date is not documented for v1's update endpoint (verified against a real account: "no date" works). Try it,
    // READ the task back (an empty answer proves nothing), then try an explicit null; fail loudly if the due date is still there.
    async clearDue(taskId) {
      const cleared = async () => { const t = await call('GET', '/tasks/' + id(taskId)); return !!t && !t.due; };
      await call('POST', '/tasks/' + id(taskId), { due_string: 'no date' });
      if (await cleared()) return;
      try { await call('POST', '/tasks/' + id(taskId), { due: null }); } catch { /* checked below */ }
      if (!(await cleared())) throw apiError(502, 'todoist would not clear the due date');
    },
  };
}
