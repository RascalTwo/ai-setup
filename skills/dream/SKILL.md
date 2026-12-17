---
disable-model-invocation: true
name: dream
description: Mine Claude Code session history for recurring mistakes and missed opportunities, and check basic-memory notes against evidence, then propose improvements to this AI setup and fixes to the notes for review. Use when the user says dream, run the dream, consolidate my sessions, what should I improve about my setup, or asks why the nightly dream did not run. Also for backfilling historical sessions. Replaces the retired retro and retro-catchup skills.
compatibility: Needs the claude CLI, ollama (nomic-embed-text), node, jq, python3 and git; the nightly job is a macOS launchd agent.
rascaltwo-ai-setup:
  kind: skill
  personal: true
  state: true
  deletion-policy: retain
  integrates:
    claude-code: [Stop, SessionEnd]
    launchd: nightly job
    ollama: nomic-embed-text embeddings
    queue: improvement queue (upgrade-ai-setup)
  requires:
    commands: [claude, ollama, node, jq]
---

# dream — autonomous setup improvement

This system watches how sessions actually go, finds the patterns, and files each problem it finds as one item in the improvement queue. It runs nightly without asking.

**The one human touchpoint is the weekly review** in `upgrade-ai-setup`, which shows the queue's top 5 and builds a change only after a yes. dream builds no branch and shows no page of its own: one of three feeders, with `ai-setup-audit` and `upgrade-ai-setup` ([ADR](../../docs/adr/2026-12-12-feed-one-weekly-review-from-three-sources.md); queue contract: `skills/upgrade-ai-setup/reference/queue.md`).

## Pipeline

Nightly, `scripts/nightly.sh` runs: `scan.py` (deterministic funnel via `prefilter.py`, over-collects) → `score.py` (a `claude -p` judge per batch) → `lookups.py` (discovery calls repeated across sessions) → `cluster.py` (local embeddings, groups by root cause) → `synthesize.py` (one `claude -p` per cluster, filed in the queue as an item) → `tend-memory.py` (checks basic-memory notes against evidence, files a fix per note) → `did_it_help.py` (4 weeks after a fix lands, compares its pattern's rate before and after, writes the verdict and queues "take it out?" when it didn't drop) → `notify.sh` (a DM only when the night failed). Both filing stages go through `queue_feed.py`: a finding whose problem already has an item re-adds that item's key instead of making a new one, and drops what the setup already fixes or a rule or ADR forbids. After a yes, the weekly review builds the change from the item's `change` file; an approved memory edit is applied by `scripts/write-memory.py <key>.json`, called from there.

When changing how a stage works, diagnosing why a night produced nothing, or touching the memory pass, read `reference/architecture.md`, then `CONTRACTS.md` for the formats.

## Running it

```bash
scripts/nightly.sh                       # the full pipeline (what launchd calls)
scripts/scan.py --dry-run                # what stage 1 would funnel
scripts/scan.py --backfill --since 2026-06-01   # historical replay, on demand
scripts/scan.py --subagents              # also mine <session>/subagents/** (assistant-side only)
scripts/score.py --dry-run               # how many moments are waiting on the judge
scripts/score.py --jobs 6                # judge them (resumable; re-runs are free)
scripts/synthesize.py --min-occurrences 3 --dry-run   # items, printed not filed
# learn from ONE session now (e.g. the current one), at any age, singletons included:
scripts/scan.py --session <id> && scripts/score.py --session <id> && scripts/cluster.py \
  && scripts/synthesize.py --session <id>
scripts/lookups.py --dry-run             # lookups repeated in 3+ sessions, with session counts
scripts/tend-memory.py --dry-run --limit 3   # check 3 notes, print items, write nothing
scripts/tend-memory.py --note 'tools/x.md'   # check one note now (repeatable)
node ../upgrade-ai-setup/scripts/queue.ts top   # what the weekly review will show
```

Backfill is deliberately manual. Steady state starts from zero because a finding mined
from a 4-month-old session is advice about a setup that no longer exists.

## What dream files

One queue item per problem (fields: `skills/upgrade-ai-setup/reference/queue.md`). dream sets `key` (the problem, not the fix), `title`, `kind` (`add`, or `habit` for advice about how you use the AI), `level` (habit, rules, skills, tools, memory, or unfiled when it fits none), `rung` (hook, note, skill or rule, lowest that works) with `why_not_lower`, `source: dream`, `sessions` and `days` (distinct sessions and distinct UTC days across all the evidence filed under the key so far), `evidence` (session ids), `pattern` (what to search sessions for to count the problem again, for the 4-week before/after check), and `change`: the path of `state/changes/<key>.change.md`, the complete change the review builds the branch from. Beside it sits `<key>.json`, the envelope `write-memory.py` takes. dream appends everything that passes its checks with accurate counts and leaves the recurrence gate to the queue's `top`.

The change text is free-form on purpose: no `type` enum, because one fix may edit a memory *and* rewrite a skill *and* install a third-party skill. The predecessor system used a free-text `Type` field and it drifted into six spellings of "memory note".

**One item per problem.** Synthesis is shown the five queue items nearest its cluster and may answer `same_as`; otherwise a new item whose title and rationale embed within cosine distance 0.15 of an existing one takes that item's key ([ADR](../../docs/adr/2026-12-12-match-new-findings-to-queue-items-by-meaning.md)). Re-adding keeps any decision, refreshes counts and replaces the change text with the newest. Before filing, synthesis declines a finding the setup already fixes (it sees the whole `AGENTS.md`, not a 12,000-character cut) or one that contradicts a rule or an ADR (it sees their titles).

There is **no cap** on items. The queue ranks and the review shows five; retiring is the counterweight, not a limit.

## Non-negotiables

1. **Never touch `main`.** It is a publish artifact — `squash-to-main.sh` force-pushes a
   single `commit-tree` snapshot to it. All work targets `private/trunk`. Publishing to the
   public repo stays a deliberate human act.
2. **Nothing auto-applies.** Every change reaches `private/trunk`, and every note edit reaches `~/basic-memory`, only through a yes in the weekly review (decided 2026-11-08, over a tiered auto-apply; no branch exists before the yes). This is why there is no self-modification fence — an item that rewrites this skill is just another change you answer yes or no to.
3. **Three stages leave the machine, and only three: `score.py`, `synthesize.py` and `tend-memory.py`** (note text, plus whatever it reads while checking, and web searches). Transcripts contain client work, so this is a real cost, accepted because local synthesis scored 4.5–6.0/12 against Claude's 11.1–11.8/12 (`eval/RESULTS.md`). Everything else is local, and local clustering saves no egress (`reference/architecture.md` § Egress).
4. `~/.claude/projects` is read-only input. Never write to it, never delete from it.
5. Use `/usr/bin/find`, not `find` — the shell wrapper rejects compound predicates and exits 0
   on failure, so failures look like successes.

## See also

- `CONTRACTS.md` — frozen data formats. Change these only deliberately.
- `eval/RESULTS.md` — the local-vs-Claude A/B behind the model choices.
- `skills/upgrade-ai-setup/reference/queue.md` — the queue dream files into, and the weekly review that reads it.
- `ai-setup-audit` — another feeder of that queue, working from setup state rather than
  session history.
