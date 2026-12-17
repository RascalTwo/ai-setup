# dream — build contracts

Frozen interfaces every component builds against. **Do not change a format here without
saying so explicitly in your report** — six components are being built in parallel against it.

## Repo facts (verified, do not re-derive)

- Repo root: `~/Desktop/Desktop/Code/ai-setup` (referred to below as `$REPO`)
- Skill root: `$REPO/skills/dream` (`$SKILL`)
- **Development branch is `private/trunk`. NOT `main`.**
- `main` is a *publish artifact*: `squash-to-main.sh` builds one snapshot commit with
  `git commit-tree` from `private/trunk`'s tree and force-pushes. It has no history.
- **Nothing in this system may touch `main`, push to `origin`, or run `squash-to-main.sh`.**
  Publishing stays a deliberate human act.
- git 2.52.0 — `git merge-tree --write-tree` is available and verified working.
- Live skills are symlinked from `~/.agents/skills/<name>` → `$REPO/skills/<name>`.

## Transcript facts (verified, do not re-derive)

- Transcripts: `~/.claude/projects/<project-slug>/<session-id>.jsonl` — **3,813 real sessions**
  (3,608 MB). Total file count including subagents is 7,844.
- **Subagent transcripts are segregated by PATH, not by field.** They live at
  `projects/<slug>/<session>/subagents/*.jsonl` and deeper `workflows/` paths — 4,054 files,
  1,029 MB (2026-08-16). The `*/*.jsonl` glob excludes all of them; zero top-level sessions
  carry `isSidechain: true`. Keep a head-probe for `isSidechain` as defence-in-depth
  (0.9 s corpus-wide).
  **Anyone enumerating with a bare recursive `-name '*.jsonl'` will pull in 1 GB of subagent noise.**
  They are read only when `scan.py --subagents` is passed — see *Subagent capture* below.
- Size: p50 856 KB, p90 8.1 MB, **max 54 MB**. Never load a whole transcript into a model.
- **Measured (2026-08-15, recall-first stage 1): compresses 52.6x** — 3,606 MB → 68.6 MB,
  **57,490 stage-1 moments** over 2,805 sessions, **19.3 seconds** for the whole corpus, 27 MB
  RSS. (The previous keyword prefilter compressed 318x to 8,385 moments and was measured at
  20–64% recall; the extra 49,000 moments are the funnel doing its job.) Stage 1 is still
  effectively free. Stage 2 is not — see below.
- **Stage-2 backfill is the expensive one.** 57,490 moments ÷ 25 per call ≈ 2,300 `claude -p`
  calls. Measured on the 96-session audit set: ~40 moments/minute at `--jobs 6` on `sonnet`.
  Budget hours, not minutes, for a full backfill. **Use `sonnet` (the default), not haiku** —
  measured 142/142 batches at 21–25 s/batch, ~$7.70 for 42 sessions. An earlier version of
  this file recommended haiku; that was wrong. Haiku's extended thinking consumed the turn
  budget and failed ~2/3 of batches, and it was *slower* per batch (110–170 s). Fixed by
  `--max-turns 2`, but sonnet remains the verified configuration.
  A nightly incremental run is 10–30 sessions ≈ 200–600 moments ≈ single-digit minutes.
- Only ~40% of bytes are messages; the rest is `file-history-snapshot`, `mode`,
  `permission-mode`, `last-prompt`, `attachment`, `ai-title`, `system` line types.
- Each line is a JSON object. Relevant fields: `type`, `uuid`, `sessionId`, `isSidechain`,
  `isMeta`, `timestamp`, `message.role`, `message.content`.

## Signal definition — TWO STAGES (revised 2026-08-15 after the recall audit)

Selection is a funnel, not a single decision. Stage 1 is deterministic and narrows;
stage 2 is a model and judges. **Do not put judgment in stage 1** — six independent
auditors measured the single-stage keyword version at 20–64% recall, and ~60 of 91
misses were unreachable by *any* pattern list.

**Stage 1 — `scripts/prefilter.py`, deterministic, no model. Output: `state/stage1/`.**

1. **Type filter** — keep only lines where `type` is `"user"` or `"assistant"`.
2. **Substance gate** — a user turn counts only if `isMeta` is not true AND its text is
   **≥ 3 words**. ("ok", "yes", "go", "sure" are not signal.)
3. **Watermark** — incremental by message `uuid`, never by timestamp. Resumable mid-session.
4. **Machine-driven sessions are dropped whole.** `entrypoint` ∈ `sdk-cli`/`sdk-ts`, or
   `promptSource == "sdk"`, means a program drove the session — including this pipeline's
   own `claude -p` calls. Verified over a 400-session sample: every human session is
   `typed`/absent, every SDK session is `sdk`. This is the primary self-ingestion guard and
   it does not depend on prompt wording.
