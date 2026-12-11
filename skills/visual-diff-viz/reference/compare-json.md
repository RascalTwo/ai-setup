# compare.json

The shape of `compare.json` and how its parts are authored. The viewer's Setup edits all of it, so read this when a page needs regions or bands, a width only some sources have, heading pairs, or you edit `compare.json` by hand.

## Shape

`{"pages": {"Home": {"regions": [...], "bands": {...}}}, "sources": {"design": {"Home": "~/home.html"}, "local": {"Home": "http://localhost:5191/?x"}}, "widths": {"design": ["1920"]}, "viewports": ["1920", "390"], "headings": "h1, h2", "pairs": {}, "notes": {}, "open": ["design", "local"]}`. `open` is what is ticked when the viewer opens with no link, in order: a source's newest capture (a git range's last commit, proposed) or `"<range>:before"` for a range's base; without it, the first two sources. A page is a name with its regions and bands. A source is a URL or file for each page it is on. `widths` lists the viewports a source exists at, when it isn't all of them (a design made at 1920). `notes` keys are a part's label, or `<page>/<label>` for one page. An older file (a source that was a base URL or file, `{from, viewports}`, a page `path`, a lone `path` and `bands`) is read into this shape, each URL with its page's path added, and written back in it on the next run.

A page's `script` puts it in a state a load doesn't show, such as an open menu or a picked tab. It is the body of an async function that gets puppeteer's `page`, run after the page has loaded and scrolled, before the capture: `"Expertise menu": {"script": "await page.click('#expertise-toggle'); await page.waitForSelector('#expertise-menu', {visible: true});"}`. Every source of that page runs it, so live and branch are caught in the same state. A failing script stops the run, naming the URL. A run captures only new sources and changed URLs, so after editing a script, use `--recapture <source>` or `--all`.

## Regions

Regions are named, nested parts of a page: `{"name": "MFA devices", "selector": "main section:nth-of-type(2)", "rect": [382, 494, 1020, 257], "children": [{"name": "Email", "selector": "ul > li:nth-child(1)"}]}`. A live or HTML source finds a region by its `selector` (a child's is looked up inside its parent's element, so `:scope > nav` means a direct child; the first visible match is the box; an element with no box of its own, such as a phone menu's list laid out with `display: contents`, is the box around its children) and the box is stored with the shot, so changing a selector takes a recapture; a **file source** (an image mockup) uses the region's `rect` `[x, y, w, h]` in picture px, one rect or `{"<width>": rect}` per width, and falls back to the selector. A region with neither a match nor a rect at a width is simply missing there: the rail says `only in …`. Each region is cropped from each source and compared on its own, the rail shows the tree, and ticking a part ticks the parts inside it. A page with regions uses them instead of bands and headings. Pick selectors that survive a redesign (`nav[aria-label=Profile]`, `aside > section:nth-of-type(1)`); generated ids and class names don't.

## Bands

Bands (`"bands": {"Header": 0, "Cards": 225, "Footer": 1255}` on a page) cut every source at the same y offsets instead of by heading. Offsets are px; when the layout stacks at other widths, key them by width (`"bands": {"1920": {...}, "390": {...}}`), and a width with no bands is cut by headings.

## A width only some sources have

A width only some sources have (a design at 1920) is still shown: the viewer draws the sources that exist there, and a capture alone is set against the one before it from the same source, so a regression shows without a peer. With no earlier capture it shows the source alone. Source buttons dim at widths where they weren't captured.

## Sections and pairs

Sections (when a page has neither regions nor bands) are found by heading (`h1, h2`; change `headings` in `compare.json`): each runs from the top of the widest block holding its heading to the next section. Headings pair across sources by their words, ignoring case, punctuation and small words ("Partners" ↔ "Our partners"); a heading whose words contain another's pairs as a fallback ("Partners" ↔ "Technology partners"); `pairs` settles the rest.
