---
name: recall
description: "Searches past Claude Code and Codex chats by meaning, by exact phrase or term, and by date or machine, plus what was on screen in recordings and any other recall store with no skill of its own. Use for \"we talked about this\", \"last time\", \"did we already\", \"find that session\", an exact error, name or quote to find in past chats, a date-bounded one (\"last week\", \"in October\"), one from a machine (\"on the PC\", \"on the Mac\"), why an earlier decision was made when memory has nothing, or something seen or screen-shared (that dashboard, the error, the MR I had open). Meeting speech: use steno."
compatibility: Needs uv; the search index is built by the recall retinue member on each machine.
rascaltwo-ai-setup:
  kind: skill
  personal: true
  state: false
  integrates:
    basic-memory: the home PC's machine note (paths, hostnames, home lab)
    retinue: the recall member's index, built on both machines
  requires:
    commands: [uv]
---

# recall

recall (`~/retinue/members/recall`) is a local search over the user's data by meaning and keyword at once, on the Mac and on the home PC alike: each machine indexes what it owns and keeps a copy of the other's, so a search on either covers both machines' chats, transcripts and screens. It holds **stores**; some have their own front door, and this skill is the door for the rest.

On the PC, run it from the retinue checkout named in the home PC's machine note in basic-memory (`bm_search` for "home PC machine reference"; section "For ai-setup's personal skills"): read `~/retinue/members/recall/recall.py` below as that checkout's `members\recall\recall.py`, through `uv run --quiet --script`.

```sh
~/retinue/members/recall/recall.py stores        # every store per machine, with doc and chunk counts
```

| Store | Front door |
|---|---|
| `steno` | the `steno` skill (`steno search --meaning`): it adds `@mm:ss`, speakers and the record to `render` |
| `sessions` | this skill |
| `frames` | this skill: what was on screen in a recording |
| anything else | this skill: search it with `--store <name>` and read what comes back |

## Past chats: the `sessions` store

Every Claude Code and Codex chat on **the Mac and the home PC**, one doc per session file (a subagent's transcript is its own doc; `meta.parent` names its session). What is indexed is the user's prompts and the assistant's prose; tool calls, tool output and thinking are left out, so search for what was *said*, not for a command's output. Each hit's `machine` is the machine that held the chat (the Mac's or the PC's hostname, as listed in the home PC's machine note in basic-memory), and its `doc` is a path under that machine's home. The file is at `~/<doc>` when `machine` is the one you are on, else at `~/.cache/recall/peers/<machine>/<doc>`, a mirror of the other machine's chats. A scheduled job (`com.recall.sessions` on the Mac, `recall-sessions` on the PC) syncs every 15 minutes, the other machine's only while both are awake, so the last few minutes of chat may be missing, and a hit can be the conversation you are in now.

```sh
~/retinue/members/recall/recall.py search "why steno embeds newest first" --store sessions -n 10 --json
```

Phrase the query the way the user remembers the moment, not as keywords. A search takes about 10 s. Each hit carries:

- `doc`: the session file, relative to its machine's `$HOME`; `machine` says which
- `chunk.turn`: index of the matching turn (the first of its exchange)
- `meta`: `tool` (`claude`/`codex`), `session` (the UUID), `cwd`, `started`
- `text`: the matching passage, a prompt with its replies

Narrow a search with options; they cut before the top `-n`, so `-n 10` returns 10 matches:

| Option | Does |
|---|---|
| `--since D`, `--until D` | the session started in that range: `2026-10-01`, or `7d`, `2w`, `12h` ago (UTC); `--until` takes in its whole day; a doc with no date drops out |
| `--machine M` | `mac`, `pc` or a hostname |
| `--per-doc N` | passages per session: the best, then its latest, then the rest by score; `sessions` defaults to 2, other stores to 1 |
| `"a phrase"`, `AND`, `OR`, `NOT`, `word*` | exact phrase, boolean and prefix in the keyword ranking; capitals only; terms with no operator between are OR'd, `NOT` binds tightest, then `AND` |

`sessions` returns the best and the latest passage per session by default: the best may be a first proposal and the latest a reversal, so for what was decided, trust the later turn. Phrases, `NOT` and `AND` rank the keyword side only, so add `--mode keyword` when every hit must contain them.

A hit is a passage; widen it in steps and stop at the first that answers:

1. The hit's `text`.
2. Turns around it, `K` either side (default 3), each with its `i`: `uv run --quiet --script ~/retinue/members/recall/sessions.py turns <that file> --around <chunk.turn> --window K`, JSON `[turns, meta]`.
3. The whole session, when the turns around don't settle it: the same command without `--around`; `turns[chunk.turn]` is the hit.

Answer with the session's date and `cwd` and what was concluded there, and offer the reopen command: `cd <cwd> && claude --resume <session>`, or `codex resume <session>`.

Several hits from one session are one finding. When the meaning search misses, try an exact search: `--mode keyword` with the name, error text or `"exact phrase"`; then, if nothing fits, say plainly that no past chat matches; a chat from any machine but these two is never in this store. When a chat you expect is missing from the results, read [`reference/troubleshooting.md`](reference/troubleshooting.md).

## What was on screen: the `frames` store

When the question is about something seen or screen-shared in a recording (that dashboard, the error, the MR I had open), read [`reference/frames.md`](reference/frames.md): it holds the search, the frame pull across machines, and when to stop.