5. **Prompt-fingerprint guard.** Any turn sharing ≥ 3 eight-word runs with a long string
   literal in this skill's own source is dropped. The fingerprint is derived from the
   source at run time, so editing a prompt updates it. Backstop for transcripts predating
   the fields in (4). **Its blast radius includes docstrings and comments**: the fingerprint
   is every long string literal in `scripts/`, `hooks/` and `eval/`, so quoting a transcript
   verbatim while documenting a fix blacklists the turn it came from. Hit for real on
   2026-08-16 — a docstring reproducing ~25 words of a dictated turn silently deleted that
   turn, which was a gold moment, from the funnel. Paraphrase real turns; never paste them.
6. **Every substantive human turn is admitted.** No keyword gate — the previous one
   correlated monotonically with turn length (<20 words 0%, 200+ 79%) and dropped every
   short blunt objection. Stage-1 recall on human turns must stay length-independent.
7. **Assistant turns are first-class.** A segment is admitted when a first-person subject is
   followed within one sentence by a past-tense verb — the grammatical shape of a
   self-retraction, an admitted error, an abandoned hypothesis, or a disclosed mutation of
   the user's state. A closed grammatical class, not a topic vocabulary.
8. **Turns are split into segments at SENTENCE boundaries**, each emitted as its own moment.
   This user dictates 300-word turns holding 6–10 separate decisions; one boolean per turn
   extracts at most one. **Granularity is measured, not chosen** (2026-08-16): human text
   packs sentences to a 15-word *minimum* and a 40-word hard cap, because 10 of the 12 gold
   moments the judge discarded were a 4–10 word objection inside a 28–59 word segment that
   was otherwise briefing or praise. Assistant prose keeps a 60-word max-packed window — the
   `SELF_REPORT` gate needs the trigger and the admission it introduces in the same unit, and
   cutting assistant text finer cost 11 points of assistant stage-1 recall for 2.4× the
   moments. Cost of the split: stage-1 moments ×1.45 on the gold set.
9. **A non-zero exit is not an error.** A `tool_result` becomes a moment only when what
   remains after its `Exit code N` header carries error semantics, and known
   intent-verification probes (`no upstream configured`, `nothing to commit`, no-match
   greps) are excluded. Denials and interruptions are always kept.
   **Exception — dispatch reports.** A *successful* `Task`/`Agent` result is the report a
   subagent hands back, not a probe. It is segmented and gated exactly like assistant
   prose (`ASSISTANT_WINDOW_WORDS` + `SELF_REPORT`) and carries an `agent_id`. See
   *Dispatch reports* below — the yield is near zero while `--subagents` is on, and the
   path exists as a fallback for when it is not.
10. **Truncation keeps both ends.** Clipping preserves the tail; the operative constraint of
    an instruction is at the end far more often than the start.

## Subagent capture (added 2026-08-16, OPT-IN)

`scan.py --subagents` additionally funnels `<slug>/<session>/subagents/**/*.jsonl`.
Off by default. Five rules, each one measured, not assumed:

1. **There is no human in a subagent transcript.** The `user` turn is a dispatch prompt
   written by another agent, so *every* user-side category (correction, frustration, stated
   preference) is meaningless or actively misleading. Human turns are read as **context only**
   and never emitted. Measured: suppressing them drops **~21,500 would-be "human signal"
   moments** — 2.5× the entire assistant yield — including briefs like *"verify EVERYTHING
   with live sources"* that read exactly like a stated user preference. Stage 1 emits
   `role` ∈ `assistant`/`tool` from these files and **never** `user`.
2. **Guard A must be INHERITED from the parent.** A subagent's own lines say
   `entrypoint: cli` (3,034) or carry no entrypoint (979), and `promptSource` is set on
   **zero** of 4,054 files. The SDK marker exists only in the parent transcript, so
   `prefilter.is_machine_driven(parent_transcript(path))` is what actually fires. Without it
   the pipeline would mine subagents it had dispatched itself.
