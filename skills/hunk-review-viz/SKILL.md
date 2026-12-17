---
name: hunk-review-viz
description: "Local page for reviewing a branch, PR or commit range commit by commit and hunk by hunk, in the order the agent says reads best, with ✓ ✎ ? marks by a speakable ID (\"amber falcon\") that survive rewrites and force-pushes. Use for \"hunk review\", \"review viz\", \"let me review the commits\", or after pr-shape reshapes a branch they will read. Needs the viz skill."
compatibility: Needs Node 24+, git and the viz skill set up (npm ci in its folder, Chrome or Chromium installed), found at ~/.claude/skills/viz or VIZ_SKILL_DIR. Nothing to install in this skill's folder.
rascaltwo-ai-setup:
  kind: skill
  state: true
  requires:
    skills: [viz]
    commands: [git, node]
---

# hunk-review-viz: commit-by-commit review that survives rewrites

**Before using this skill:** set up the viz skill first (`npm ci` in its folder once, and Chrome or Chromium installed; set `PUPPETEER_EXECUTABLE_PATH` if it is not at a default path). This folder needs no install of its own.

The reviewer reads one commit at a time. Each commit shows its files and hunks in reading order, and every hunk and file carries a two-word **ID** ("amber falcon") they can say out loud. They mark what they read: **✓** approve, **✎** change this, **?** question, each with an optional note. You fix, rewrite, force-push and refresh; their marks follow the content:

- a hunk whose changed lines are the same keeps its mark, even in another commit;
- an approved hunk whose content changed comes back as **changed since you approved**;
- a flagged or questioned hunk whose content changed comes back as **addressed: re-review**, with their note and your reply, and shows by default only **what changed since they saw it** (their code then vs now, unchanged stretches folded; `v` or a button switches to the whole hunk);
- a mark carries only to a hunk in the same file that shares at least one changed line; one with nowhere to go is listed as **content gone**;
- a question you replied to without changing anything shows as **answered**.

A fingerprint of repo, path and changed lines (not line numbers or context) is what follows a hunk. The ID is made from that fingerprint, so it stays the same as long as the content does. When two fingerprints in a review would share a name, both get a longer one (an extra word in front), so which is which never depends on display order, and a stale short ID finds nothing rather than the wrong hunk. A changed image (png, jpg, gif, webp, avif, svg, ico) shows before and after, read from git by blob SHA, and has a stand-in hunk (`@@ image @@`) whose fingerprint follows its bytes, so it is marked, counted and carried like any hunk (`docs/adr/2026-12-09-show-changed-images-by-blob-with-a-stand-in-hunk.md`). A modified image opens in four modes, **side by side, flip, swipe and diff** (`m` cycles them for every image), at true pixels with a shown zoom (`+` `-` `0` fit, `1` 100%, Ctrl or Cmd + wheel, double click, drag to pan), and when its two sizes differ **same size** (`M`) enlarges the smaller so a resize's blur shows (`docs/adr/2026-12-10-compare-a-changed-image-on-a-fixed-stage-at-true-pixels.md`; `f` flips before and after). A deleted image and an added one with the same path but another extension, in one commit and alone in their stem, are one image that changed format: `old.png → new.jpg`, shown as before and after (`docs/adr/2026-12-10-pair-an-image-that-changed-format-by-path-minus-extension.md`). Each commit's title row has **✓ approve all in this commit** (`C`; `u` undoes it), pinned under the top bar while the commit scrolls, and each commit in the rail has a **✓ all** that does the same without opening it: both mark only hunks and files with no mark yet, never a ✎ or ?. Design record: the grill page `grill-commit-review` in the viz library.

`$HRV` is this skill's directory. The CLI is `node "$HRV/scripts/review.ts"`; its header lists every command.

## Steps

1. **Open the review.** One review per piece of work, named the way you'd talk about it (`my-app#123`). Point it at branches, not SHAs, so a rewrite stays in the same review:
   `node "$HRV/scripts/review.ts" open <name> --repo <path> --range <base>...<head> [--label <repo name>] [--repo … --range …]`
   Several `--repo` pairs make one review across repos. Re-running `open` re-points an existing review and keeps its marks. It prints the URL; open it for the reviewer (`open <url>`).
   *Done when* the page shows every commit in the range and no repo line shows an error.

