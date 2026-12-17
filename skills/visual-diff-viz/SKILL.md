---
name: visual-diff-viz
description: "Visual diff of web pages across sources (live site, PR preview, local build, a designer's HTML or image mockup, or a branch commit by commit): a viz page with flip, swipe, side by side and a diff heatmap, with % different per named part. Use for \"visual diff\", \"compare this page\", \"does the PR match the mockup\", \"what changed on the site\"."
compatibility: "Needs Node 24+, the viz skill installed at ~/.claude/skills/viz with `npm ci` done (compare.ts borrows its puppeteer-core), Chrome or Chromium (set PUPPETEER_EXECUTABLE_PATH if it is not at a default path), cwebp (apt: webp) when an export must fit a size, and git for commit mode. Nothing to install in this skill's folder."
rascaltwo-ai-setup:
  kind: skill
  state: true
  deletion-policy: retain
  requires:
    skills: [viz]
    commands: [node]
    manual: [Chrome]
---

# Visual diff

**Before using this skill:** set up the viz skill first (`npm ci` in its folder once, and Chrome or Chromium installed; set `PUPPETEER_EXECUTABLE_PATH` if it is not at a default path), and `apt install webp` (it provides `cwebp`, which an export fitted to a size with `--max-size` needs). This folder needs no install of its own.

A visual diff: the code diff shows the code, this shows the screen. It compares one or more **pages** across any number of **sources**. Every source gives an explicit URL or file for each page (a URL is opened as it is; a file, such as an HTML mockup or an exported image page, is opened from disk); a page it has no entry for is not on that source. Name sources for what they are, in the order you'd read them: the designer's **mockup** when there is one, the PR preview as **pr-<number>**, and the current site as **live**. Every source is captured once and kept: for a fresh capture (a new push), add it again as a new source, such as `pr-1904 v2`, or recapture it by name: nothing is ever replaced, every capture is kept in its history. Everything is plain code: no AI, no tokens, the same input gives the same output.

`$PC` below is this skill's directory. Comparisons live in `~/.agents/state/visual-diff-viz/<name>/`: `compare.json`, `shots/`, the PR still, the stats and the one-file copy. Each has a viz page, `visual-diff-<name>`.

## Steps

1. **Make the comparison.** `node "$PC/scripts/compare.ts" new <name> mockup=<file> pr-<number>=<page url> live=<page url> [<any>=<url-or-file>]` (one page, named `Page`; add more pages in Setup). Name it after the PR and page (`pr-1904-about-us`). Get mockups from wherever the designer left them (a GitHub issue attachment, Slack, email) and pass the downloaded file; the tool doesn't fetch them. It writes `compare.json`. Change it later in the viewer's **Setup** (the gear; needs the API, see step 2): it edits all of `compare.json`, so nobody has to write it by hand. `viewports` lists `desktop` (1440), `phone` (390) or widths in px (`"1920"`, to match a design frame); a `headings` selector that matches nothing (`"none-x"`) compares whole pages. Something only an action shows (an open menu, a picked tab) is a page of its own with a `script`, puppeteer code run before the capture.
   When a page needs regions or bands, a width only some sources have, heading pairs, or you edit `compare.json` by hand, read `reference/compare-json.md` (the shape, in short: `pages` with their regions and bands, `sources` giving a URL or file per page, `widths`, `viewports`, `headings`, `pairs`, `notes`, `open`). When a source is a branch commit by commit (a git range), read `reference/commit-mode.md` for the `ranges` shape, the capture command and how the Commits list and Follow work. When the user asks how a viewer control works (Setup, history, modes, crop, zoom, export), read `reference/viewer.md`.

2. **Run it.** `node "$PC/scripts/compare.ts" <name>` screenshots every source due, builds the page, opens it, prints each page's % different per part for the first two sources at the first width, and starts the viewer's API (`compare.ts serve`, 127.0.0.1:5190) if it isn't running. It captures each source that is new or whose URL changed and keeps the rest; `--all` recaptures every source; `--recapture <source>` captures just that one again (every page and width it has) and adds it to its history; `--prune <source> --before 30d` is the only way a capture is deleted (the newest of each page and width stays); for a git range source (commit mode, step 1) `--recapture <source>` captures its commits, and `--again` also redoes ones already captured at the same commit; `--section <heading>` opens on that part; `--no-open` doesn't open a browser. With the API up, **Save and rebuild** in the viewer's Setup does the same from the page, and each source's **Recapture** button is `--recapture`. Renaming a source or a page there keeps its captures.
   *Done when* it exits 0 and prints `page:`, `still:` and `file:`.

3. **Read the result before handing it over.**
   - A `⚠ … looks like a not-found page` line means a source isn't really there (a PR preview whose build failed still answers 200 with the site's 404 page). Fix the source or say so; a comparison against a 404 is worthless.
   - `only in <source>` rows are parts one side lacks: new, removed, a region whose element isn't on the page at that width, or a renamed heading. When it is a rename, add it to `pairs` (`"Why us": "Why Acme"`) and rerun.
   - Look at the biggest bars in the viewer (diff mode puts red on every pixel that differs). A high % can be a real redesign or one image swapped; the picture says which.
   *Done when* every "only in" row is explained and no source is a 404.

4. **Explain in words, only if asked** (`--explain` from the user, "what changed?"). Read the crops of the sections with the biggest bars in the viewer and write one sentence per section in `compare.json`'s `notes` (`"Hero": "Blue band replaced by a dark photo hero; intro copy moved into it."`), then rerun with `--no-open`; the notes show under their rows. This is the one step that spends tokens.

