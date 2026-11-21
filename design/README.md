# Design references

Mockups from the design tool. Reference only: replicate the values in the app's own CSS, don't copy the code.

| Mockup | Image | Source (open `*.dc.html` via a local server, e.g. `python3 -m http.server`) |
| --- | --- | --- |
| Night, dark (layout B) | `night-dark.png` | `night-src/night.dc.html` |
| Week planner, light (layout C) | `week-light.png` | `week-src/week.dc.html` |

Known differences from the current app: the app uses one accent hue in both themes (mockups differ), a "Next up" card showing the whole next day, and adds month and 10-day views.

## Combined mockup sheet (Nov 18, 2026)

`sheet-src/` holds the source of the canvas "Fridge Dashboard Mockups" (17 boards, 1280x720): home, month, 10-day forecast, night, groceries and to-do lists, on-screen keyboard, and rename/delete sheets, in light and dark, plus game-day accents. `*.dc.html` files hold the exact colors, sizes and spacing in inline styles and the `<helmet><style>` block (CSS custom-property tokens: `--ac`, `--soft`, `--bg`, `--sf`, ...). They load the shared runtime in `../shared/` like the other mockups, but have not been checked to render outside the design tool, so read them as values. This sheet supersedes the two older mockups where they differ (single accent, Next up card, month and 10-day views).

## How the design evolves

New or changed screens are mocked on the canvas first and reviewed before they are built. Existing boards are never edited; each change gets new boards in a new row, so the history stays visible. `phase1/` holds screenshots of the built app (not mockups); `sheet-src/` holds the canvas source as of Nov 18, 2026. Game days (Nov 19) are built from the canvas boards WeekGame, GameDayHusker, GameDayPacker, MonthGame, GameMonth and GameWeekSplit, which are not copied into `sheet-src/`; their dashed logo boxes are placeholders for a later change.
