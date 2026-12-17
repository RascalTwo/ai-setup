# The improvement queue

One queue for every improvement to the setup, whoever found it. Three feeders append to it: `dream` (problems mined from sessions), `ai-setup-audit` (things to take out) and `upgrade-ai-setup` (new things from outside news). The weekly review in `upgrade-ai-setup` shows its top 5 ([ADR](../../../docs/adr/2026-12-12-feed-one-weekly-review-from-three-sources.md)).

File: `~/.agents/state/upgrade-ai-setup/queue.jsonl` (`IMPROVE_QUEUE` overrides it). Read and write it only through [`scripts/queue.ts`](../scripts/queue.ts): `add`, `set`, `top`, `show`.

## Lines

Append-only. Each line is an event about one item, keyed by `key`; folding the lines in order, later fields win. `add` appends a whole item and `set` appends only the fields that changed. A feeder re-adding a key refreshes its counts and evidence but never reopens a decided item, so a "no" stays a "no".

| Field | Set by | What |
|---|---|---|
| `key` | feeder | Stable name of the *problem*, not the proposal: two wordings of one problem share a key. The duplicate check is this key. |
| `title` | feeder | One line, imperative. |
| `kind` | feeder | `add`, `remove`, `habit` (advice to the user), `take-out` (a fix that didn't help) or `name-level` (unfiled problems asking for a level). |
| `level` | feeder | `habit`, `rules` (always-loaded files), `skills`, `tools` (hooks, settings, scripts, MCP), `memory` (basic-memory notes) or `unfiled`. |
| `rung` | feeder | Where the fix lands: `hook` (hook, script, lint or test), `note`, `skill` or `rule`. Required for `add`; with `why_not_lower` saying why the rung below won't do. |
| `source` | feeder | `dream`, `audit`, `upgrade`. |
| `sessions`, `days` | feeder | Distinct sessions and distinct days the problem showed up in. |
| `evidence` | feeder | Session ids or URLs, enough for the user to check. |
| `why` | feeder | Why it is worth doing (or taking out), prose. |
| `change` | feeder | Optional: path to the change text the review applies after a yes (dream writes `$DREAM_STATE/changes/<key>.change.md`). |
| `pattern` | feeder | What the miner looks for to count this problem; kept so "did it help" can count it again after the fix lands. |
| `status` | review | `open` → `yes` / `no` → `merged` / `dropped`; `superseded` for items retired unshown. |
| `branch`, `landed_at` | review | Set when a yes is built and merged. |
| `verdict` | dream | `helped`, `no-change` or `worse`, 4 weeks after `landed_at`. Written by `skills/dream/scripts/did_it_help.py`, with `verdict_numbers` (the before and after counts); anything but `helped` also files a `take-out` item. |
| `at` | queue.ts | When the line was written. |

## What the review shows

`top` keeps open items that pass their level's recurrence gate, puts `remove` and `take-out` first, then lets the sources take turns, each in its own rank order (`sessions × weight`), so news and audit items are never starved by session counts. The gate applies only to `source: "dream"`: news and audit findings don't recur, they stand on their evidence (their `sessions` and `days` are 0). The gate and weights are `GATE` in `queue.ts`:

| Level | Gate | Weight |
|---|---|---|
| habit | 5 sessions over 3+ days | 3 |
| unfiled | 5 sessions over 3+ days | 2 |
| rules | 3 sessions over 2+ days | 3 |
| skills, tools | 2 sessions | 1.5 |
| memory | 1 session | 1 |

Before appending, a feeder drops what fails the cheap checks: already fixed in the setup, or contradicts a rule or ADR. Nothing in the queue applies itself: every change, in or out, is a yes from the user.