3. **Attribution is to the PARENT session.** `session_id` on a subagent moment is the parent's
   (which is also what the file's own `sessionId` field contains), so a lesson clusters with
   the work that produced it instead of looking like an isolated one-off.
4. **The ledger needs its own key**: `<parent-session-id>/<path-relative-to-the-session-dir>`,
   e.g. `74d4bf7e-…/subagents/agent-a333cad29`. Keying on `session_id` would collide with the
   parent and with every sibling subagent; keying on the filename stem would also collide —
   7 of 659 parents reuse a stem across `workflows/` dirs (`journal.jsonl` twice).
5. **`occurrences` collapses one parent's subagents to 1** (`cluster.py:occurrences`). Mean
   fan-out is 6.2 subagents per parent and the worst parent produced **519** stage-1 moments;
   counting each as an independent occurrence would let one event outrank a problem that
   genuinely recurred for weeks. Top-level counting is unchanged.

**Stage-1 records gain an optional `agent_id`**, present *only* on subagent moments, so
top-level output stays byte-identical for every existing consumer. `score.py` passes it
through to `candidates/`; `cluster.py` reads it for rule 5.

**Not redundant with the parent — measured.** Of 547 subagent assistant moments across 80
parents, **99.6% are absent from what stage 1 captures from the parent** (8-word shingle
containment ≥ 50%), and semantically 0/175 reach cosine 0.85 against any parent-captured
moment (`nomic-embed-text`, `search_document:` prefix, median max-sim 0.759). 37.3% do appear
somewhere in the parent's raw bytes — 24.1% inside a dispatch `tool_result`. That looked like
a separate, cheaper opportunity. It is not; see below.

## Dispatch reports in the parent (rule 9's exception, measured 2026-08-16)

**The tool has two names.** `Agent` 3,010 results corpus-wide, `Task` 34. The tool was
renamed in early 2026 and the subagent-capture study only ever said "Task" — matching that
name alone finds 34 dispatches in 5,013 sessions and yields 16 moments. Match both.
718 of 3,044 results are launch metadata, not reports: an **async** dispatch returns
`Async agent launched…` (the report arrives later inside `<task-notification><result>`,
which `_STRIP` deletes) and a team spawn returns `Spawned successfully…`. Both are skipped —
they are bookkeeping and they contain imperative text addressed to the agent.

**Reading them is 99.995% redundant while `--subagents` is on, and that is measured, not
assumed.** 2,323 real reports (12.5 MB) sit in parent transcripts; 1,884 carry the harness's
`agentId:` footer, and `agent-<agentId>` is exactly the stem of that subagent's own
transcript — **1,881 of 1,884 (99.8%) are on disk**, so `--subagents` already reads them.
Sampling 59 report/transcript pairs: the report as a whole is only ~1% shingle-contained in
the subagent's stage-1 output (median 0.01, because stage 1 emits only `SELF_REPORT` segments)
but **32 of 32 of the report's own admitted moments are 100% contained** — the part that
becomes a moment is captured either way.

| configuration | stage-1 moments added | stage-2 cost | runtime |
|---|---|---|---|
| `--subagents` **on** (nightly.sh) | **282** of which 277 are text-duplicates → **5 new** | ~$0.01 | +0.3 s |
| `--subagents` **off** | 1,237 (+1.4%) | ~$2.77 | +1.2 s |

So this is a **fallback, not a gain**: it fires exactly when the primary capture path is
disabled. `scan.py` wires `skip_captured_agents` to its own `--subagents` flag, and the
suppression resolves the agent stem against the whole `<session>/subagents/` tree, not the
sibling path — a subagent can dispatch its own subagents and the grandchild is filed under
the session, not beside its dispatcher. Checking only the sibling path missed 474 of 737
already-captured reports, i.e. more than it caught.

**Guard B runs on the dispatch brief as well as the report.** A `Task`/`Agent` result is the
only place a prompt is recorded next to its output, so a subagent this pipeline dispatched is
caught by its brief even when the report paraphrases. Verified: a report reproducing
`score.py`'s instructions is rejected, and so is a clean report under a brief that reproduces
them. Zero false positives on the corpus.

**`(uuid, seq)` must be unique per message, including on the tool side.** Parallel dispatches
return as several `tool_result` blocks under one uuid; the old fixed `seq = 0` made them
collide, and `cluster.py` dedupes candidates on `(session_id, uuid, seq)`. One counter now
spans every tool_result in a message. Measured: 34 messages emit ≥2 tool-side moments and
**40 moments were being silently merged away** — 8× the yield of the dispatch-report path
itself.

**Stage 2 — `scripts/score.py`, one `claude -p` call per batch. Output: `state/candidates/`.**

Judges each stage-1 moment on stance, not vocabulary: understated dissatisfaction ("i
thought", "i could've sworn", "hmm", "are you sure?") and assistant self-retraction have no
fixed vocabulary. Survivors become candidates. Model is configurable (`--model`,
`DREAM_SCORE_MODEL`); `--tools ""` is load-bearing for cost (≈700 prompt tokens instead of
≈45,000, measured).

**The judge sees `text` and nothing else. Do not pass it `context`** — measured 2026-08-16:
the same moments with their surrounding turn appended as explicitly-labelled, explicitly
not-to-be-judged context scored 15/36 against 22/36 for text alone, i.e. all the way back to
not having split the turn at all. The judge averages whatever is in front of it, so
surrounding text re-creates exactly the dilution that segmentation exists to remove.
`context` stays in the record for the human and for `synthesize.py`.

> `$DREAM_STATE` is `~/.agents/state/dream/` unless overridden. State lives outside
> the repo: it holds verbatim excerpts of client work, and this tree is published.

## `$DREAM_STATE/processed.tsv` — the ledger

Append-only, tab-separated, no header. One row per session **per successful extraction**.

```
<key>\t<iso8601-utc>\t<last-uuid-seen>\t<candidate-count>\t<writer>
```

`<key>` is the **session id** for a top-level session, and
`<parent-session-id>/<path-relative-to-the-session-dir>` for a subagent transcript
(see *Subagent capture*). A `/` in column 1 is what distinguishes the two. It is a
FILE identity, not a session identity — subagent moments are still attributed to the
parent `session_id`, and several ledger keys therefore map to one `stage1/` file.

`<writer>` ∈ `scan` | `stop-hook` | `session-end-hook`.
A session may appear multiple times (incremental). **The row with the newest timestamp wins.**
Resume logic reads the newest `<last-uuid-seen>` for a session and processes only lines after it.

## `$DREAM_STATE/stage1/<session-id>.jsonl` — the funnel

Written by `prefilter.py` (via `scan.py` and the Stop hook), appended. **Not** the pipeline's
input — `score.py` reads it and nothing else does. Recall-first: expect ~10× the rows of
`candidates/`, most of which will be judged away.

```json
{
  "session_id": "uuid", "uuid": "message-uuid-this-came-from",
  "ts": "2026-08-15T03:04:05Z", "project": "project-slug", "tool": "claude-code",
  "role": "user|assistant|tool",
  "seq": 0,
  "kind": "user|assistant|tool_error|rejection",
  "text": "verbatim excerpt or segment, max 2000 chars",
  "context": "surrounding excerpt, max 1000 chars",
  "source": "prefilter",
  "agent_id": "agent-a333cad29"
}
```

`agent_id` is **present only on subagent moments** and omitted entirely otherwise, so
top-level output is byte-identical to what it was before subagent capture existed.

`seq` is the segment index within one message — **`(uuid, seq)` is the moment key, `uuid`
alone is not unique.** Stage-1 `kind` is mechanical: it records *where* the text came from
and makes no semantic claim.

## `$DREAM_STATE/candidates/<session-id>.jsonl` — the artifact

One JSON object per line. Written by `score.py`, which **rewrites the file atomically** from
stage-1 output plus cached verdicts — it is a pure function of those two, so re-running never
duplicates rows. Tool-agnostic on purpose (Codex/Copilot slot in later).

```json
{
  "session_id": "uuid",
  "uuid": "message-uuid-this-came-from",
  "ts": "2026-08-15T03:04:05Z",
  "project": "project-slug",
  "tool": "claude-code",
  "role": "user|assistant|tool",
  "seq": 0,
  "kind": "friction|preference|tool_error|rejection",
  "text": "verbatim excerpt, max 2000 chars",
  "context": "optional short surrounding excerpt, max 1000 chars",
  "why": "one line, why the judge kept it",
  "source": "score",
  "agent_id": "agent-a333cad29"
}
```

`agent_id` is passed through from stage 1 and, as there, present only on subagent moments.
`cluster.py` uses it to keep one parent's fan-out from inflating `occurrences`.

**The `kind` enum is deliberately coarse.** The old six-way split
(`correction|frustration|preference|positive|…`) was measured wrong 8 times in 14 on a single
session — a plain task brief came back `preference`. Nothing downstream depends on fine
kinds (`cluster.py` counts them, `synthesize.py` prints them), so the taxonomy shrank to what
a judge gets right: `friction` (something went wrong), `preference` (a rule meant to outlive
the task), plus the two mechanical tool kinds passed through from stage 1.

`candidates/_lookups.jsonl` is the one file not written by `score.py`: `lookups.py` rewrites it each night with `kind: "lookup"`, `source: "lookups"`, `text` = the bare signature, and one row per (signature, session) sharing a `uuid` of `lookup-<sha256(signature)[:12]>`, so `occurrences` counts each session once per signature. `cluster.py` groups `lookup` rows by owner (skill, `~/.config` or `~/.agents/state` tool dir, repo), never by embedding.

`source: "score"` = kept by the stage-2 judge. `source: "prefilter"` in this directory is
pre-2026-08-15 output. `source: "enrichment"` was the local SessionEnd pass, now superseded.

## `$DREAM_STATE/score-cache.jsonl` — the verdict cache

Append-only. `{"h": sha256(role+kind+text), "keep": bool, "kind": "...", "why": "..."}`.
Keyed by **content, not position**, so re-running stage 1 (which renumbers `seq`) does not
throw the cache away. This is the whole of `score.py`'s resumability: an interrupted run
loses at most one batch, and a re-run costs nothing for moments already judged.

## dream's queue items — `$IMPROVE_QUEUE` and `$DREAM_STATE/changes/`

Since 2026-12-12 dream files **queue items**, not proposal envelopes: one line per problem in the improvement queue (`~/.agents/state/upgrade-ai-setup/queue.jsonl`, `IMPROVE_QUEUE` overrides), appended only through `skills/upgrade-ai-setup/scripts/queue.ts add`. The queue's own contract is `skills/upgrade-ai-setup/reference/queue.md`; this section is what dream puts in each field. The old `state/proposals/<id>.json` envelopes (and their `dream/` branches) are history: nothing reads or writes them any more except `synthesize.py`'s cluster-index self-heal, which still reads their `> cluster:` lines.

```json
{
  "key": "sleep-then-read-wait",
  "title": "one line, imperative",
  "kind": "add | habit",
  "level": "habit | rules | skills | tools | memory | unfiled",
  "rung": "hook | note | skill | rule",
  "why_not_lower": "why the rung below will not do",
  "source": "dream",
  "sessions": 7, "days": 4,
  "evidence": ["session-id", "session-id"],
  "evidence_days": ["2026-12-01", "2026-12-03"],
  "pattern": "what to search sessions for to count the problem again",
  "why": "why this is worth doing, prose, no length limit",
  "change": "$DREAM_STATE/changes/sleep-then-read-wait.change.md"
}
```

- **`key`** names the problem, never the fix. synthesis proposes it (kebab-case); a finding is filed under an existing key instead when synthesis answers `same_as` with one of the nearest items it was shown, or when title + the first 500 chars of `why` embed within cosine distance `DUP_DISTANCE` (0.15, `queue_feed.py`) of an existing item of any status. Memory-pass items use `memory-<note slug>-<first 6 chars of the note's sha>`.
- **`kind`** is `habit` when `level` is `habit`, else `add`. dream files no `remove`, `take-out` or `name-level`.
- **`level` and `rung`.** `rung` is where the fix lands and decides the level (hook→tools, note→memory, skill→skills, rule→rules); the model's `level` is kept only for `habit` (no rung) and `unfiled`. A non-habit answer without a `rung`, `why_not_lower` or `pattern` is not filed; its cluster is retried next run.
- **`sessions`, `days`** count the *union* over everything filed under the key: `evidence` is the session ids, `evidence_days` the UTC dates (`ts[:10]`) of their moments, and each re-add merges the new sets into the old before counting, so one session or day counts once however many clusters or nights saw it. The recurrence gate (`GATE` in `queue.ts`) is applied by `top`; dream appends everything that passes its checks.
- **`change`** is the complete change as markdown (same shape as before: Root cause, Change with one `###` block per file, How to verify), headed by level, rung, `> cluster: <cluster_key>` and the root cause. The weekly review builds the branch from it after a yes. Beside it, `<key>.json` is `{"id": key, "title", …}`: the envelope `write-memory.py` takes, with `memory_edits`, `timeline_tasks`, `web_only` and `checked_sha` for memory-pass items (below), and `after` files in `<key>.memory/`. A re-add overwrites both with the newest finding's.
- Counts of `occurrences` (independent events, not members) still come from `cluster.py:occurrences`: all subagent moments of one parent session collapse to 1, and all segments of one source message to 1 (measured 2026-08-16: without the second collapse 43% of occurrence counts were inflation). They appear in the change header; the queue ranks on sessions.
- **No cap on items.** The review shows five; the rest wait and re-rank.
- **Cheap checks before filing**, by the synthesis call: decline as `already-fixed` when the inventory shows the mechanism in place and nothing says it failed, and as `contradicts` when the fix undoes a rule in `AGENTS.md` or an ADR (their titles are in the prompt). The whole `AGENTS.md` is in the prompt; the 12,000-character cut it had until 2026-12-12 hid the last third of it.

## Memory pass (added 2026-11-08)

`scripts/tend-memory.py` checks basic-memory notes (`$DREAM_MEMORY_DIR`, default `~/basic-memory`, a git repo that `basic-memory-sync` pushes to the home PC) and proposes fixes. Decided with Joseph on 2026-11-08 (grill page `grill-dream-memory-pass`): **every note edit is proposed, none applied**; all notes are checked weekly, a seventh per night; one proposal per note; clean checks live in dream's ledger, not in the notes; memory proposals get their own queue filter.

**Selection.** `ceil(notes / 7)` per run: notes whose checksum differs from their last ledger row first (never-checked counts as changed), then the longest-unchecked. Skipped: a note with a queue item (`note` field) that is `open` or `yes` (one open item per note), and a note whose `(note, note_sha)` matches a `no` item (a refusal holds until the note changes). `sha` is SHA-1 of the note's UTF-8 text, not git's blob hash.

**The checker** is one `claude -p` per note, cwd = the knowledge base, `--add-dir ~`. Read-only by construction: tools `Read,Grep,Glob,Bash,WebSearch,WebFetch`, no Edit/Write, Bash allowed only for `recall.py search`, `git -C * log` and `git -C * show`, `--output` denied, and Read denied on credential paths (`SECRETS` in the script). Verified 2026-11-08: `git status` and `touch` are denied, `~/.atlassian-token` and `~/.config/**` are denied, repo files under `~` read. The prompt states what memory is for and lets the model judge (the article: "tell Claude what memory is for, but not *how* to use it"); it returns claims with verdicts plus edit ops (`replace` of text occurring exactly once, `append`, `create`, `delete`), applied by the script, never by the model.

**Measured 2026-11-08** (4 runs on 6–10 real notes, `sonnet`): $0.11–0.17 per note, 9–205 s (median ~30 s, the outlier under heavy machine load), 0 failures. A night's 38 notes is therefore ~$5 and ~20–30 min, inside `STEP_TIMEOUT`; ~$37 a week. 6 of 10 notes drew a proposal on the last run, mostly links; expect the first weekly sweep to be the heavy one. The prompt went through three revisions on the same sample (article: reflect on failures, rewrite the instructions): run 1 missed links, CLAUDE.md contradictions and reads outside the knowledge base; run 2 over-corrected into "unverifiable"; run 3 added links and caught status drift. Known miss: an open to-do with a hand-written "keep this note" banner (the CloudFront-AuthGuard DST TODO) is judged `ok` and never proposed for Timeline Studio.

**Supersession (added 2026-11-14).** A stale note is not deleted. `edits` stay the four ops, so a supersession is one queue item with two note diffs: the successor (`create`, or `replace`/`append` on an existing note) carrying `- supersedes [[Old Title]]`, and the old note with `superseded_by: <New Title>` added to its frontmatter plus `- superseded_by [[New Title]]` under `## Relations`. `tend-memory.py` treats a note whose frontmatter has a non-empty `superseded_by` as history: it is never picked for a weekly check (an explicit `--note` still checks it) and the prompt's titles list marks it `superseded`. The marker is `superseded_by`, not `status: superseded`, because `bm_search` filters have no "not in" operator (`$nin` is rejected) and `status:` already means something else on other notes (`status: done`); `{"superseded_by": null}` (absent-or-null) selects current notes. Verified against basic-memory 2026-11-14: a filtered search returned only the successor, `{"superseded_by": {"$exists": true}}` only the old note, and `bm_context` on either note listed the other, the `supersedes` edge seen from the old note as an incoming relation. Rule and rationale: `docs/adr/2026-11-14-supersede-stale-memory-notes-instead-of-deleting-them.md`.

**`$DREAM_STATE/memory/checked.tsv`**: append-only, no header, newest row per path wins.

```
<note-path>\t<sha>\t<iso8601-utc>\t<ok|change>\t<queue key or empty>
```

**`$DREAM_STATE/memory/checks.jsonl`**: every verdict with its claims and cost, so an `ok` can be audited. `{"path", "sha", "proposal", "cost_usd", "turns", "result"}`.

**A memory item** is a queue item as above with `level: memory`, `rung: note`, `sessions` and `days` 1 (the gate for memory is one session), `evidence: [note path]`, plus `note` (the path) and `note_sha` (the sha it was checked at). Its envelope `<key>.json` adds:

```json
{
  "memory_edits": [{"path": "tools/x.md", "before_sha": "sha1 | null (must not exist)", "after": "<key>.memory/0.md | null (delete)"}],
  "timeline_tasks": [{"label": "…", "desc": "…"}],
  "web_only": false,
  "checked_sha": "sha1 of the checked note"
}
```

`after` files live in `$DREAM_STATE/changes/<key>.memory/`. A CLAUDE.md promote/demote or a stale SKILL.md edit is text in the change, built into a branch by the review after a yes. In `change.md`, every file target is a `### ` heading (`### basic-memory://<path>` with a fenced unified diff, or `### <repo path>`); everything else (claims, the Timeline Studio task) uses `## `.

**Writing on approval.** After a yes the weekly review runs `write-memory.py <key>.json` for any item with `memory_edits` or a `### NEW FILE: basic-memory://` section in its change (synthesize.py's note items: the body is the section's first fenced block, `folder: X` on its first line picks the folder). Every target is checked first: an edited note must still hash to `before_sha`, a new one must not exist. Any mismatch writes nothing and exits 3 (the item is stale; the next memory pass re-checks the note). Then Timeline Studio tasks go out through the timeline-studio `outbox.py` (a rejection writes nothing), and all notes land as ONE commit `dream(<key>): <title>` limited to those paths, so `git revert` undoes it and a concurrent sync cycle's files stay its own. The review marks the item `merged` through `queue.ts set`; `write-memory.py` no longer touches any status.

## `$DREAM_STATE/skills/<session-id>.json` — skill usage (added 2026-09-27)

A sidecar, NOT a stage-1 field, so stage-1 output stays byte-identical. Written by
`scan.py` and the Stop hook (`prefilter.py --skills-dir`), read by `synthesize.py`.

```json
{"invoked": ["grilling"], "read": ["home-pc"], "mcp": ["basic-memory"]}
```

Since 2026-11-08 it also carries `"lookups": ["Bash: cat ~/.claude/skills/google/accounts.json", ...]`: normalized signatures of the session's discovery calls (`prefilter.lookup_signature`; only calls naming an absolute or `~` path or a URL). `lookups.py` reads them.

`invoked` = `Skill` tool calls, `read` = `Read` of a `*/SKILL.md` (the dir name), `mcp` =
MCP server names called. Collected over the whole file regardless of watermark and
**unioned** on write (a session and its subagents share one id), so it is idempotent.
Synthesis uses it to choose between fixing a skill's body (it was used and still failed)
and its description (it never fired), and to know which MCP servers could have fetched
context the human pasted by hand.

## `$DREAM_STATE/declined/<cluster-key>.json` — declines

Written by `synthesize.py` for every "NO CHANGE WARRANTED". Carries `reason` ∈
`no-root-cause | unrelated | durability | already-fixed | contradicts | other` — the legal decline grounds of
`ROOT_CAUSE_RULES` rule 5. There is deliberately no `convergence` or `already-covered`:
rule 5 forbids declining for a single session or for an existing rule that did not fire. `already-fixed` means the mechanism itself is in place, which is not the same thing.
Records written before 2026-09-27 have no `reason`.

## `$DREAM_STATE/last-dream.json` — the heartbeat

Written by `nightly.sh` on **every** run including failures. `counts.proposals` and `proposals_added` count the problems dream has filed (one `changes/<key>.change.md` each, overwritten when a problem comes back), so a night that only refreshed counts adds none.

```json
{
  "ts": "2026-08-15T20:56:11Z",
  "status": "ok|partial|failed",
  "last_success": "2026-08-14T03:07:00Z",
  "duration_s": 242,
  "counts": { "candidates": 386, "clusters": 41, "proposals": 12 },
  "steps": [ { "name": "cluster.py", "status": "failed", "exit": 1, "duration_s": 240 } ],
  "error": "cluster.py exited 1",
  "host": "…", "pid": 27164
}
```

**`ts` and `last_success` are separate fields and MUST NOT be collapsed.** `ts` = this run
happened. `last_success` = the pipeline last produced proposals end-to-end. Staleness is
measured against `last_success`, never `ts`.

Rationale, learned the hard way: a heartbeat that reports only "a run happened" shows
"✓ last dream: today" forever while producing zero proposals every night — which is exactly
the silent rot that killed the predecessor system, re-created inside the rot detector.

`last_success` must be **carried forward** from the previous heartbeat on a failed run, never
reset to null. A never-succeeded pipeline renders as `⛔ NEVER SUCCEEDED`.

## Git conventions

- dream creates no branches. The weekly review builds a branch off **`private/trunk`** for each item answered yes, and the user merges or drops it. Nothing in dream targets `main`.
- Until 2026-12-12 dream built a `dream/<proposal-id>-<slug>` branch per proposal before anyone had said yes (1,192 of them) and checked every pair for conflicts with `git merge-tree`, which stopped finishing at about 450 branches. Those branches and the old proposal envelopes are archived by a later ticket, not by anything here.

## Model access — what runs where

**Local, Ollama at `http://localhost:11434`:**

| model | use |
|---|---|
| `nomic-embed-text:latest` | embeddings for `cluster.py` — **clustering is math, not an LLM call** — and for `queue_feed.py`, which matches a new finding to the queue's existing items (cache: `$DREAM_STATE/queue-embeddings.jsonl`) |

`qwen3-coder:30b` and `qwen2.5-coder:14b` were the synthesis models until 2026-08-16. They
are no longer used by any stage. Kept installed only as A/B baselines for `eval/`.

**Claude, headless (`claude -p`): `score.py` (stage 2), `synthesize.py` and `tend-memory.py`** (see *Memory pass*). All three are
deliberate, eval-driven reversals of the original zero-egress absolute — not oversights.

- **`score.py`** sends stage-1 moment text, clipped to 700 chars each. Local scored
  4.5–6.0/12 against Claude's 11.1–11.8/12, and with the local model the capture layer does
  not work at all.
- **`synthesize.py`** sends clustered candidate text (600 chars × `--max-members` per
  cluster) plus the setup inventory. Same A/B, same task, blind-scored: `claude-opus`
  11.82/12, `claude-sonnet` 11.09/12, `qwen2.5-coder:14b` 6.00/12, `qwen3-coder:30b`
  4.45/12. The gap is not polish — the 30B targeted the prose-only `ponytail` skill for hook
  interception in 6 of 11 proposals, invented `~/Desktop/Code` twice, and **never declined**,
  emitting a proposal for both deliberate one-off traps. In an unsupervised nightly job every
  spurious proposal is a human review.

**Moving clustering on-device saves ZERO egress, and this was tested rather than assumed.**
Clustering and synthesis operate on the *same* candidate text, so whichever component
clusters, the moments still leave the laptop for synthesis. `cluster.py` is local because
embeddings are instant and free, not because they protect anything. If zero egress is
genuinely non-negotiable the honest conclusion — RESULTS.md's own — is that dream cannot do
automated synthesis at all, not that it should do it locally.

**Both stages are swappable** via `--model` and `DREAM_SCORE_MODEL` / `DREAM_SYNTH_MODEL`.
Default `sonnet` for both.

### Measured cost and runtime — synthesis, 2026-08-16, live clusters

9 uncontended calls on `sonnet` against the real `clusters.json` (1,150 clusters from 1,976
candidates). Measure this uncontended: runs overlapping another `claude -p` job showed
58–75 s/cluster purely from contention.

| | value |
|---|---|
| per cluster, wall | **48 s** (range 41–75) |
| per cluster, cost | **$0.127** |
| per cluster, tokens | ~12,000 in / ~3,300 out |
| **118 clusters (`--min-occurrences 3`)** | **~94 min, ~$15** |
| 18 clusters (`--min-occurrences 5`) | ~14 min, ~$2.30 |
| 393 clusters (`--min-occurrences 2`, the CLI default) | ~5.2 h, **~$50** |

The prior local figure was ~30 s/cluster on `qwen3-coder:30b` — **Claude is not meaningfully
slower**, and RESULTS.md measured the 30B as the *slowest* of all four arms once its 43 s
model load is counted. Cost is the only thing that changed, and calls are independent, so
`synthesize.py` could be parallelised the way `score.py` is if wall clock ever matters.

**Two consequences of synthesis no longer being free, both real:**

1. **`--min-occurrences` is now a budget dial, not just a noise filter.** The default of 2
   means 393 clusters on the current corpus. Pick it deliberately.
2. **The 90-minute `STEP_TIMEOUT` in `nightly.sh` is now load-bearing.** At 48 s/cluster it
   caps one night at ~112 clusters (~$14) and SIGTERMs the rest. That is a survivable
   backlog, not data loss — the SIGTERM handler turns the signal into `SystemExit` so the
   `finally` still writes `proposals-index.json`, and the next night resumes from it. It
   only works because that handler exists; do not remove it.

**`synthesize.py` takes no lock of its own.** `nightly.sh` holds a PID lock, so the scheduled
path is safe, but two concurrent manual runs both read the index before either writes it and
will double-propose every cluster they share. Observed for real on 2026-08-16: two overlapping
runs produced 21 proposals for 15 clusters. Dedupe by the `> cluster:` line in each
`change.md` if it happens.

**`--max-turns` is 10 here, not `score.py`'s 2.** `--json-schema` is delivered as a tool
call, so every attempt at the structured answer costs a turn, and a proposal is a ~4,000-token
document the model sometimes re-emits. Measured on cluster c001: at 2 the run failed
`error_max_turns` on both attempts, at 4 it failed at `num_turns` 5 while 2 and 8 succeeded —
the turn count is stochastic, not a fixed cost. At 10 it was 5/5, `num_turns` 2–4. The
`score.py` lesson still holds in its own context (1 is always fatal, and the failure is
invisible: non-zero exit, EMPTY stderr, reason only in the JSON on **stdout**).

## Scheduling

- macOS `launchd`, `StartCalendarInterval`, fires ~03:0x and catches up on wake.
- **AC-power gated**: check `pmset -g ps` at entry; if on battery, exit 0 without work.
- Must be safe to run concurrently with an interactive session: take a PID lock,
  and if the lock is held by a live process, exit 0.

## Non-negotiables

1. Never `rm -rf` anything under `~/.claude/projects` — it is read-only input.
2. Never push, never touch `main`, never run `squash-to-main.sh`.
3. Never auto-apply an item. Every change reaches `private/trunk` only via an
   explicit yes in the weekly review.
4. Use `/usr/bin/find`, not `find` (the shell wrapper rejects compound predicates and
   exits 0 on failure, which silently no-ops).
5. Scripts must be idempotent and safe to re-run.
