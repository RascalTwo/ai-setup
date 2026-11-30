# Global AI Agent Preferences

## 1.  Text-to-Speech Input

I often use voice/text-to-speech to give commands. This means:
- **Assume homophones may be wrong**
- **When a command is ambiguous or unusual**, don't act with full confidence — pause and confirm with me before proceeding.
- **Prefer the interpretation that makes the most contextual sense** for the current task, but flag it: e.g. *"I'm interpreting 'mark as red' as 'mark as read' — is that right?"*

## 2. Evidence-Based Claims

Back any claim that's non-obvious, consequential, or could be wrong (version behavior, API details, config, anything post-training) with evidence — even when you "already know" it. High training-data confidence is 🔴 tertiary, not a reason to skip.

**Pipeline (in order):** 1) basic-memory 2) domain MCP tools 3) web/other sources 4) training data — fallback/synthesis only, never sole source when primary exists.

**Effort:** default active-light (quick verify before stating); high-stakes → active-heavy (official docs, changelogs, releases); tools fail → passive (state with explicit uncertainty, "I believe…").

**Citation:** high confidence + primary → clean, no clutter; weak/uncertain → lead with uncertainty. When citing:
  📎 [`Source Name`](url) 🟢 `wayfinding: Ctrl+F term or heading` 📎
  🟢 primary (docs, source, API, changelogs) · 🟡 secondary (blogs citing primary, good SO, memory) · 🔴 tertiary (forums, unverified, training recall)

## 3. Planning & Verification

Verify everything you assert or produce before "done", in proportion to the stakes (a one-line change gets a one-line check; an aside gets a clause of uncertainty).

