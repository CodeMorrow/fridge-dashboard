# Design references

Mockups from the design tool. Reference only: replicate the values in the app's own CSS, don't copy the code.

| Mockup | Image | Source (open `*.dc.html` via a local server, e.g. `python3 -m http.server`) |
| --- | --- | --- |
| Night, dark (layout B) | `night-dark.png` | `night-src/night.dc.html` |
| Week planner, light (layout C) | `week-light.png` | `week-src/week.dc.html` |

Known differences from the current plan (see ../PLAN.md): the plan uses one accent hue in both themes (mockups differ), a "Next up" card showing the whole next day, and adds month and 10-day views.

## Combined mockup sheet (Nov 18, 2026)

`sheet-src/` holds the source of the canvas "Fridge Dashboard Mockups" (17 boards, 1280x720): home, month, 10-day forecast, night, groceries and to-do lists, on-screen keyboard, and rename/delete sheets, in light and dark, plus game-day accents. `*.dc.html` files hold the exact colors, sizes and spacing in inline styles and the `<helmet><style>` block (CSS custom-property tokens: `--ac`, `--soft`, `--bg`, `--sf`, ...). They render only inside the design tool (needs its `support.js`), so read them as values, not as a runnable page. This sheet supersedes the two older mockups where they differ (single accent, Next up card, month and 10-day views).