5. **Hand over** the page URL for whoever is at this machine, `<name>.html` for anyone else (one file, every screenshot inside, opens with no server; Slack previews it inline up to 10 MB), and `still.png` for a PR body (attach it with `github-attach-media`). `<name>.html` holds the newest capture of each source; for more captures or fewer pages, use the viewer's **Export** button (next to the gear; it needs the API from step 2), whose options are in `reference/viewer.md`. For a file that must fit an attachment limit (GitLab's 10 MiB), `node "$PC/scripts/compare.ts" export <name> --max-size 10485760` exports what the Export button starts with (for a git range: each commit as its whole page, at 1920 and 390) to `<comparison>/export/<name>.html`, cut into 64-px tiles with each distinct tile stored once, and those re-encoded as WebP at the highest quality that fits (needs `cwebp`: `brew install webp`); hand over the qualities and the % different drift it prints. For a git range, `--widths all --history 1920` exports before, proposed and the design at every width and each commit's changes (its **history**) at 1920 only, and `--endpoint-quality 42` holds those endpoints at WebP 42 while the history gets the highest quality that fits beside them (`--history-ratio 0.5` ties it to half the endpoints' instead; with neither, one quality for both). It runs the viewer headless, about 20 minutes for 60 commits. Every copy stores each distinct screenshot once and carries no local paths or user names.

## Static export (GitHub Pull Request Artifact)

For places that show an HTML file but run no `<script>` (a GitHub Pull Request Artifact: inline `oninput=` runs, `<script>` doesn't, `data:` images load, external URLs are blocked, about 15 MiB at most), `node "$PC/scripts/compare.ts" export <name> --static [--max-size <bytes>] [--out <file>]` writes `<comparison>/export/<name>-static.html`: no script, no URL, every page and width with each source's newest capture as JPEG (a git range source shows its newest commit), the % different per part of every source against the first one, and flip (click the picture), side by side, swipe and the diff heatmap done in CSS (radio buttons and `:checked`) plus one slider's `oninput`. It needs the viz page built (step 2) but not the API, and it prints the size; the pictures are scaled down until the file fits `--max-size` (default 12 MiB) and it fails rather than write one that doesn't. Hand it over by uploading it to the PR as an artifact; the viewer's Export and the other options of `export` don't apply to it.

## What it does and doesn't do

- **% different** is computed in the page from the screenshots: a pixel differs when its colour moved by more than 60 (of 765), after aligning the two crops by up to 24 px vertically so a section that only shifted doesn't read as changed. Rows only one side has count as different. It doesn't detect horizontal shifts or reflowed text; read the picture.
- **Viewports** are `desktop` (1440 px), `phone` (390 px) or any width from 320 to 3840; every page of every source is captured at each, so fewer widths is a faster run.
- Pages are captured as one full-length screenshot after scrolling to the bottom (so lazy images load) with animations off and `Math.random` returning 0, so anything a page picks at random (a rotating quote, a shuffled grid) shows its first option, the same one the server's HTML shows before scripts run. Content that changes for other reasons (a newest-posts list, a timed carousel) still differs between runs; compare it by eye.
- The viewer (`template/`) is refreshed into the viz page on every run; don't edit the copy.
- The API accepts changes only from the viz server's pages (127.0.0.1:5180), runs one capture at a time, and logs to `~/.agents/state/visual-diff-viz/serve.log` when started in the background. The one-file copy is read only.
- An older `compare.json` is migrated on its next run: each snapshot becomes a source of its own, and the `live` list is dropped.

## Terms

- **visual diff**: what visual-diff-viz makes: a page showing how web pages differ across sources (a design, a live site, a PR preview, a branch commit by commit), with flip, swipe, side by side and a diff heatmap per part; the screen's counterpart to a code diff.
- **comparison**: a visual-diff-viz run kept in `~/.agents/state/visual-diff-viz/<name>/`: `compare.json` names its pages (each with its regions or bands), its sources (each a URL or file for every page it is on, at all widths or some) and heading pairs; the viewer's Setup edits it through `compare.ts serve`.
- **region**: a named, nestable part of a page in a comparison, found by CSS selector on a live source and by `[x, y, w, h]` rect on an image source, and compared on its own with its own % different.
- **page script**: a visual-diff-viz page's `script` in `compare.json`, the body of an async function given puppeteer's `page`, run on every source before the capture to show a state a load doesn't (an open menu).
- **commit mode**: a visual-diff-viz source that is a git range (`ranges` in `compare.json`), captured commit by commit from a worktree and served app; the viewer lists the commits, each compared with its parent, and a part can be followed through them as a filmstrip.
- **before** / **proposed**: visual-diff-viz's names for a git range's base commit (the page before the branch) and its last commit (the branch as proposed); `open` in `compare.json` says which captures start ticked.
- **capture history**: every capture visual-diff-viz has taken of a source, per page and width, each stamped with the run that took it and named `source@run`; a recapture only adds to it, the viewer's History list ticks which join the comparison, and only an explicit prune or delete removes one.
- **endpoint**: in a visual-diff-viz export, a screenshot shown whole for the overview: the design (any plain source), and a git range's before and proposed; it gets its own WebP quality, apart from the history.
- **history width**: a width at which a visual-diff-viz commit export keeps each commit's changed parts (and its parent's); at the other exported widths it keeps only the endpoints.
- **tile map**: in a visual-diff-viz export fitted to a size, a screenshot as 64-px tiles: which stored tile goes where, each distinct tile kept once in a 2048-px sprite sheet and matched exactly, so the viewer rebuilds the screenshot pixel for pixel.
- **static copy**: what `compare.ts export <name> --static` writes: one HTML file with no `<script>` and no URL, the % different and heatmaps computed at export time, for a viewer that runs no script (a GitHub Pull Request Artifact); `lib/static.ts`, decided in `docs/adr/2026-12-16-export-visual-diffs-as-a-scriptless-html-file.md`.
