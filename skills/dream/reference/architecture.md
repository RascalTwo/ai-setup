# dream architecture

Why each stage is built the way it is. `CONTRACTS.md` holds the frozen formats and the measurements behind each rule; this file holds the reasoning and points there instead of repeating the numbers.

## Why the previous system failed

`retro` produced 28 markdown reports containing ~89 proposals over two months. Zero were ever aggregated or acted on, and it went dormant for 3.5 months without anyone noticing. Three root causes, each fixed by a specific design choice here:

| failure | fix |
|---|---|
| Required manual invocation | launchd runs it nightly, unprompted |
| Per-session reports nobody aggregated | consolidation across sessions is the whole point; per-session artifacts are ephemeral |
| Died silently | the dashboard shows "last dream: N days ago" and turns alarming when stale |

## Capture

**Two stages: a deterministic funnel, then a judge.**

| stage | script | role |
|---|---|---|
| 1 | `scripts/prefilter.py` | deterministic, no model. Narrows the corpus and **over-collects on purpose** → `state/stage1/` |
| 2 | `scripts/score.py` | one `claude -p` call per batch. Judges each moment → `state/candidates/` |

Stage 1 has two writers: `scripts/scan.py` nightly (authoritative and idempotent) and `hooks/stop.sh` every turn (pure optimization, incremental by message-uuid watermark). If every hook fails forever the system still works. `state/processed.tsv` dedupes.

**Why two stages.** The original single-stage keyword prefilter was audited by six independent readers over 86 sessions and measured at 20–64% recall. It was a verbosity detector, keeping the narration and dropping the objections, and about 60 of 91 misses are unreachable by any pattern list, so the judge is not optional. Stage 1 now admits *every* substantive human turn plus any assistant segment making a first-person past-tense claim; stage 2 decides. Rules and numbers: `CONTRACTS.md` § Signal definition.

**Subagent transcripts (`scan.py --subagents`, opt-in).** Subagent output is nearly pure assistant text, and assistant self-retraction is the highest-value signal class the recall audit found, so `<session>/subagents/**.jsonl` is worth reading, but it is *not* a session. There is no human in it: the "user" turn is a dispatch prompt written by another agent, so stage 1 reads human turns as context only and emits **no `user`-role moments** from these files. Moments are attributed to the **parent session** so they cluster with the work that produced them, and `occurrences` collapses one parent's fan-out to 1 so a single event cannot outrank a real recurrence. Rules and measurements: `CONTRACTS.md` § Subagent capture.

**Dispatch reports are a fallback, not a second source.** A successful `Task`/`Agent` tool_result in the *parent* transcript is the report a subagent hands back, and stage 1 mines it, but nearly all of those subagent transcripts are on disk already, so `--subagents` has read them. The path exists so that capture degrades gracefully if subagent transcripts stop being written, not because there is value being thrown away today. Numbers: `CONTRACTS.md` § Dispatch reports in the parent.

## Think

`scripts/cluster.py` embeds candidates with local `nomic-embed-text` and groups them by root cause across sessions — clustering is math, not an LLM call. `scripts/synthesize.py` turns each cluster into one proposal with one `claude -p` call, ranked and capped by a blast radius computed from how many distinct sessions the problem actually reached. Colliding proposals are merged here, upstream, so git rarely sees a conflict. `scripts/apply-proposals.sh` then has one headless `claude -p` per new proposal make its edit in a worktree and commits it on its `dream/` branch (basic-memory-only proposals get no branch; their note is written on approval).

## Repeated lookups

Not every finding is a mistake. `scripts/lookups.py` finds discovery calls (a file read, a section `sed`'d out of a skill, a grep, an API probe) that ran in 3+ separate sessions in the last 30 days: each agent re-found what an earlier one already knew. Prefilter records each session's lookup signatures in the `skills/` sidecar; lookups.py writes the repeats to `candidates/_lookups.jsonl` as kind `lookup`; cluster.py groups them by the skill, tool or repo they read (not by embedding); synthesis gets each distinct lookup with its session count plus the size and headings of the files read, and proposes handing the answer over (a cheat sheet, a split reference, a script, a note). Measured 2026-11-08 over 30 days: 138 repeated signatures in 15 clusters; the top two became proposals (`r2-handoff` sections in 230 sessions, `viz` layout in 176) and `r2-pr`'s once-per-use reference read was rightly declined. Idea from EnvOpt ([itea1001/EnvOpt](https://github.com/itea1001/EnvOpt)). Formats: `CONTRACTS.md` § candidates and § skills.

## Tend memory

`scripts/tend-memory.py` keeps the basic-memory knowledge base true, the way Anthropic's "dreaming" does ([components of agent memory](https://www.anthropic.com/research/components-of-agent-memory)): a note that is wrong from the start, or drifts, is read and trusted by every later session. Each night it checks a seventh of the notes (every note once a week; changed-since-last-check first), one `claude -p` per note with read-only tools: files and repos, `git log`, past chats through `recall`, the web. A note that checks out gets a ledger row and nothing else. A note that needs a fix, a flag, links, a merge, a supersession, deletion, a move to Timeline Studio, or a CLAUDE.md promote/demote becomes ONE proposal carrying its exact diff. **Stale is superseded, not deleted** (idea from MedGraph, [arXiv:2611.08433](https://arxiv.org/abs/2611.08433): a changed fact is a new version linked to the old one, so history survives and retrieval prefers the newest): a note whose whole subject was true and moved on gets a successor, one stale claim in a note that otherwise holds is edited in place with the old value dated, a claim never true is just fixed, and only empty, junk or wholly-duplicated notes are deleted. The mechanics (`superseded_by` marker, `bm_search` filter) are in `CONTRACTS.md` § Memory pass and the glossary's **superseded note** term; the decision is `docs/adr/2026-11-14-supersede-stale-memory-notes-instead-of-deleting-them.md`. The prompt says what memory is for and lets the model judge salience rather than following a rubric, per the article. Notes are written only after a thumbs-up, by `write-memory.py` from `merge-approved.sh`, and only if the note is still what was checked; each is one revertible `dream(<id>)` commit in `~/basic-memory`. Formats: `CONTRACTS.md` § Memory pass.

## Review

The `dream-queue` viz lists every proposal ranked by recurrence × blast radius, renders each branch's diff (a memory proposal's diff is in its plan file), keeps memory proposals under their own **memory** filter, and badges conflicts detected with `git merge-tree --write-tree`. After each night, `scripts/notify.sh` DMs Joseph on Discord through retinue's herald when proposals are waiting (or the night failed), with the queue link.

## Apply

`scripts/merge-approved.sh` writes approved notes into `~/basic-memory`, then squash-merges approved branches into `private/trunk` serially, in approval order.

## Egress

Four stages send text to Claude (see Non-negotiable 3 in `SKILL.md`). Transcripts contain client work, so this is a real cost. The A/B in `eval/RESULTS.md` measured local synthesis at 4.5–6.0/12 against Claude's 11.1–11.8/12, and `qwen3-coder:30b` proposed hook interception in the prose-only `ponytail` skill in 6 of 11 proposals, invented `~/Desktop/Code`, and never once declined. **Local clustering is not an egress saving**: `eval/RESULTS.md` tested the "local embeddings, Claude synthesis" hybrid and it saves zero bytes, because synthesis sends the same candidate text either way. Clustering is local because embeddings are cheap and instant, not because it protects anything. Full account: `CONTRACTS.md` § Model access.
