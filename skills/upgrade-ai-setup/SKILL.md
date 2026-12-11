---
name: upgrade-ai-setup
description: "Proposes new capabilities for the AI setup from what shipped in AI since the last run: changelogs, releases, news, blogs, Hacker News, YouTube. Use for \"upgrade my AI setup\", \"what's new that I should adopt\", or the scheduled Kelpie run."
rascaltwo-ai-setup:
  kind: skill
  personal: true
  state: true
  deletion-policy: retain
  integrates:
    google-calendar: the recurring "Upgrade AI setup" event (work account), synced to Kelpie
  requires:
    commands: [gh, curl, jq, yt-dlp, ffmpeg]
---

# Upgrade AI setup

Finds what is new in AI since the last run and proposes what is worth adding to the setup (`~/Desktop/Desktop/Code/ai-setup` plus its overlays: `node install.ts --list`). This skill is about **new functionality**: a capability the setup lacks, a release that unlocks something, a tool worth adopting. Keeping what already exists healthy is `ai-setup-audit`'s job.

**Propose, don't apply: the user decides.** Proposals go in the chat; nothing in the setup changes during a run.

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
3. **Filter to proposals.** Keep an item when it would add something the setup can use. Check the setup before proposing: `settings/claude-code/settings.json`, `AGENTS.md`, `skills/`, `tools/`, `skills-lock.json`, and the MCP servers in `~/.claude.json`, so a proposal never suggests what is already there. Drop anything an earlier run already proposed, unless there is new information, which you then name. A past `"no"` stays declined unless the new information changes the case. Never drop an item only because it won't run on the Mac: the home PC (NVIDIA GPU, WSL, reached with the `home-pc` skill) runs CUDA-only and Linux-only models, so judge the item on what it adds and say where it would run.
4. **Present the proposals in the chat**, ranked by how much each adds for the effort. Each one gets: what it is, its source link, what it would add to the setup and where (skill, rules, MCP server, tool), and rough effort. Mark any claim you could not verify. End with one line per source that had nothing, and every `partial` or `failed` source with what was missed. Zero proposals is a valid result: say so in one line.
5. **Append the run** to the run log (create the directory if missing), once the proposals are presented. If the user answers any proposal in the same session, update that run's `decision` fields.

## Sources

Each source names its best view first. When a view gives no dates, find a dated one for the same data before falling back on the cursor: for a file in a GitHub repo, `gh api 'repos/<o>/<r>/commits?path=<file>&since=<start>'` dates every change to it.

Three groups, one subagent each: hand each subagent the window and its group's file, which lists every source with its best view.

- Changelogs and releases (Claude Code, Codex, GitHub Copilot, Ollama, ADR practice, the upstream of every skill and fork I use, poteto): [`reference/sources-changelogs.md`](reference/sources-changelogs.md)
- News and blogs (Anthropic, the Claude blogs, OpenAI, Simon Willison, Drew Breunig, AI Hero, AI News, Hacker News): [`reference/sources-news.md`](reference/sources-news.md)
- YouTube (five channels, long videos and Shorts, transcript plus on-screen segments): [`reference/sources-youtube.md`](reference/sources-youtube.md)