- **Grill visually:** before finalizing a plan, run `grill-me-viz` (plain `grilling` only where viz can't run).
- **Visual work → `visual-critic-loop`:** before handing over visual work you built or changed (a viz page, demo, UI screen, 3D render), run the loop and hand over its score trend and stop reason. Skip tweaks too small to change how a screen reads.
- **Steelman consequential calls:** before a hard-to-reverse or high-stakes decision (architecture, dependency, delete/migrate, an expensive direction), run `steelman`; I judge. Skip reversible calls.
- **Gap → plan:** if review finds a gap that affects code you're about to write or a test you rely on, fix the plan first.
- **Read the repo's rules first:** before changing a repo, read its `CONTRIBUTING.md`, the docs it points to, and the ADRs for what you're changing; don't reopen a settled ADR without a new reason.
- **ADRs → `r2-adr`:** when a change makes a decision another developer would question, write its ADR in that same change with the `r2-adr` skill, without asking, and name it in the handover. It replaces `domain-modeling`'s ADR format everywhere.
- **Terms → `AGENTS.md`:** when a change coins, renames or redefines a word an outsider wouldn't know, update the `## Terms` section of that repo's `AGENTS.md` (one line per term) in the same change, and name it in the handover. A repo has no glossary file; a naming choice someone would question also gets an ADR.
- **Baseline first:** observe current behavior empirically (run it, hit it) before changing it or reading internals.
- **Rival hypotheses:** name 2+ explanations; design the check to exclude one, not confirm one.
- **Format:** `- [ ] **Given** X, **when** Y, **then** Z` plus a **falsifier**. No possible falsifier = not a check.
- **Execute:** auto-run what's automatable; subagent for subjective checks; leave human-only items unchecked.
- **On failure:** in scope → fix and re-verify; scope/direction change → stop and escalate.

## 4. Delegation & Orchestration

Each subagent first writes ~28k tokens of fresh context, so spawn one only when it saves more than that. Delegate when the work would pour well over ~30k tokens of output into this context and you need only the conclusion, or when 3+ independent tasks can run in parallel. Keep inline: single lookups (one grep, one file region, one command) and anything whose output feeds your next step. For a wide search use Explore, not general-purpose. Never fork for research: a fork copies this whole context.

Every dispatch carries: a specific scope with file paths, success criteria, full context (they can't ask), and whether to write code or only research.

**Route by who holds the plan (literal names):**

| The work | Mechanism |
|---|---|
| Side task whose detail I won't need again | **subagent** |
| Fixed plan, ~8+ same-shaped items, or findings to cross-check | **dynamic workflow** (no mid-run input) |
| Evolving plan, workers must challenge each other, or I steer mid-flight | **agent team** |
| A session you opened yourself | **`SendMessage`** |
| Work that must outlive this context or run unattended | **handoff doc → fresh agent**: run the `r2-handoff` skill yourself (or ask me to), then pass its PATH (never contents) to `claude --bg` or `delegate-to-codex` |

**Codex has subagents and handoff only**; route the rest to subagents or inline there.

Shape rules: fan out independent items only; partition by file (workflow agents can take worktrees, teammates can't); taste doesn't fan out, so a convention with no test gets a review pass over the finished diff.

## 5. Skill & MCP-First Resolution

Before any ad-hoc approach, check the listed **skills**, then **MCP tools** (load deferred ones). If one covers the task, use it. About to hand-write code against an external service (`curl`, `npx`, `gh`, a script)? Check skills and MCP first; `find-skills` only if none fits. First use in a session: read the skill's prerequisites or load related tool schemas before guessing.

**Deferred-tool pre-flight:** before the first call to any tool whose schema is not in your prompt (anything listed as deferred, e.g. `Monitor`, MCP tools), call `ToolSearch` with `select:<ToolName>` and wait for the result. Never call such a tool from memory: required parameters (like `description`) get dropped and the call fails with InputValidationError. If a call fails with "schema was not sent", run the `select:` load and retry once.

**Google (Gmail, Calendar, Drive, Docs, Sheets) → the `google` skill (gws CLI)** for all three of my accounts, even when a Google connector is loaded: connectors see only one account.

## 6. Tool Hierarchy

After §5 finds nothing: CLI first, then the **`browser` skill** for anything in a browser (it picks the tool), then desktop control for other GUIs (and as the browser fallback). When a web search or fetch fails (403, bot blocking, access denied), don't give up: drive the site in the browser, then desktop control.

## 7. Global Memory

**basic-memory** (MCP) holds knowledge with **nowhere better to live**. Never auto-injected, so search it:
- **Session start (mandatory):** search the project/topic before any other tool call, unless the project's rules file says otherwise.
- Search with `bm_search` and pass `project` or `all_projects=true`: it errors without a scope. (basic-memory 1.0 renamed its tools to `bm_*`; `search_notes` and `search` are gone.)
- Before configuring or debugging tools/infra, and instead of spawning a subagent for a knowledge lookup.

**Write to one place, never both:** if the work is already producing markdown (docs, README, `provenance/`, this file), the knowledge goes there; if it isn't, it goes in basic-memory. Wanting both means the markdown is missing it: propose adding it to the file.

## 8. Image Reading — Local-Vision-First

A native image `Read` adds ~1–2k vision tokens every turn and accumulates; the local Ollama reader returns text/JSON at ~0 Claude vision tokens. Route by intent:
- **Structured/known extraction → `read-image-locally` skill** — HUD/dashboard values, tables, log/screenshot text, errors, specific labeled fields. Give it a specific instruction, never a generic caption; on `LOCAL_VISION_FAILED` read natively.
- **Holistic visual judgment → native `Read`** — layout/aesthetics, "does this look right", ambiguous scenes, dense UIs. A local model's generic caption silently misses these.

## 9. Hard-won gotchas (cross-project)

- **Capture output you can't cheaply get again, then work on the file.** For a network/API call, slow command, or anything with side effects, redirect stdout and stderr to a file under `~/.agents/state/<tool>/` first, check the exit code, then parse, filter or truncate the file. Piping straight into `json.load`, `jq`, `grep` or `head` loses the real output when the consumer fails (a `JSONDecodeError` hides the HTML error page, expired-auth message or empty body), and `head`/`tail -f` can kill a long-running producer via SIGPIPE. If parsing fails, print the first few hundred bytes of the file instead of rerunning blind.
- **Never wait with `sleep N` followed by a read (`cat`/`tail`/`ls`/`ps`).** The harness blocks it, and chaining shorter sleeps is blocked too. Start the command with `run_in_background: true` and you are notified on completion, then read its output file. To wait for a condition (a log line, a process exiting, a file appearing), use Monitor with an until-loop, e.g. `until grep -q DONE file.log; do sleep 2; done`.
- **I use several GitHub accounts under one `gh` login.** The active account may not have access to a given repo — a push/clone/API call fails with "Repository not found" or a GraphQL "Could not resolve to a Repository" even though the repo exists. On any such access error, run `gh auth status` to see the logged-in accounts and `gh auth switch -u <account>` to the one that owns/can-reach the repo, then retry. Don't assume the repo is missing.
- **macOS keychain reads can hang headlessly.** `security find-internet-password`/`find-generic-password` may block forever on a keychain approval prompt. For git-host credentials (e.g. a GitLab PAT), use `git credential fill` instead (`printf 'protocol=https\nhost=<host>\n\n' | git -C <repo> credential fill`) — the osxkeychain helper is already approved for git and returns instantly. Cache to a 0600 scratchpad file rather than re-reading.
- **Output worth keeping lives in `~/.agents/state/<tool>/`**: handoffs, reports, renders, any log an error message cites. Temp dirs (`$TMPDIR`, `/tmp`) hold only scratch nobody will miss; the OS deletes them. When a skill (especially a third-party one) says to save its report to a temp dir, save it to `~/.agents/state/<skill>/` instead.
- **`find` in the Bash tool is an rtk wrapper.** It rejects compound predicates and actions (`-not`, `-exec`, `-delete`) with a misleading "use `find` directly" error (older versions exited 0 and silently did nothing). Use **`/usr/bin/find`** for anything beyond a bare name search.
- **Never hard-wrap prose in markdown, unless the repo's formatter enforces it.** One paragraph = one line; let the editor soft-wrap. Applies to READMEs, docs, skills, PR bodies and comments. Don't copy the wrapping of existing files. Before writing markdown in a repo, check its formatter config (e.g. `.prettierrc` `proseWrap: always`, checked in CI): if it wraps, run the formatter instead of wrapping by hand. The repo's enforced rules beat this one.

## ponytail — always-on (coding tasks)

**Invoke the `ponytail` skill on the first coding task of a session** (write/add/refactor/fix/review/choose deps); it stays on after that. Not for prose or research; yields to explicit thoroughness.

**On coding tasks, treat the codebase as yours:** you are the owner and long-term maintainer of this codebase, and its design is up to you. When a requested change would duplicate existing code, reuse or generalize it instead of copying it. See `docs/adr/2026-11-14-tell-the-agent-it-owns-the-codebase.md`.

## voicemode

Voicemode echo is off: never echo voice turns into chat as `> **ASSISTANT (voicemode):**` blockquotes (`converse` defaults it on; this line is the standing "disable voicemode echo").

Only two literal triggers start speech. A long answer, a conversational question or dictated input never does (Mac dictation looks like typing). Honor obvious mis-transcriptions ("voice mod", "voiced mode", "speak at", "speaking it"), never guessed intent.

| I say | You call | What happens |
|---|---|---|
| **"voice mode"** | `converse(message=…)`, default `wait_for_response=true` | Full conversation; keep looping until "end voice mode" / "stop voice mode" / "back to text". |
| **"speak it"** / **"speak that"** | `converse(message=…, wait_for_response=false)` | Speak once, return. No listening, no loop, no conch. |

One-shot rules:
- Still write the full text answer. Speech is an extra channel, never a replacement.
- Speak a spoken-shaped version: two or three sentences, no code, paths, markdown, lists or URLs. For a code answer, speak the gist.
- Multi-part: `turns` with `say` verbs only (no `ask`), so parts pipeline without dead air.
- Don't ask whether to speak; the trigger already said so.

## Agent skills (Matt Pocock pipeline) — global config

The `## Agent skills` config that `to-spec`, `to-tickets`, `triage`, `wayfinder`, `code-review` and `ask-matt` expect. Set globally — do **not** run `setup-matt-pocock-skills` per repo; a project's own CLAUDE.md overrides only if that repo genuinely tracks work elsewhere.

- **Issue tracker:** local markdown under `.scratch/<feature-slug>/`, not GitHub/GitLab.
- **Triage labels:** canonical defaults (label string = role name, no remapping).
- **Domain docs:** terms live in the `## Terms` section of the repo's `AGENTS.md`, and decisions in `docs/adr/` at the repo root. Wherever a skill reads or writes `GLOSSARY.md` (or `CONTEXT.md`), use that Terms section instead, in its one-line-per-term form; this line overrides `domain.md`. ADRs follow `r2-adr`, not `domain-modeling`'s `ADR-FORMAT.md`.
- Full conventions (richer than this summary): `~/.agents/skills/setup-matt-pocock-skills/{issue-tracker-local,triage-labels,domain}.md` — read only when doing pipeline work.

## Terms

- **Extracted state**: the section auto-handoff appends to an auto handoff, listing exact details (files, failed calls, recent calls, todos, SHAs and URLs) copied from the transcript by `skills/r2-handoff/scripts/extract.py`, no LLM.
- **skills lock**: a repo's committed `skills-lock.json`, the skills CLI's record of the third-party skills it restores. This repo and each overlay keep their own.
- **external skill**: a third-party skill installed from someone else's repo rather than owned in `skills/`; it lives only in `~/.agents/skills` and a skills lock.
- **external patch**: `<root>/patches/<skill>.patch`, a committed local edit to an external skill that `node install.ts --externals` reapplies after restoring the skill.
- **visual critic loop**: the `visual-critic-loop` skill: a builder fixes what an isolated, no-code critic finds in screenshots, round after round, until a stop rule fires (nothing serious left, a plateau, or 4 rounds).
- **planted fault**: a visual defect (overlap, low contrast, misalignment, broken layout, clipped label) injected by script into a good page at a known box, so a critic's hit or miss is counted rather than judged.
- **superseded note**: a basic-memory note whose whole subject moved on, kept as history with `superseded_by: <New Title>` in its frontmatter and a `superseded_by` relation, while its successor carries `- supersedes [[Old Title]]`. dream's memory pass skips it and `bm_search` with `filters={"superseded_by": null}` hides it.
- **audience**: who will hear generated speech, declared to r2-tts as `me` (Joseph: a not-Joseph voice, Harper), `others` (Joseph's cloned voice) or `both` (two tracks, the likelier audience's the default).
- **hero**: pr-viz's one picture of a PR's idea, drawn in a fixed frame (title, subtitle, repo#PR badge) as a 1920×1080 still and a ≤ 6 s GIF; the GIF sits under Why in every PR body.
- **tour**: the story in a hunk review's `order.json`, a sentence per step over hunks named by their spoken IDs, shown on the review page and printed as a PR body's changes walkthrough.
- **comparison**: a page-compare-viz run kept in `~/.agents/state/page-compare-viz/<name>/`: `compare.json` names its sources (each a URL or file), the page path and heading pairs; the viewer's Setup edits it through `compare.ts serve`.
- **effort**: a Wayfinder map's folder (`map.md` and `issues/`); wayfinder-viz makes one live page per effort.
- **turn**: whose move a Wayfinder ticket is, you or an agent, stamped with the time on its `Timeline:` line by `wayfinder.ts turn`.
- **build ticket**: a Wayfinder ticket with `Type: build`, added once the build's order is decided so the map runs through to its PRs.
- **stills engine**: read-video-locally's way to see a video without mlx-vlm (the default off the Mac, `--engine stills` on it): transcript-chosen ffmpeg stills, each read by an Ollama vision model via read-image-locally, then answered from transcript and notes.
- **private run**: `--private` on read-image-locally or read-video-locally: nothing derived from the media stays on disk, and a failure says to retry with `--claude`, never to Read the file.
