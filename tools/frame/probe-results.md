# Frame probe results

Run 2026-11-23 with `tools/frame/probe.html`, shown in the kiosk (Wes's Home HQ 1.2, unchanged) on the M15R4 frame (firmware FrameO.DP105F.v2025052119, Android 8.1.0, WebView 61.0.3163.98).

## How this was gathered
- Model, firmware, Android version, panel size (1920x1080) and density (170 dpi) come from `tools/frame/frame-check.sh` (read-only `adb` over USB), not from the probe page. The probe reports the user agent, the CSS size and pixel ratio, and the feature tests below.
- The page was served from a throwaway local server that sends `probe.html` on `GET /` and saves the JSON the page POSTs to `/result`. That server is not in the repo. Opened as a plain file, the page still draws its list but shows "sent to server: failed".
- The ES module and `Intl` lines are property or no-throw checks, not a load of a real module or a check of the output.

## Screen
- Page size: **1808 x 1017 CSS px** (the panel is 1920x1080 at 170 dpi, device pixel ratio 1.0625).
- Time zone America/Chicago. The clock was correct, which a person checked by eye; the probe only reports the time.

## Not supported (Chrome 61)
- JS: optional chaining `?.`, nullish `??`, dynamic `import()`, `ResizeObserver`, `AbortController`.
- CSS: flex `gap`, `aspect-ratio`, `inset`, `min()`/`clamp()`, `color-mix`, `backdrop-filter`, `overflow-wrap: anywhere`.

## Supported
- JS: fetch, Promise, Symbol, Map/Set, arrow functions, let/const, template literals, classes, destructuring, default params, object spread, async/await, `Array.includes`, `Object.entries`, `String.padStart`, ES modules, `IntersectionObserver`, `MutationObserver`, `requestAnimationFrame`, Web Workers, `localStorage`, `Intl.DateTimeFormat` with `timeZone`, touch events, pointer events, `matchMedia`, `CSS.supports`.
- CSS: custom properties, `var()`, grid, `grid-gap`, flex, `position: sticky`, `object-fit`, `-webkit-line-clamp`, transforms, `scroll-behavior`.

## System keyboard
Typing letters, digits and symbols into a text box worked (checked by hand; the probe logs only how many characters were typed). The window size stayed 1808 x 1017 from focus to blur, so the keyboard probably covers the page instead of resizing it; that is inferred from the size, not seen. A field near the bottom of the screen can then end up behind it.

## Not checked
One run, one firmware. Rendering of the real dashboard on this frame, memory use over days, and behavior after a reboot were not tested.
