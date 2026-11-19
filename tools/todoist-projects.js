// Lists your Todoist projects and their IDs, to fill TODOIST_GROCERIES_ID and TODOIST_TODOS_ID in server/.env.
// Usage: node tools/todoist-projects.js   (reads TODOIST_TOKEN from server/.env or the environment; never prints it)
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createTodoist } from '../server/src/adapters/todoist.js';

let token = process.env.TODOIST_TOKEN;
if (!token) {
  try {
    const env = readFileSync(fileURLToPath(new URL('../server/.env', import.meta.url)), 'utf8');
    token = (env.match(/^\s*TODOIST_TOKEN\s*=\s*(.*?)\s*$/m) || [])[1];
  } catch { /* no .env */ }
}
if (!token) { console.error('Set TODOIST_TOKEN in server/.env first (Todoist > Settings > Integrations > Developer).'); process.exit(1); }

try {
  const projects = await createTodoist({ token }).projects();
  console.log('Your Todoist projects:\n');
  projects.forEach((p) => console.log(`  ${p.id}   ${p.name}${p.is_archived ? '  (archived)' : ''}`));
  console.log('\nPut the IDs of your Groceries and To-dos projects in server/.env as TODOIST_GROCERIES_ID and TODOIST_TODOS_ID.');
} catch (e) {
  console.error(e.status === 401 ? 'Todoist rejected the token (401). Re-copy it from Settings > Integrations > Developer.' : 'Could not list projects: ' + e.message);
  process.exit(1);
}
