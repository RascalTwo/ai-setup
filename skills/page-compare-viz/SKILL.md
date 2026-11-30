---
name: page-compare-viz
description: "Compares one web page across sources (live site, PR preview, local build, a designer's HTML or image mockup), section by section: screenshots each at desktop and phone width, splits them by heading, pairs the same section across sources, and builds a viz page with side by side, swipe, flip, a diff heatmap and a % different per section, plus a one-file copy to share and a PNG for a PR. Use for \"compare this page\", \"before and after of the page\", \"does the PR match the mockup\", \"page compare\", \"what changed on the site\"."
rascaltwo-ai-setup:
  kind: skill
  state: true
  deletion-policy: retain
  requires:
    skills: [viz]
    commands: [node]
    manual: [Chrome]
---

# Page compare

Compares one page from any number of **sources**. A source is a URL or a file. A URL is a base and the comparison's page path is added to it; a file (an HTML mockup, an exported image page) is opened as it is. Name sources for what they are, in the order you'd read them: the designer's **mockup** when there is one, the PR preview as **pr-<number>**, and the current site as **live**. Every source is captured once and kept: for a fresh capture of a page (a new push), add it again as a new source, such as `pr-1904 v2`. Everything is plain code: no AI, no tokens, the same input gives the same output.

`$PC` below is this skill's directory. Comparisons live in `~/.agents/state/page-compare-viz/<name>/`: `compare.json`, `shots/`, the PR still, the stats and the one-file copy. Each has a viz page, `page-compare-<name>`.

## Steps

1. **Make the comparison.** `node "$PC/scripts/compare.ts" new <name> --path <page path> mockup=<file> pr-<number>=<preview url> live=<site url> [<any>=<url-or-file>]`. Name it after the PR and page (`pr-1904-about-us`). Get mockups from wherever the designer left them (a GitHub issue attachment, Slack, email) and pass the downloaded file; the tool doesn't fetch them. It writes `compare.json`. Change it later in the viewer's **Setup** (the gear; or by hand): add, rename or remove sources, pair renamed headings.

2. **Run it.** `node "$PC/scripts/compare.ts" <name>` screenshots every source due, builds the page, opens it, prints each section's % different for the first two sources, and starts the viewer's API (`compare.ts serve`, 127.0.0.1:5190) if it isn't running. It captures each source that is new or whose URL changed and keeps the rest; `--all` recaptures every source; `--section <heading>` opens on that section; `--no-open` doesn't open a browser. With the API up, **Save and rebuild** in the viewer's Setup does the same from the page.
   *Done when* it exits 0 and prints `page:`, `still:` and `file:`.

3. **Read the result before handing it over.**
   - A `⚠ … looks like a not-found page` line means a source isn't really there (a PR preview whose build failed still answers 200 with the site's 404 page). Fix the source or say so; a comparison against a 404 is worthless.
   - `only in <source>` rows are sections one side lacks: new, removed, or a renamed heading. When it is a rename, add it to `pairs` (`"Why us": "Why Source Allies"`) and rerun.
   - Look at the biggest bars in the viewer (diff mode puts red on every pixel that differs). A high % can be a real redesign or one image swapped; the picture says which.
   *Done when* every "only in" row is explained and no source is a 404.

4. **Explain in words, only if asked** (`--explain` from the user, "what changed?"). Read the crops of the sections with the biggest bars in the viewer and write one sentence per section in `compare.json`'s `notes` (`"Hero": "Blue band replaced by a dark photo hero; intro copy moved into it."`), then rerun with `--no-open`; the notes show under their rows. This is the one step that spends tokens.

5. **Hand over** the page URL for whoever is at this machine, `<name>.html` for anyone else (one file, every screenshot inside, opens with no server; Slack previews it inline up to 10 MB), and `still.png` for a PR body (attach it with `github-attach-media`).

## What it does and doesn't do

- **Sections** are found by heading (`h1, h2`; change `headings` in `compare.json`): each runs from the top of the widest block holding its heading to the next section. Headings pair across sources by their words, ignoring case, punctuation and small words ("Partners" ↔ "Our partners"); a heading whose words contain another's pairs as a fallback ("Partners" ↔ "Technology partners"); `pairs` settles the rest.
- **% different** is computed in the page from the screenshots: a pixel differs when its colour moved by more than 60 (of 765), after aligning the two crops by up to 24 px vertically so a section that only shifted doesn't read as changed. Rows only one side has count as different. It doesn't detect horizontal shifts or reflowed text; read the picture.
- **Viewports** are desktop (1440 px) and phone (390 px); set `viewports` to one of them to halve the run.
- Pages are captured as one full-length screenshot after scrolling to the bottom (so lazy images load) with animations off and `Math.random` returning 0, so anything a page picks at random (a rotating quote, a shuffled grid) shows its first option, the same one the server's HTML shows before scripts run. Content that changes for other reasons (a newest-posts list, a timed carousel) still differs between runs; compare it by eye.
- The viewer (`template/`) is refreshed into the viz page on every run; don't edit the copy.
- The API accepts changes only from the viz server's pages (127.0.0.1:5180), runs one capture at a time, and logs to `~/.agents/state/page-compare-viz/serve.log` when started in the background. The one-file copy is read only.
- An older `compare.json` is migrated on its next run: each snapshot becomes a source of its own, and the `live` list is dropped.