2. **Write the reading order and the story.** `review.ts ids <name>` lists every commit, file and hunk. Write `order.json` in the page folder (`review.ts dir <name>`):
   `order.json` holds `commits` (each with `match`, `repo`, `why`, `files`), the story as `tour`, the reviewer's `lookHere` and an optional `pr`. To write the `tour`, `lookHere` and `pr`, or to check the JSON shape, read `reference/order-json.md`.
   Commits match by subject, which survives a rewrite (a SHA prefix also works). With several repos, interleave commits the way the change flows (the API change, then its caller). Unlisted commits follow in git order, and unlisted files follow by kind (code, tests, docs, binaries, lockfiles). Only approved hunks and fully approved files start folded. Each status in the legend under the header is a filter: pick one or more and the commit rail lists only commits with a hunk in one of them (n, p and j/k skip the rest), and **✕ show all** clears it.
   *Done when* every commit has a `why`, each commit's listed files are in the order you'd explain them, and step 7's command prints without refusing.

3. **Wait for the pass.** Send on the page writes `{"type":"send"…}` to `<page dir>/.viz-data/feedback.jsonl`. Wait in the background: `until grep -q '"type":"send"' <dir>/.viz-data/feedback.jsonl; do sleep 2; done`. A reply in the terminal ("amber falcon: rename it") counts as the same pass.
   *Done when* Send landed or the reviewer spoke.

4. **Read the marks.** `review.ts status <name>` lists every flag, question, addressed and changed item by ID, with notes and replies (`--json` for structure, `--all` for every hunk). `node ~/.agents/skills/viz/viz.ts feedback <viz id>` adds what they said or typed with 🎙 or 💬, anchored to the hunk or file ID it was said over. An ID they speak in the terminal resolves with the same `normalizeId` (case and dashes don't matter).
   A mark that shows as content gone: raise it with the reviewer rather than dropping it. When a mark, page or folder looks wrong, or an older review needs a newer page, read `reference/state.md` (where `reviews.json`, `review.json`, `order.json` and `.viz-data/` live).
   *Done when* you can name, for every ✎ and ?, what they want.

5. **Answer and fix.** For a question, answer on the hunk: `review.ts reply <name> "<id>" <text>`. For a flag, make the change, then reply with one line saying what you did. The reply shows inside the diff, under the lines you changed since their mark (those lines get a blue gutter marker); `--line <n>` pins it under a line of the new file instead, for a reply about one line. Reply to an ID even after the change removed its hunk: the old mark still knows it. Rewrite, reshape or force-push as the work needs; marks follow content, not commits.
   *Done when* every ✎ is changed or replied to and every ? is replied to.

6. **Refresh and hand back.** `review.ts refresh <name>` re-reads git. The open page reloads where the reviewer was (it can also press ↻ Refresh after they push themselves). Update `order.json` if commits were renamed. Tell the reviewer what changed in one line per ID, then go back to step 3.
   *Done when* `status` shows no ✎ or ? without a reply, and the reviewer has the page again.

7. **Check the tour covers every hunk**: `node "$HRV/scripts/walkthrough.ts" <name>` prints the tour as markdown (for someone who wants the story outside the page; PR bodies don't carry it), each step's sentence and then its code as text GitHub colours (added-only hunks in the file's language, changed ones as `diff`), linked to those lines on GitHub. Import-only hunks are left out and listed at the end. It refuses, naming the hunk IDs, while a production hunk is missing from the tour. `node "$HRV/scripts/classify.ts" <repo> <base>...<head>` prints the change's size line.
   *Done when* it prints without refusing.

## Terms

- **same size**: the changed-image compare's setting that scales the smaller of a resized image's two sides up to the larger's width, so both show the same picture area; off, each keeps its own pixels.
- **format change**: a deleted image and an added one in one commit that share a path but not its extension, shown as one file (`old.png → new.jpg`) with a before and an after.
- **tour**: the story in a hunk review's `order.json`, a sentence per step over hunks named by their spoken IDs, shown on the review page above each step's hunks (PR bodies don't carry it).
