# fridge-dashboard

## Commands

- `npm test` (node --test, including an Asia/Tokyo pass), `npm run build`, `npm run e2e` (builds first). CI runs all three.
- `npm run dev` runs the server and Vite together. Requires Node >= 24.

## Workflow

- One task per branch (`feat/`, `fix/`, `chore/`), one small PR each, and every commit passes `npm test`. Fill in the PR template.
- Never push to `main`. Don't merge your own PRs: the owner merges after an independent review. After a merge, check main's CI.
- Use a git worktree for PR work when something else is reading the main checkout.
- This repo is public. Before committing, confirm `git config user.email` is a noreply address. Never commit secrets, calendar URLs, `server/data/` or backups.

## Design

- Mock any new or changed screen on the design canvas first and get the owner's OK, because the owner wants oversight on larger design or UI/UX changes. Never edit existing mockup boards; add new ones. Small tweaks (a color, a label, a bug fix) need no mock.
- After Save, Cancel or Remove, return to the view the sheet was opened from. Carry a `back` callback, also across the on-screen keyboard trip, and cover every exit with e2e.
- Holiday themes: Christmas Dec 1-25, New Year Dec 26-Jan 7, Thanksgiving week Mon-Sat; other holidays on their own day only. A game day on a holiday keeps the holiday theme plus the team logo. Icons are Noto Emoji (credit line required).
- Month view: in a 6-row month (one line per cell), a day with more than one entry, games included, shows only "N events"; tap the day to see them. Other months list entries and end with "+N more" (`monthCell` in `web/src/util.js`).

## Lists

Todoist is behind `server/src/lists.js` and `server/src/adapters/todoist.js`, so the provider can be swapped there.
