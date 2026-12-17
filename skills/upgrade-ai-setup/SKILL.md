---
name: upgrade-ai-setup
description: "The weekly review of every improvement to the AI setup: what shipped in AI since the last run (changelogs, releases, news, blogs, Hacker News, YouTube), plus the improvement queue that dream and ai-setup-audit feed. Use for \"upgrade my AI setup\", \"what's new that I should adopt\", \"the weekly review\", or the scheduled Kelpie run."
compatibility: Needs gh, curl, jq, yt-dlp, ffmpeg and node.
rascaltwo-ai-setup:
  kind: skill
  personal: true
  state: true
  deletion-policy: retain
  integrates:
    google-calendar: the recurring "Upgrade AI setup" event (work account), synced to Kelpie
  requires:
    commands: [gh, curl, jq, yt-dlp, ffmpeg]
    skills: [grill-me-viz]
---

# Upgrade AI setup

The setup's one weekly review ([ADR](../../docs/adr/2026-12-12-feed-one-weekly-review-from-three-sources.md)). It finds what is new in AI since the last run, adds what is worth adopting to the **improvement queue** ([`reference/queue.md`](reference/queue.md)), then shows the user the queue's top 5. The queue also holds problems `dream` mined from sessions and removals `ai-setup-audit` found. The setup is `~/Desktop/Desktop/Code/ai-setup` plus its overlays (`node install.ts --list`).

**Nothing applies without a yes.** A yes is built in the same session, on its own branch, and the user merges or drops it. Every change goes through the queue, in or out.

Runs on any cadence (daily, weekly, ad hoc), because the run log sets the window.

## Run log

`~/.agents/state/upgrade-ai-setup/runs.jsonl`, one JSON object per completed run:

```json
{"at": "2026-11-01T08:00:00-05:00", "window": ["2026-10-25T08:00:00-05:00", "2026-11-01T08:00:00-05:00"], "sources": {"Claude Code": {"status": "read", "items": 3, "cursor": "2.1.317"}, "Two Minute Papers": {"status": "read", "items": 2, "cursor": "CWdTBLsbaQs"}}, "proposals": [{"title": "Adopt X", "url": "https://...", "decision": null}]}
```

- `status`: `read` (every item in the window consumed), `partial: <what was missed>`, or `failed: <reason and fallbacks tried>`.
- `cursor`: the newest item seen (version, video id, URL). For a source whose items carry no dates, the cursor is the window: everything newer than the last cursor is in it.
- `decision`: `"yes"`, `"no"` or `null` (not answered in that session).

A test run (one the user or another session asks for as a test) writes `runs.test-<n>-<date>.jsonl` instead; those files never set the window.

## Steps

1. **Set the window.** Start: `window[1]` of the last line in the run log; with no log, 7 days ago. End: now. Done when both ends are concrete timestamps and each source's last cursor is in hand.
2. **Consume every source** in Sources below: every item in the window, read in full, never only its headline. Save large payloads to `~/.agents/state/upgrade-ai-setup/<run date>/` and read slices. Fan out with subagents (one per source group, or per video) so raw pages and transcripts stay out of the main context; each returns, per item, its title, link, date and the concrete things it says shipped or became possible. Done when every source is `read`, or `partial`/`failed` after the global fallbacks (another view of the same data, then the browser, then desktop control) were tried.
3. **Filter to candidates.** Keep an item when it would add something the setup can use. Check the setup before proposing: `settings/claude-code/settings.json`, `AGENTS.md`, `skills/`, `tools/`, `skills-lock.json`, and the MCP servers in `~/.claude.json`, so a proposal never suggests what is already there. Drop anything an earlier run already proposed, unless there is new information, which you then name. A past `"no"` stays declined unless the new information changes the case. Never drop an item only because it won't run on the Mac: the home PC (NVIDIA GPU, WSL, reached with the `home-pc` skill) runs CUDA-only and Linux-only models, so judge the item on what it adds and say where it would run.
4. **Queue each candidate**: `node scripts/queue.ts add '<json>'` with `source: "upgrade"`, `kind: "add"`, a stable problem-style `key` (the capability, not the article), its `level` and lowest workable `rung` with `why_not_lower`, `sessions: 0, days: 0`, the source link in `evidence`, and what it adds, where, and rough effort in `why`. Mark any claim you could not verify. Done when every kept item is queued.
5. **Review the top 5 on a page.** Run `node scripts/queue.ts top` and render the items, in that order (removals and take-outs first), as one `grill-me-viz` page, a card per item with Yes and No buttons. Each card holds: the problem in plain words with its count (sessions and days for a dream item); one or two real moments from its evidence (a quote, an error); and the change drawn in place: a diff of the target file with the lines around it, or for a hook or script a picture of what it allows and blocks. Never point at a change file instead; the user can't judge a change they can't see. Mark your recommendation on each card and say why, naming its weakest point. A `habit` item offers its backing (a skill, a hook, a reminder, or just the user); a `name-level` item asks for a name. In chat, print the URL, plus one line per source that had nothing and every `partial` or `failed` source with what was missed. Read the answers from the page (`viz feedback <viz-dir>`) as well as the chat; the user may answer in either. Record each: `node scripts/queue.ts set <key> status=yes|no`. An item left unanswered stays open and re-ranks next week. Done when every shown item has an answer or the user stops.
6. **Build each yes** on its own branch off `private/trunk` in the repo the change touches. Make the change on the rung the item names. For an approved memory-note edit, use dream's `write-memory.py`. Show the diff, and on the user's word merge it (`status=merged branch=<b> landed_at=<iso>`) or drop it (`status=dropped`). A change too big for this session becomes its own ticket (`status=yes` stays). Done when each yes is merged, dropped or ticketed.
7. **Append the run** to the run log (create the directory if missing), with the news proposals and the keys shown.

## Sources

Each source names its best view first. When a view gives no dates, find a dated one for the same data before falling back on the cursor: for a file in a GitHub repo, `gh api 'repos/<o>/<r>/commits?path=<file>&since=<start>'` dates every change to it.

Three groups, one subagent each: hand each subagent the window and its group's file, which lists every source with its best view.

- Changelogs and releases (Claude Code, Codex, GitHub Copilot, Ollama, ADR practice, the upstream of every skill and fork I use, poteto): [`reference/sources-changelogs.md`](reference/sources-changelogs.md)
- News and blogs (Anthropic, the Claude blogs, OpenAI, Simon Willison, Drew Breunig, AI Hero, AI News, Hacker News): [`reference/sources-news.md`](reference/sources-news.md)
- YouTube (five channels, long videos and Shorts, transcript plus on-screen segments): [`reference/sources-youtube.md`](reference/sources-youtube.md)

## Terms

- **improvement queue**: the one append-only queue that dream, ai-setup-audit and this skill feed and the weekly review reads its top 5 from: [`reference/queue.md`](reference/queue.md).
- **rung**: where a fix lands, lowest first: hook (or script, lint, test), note, skill, rule (an always-loaded line).
- **recurrence gate**: how many distinct sessions and days a problem must show up in, by level, before the review shows it.
- **unfiled**: the level for problems that fit no other; recurring unfiled problems ask the user to name a new level.
