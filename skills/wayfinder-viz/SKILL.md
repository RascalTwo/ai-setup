---
name: wayfinder-viz
description: "Runs Wayfinder with a live viz page: the whole map in time and dependency order through to the build, whose turn each ticket is, an honest ETA, and every ready question asked visually under the map. Use for \"wayfinder viz\" (or \"vis\"), \"wayfind visually\", \"show me the wayfinder map\", or to put a page on a Wayfinder map already started."
compatibility: Needs Node 24+ and the viz skill set up (npm ci in its folder, Chrome or Chromium installed), plus the external wayfinder skill with local-markdown tickets.
rascaltwo-ai-setup:
  kind: skill
  state: true
  requires:
    skills: [viz, grill-me-viz]
    commands: [node]
    manual: ["the external wayfinder skill, with local-markdown tickets"]
---

# Wayfinder with a live map

**Before using this skill:** set up the viz skill first (`npm ci` in its folder once, and Chrome or Chromium installed; set `PUPPETEER_EXECUTABLE_PATH` if it is not at a default path). This folder needs no install of its own.

The method is `wayfinder`'s; this skill only adds the page and the lines it reads. Local-markdown maps only: an **effort** is a folder with `map.md` and `issues/`. `$WV` is this skill's directory and `wf` is `node "$WV/scripts/wayfinder.ts"`. The page reads the ticket files, so nothing about a ticket is ever typed into the page.

## Steps

1. **Load the method.** Read `~/.agents/skills/wayfinder/SKILL.md` (the Skill tool can't call it) and, for where tickets live, `~/.agents/skills/setup-matt-pocock-skills/issue-tracker-local.md`. Call the Skill tool with "grill-me-viz": its steps 3 and 5 are how questions are written and read here. Follow wayfinder, with the differences below.
   *Done when* you know whether this run charts a new map or works one that exists.

2. **Open the page** as soon as `map.md` exists: `wf open <effort>`, then open the printed URL in the browser. Re-run it any time; it refreshes the page's code and keeps its questions.
   A map started without this skill: rebuild what times you can from its session's transcript into `<page dir>/recovered.json`, `{ "<NN>": [{ "at": "<ISO time>", "turn": "agent|you|idle|done", "label": "<what>" }] }`, and say they are approximate. A ticket with only a `done` shows as a diamond; one with no time is listed under the map.
   *Done when* the page shows every ticket and prints no red problem line; fix a missing blocker or a loop in the tickets.

3. **Keep the map live.** Stamp each change as it happens, alongside wayfinder's own `Status:` edits:
   - claiming: `wf turn <effort> <NN> agent "<what>"` (or `you`)
   - every hand-off: `you "<what you're asking>"` when a question goes up, `agent "<what>"` when the answer is in or a subagent starts; `idle` when nobody is on it
   - resolving: `wf turn <effort> <NN> done`
   - `wf size <effort> <NN> 20-60m` when you can bound a ticket from evidence: the pace of finished tickets, or what its research found. Leave it unsized otherwise; the page says "unknown", which is the right answer.
   If another session is working this effort, read only: its tickets are its own to stamp until the user hands them over.
   *Done when* every claimed ticket's last turn says who has it now.

4. **Ask on the page.** Every question that is ready goes up in one round; one that depends on another open question waits. Write grill-me-viz's round markup into `<page dir>/questions.html`, newest last, with `data-ticket="<NN>"` on each `.q`. It is injected as HTML, so a prototype goes in an iframe to its own file in the page folder. `viz format --fix` on the page folder rewrites those files, so check changes to this skill on a scratch effort's page. Run `grill.check()` and look at a screenshot, as its step 3 says. Stamp the tickets `you`, then point at the page in one terminal line.
   The page stays open after Send. Wait in the background: `until grep -q '"type":"send","round":N}' <page dir>/.viz-data/feedback.jsonl; do sleep 1; done; node ~/.agents/skills/viz/viz.ts feedback <page dir>`. A terminal reply counts the same and overrides the page.
   *Done when* each answer is in its ticket, each answered card is rewritten as a decision (grill-me-viz step 6), the feedback is cleared, and the turns are stamped.

5. **Map the build.** When the decision that orders the build is resolved, add one ticket per piece of it with `Type: build`, its `Blocked by:` and a `Size:`, down to the PRs; on these "plan, don't do" no longer holds. They resolve like any ticket, with what shipped as the answer. A map whose destination is a decision or a spec gets `Ends at: decisions` at the top of `map.md` instead, so the page stops expecting them.
   *Done when* every path on the map reaches the destination through tickets.

6. **Answer "eta?"** with `wf eta <effort>`: the same numbers as the page. Read a range as the longest chain of tickets if each question is answered as it comes, and repeat its reasons when it says unknown.

## Reference

- `Timeline:` (written by `wf turn`) and `Size:` are header lines in the ticket, above its first `##`. Plain `/wayfinder` ignores them. For a ticket with no Timeline, the page stamps the status changes it sees, only while it is open.
- Left: `Size`, else the fastest to slowest finished ticket of the same type (two or more), less the time spent. Past the top of that, it is unknown.
- Types need who wayfinder says: grilling and prototype the user, research and build an agent, task the user only when its own text says HITL.
- Pages are listed in `~/.agents/state/wayfinder-viz/pages.json`. Tests: `node ../viz/node_modules/vitest/vitest.mjs run --config vitest.config.mjs` from this folder.

## Terms

- **effort**: a Wayfinder map's folder (`map.md` and `issues/`); wayfinder-viz makes one live page per effort.
- **turn**: whose move a Wayfinder ticket is, you or an agent, stamped with the time on its `Timeline:` line by `wayfinder.ts turn`.
- **build ticket**: a Wayfinder ticket with `Type: build`, added once the build's order is decided so the map runs through to its PRs.
