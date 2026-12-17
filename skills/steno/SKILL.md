---
name: steno
description: "Gets the transcript of a screen recording or meeting already in the steno catalog, instead of re-transcribing. Use when the user wants a recording, meeting, or call's transcript, summary, action items, or \"what was said\", to find the meeting where something was discussed, and before transcribe-media on watched-root files. Not for files outside the catalog, or for what was shown on screen rather than said (recall)."
rascaltwo-ai-setup:
  kind: skill
  personal: true
  state: false
  integrates:
    basic-memory: the home PC's machine note (paths, hostnames, home lab)
    retinue: the steno member's catalog in ~/steno-data
  requires:
    skills: [transcribe-media]
---

# steno transcripts

`steno` already transcribes every recording under its watched roots, automatically, on both
machines. **Ask it before transcribing anything yourself** — a 40-minute meeting it has already
done costs one command and no GPU; re-transcribing costs ~6 minutes and produces a second copy
of a transcript that already exists.

`steno` lives at `~/retinue/members/steno/steno.py`, and its catalog lives in a SEPARATE data
repo at `~/steno-data`. Without `STENO_DATA` it looks for `records/` next to the code and fails
with "no records directory". Run every command with this prefix, written `steno` below:

```sh
STENO_DATA=~/steno-data python3 ~/retinue/members/steno/steno.py <command>
```

(The launchd job `com.steno.sweep` is the source of truth for both paths if they move again:
`launchctl print gui/$(id -u)/com.steno.sweep | grep -E 'arguments|STENO_DATA' -A2`.)

## The rule

**Under a watched root → ask steno. Outside → use `transcribe-media`.**

Watched roots are listed in `~/retinue/members/steno/config/<machine>.json` — read them there
rather than trusting a list here. Most recordings (meetings included) are on the PC, not the Mac. You do not need to check
by hand — `steno render` tells you (exit code 4) when a file is outside them.

## Getting a transcript

```sh
steno render "/path/to/recording.mkv" --format txt
```

`render` takes **the media file itself** — you do not need to find the record. Formats: `txt`
(default), `srt`, `vtt`, `tsv`. Output goes to stdout; redirect it to a file if you want one.
Nothing derived is ever stored, so regenerate freely.

### Exit codes — branch on these, do not parse the message

| Code | Meaning | What to do |
|---|---|---|
| `0` | transcript on stdout | use it |
| `3` | watched, not transcribed **yet** | tell the user it is still going and offer to check back — the Mac sweeps every 60 s, the PC hourly |
| `4` | outside every watched root, or ignored | steno will never do it; use `transcribe-media` |
| `5` | failed 3× and was set aside | tell the user; `steno retry` requeues. Usually means the file genuinely has no audio track |

**Never fall back to `transcribe-media` on exit 3.** That file is queued; transcribing it
yourself duplicates work steno is about to do anyway.

**Never hand-run a sweep.** There is no lock file, so a sweep you launch yourself runs beside the scheduler's own: two GPU jobs and two writers on one git repo. When a queued file (exit 3) must be ready sooner, or a sweep must be started or restarted, read [`reference/scheduler.md`](reference/scheduler.md): it starts a pass through the scheduler instead.

## Finding the recording the user means

```sh
steno recent -n 10     # newest recordings, newest first
```

Ordered by when the recording was *made*, not when steno got to it. Use this for
"the meeting I just had" — then `render` the path it prints.

**`recent` lists THIS machine's recordings only.** The PC's records are synced into
`~/steno-data/records/<pc hostname>/<drive>/<path>.json` (the hostname and an example path are in the home PC's machine note in basic-memory (`bm_search` for "home PC machine reference"; section "For ai-setup's personal skills")), and
`recent` on the Mac never shows them. For those, and for "everything since date X", use
`search` and `recordings` below.

To find one by what was said, or by date — across **both machines**, including recordings
whose media only the other machine holds:

```sh
steno search "when is the budget due" --meaning  # by topic: start here
steno search "budget friday"                  # every word, as a word prefix
steno recordings --since 2026-09-01 --until 2026-09-07
steno recordings --machine <pc hostname> --status has-speakers
steno transcript "<record from either list>" --json
```

**Search by topic with `--meaning` first.** It runs recall (`~/retinue/members/recall`):
meaning and keyword together, ranked by the passage that matched, printed with its `@mm:ss`.
Phrase the query the way the user remembers the moment ("who owns the test plan
spreadsheet"); on the eval sets it ranks the right meeting first 60–82% of the time. Plain
`search` requires every word to appear, so it misses paraphrases: use it for an exact name,
term or quote. `--meaning` works on the Mac and on the PC, over both machines' recordings,
refuses `--machine`, and covers recordings already embedded: each machine embeds what its
sweep just transcribed, and the other machine's arrive with its copy, refreshed every 15
minutes while both are awake, so a brand-new meeting from the other machine can lag that
long. If it errors (Ollama down), fall back to plain `search`.

`search` and `recordings` print the record (relative to `records/`) to pass to
`transcript`. `transcript --json` gives every line with its index, start/end seconds, text
and speaker (`{name, source, score}` or null — `source: "voice"` means probable), which is
the form to read when you need timestamps or who said what. Add `--json` to `search` and
`recordings` for the same data as JSON. The first call after a lot of new records can take
a while (it refreshes a search index); later ones are fast.

## Checking state

```sh
steno status       # queue, failures, sync health
steno progress     # how much is left, on BOTH machines
```

`progress` matters when a large backlog is draining: if a recording is queued behind thousands
of others, say so rather than implying it will be ready shortly.

## What steno deliberately does NOT do

- **No automatic speaker names.** Most transcripts are one stream of text with no "who said
  what". A line prefixed `[Name]` is one a person named in review; everything else is
  unknown, even where steno has grouped the voices. Do not invent speaker labels.
- **No summaries, tagging or action-item extraction.** That is your job, from the transcript.
  steno stores a verbatim record and nothing else, on purpose.

## Do not

- Do not edit records by hand. They are the catalog's only copy of a transcript.
- Do not add or remove watched roots or ignore patterns without asking the user.
