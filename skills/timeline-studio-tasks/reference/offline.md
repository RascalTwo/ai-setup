# Offline, failures and signing

## Writes: when `outbox.py` exits non-zero, and how writes are signed

`outbox.py send` sends anything still queued first, then this batch, and stamps an `at` on each command so late delivery keeps the real time. When the service can't be reached it keeps the batch in `~/.agents/state/timeline-studio-tasks/outbox/` and exits 2: tell the user once ("Timeline Studio is down: queued N changes to `<task>`") and carry on with the work. Queued batches go out on the next write; run `outbox.py flush` at the start of a session that will write. Exit 1 is a rejection (a 4xx): the command itself is wrong, so fix it rather than resend; a rejected queued batch is set aside as `*.rejected.json` beside its `*.error.txt` for the user to look at.

The outbox signs every write itself (`x-timeline-by: claude/<first 8 of the session id>`, or `codex/<first 8 of CODEX_THREAD_ID>`; `TIMELINE_BY` overrides), fixed when the batch is queued so a later flush by another session keeps its author. A call sent any other way (e.g. `POST /api/save`'s version stamp) sends `x-timeline-by: $(python3 -I outbox.py by)`; never invent a spelling.

## Reads: when `plan.mjs` can't reach the service

When the service can't be reached `plan.mjs` answers from that copy and exits 2, with the queued changes laid on top (`applied`: `replayed` through the plan's own `commands.js`, or `statuses` for just the tasks they touch). **Lead such an answer with its age**: "Timeline Studio is down; from the plan as of <asOf>: …", and name what's still pending. Exit 1 means nothing has been read yet to fall back on: say so. The copy is for answering; every write still goes through the outbox.
