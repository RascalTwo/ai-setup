# viz kit

Shared, versioned-with-the-skill assets that every `/viz` page can load from one
source of truth. The viz server exposes this directory at `/_kit/`, so any viz
references them with absolute URLs regardless of its slug:

```html
<link rel="stylesheet" href="/_kit/viz-kit.css" />
<script type="module">
  import { arrowMarkers, connect, side, labelBox, vizAudit, $, $$, need, must, esc, saveHash, loadHash } from "@viz/kit";
</script>
```

The kit is **opt-in and additive** — a viz that doesn't load it still works. Use it
so you stop re-deriving the same palette, components, and SVG math every time.

## Contents
- Pointing at something on screen? See `ui-narration` first
- The kit is re-themeable — read this before you decide it doesn't fit
- `viz-kit.css` — the default house style (dark)
- `viz.js` — helpers (ES module)
- `view-math.js` and `image-diff.js` — the arithmetic of a picture viewer: crop, zoom and scale label; % different and a heatmap
- `pairwise.js` — the pairwise-ranking engine (generated)
- `pairwise-element.js` — the `<pairwise-compare>` card and the other pairwise elements (generated)
- `zod.js` — schema validation for a backend (generated)
- `viz-og.css` — the 1200×630 hero / OG card
- Growing the kit

## Pointing at something on screen? See `ui-narration` first

