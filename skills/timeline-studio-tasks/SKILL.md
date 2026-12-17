---
name: timeline-studio-tasks
description: "Reads and writes the user's Timeline Studio task plan, and records its own work there so it survives the session. Use when they state something to do, defer it (\"later\", \"remind me\", \"waiting on\"), ask what's next/ready/blocked/due, or finish or abandon work."
compatibility: Needs node and python3 for its scripts, and a reachable Timeline Studio with an API token.
rascaltwo-ai-setup:
  kind: skill
  personal: true
  state: true
  deletion-policy: retain
  integrates:
    timeline-studio: the plan's HTTP API, read and written with a token header
  requires:
    manual: [timeline-studio]
---

# Timeline Studio — the user's plan

**This skill holds only what the served documentation cannot**: where the plan is
on this machine, and the policy for it. Everything about *how* to drive a plan is
published by the plan itself and is not repeated here, because a second copy is a
copy that goes stale without anyone noticing.

## Where the plan is

`~/.config/timeline-studio/config.json` — `{ "base": ..., "page": ..., "token": ... }`.
`base` is the API and `page` the web UI. Read them from that file, never type one from
memory. When the file has no `base` or `page`, the default is the public instance,
`https://timeline-studio.rascaltwo.com` (code: RascalTwo/timeline-studio, at
`~/Desktop/Desktop/Code/timeline-studio`). A machine that reaches the service another way (a
private network, say) puts that address in `base` and `page` instead, and nothing else
changes. The token has no default. A local stack (`scripts/local-up.sh`) is for
developing the tool, never for the plan.
Deliberately outside this repository: the token is the whole credential, so it
must not be somewhere that can be committed. Send it as an `x-timeline-token`
header and keep it out of URLs, logs and commits. If the file is missing, ask for
the share link; the token is the part after the `#`.

## Where the reference is

**`<base>/api/openapi.json`** — the API's own schema: every route, every command, and
what every field means. Read it before writing; it is held to the code by tests. Its
description links whatever else the plan serves.

## Writing: through the outbox

**Every write goes through `outbox.py`** (beside this file): `python3 -I outbox.py send < batch.json`, where the batch is the body `/api/commands` takes. Run `outbox.py flush` at the start of a session that will write. When `outbox.py` exits non-zero (2: the service is down and the batch is queued; 1: a rejection), or you sign a call by hand, read `reference/offline.md`.

## Reading: live, or the last copy

**Answer plan questions through `plan.mjs`** (beside this file): `node plan.mjs ready` (what could start now), `all` (every task with its status), `plan` (the document), `task <id>`. Live, it sends anything queued first and keeps a private copy of what it read. When it exits non-zero (the service can't be reached), read `reference/offline.md`: the answer comes from that copy and leads with its age. Every write still goes through the outbox.

## Capture is the job

The plan is only worth reading if it is complete, and it is only complete if
things land in it when they are said. When the user mentions work — in passing,
as an aside, as a complaint — add it. Do not wait to be asked and do not batch it
to the end of the session.

Add it even when it is vague. A badly-named task that exists beats a
well-specified one that never got written down, and a label is cheap to fix.
Confirm in a few words that name the task's Project and For ("Added `x`: Project Garden, For Agent"), and carry on. When either one is a guess, make that line a question ("Project Garden, For Agent: right?") and correct the task on their answer.

**For says who does the work: set it on every task you add.** The plan fills an omitted For with its first value, `Joseph`, which claims the user will do it. `Agent` when an agent will implement it: they asked you to build or fix it, or it is code, research or writing an agent would take on. `Joseph` for what only they can do: a decision, a conversation, something physical, their sign-off. `Meeting` for a fixed time with other people. Every Agent task also gets `noQueue: true` (see Recording your own work).

**Choose every channel value from its `desc`.** Each value in the plan's `colors`, `shapes`, `borders` and `lanes` may carry a `desc`, the user's own note on what it means and when a task gets it. Read them before you pick, and let a `desc` outrank what the label suggests. Project is the work the task belongs to: the value whose `desc` (or, without one, label) fits the repo or topic at hand. A value with no `desc` that nearly ties another is a guess, and a guess gets the question above.

**Adding without asking is allowed and intended.** `refinedAt` is what makes it
safe: it means *the user has read this and agreed*, they sweep what they never
refined, and that is the system working rather than a mess. Which is also why you
never send `setRefined` — self-certifying turns their sign-off into a rubber
stamp, and `/api/ready` gates on it, so an agent that refines its own work can
declare its own work ready.

If an edit of yours drops a sign-off, say so. Do not quietly restore it.

## Recording your own work

**The plan never leaks into a repo.** Never name or link a Timeline Studio task (its id, label, or the plan itself) in code, comments, commit messages, PR or issue text, or docs. Those are read by people who can't see the plan; say what the later work is instead ("until failures are made loud").

**Anything you work on: start it before the work and finish it after.** Starting is your
claim on the task, and a task started and never finished is how a dead session leaves a
trail instead of a silence. The commands for it, the time formats and the units are in the
spec; use what it says rather than what this file remembers. **Log progress as a comment,
not in the description** — the spec's docs say why.

**Decompose only what could outlive this session, or what the user pins for
later.** Work that finishes inside one session gets start and finish on their
task and nothing else. No step-by-step: eight sequential rows is a list drawn in
a graph tool, and the graph is what this is for. How fine to go beyond that is
your judgement — write what a future session would need to resume, and stop.

**Your own tasks get `shape: "agent"` and `noQueue: true`.** Agent is the one shape for machine work: it says a machine made or does this, and it is how they filter and sweep them. In Kelpie's projects, Kelpie picks up Agent tasks that are todo, or paused with no Kelpie history; one you have started is left alone, so start your own task before you work on it. `noQueue` keeps your days out of their capacity, because a lane rations working time and your work is not queued behind theirs. Give them the same Project colour as the work they belong to. Their task depends on yours, never the reverse.

**Never touch the label, description or duration of a task they refined** to make
your decomposition tidy — each of those silently clears the sign-off, with no
event and no log line.

**In-flight work is not yours to take.** A task that has started and not finished
may belong to a session that is still running. Resume it only
deliberately, and say that you are.

## Estimating

When estimating agent work or recording its actual duration, read `reference/estimating.md`.
