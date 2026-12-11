---
disable-model-invocation: true
name: dream
description: Mine Claude Code session history for recurring mistakes and missed opportunities, and check basic-memory notes against evidence, then propose improvements to this AI setup and fixes to the notes for review. Use when the user says dream, run the dream, consolidate my sessions, what should I improve about my setup, or asks why the nightly dream did not run. Also for backfilling historical sessions. Replaces the retired retro and retro-catchup skills.
rascaltwo-ai-setup:
  kind: skill
  personal: true
  state: true
  deletion-policy: retain
  integrates:
    claude-code: [Stop, SessionEnd]
    launchd: nightly job
    ollama: nomic-embed-text embeddings
    git: proposal branches
  requires:
    commands: [claude, ollama, node, jq]
---

# dream — autonomous setup improvement

This system watches how sessions actually go, finds the patterns, and proposes fixes to
the AI setup as git branches you thumbs-up in a dashboard. It runs nightly without asking.

**The one human touchpoint is the viz dashboard.** Everything before it is automatic;
nothing after it happens without an explicit approval.

## Pipeline

Nightly, `scripts/nightly.sh` runs: `scan.py` (deterministic funnel via `prefilter.py`, over-collects) → `score.py` (a `claude -p` judge per batch) → `lookups.py` (discovery calls repeated across sessions) → `cluster.py` (local embeddings, groups by root cause) → `synthesize.py` (one proposal per cluster, ranked by recurrence × blast radius) → `tend-memory.py` (checks basic-memory notes against evidence) → `apply-proposals.sh` (one `dream/` branch per proposal) → `detect-conflicts.sh` → `notify.sh`. The `dream-queue` viz is the one human touchpoint; `merge-approved.sh` then writes approved notes and squash-merges approved branches into `private/trunk`.

When changing how a stage works, diagnosing why a night produced nothing, or touching the memory pass, read `reference/architecture.md`, then `CONTRACTS.md` for the formats.

## Running it

```bash
scripts/nightly.sh                       # the full pipeline (what launchd calls)
scripts/scan.py --dry-run                # what stage 1 would funnel
scripts/scan.py --backfill --since 2026-06-01   # historical replay, on demand
scripts/scan.py --subagents              # also mine <session>/subagents/** (assistant-side only)
scripts/score.py --dry-run               # how many moments are waiting on the judge
scripts/score.py --jobs 6                # judge them (resumable; re-runs are free)
scripts/synthesize.py --min-occurrences 3 --dry-run   # proposals, printed not written
# learn from ONE session now (e.g. the current one), at any age, singletons included:
scripts/scan.py --session <id> && scripts/score.py --session <id> && scripts/cluster.py \
  && scripts/synthesize.py --session <id>
scripts/lookups.py --dry-run             # lookups repeated in 3+ sessions, with session counts
scripts/tend-memory.py --dry-run --limit 3   # check 3 notes, print proposals, write nothing
scripts/tend-memory.py --note 'tools/x.md'   # check one note now (repeatable)
scripts/merge-approved.sh                # merge what you approved in the viz
```

Backfill is deliberately manual. Steady state starts from zero because a proposal mined
from a 4-month-old session is advice about a setup that no longer exists.

## Proposals are free-form on purpose

The envelope (`state/proposals/<id>.json`) carries only what the dashboard needs to render
and sort: title, rationale, evidence, occurrences, blast radius, rank, branch, conflicts.

**The branch carries the change.** There is no `type` enum and no taxonomy, because a single
proposal may legitimately edit a memory *and* rewrite a skill *and* install a third-party
skill from GitHub. The predecessor system used a free-text `Type` field and it drifted into
six spellings of "memory note" — a taxonomy that drifts is worse than no taxonomy.

There is **no cap** on proposals per night. The list is ranked, never truncated; unactioned
proposals carry forward and re-rank.

## Non-negotiables

1. **Never touch `main`.** It is a publish artifact — `squash-to-main.sh` force-pushes a
   single `commit-tree` snapshot to it. All work targets `private/trunk`. Publishing to the
   public repo stays a deliberate human act.
2. **Nothing auto-applies.** Every change reaches `private/trunk`, and every note edit reaches `~/basic-memory`, only through an explicit thumbs-up (decided 2026-11-08, over a tiered auto-apply). This is why there is no self-modification fence — a proposal that rewrites this skill is just another branch you review.
3. **Four stages leave the machine, and only four: `score.py`, `synthesize.py`, `tend-memory.py`** (note text, plus whatever it reads while checking, and web searches) **and `apply-proposals.sh`** (which sends only a proposal's own change.md, not transcripts). Transcripts contain client work, so this is a real cost, accepted because local synthesis scored 4.5–6.0/12 against Claude's 11.1–11.8/12 (`eval/RESULTS.md`). Everything else is local, and local clustering saves no egress (`reference/architecture.md` § Egress).
4. `~/.claude/projects` is read-only input. Never write to it, never delete from it.
5. Use `/usr/bin/find`, not `find` — the shell wrapper rejects compound predicates and exits 0
   on failure, so failures look like successes.

## See also

- `CONTRACTS.md` — frozen data formats. Change these only deliberately.
- `eval/RESULTS.md` — the local-vs-Claude A/B behind the model choices.
- `ai-setup-audit` — the other producer of proposals, working from setup state rather than
  session history. Same branch-and-review flow.
