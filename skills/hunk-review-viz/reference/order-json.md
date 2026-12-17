# order.json

The reading order and the story for one review, written in the page folder (`review.ts dir <name>`). Read this when you write or change `order.json`: its shape, the `tour`, `lookHere` and `pr`.

## Shape

`{ "pr": { "repo": "<owner/name>", "number": <n> }, "lookHere": { … }, "commits": [ { "match": "<commit subject>", "repo": "<label>", "why": "<one line: why read this now>", "files": [ { "path": "…", "why": "…" } ] } ], "tour": [ { "hunks": ["<hunk ID>"], "say": "<one to three sentences>", "lines": [[<from>, <to>]] } ] }`

The shape is `OrderFile` in `template/contract.ts`.

## Fields

**`tour`** is the story, one step per thing to understand, in the order you'd explain it. The page shows each step's sentence, numbered, above its first hunk. **Follow the data**: start where the change is triggered, then open what it calls, and name the next thing so the reader has something to land on. Plain written English: what the code does, then why it matters. Say reuse ("the same check as before"), and make code copied into several files one step. `lines` cuts a long hunk into several steps by new-file line ranges. Every production hunk belongs to a step, imports aside.

**`lookHere`**: the four lines a reviewer reads before the diff, each naming files or functions, never a summary. `start` (the one place to start reading), `skip` (what to skim or skip), `unsure` (what you doubt), `feedback` (the question for the reviewer). Leave out a line with nothing true to say. r2-pr's Where to look uses `start` for a one-commit PR, and the other lines only when they change how someone reviews.

**`pr`** (optional): the GitHub repo and, once it exists, the PR number, for links in the printed tour (SKILL.md step 7).