If a viz needs a cursor that glides to a target, a highlight box that frames an element, or a
click pulse, **do not re-derive the timings** — the `ui-narration` skill has them
(`glide: 950, hold: 550`, and a halo that matches the target's computed border radius). It is a
plain IIFE exposing `window.__narrate`; drop it in and drive it. Nothing in this kit duplicates it,
and nothing should.

## The kit is re-themeable — read this before you decide it doesn't fit

Every color lives in one `:root` block and **every rule reads it through `var()`** —
there is not a single hardcoded hex in any component rule. So a page that needs a
brand palette, a lighter surface, or a moody one-off does **not** need to rebuild
from scratch. Override the tokens and keep everything else:

```html
<link rel="stylesheet" href="/_kit/viz-kit.css" />
<style>
  :root { --bg: #081428; --panel: #0e1c33; --accent: #37d9a0; --text: #e8f0ff; }
</style>
```

`.panel`, `.legend`, `.drawer`, `.flow`, `.viz-header`, `labelBox()` and the SVG
helpers all follow. "Dark-only" describes the **default values**, not a constraint.

Two corollaries:

- **`var()` is valid in SVG presentation attributes** — write `fill="var(--accent)"`
  and `stroke="var(--c4)"`, not `fill="#58a6ff"`. Hardcoded hexes silently opt a
  mark out of any re-theme. This works inside `<defs>`/`<marker>` too (verified by
  pixel-comparing a `var()` arrowhead against a hex one — identical).
  **The one place it breaks:** serializing an SVG *out* of the page (a data-URI
  `<img>`, a standalone `.svg` export) detaches it from `:root`, so every `var()`
  falls back to black. Inline SVG in the document — which is what every viz and the
  OG/hero pipeline actually use — is unaffected.
- **Re-theme, don't fork.** Copying the kit's rules into your page to change three
  colors is the thing this section exists to prevent.
- **Override the property, don't restate the rule.** To tweak a kit component, set only
  what differs (`.legend { margin-top: 18px }`). Re-declaring the whole block is how a
  kit component silently becomes a fork: its values get retyped, then stop tracking the
  kit when it improves. Corpus-wide, more than half of all kit-component overrides
  restate 6+ properties to change one.

## `viz-kit.css` — the default house style (dark)

Design tokens with **fixed names** (use these instead of re-picking hexes):

| Token | Hex | Use |
|---|---|---|
| `--bg` | `#0d1117` | page background |
| `--panel` | `#161b22` | cards / panels |
| `--panel-2` | `#21262d` | nested surface |
| `--border` | `#30363d` | hairlines |
| `--text` | `#e6edf3` | body text |
| `--muted` | `#8b949e` | secondary text |
| `--accent` | `#58a6ff` | primary / links / selection |
| `--good` / `--warn` / `--danger` | `#3fb950` / `#d29922` / `#f85149` | meaning |
| `--c1`…`--c6` | blue/green/amber/purple/teal/red | categorical series |
| `--sans` / `--mono` | system stacks | type |

Ready-made classes: `.viz-header` (`h1` + `.sub`), `.panel`/`.card`, `.drawer`
(toggle `.open`), `.legend`/`.legend-item`/`.swatch` (add `.line` for an edge
swatch — colour it with `background`, `.dot` for a round one), `.pill` (uppercase status badge; `.pill.good` /
`.warn` / `.danger` / `.accent` tint text + border together), `.flow` (animated
dashed edge), `.vsvg-label` (used by `labelBox()`).

**Naked `<a>` is styled now** — `--accent`, `--c4` when visited, `--text` on hover.
Until 2026-08-19 there was no bare `a` rule, so every anchor in every viz fell
through to the user-agent default: `#0000EE` on `#0d1117` (2.3:1) and `#551A8B`
once visited (1.5:1 — effectively invisible). Both tiers are tokens, so they
follow a re-theme, and the rule is at the lowest possible specificity, so any
component rule still wins. Verified empirically that `var()` **does** resolve
inside `:visited` (Chrome permits `color` there).

**Three text tiers**, not two: `--text` → `--muted` → `--faint` (de-emphasized
chrome: axis ticks, units, footnotes, counters).

**⚠ The categorical ramp aliases the intent colors — by declaration, so you can see it.**
`--c1`/`--c2`/`--c3`/`--c6` are literally defined as `var(--accent)`/`var(--good)`/
`var(--warn)`/`var(--danger)`. A series drawn in `--c2` *is* the success green, so it
reads as "success" beside anything using `--good`.

The **meaning-free** slots are `--c4` (purple), `--c5` (teal), `--c7` (indigo) and
`--c8` (magenta) — each validated ≥ ΔE 15 from every intent color under
protanopia/deuteranopia simulation. **Reach for those four first** whenever a viz
mixes categorical series with semantic color; use the aliased four knowingly, or when
there's no status color on the page at all.

There is deliberately **no orange slot**: every orange sits between `--danger` (hue
27°) and `--warn` (80°) and none clears the bar — the obvious `#f0883e` is ΔE 1.5
from `--warn` to a protanope, i.e. the same color.

*Known issue, not yet fixed:* `--warn` and `--good` are themselves only ΔE 5.1 apart
under protanopia. Status colors should never be the sole signal — always pair them
with an icon or label.

## `viz.js` — helpers (ES module)

**SVG geometry (define nodes once, derive the rest):**
- `arrowMarkers(palette?)` → `<defs>` string of stable-id arrowheads (`#ah`,
  `#ah-accent`, `#ah-good`, `#ah-warn`, `#ah-danger`). Drop once per `<svg>`.
- `center(node)`, `side(node, "top"|"bottom"|"left"|"right")` → connection points
  from a `{x,y,w,h}` node.
- `connect(a, b)` → SVG path `d` between two nodes, auto-picking facing sides.
- `labelBox(node, html, cls?)` → a `<foreignObject>` label that **cannot overflow**
  (browser wraps/ellipsizes). Prefer this over raw `<text>` for multi-word labels.
- `vizAudit(root?)` → verification backstop: red-outlines any `<text>` that spills
  past the `<rect>` in its `<g>`, shows a banner, returns offenders. Call after
  render if you hand-rolled `<text>`.

**Interaction (the difference between a picture and an explorable):**
- `stepper({n, onStep, autoplayMs?, hashKey?})` → `{go, next, prev, play, pause,
  current}`. Arrow-key/Space/PageUp-Down/Home-End walkthrough driver. Clamps at both
  ends, calls `preventDefault` so the page doesn't also scroll, ignores keys typed
  into inputs, pauses autoplay on any manual nav, and round-trips the step through
  the URL hash so it survives hot-reload. ~20 vizzes hand-rolled this and each got a
  different subset right.
- `twoAxis(el, {x, y, start?, onChange, speed?})` → `{set, value}`. **Drag the
  artwork, not a slider.** One pointer drag on the figure drives two clamped
  parameters at once (pointer events, so mouse/touch/pen all work). The best
  interactive explainers on the web contain almost no `<input type="range">` — a
  slider puts UI chrome between the reader and the phenomenon; dragging the thing
  itself removes it. Deltas are normalized by element size, so sensitivity doesn't
  change with render scale.
- `narrate(timeline, {manifest?})` → plays a timed film's compiled `narration.json`
  in sync with `window.__viz.timeline` (it only reads `at()` — no hooks into the film), with on-page
  captions behind a CC toggle (key: `c`). `viz verify` compiles the clips; see
  `reference/timeline.md` → Narration.
- `film()` — from `/_kit/film.js`, not viz.js: a narrated 1920×1080 film from
  `<section class="scene" data-title data-beats>` markup, timed by its compiled narration.
  See `reference/timeline.md` → The fast path.
- `figureLifecycle(figures, {root?})` → `{active, destroy}`. Each figure is
  `{el, setVisible, setActive}`. `setVisible` tracks on-screen-ness (stop drawing
  what nobody can see — many live figures will otherwise melt a laptop);
  `setActive` marks the **single most-centered** figure, which is a narrative
  device as much as a perf one — use it to run the hero animation or reveal
  controls, so the page tells the reader where to look. Also pauses everything on
  tab-hide, since background tabs throttle `requestAnimationFrame` to ~1fps and
  silently stall animation loops.

**Utilities:**
- `$`, `$$` → `querySelector` / `querySelectorAll` (array). `$` returns `null` on a miss, for `if ($("#x"))`.
- `need(sel, root?)` → `$` for an element the page cannot work without: same types, but a miss throws `no element <sel>` instead of returning `null`. Use it where you would write `$(sel)!` (lint rejects the `!`).
- `must(value, what?)` → `need` for any other value the page or its data guarantees (`map.get(k)`, `arr[i]`, `match[1]`): returns it, or throws `missing <what>` on `null`/`undefined`. Use it where you would write `value!`; tests can import it from `@viz/kit` too.
- `esc(s)` → HTML-escape before `innerHTML`.
- `saveHash(obj)` / `loadHash()` → persist state to the URL hash so it survives the
  hot-reload full-page refresh (and becomes deep-linkable).

## `pairwise.js` — the pairwise-ranking engine (generated)

`import { createEngine, item, idOf } from "@viz/kit/pairwise.js"` — rank things by asking
"which is better?" one pair at a time. It is the core of
[`@rascaltwo/pairwise-sorter`](https://rascaltwo.github.io/pairwise-sorter/docs/) bundled into
one flat file, because end users have no `node_modules` and the inliner needs a file without
relative imports. **Don't edit it**: change the library, bump its pin in `package.json`, run
`npm run sync:kit`. `tests/kit-bundles.test.ts` fails when the file and the pin disagree.

## `pairwise-element.js` — the `<pairwise-compare>` card (generated)

`import "@viz/kit/pairwise-element.js"` — loading it registers the pairwise-sorter web components (`<pairwise-compare>`, `<pairwise-ranking>`, `<pairwise-progress>`, `<pairwise-sorter>`, …); no other call is needed, and it brings its own styles (shadow DOM). Give an element the sorter to draw from: `card.sorter = new Sorter(list)`, with `Sorter` and `item` from `pairwise.js`. `<pairwise-compare>` is the question being asked: two cards with Choose buttons, Equal, and ← / → / ↓ keys. It is the package's `./element` entry bundled into one flat file, like `pairwise.js`, so it carries its own copy of the engine; that is harmless, since an element only calls the sorter's methods. **Don't edit it**: bump the pin, run `npm run sync:kit`.

## `zod.js` — schema validation for a backend (generated)

`import { z } from "@viz/kit/zod.js"` in an `api.ts`: describe the JSON a backend reads from another server and
`.parse()` it, so the type comes from the schema instead of an `as`. Backend-only (the server maps `/_kit/…` for
imports at runtime; a page has no use for it). Bundled from [`zod`](https://zod.dev) for the same reason as
`pairwise.js`; `kit/zod.d.ts` gives it the package's types. **Don't edit it**: bump the pin, run `npm run sync:kit`.

Any other package can become a kit file the same way — see
[A library every viz can import](#a-library-every-viz-can-import-generated-kit-files).

## `view-math.js` and `image-diff.js` — comparing two pictures

Written in `kit/src/*.ts` and shipped as JS like the rest of the kit (`npm run sync:kit`). Pure, so a test pins them.

`import { zoomView, panView, dragView, within, scaleLabel, isClick } from "@viz/kit/view-math.js"` — a view is a rectangle `[x, y, w, h]` in px of the picture; `zoomView` zooms about a point and keeps it under the pointer, `scaleLabel(natural, shown)` reads `390 px · 1×` or `1920 px · shown at 0.62× to fit`, and `isClick` tells a click from a drag. `import { diff, pctDiff } from "@viz/kit/image-diff.js"` — two `ImageData`: the % of pixels whose colours differ (a sum over 60 of 765, so JPEG noise doesn't count; one aligned within ±24 px vertically first) and a heatmap with the differing pixels solid red. Used by visual-diff-viz's viewer and hunk-review-viz's changed images.

## `viz-og.css` — the 1200×630 hero / OG card

Load it **after** `viz-kit.css`, in a `hero.html` beside the viz:

```html
<link rel="stylesheet" href="/_kit/viz-kit.css" />
<link rel="stylesheet" href="/_kit/viz-og.css" />
```

`viz create <slug> --hero` scaffolds a `hero.html` that already does this —
start there rather than copying a sibling card.

The anatomy (what ~50 of the 94 hand-authored heroes converged on):

```
.og-card                    1200×630 — viz verify --og CLIPS to this element
  .frame                    inset hairline border
  .left                     .eyebrow (+.dot) · .title (+.hl) · .essence · .sub · .chips>.chip (+.tk)
  .right                    .panel > .panel-cap (.t/.s) · your figure · .foot > .stat (.n/.l/.d)
```

Both columns are optional — drop `.right` for a full-bleed title card, `.left` for a
figure-only one. `.stat` takes `.good`/`.warn`/`.danger`/`.accent` to tint its number.

- **Keep the `.og-card` class.** It's a contract, not a convention: `viz verify --og`
  clips the screenshot to that element and errors without it.
- **Safe zone.** Slack/X/Teams/WebEx/Discord centre-crop link cards, so keep anything
  that must survive inside the middle ~1080×565. `class="show-safe"` on `.og-card`
  draws the guide — remove it before shooting, it renders into the shot.
- **It re-themes with the viz.** Everything is in kit tokens, so the same `:root`
  override you put in `index.html` gives the card a matching palette. (The 94
  pre-kit heroes each declared a *parallel* palette — `--fg`/`--line` at different
  hexes from `--text`/`--border` — so a viz and its own card disagreed about what
  the background colour was.)

## Growing the kit

`CANDIDATES.md` is the running log of things noticed during viz generation that
might belong here. Add to it in the moment; promotion into the kit is a separate,
deliberate review pass (see `CANDIDATES.md`).

### Changing a kit file: it is written in TypeScript

`kit/viz.js`, `film.js`, `deck.js` and the rest are GENERATED from `kit/src/<name>.ts` — the
header says so. Edit the `.ts`, run `npm run sync:kit`, commit both. The source is held to the
strictness `viz verify` holds a typed viz to, and `tests/kit-sources.test.ts` fails on a type
error or a `.js` that no longer matches its source. The `.js` stays committed because fallback
mode and every server, export and vendored copy read it as-is (ADR 0023).

### A library every viz can import (generated kit files)

Any GitHub or npm package can be served to every viz as `/_kit/<file>.js`, bundled into
one flat file with its pin in the header. `pairwise.js` is the first; the mechanism is not
specific to it.

1. `npm install -D --save-exact <spec>` in `skills/viz/` — `github:owner/repo#<sha>`, a registry
   version, or a tarball URL. Pin exactly: the header records the spec, and a range pins
   nothing. A package that must build itself on install (a GitHub one with `prepare`) also
   needs `npm install-scripts approve <pkg>`, or npm skips the build.
2. Map it in `package.json` → `"kitBundles": { "<file>.js": "<package>" }`; the value may be a subpath export
   (`"pairwise-element.js": "@rascaltwo/pairwise-sorter/element"`), pinned by its package.
3. `npm run sync:kit`, then commit `kit/<file>.js` with `package.json` and `package-lock.json`.

A viz then imports it as `import { … } from "@viz/kit/<file>.js"`. `tests/kit-bundles.test.ts`
checks every entry and fails when a committed file drifts from its pin. To bump one, change
the pin, `npm install`, and re-run step 3.

**Kit or CDN?** A kit file is a skill change every viz inherits, and works offline and inside
an inlined viz (the inliner embeds `/_kit/` files; it cannot embed a CDN import). One viz
needing one library is a CDN import (`reference/cdn.md`), not a kit file.
