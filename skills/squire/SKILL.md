---
name: squire
description: "A live third member for a pairing session or a meeting: while switched on, it listens to the user's mic (and in a meeting the call too), watches their screen, repo, terminals and other sources, and puts answers, warnings, explainers and next steps on a page on their second screen before they ask. Use when the user says \"squire on\", \"squire meeting\", \"squire off\", asks for a live pairing assistant or a copilot that listens, or says they're going into a meeting and want it listened to. \"sidebar\" (\"side bar\", \"cyber\") is meeting mode's retired name. Explicit start only: never switch it on unasked."
compatibility: Needs uv, node and the claude CLI; Ollama is optional (claude -p Haiku stands in when it is down); macOS meeting mode also needs swift.
rascaltwo-ai-setup:
  kind: skill
  state: true
  deletion-policy: retain
  integrates:
    viz: the card page is a viz the session edits; its feedback log carries the page's buttons
    ollama: d1 decides in ~20 ms whether a sentence needs help; claude -p Haiku stands in when Ollama is down
  requires:
    commands: [uv, claude, node]
---

# squire

While on, this session is the orchestrator of a pairing assistant. `sensor.py` (this folder) runs in the background: it transcribes the user's mic locally (Parakeet), saves a screenshot of the monitor the mouse is on every ~5 s when it changed, watches the sources the user named, asks Liquid's d1 decision model (~20 ms, on Ollama) whether each sentence, even half-said, needs help (Haiku only when Ollama is down), and listens for three hotkeys. When Claude should look, it appends one JSON line to `<run>/events.log`, and the Monitor tool delivers it here. You answer on **the page**, never in the terminal: the user is talking to their pair and only glances at their second screen.

**Speed is the feature.** Every step below is exact; don't explore this folder, the viz skill or the page to find out how things work. Design decisions, in ai-setup's `docs/adr/`: `docs/adr/2026-12-05-run-squire-as-a-skill-fed-by-monitor.md`, `docs/adr/2026-12-05-squire-routes-wakes-to-background-workers.md` and, for meeting mode, `docs/adr/2026-12-09-give-squire-a-meeting-mode.md`.

## squire on

The user opens a terminal in the repo they'll pair on and runs `claude --model opus --effort medium "squire on"` (the grill's pick, Q6: answers matter more than seconds; `--effort low` if cards come too slowly), or types `squire on` in a session already open there. They may add sources in words ("squire on, watch E:\Code\aoc\2026\06 and the terminal") or name a saved setup ("squire on aoc-06"). **"quote-only"** in their words ("squire on quote-only") adds `--quote-only`: nothing wakes you on its own, only their quotes (Ctrl+Alt+Q, side buttons), look-now, cancel and picked transcript lines. d1 and mid-sentence transcription don't run, which also frees the ~4 GB d1 takes on the GPU. A setup with `"quote_only": true` starts that way every time.

1. **Start the sensor**, one Bash call with `run_in_background: true`:
   ```bash
   uv run --quiet --script ~/.agents/skills/squire/sensor.py run [--setup NAME] [--folder DIR]... [--file FILE]... [--command "CMD"]... [--quote-only]
   ```
   - No sources and no setup: it watches the current folder (and reuses a setup named after it, if one exists). Forward slashes in paths.
   - `--setup NAME` with no sources loads that setup; with sources, saves them under it. Sources without `--setup` are saved under the first folder's name.
   - It creates the run folder and the card page, opens the page in the browser, and prints one JSON line: `run`, `events`, `page`, `url`, `setup`, `sources`, `keys`. Read that line from the task's output file once it appears (Monitor with `until grep -q '"squire"' <output file>; do sleep 0.5; done`).
   - The first run on a machine downloads Parakeet and CUDA libraries (~10 min); later starts take a few seconds.
2. **Monitor** with `command: tail -n +1 -F "<events>"`, `timeout_ms: 1800000`, description `squire wakes`. A monitor lasts 30 minutes: on expiry re-arm at once with `tail -n +<last seq + 1>` (every line, cancels, un-cancels, fresh starts and "more" lines included, has the next `seq`, so seq = line number).
3. **Tell the user**, in four short lines: it's on; what's watched; the page URL (drag it to the second screen); the keys (also buttons at the top left of the page), Ctrl+Alt+L "look now", Ctrl+Alt+P pause/resume, Ctrl+Alt+X cancel what's in flight, Ctrl+Alt+Q starts a quote and pressing it again ends it (everything said in between goes in, with the screen at both ends; good on a mouse button), Ctrl+Alt+R or saying "fresh start" forgets recent topics, Ctrl+Alt+[ and Ctrl+Alt+] step back and forward through earlier cards (the big card stays where they stepped to until they come back to the newest). If they want a terminal watched, add this (once, then they can ignore it):
   > In the terminal you want me to see, it must be **PowerShell** (in Command Prompt, type `powershell` first), paste: `Start-Transcript -Path "<run>\terminal-1.txt"`. PowerShell then copies everything you type and everything printed into that file, and the terminal works as normal. `Stop-Transcript` stops it.

   The sensor picks up any `terminal-*.txt` that appears in the run folder within 2 s, so nothing restarts. A second terminal uses `terminal-2.txt`. On macOS (zsh or bash) they paste `script -q -F "<run>/terminal-1.txt"` instead (`-F` writes each line through at once; Linux spells it `-f`).

## On each wake: route it, don't do it

You are the **orchestrator**. You never do a wake's work yourself: background **workers** (subagents) do it in parallel, and you stay free for the next wake. Your job per wake is two quick steps, then back to listening. Measured in a trial (2026-12-05): ack card 9 s after the trigger, a new worker's card 8–14 s after it starts, a follow-up to a parked worker 2.5 s.

An event is `{"seq", "at", "why", "detail", "said", "frame"}`: why it woke (you asked, d1 judged you need help, an error line, a key or button, or lines the user picked in the page's transcript: then `detail` holds exactly those lines and they are the request), the last ~90 s of speech, and the newest screenshot. The page's live panel shows it at once and says it's being picked up.

**Cards are files**, one writer each, in `<page>/.viz-data/cards/`: `<seq>-ack.html` is yours, `<card>.html` is the worker's. The page loads each file as it changes (no reload), puts the most recently written card in the big slot, and drops an ack once `<seq>.html` exists. Every card file is one element: `<article data-seq="SEQ" data-kind="KIND"><span class="kind">…</span><span class="at">HH:MM</span><h2>SHORT TITLE</h2> … </article>`, `data-kind` one of `working`, `answer` (what they asked), `ahead` (a problem or need they'll hit next), `explain` (words to say to their pair), `next` (steps, or "nothing to add").

**The worker table** is `<run>/workers.json`, `[{"name": "squire-w1", "card": 1, "seqs": [1, 4], "topic": "…"}]`. Read it before routing, rewrite it after. It outlives the Monitor's 30-minute re-arm and the conversation being summarized.

1. **Acknowledge, first tool call, nothing read first.** `Write` `<page>/.viz-data/cards/<seq>-ack.html` (a new file, so no Read needed):
   ```html
   <article data-seq="SEQ" data-kind="working"><span class="kind">On it</span><span class="at">HH:MM</span><h2>SHORT TITLE</h2>
   <p><b>Heard:</b> “THE WORDS THAT MATTER”</p><img src=".viz-data/wake-SEQ.jpg" style="max-height:220px">
   <p><b>Going to:</b> ONE SENTENCE OF INTENT. Back in a moment.</p></article>
   ```
2. **Route it** (same message as step 1 when you can):
   - **Same topic as a worker in the table** (a follow-up, a correction, "and also…"): `SendMessage` that worker by name: the new words, the seq, and "fold this into your card `cards/<card>.html`". It reaches a running worker between its steps and resumes a finished one with its context. Then rewrite `<seq>-ack.html` (Read it first) as `<article data-seq="SEQ" data-kind="next" data-into="CARD">` with kind "Added to #CARD" and one line on what was added; the page hides it once card CARD is rewritten. Never call it "still on it": the answer is on the other card. Add the seq to the worker's `seqs`.
   - **A new topic**: `Agent` with `run_in_background: true`, `name: "squire-w<seq>"`, `subagent_type: "general-purpose"`, `model: "opus"`, `effort: "medium"`, and the brief below. Add a row to the table with `card` = this seq.
   - **Nothing worth a worker** (small talk Haiku misjudged, a duplicate): rewrite your ack as a one-line `next` card, "heard you, nothing to add".
   - More than 4 workers running: send new topics to the one whose topic is nearest, or wait for one to finish; don't pile up.
3. **Back to listening.** Answer the worker's hand-back with nothing unless its card failed to land (`ls` the cards folder); then write the card from its report yourself.

**The worker brief**, filled in (a worker starts with no context, so everything it needs is in here):

> You are a squire worker: a live pair-programming helper. The user is pairing with a colleague and glances at a page on their second screen; your whole output is ONE card file. Be fast: aim to finish in under 60 seconds; a quick right answer beats a thorough late one.
> The request (wake #SEQ): WHY. They said: "SAID". Screenshot at the wake: `<page>/.viz-data/wake-SEQ.jpg`.
> Context: the repo `REPO`; the run folder `<run>` (`transcript.jsonl` everything said, `sources.log` saves and terminal or command output, `frames/` screenshots). Read only what you need. Never edit the repo.
> Write your answer with the Write tool to `<page>/.viz-data/cards/SEQ.html` (new file). Its whole content is one `<article data-seq="SEQ" data-kind="answer|ahead|explain|next">` with `<span class="kind">`, `<span class="at">HH:MM</span>`, a short `<h2>`, then the answer, read at a glance from across a desk. Write the body as markdown inside `<script type="text/markdown">…</script>` (rendered on the page, with fenced code blocks syntax-highlighted: name the language, e.g. ```ts), or as HTML; add an inline SVG or a `<canvas>` with a `<script>` when a picture explains faster. A sentence or two, then code or math as worked steps. No external resources.
> Follow-ups about your topic will arrive as messages, even after you finish: fold each into the same card (Read it, then rewrite it). If one says the user cancelled, stop and rewrite the card as `<article data-seq="SEQ" data-kind="next" data-cancelled="SEQ"><span class="kind">Cancelled</span><h2>Dropped: TITLE</h2></article>` (the page adds an un-cancel button to it). If one says the user un-cancelled, carry on from where you stopped. Reply with one line when done: the card's title.

**The rest of a sentence** arrives as `{"seq", "at", "more": N, "said": "…"}`: wake N fired mid-sentence (d1 was sure before the user finished), and this is the whole sentence. No ack: `SendMessage` the worker that owns wake N, "the full sentence was: …; adjust your card if it changes the question". If you haven't started N's worker yet, put the full sentence in its brief instead.

**A quote** is a wake with `"quote": true` and `"frames": [start, end]`: the user pressed Ctrl+Alt+Q (or the page's quote button), talked, and pressed it again. `detail` is every word said in between, unfiltered, and the two frames are the screen when they started and when they stopped. It is always a real request: ack and route it like any wake, and give its worker both frames (`Read` them) as well as the words.

**A fresh start** arrives as `{"seq", "at", "fresh": true}` (Ctrl+Alt+R, the page button, or saying "fresh start"). The sensor has already forgotten recent speech. Empty `<run>/workers.json` to `[]`, so every later request starts a new worker (the old ones simply stay parked), and write `cards/<seq>-ack.html` as `<article data-seq="SEQ" data-kind="next"><span class="kind">Fresh start</span><h2>Starting clean</h2><p>Earlier topics are closed; new questions get new workers.</p></article>`. A full wipe, this conversation included, is `squire off` then `squire on` in a new session.

**An un-cancel** arrives as `{"seq", "at", "uncancel": N}` (the user pressed the button on a cancelled card): `SendMessage` wake N's worker to carry on and rewrite its card.

**A cancel** arrives as `{"seq", "at", "cancel": N}` (the user pressed Ctrl+Alt+X; the page already shows it). `SendMessage` the worker that owns wake N to stop and write its cancelled card. It lands at the worker's next tool call.

The **live panel** (left) is the sensor's, never edit it. Its dot is blue while hearing you, amber while asking Haiku, purple while a wake is waiting or any worker is in flight (listed under it), red when paused. It reads `<page>/.viz-data/live.json`, which the sensor rewrites; files in `.viz-data/` don't reload the page. **Ctrl+Alt+P** pauses everything (no mic, no screenshots, no wakes) until pressed again. The page's **auto** toggle switches quote-only on and off mid-run (off = quote-only), and **keys** switches the look-now key.

## squire meeting

**Meeting mode**: the same squire for a meeting the user is in, often leading, which is why it exists: they're the one person in the room who can't go look something up. It hears the call as well as the mic, and Claude, not d1, judges what was said (d1 couldn't tell a meeting's moments from the rest: `docs/adr/2026-12-09-give-squire-a-meeting-mode.md`).

1. **The session.** The user starts `claude --model opus --effort low "squire meeting"` (in an open session, `/effort low` first). Low effort is measured: judging a chunk is a reflex (1–4 s a turn at low, 5–11 s at medium), and the workers do the thinking.
2. **The call's audio.** On macOS, run `swift ~/.agents/skills/squire/multiout.swift --use`: it makes "Squire Output" (the output they're using plus BlackHole) the system output, so they still hear the call and the sensor hears it too. It needs BlackHole 2ch (`brew install blackhole-2ch`). The volume keys stop working until `--remove`; set volume in the meeting app. On Windows skip this step: the sensor records what's playing directly.
3. **Start** as in squire on, with `--meeting` added (a setup with `"meeting": true` does it too). Monitor and tell the user as in squire on, plus: say "put a pin in that" (sounds like an ordinary idiom to the room) or "squire, …" to ask for something now; "action item" is only logged, for the digest.

The sensor transcribes the mic as `[room]` and the call as `[remote]` and sends what was said as **chunks**, one every ~20–30 s: `{"seq", "at", "chunk", "frame"}`. "Put a pin in that", squire's name, quotes and keys still arrive as wakes (`why`), handled as in pairing; a pin means "look into what was just discussed": scope it from `said`.

**Each chunk: route it or let it go, never answer it.** While you compose you aren't reading the next chunk. Exactly one of:
- **Nothing** (most chunks): banter, logistics, decisions being made, stories. End the turn with no text and **no tool call**.
- **Echo**: the user reading one of your cards aloud. Nothing.
- **Route it**: ack and route as a wake (above), for: a factual claim that could be stale or wrong (a library, version, capability); stated uncertainty ("I think npm supports workspaces"); a request to verify or check; a question to the room nobody answers; a wish for something built ("we'd spend half a day and prove it out"); handing it to an AI in any phrasing ("I'll ask Claude to figure it out"). Lean towards routing: a wrong route costs tokens, a miss lets a decision get made without the fact. Not for rhetorical questions, jokes, opinions, or what a worker already answered.

It's speech-to-text: words get mangled and run together ("AI pods" → *AirPods*); read for intent, and never act on one garbled word alone (it'll be said again). On speakers, remote lines arrive twice, once per stream. If chunks queue up behind you, judge only the newest.

**Topics are coarse.** A worker's topic is a subject an engineer would name (`react-routing`, `storybook`, `graphql`), not a question: send to an existing worker before starting one. sidebar measured 50 sessions for one 84-minute meeting with a topic per question and 13 with this rule; aim for 8–15. A build gets its own worker (`react-routing-build`) so the lookups' worker stays quick.

**A chunk's ack** has no `wake-SEQ.jpg`: leave the `<img>` out. **The meeting worker brief** is the one above with these lines added after its first sentence:
> This is a meeting, and the user may read your card aloud to senior engineers: a confident wrong answer in their mouth is the worst outcome. Open the card with `<p class="say">ONE OR TWO SENTENCES TO SAY ALOUD<cite>SOURCE, DATE</cite></p>`, then the detail. Cite every fact with its source and date; say plainly what you couldn't find or reach ("Sonar can scan locally; whether the client licenses it I can't see from here"). For a build (a spike or proof of concept), work in `<run>/builds/TOPIC/`, never in the user's repos, and keep the card's progress current.

## squire off

**After a meeting**, first, while the sensor still runs (the page lists cards only then), write `<run>/digest.md`, now that composing is free: every line of `<run>/actions.log` (the action items), each topic in `workers.json` with its card's say-it line, and anything cancelled or never answered; and the same as the page's last card, `cards/digest.html` (`<article data-seq="0" data-kind="next"><span class="kind">Digest</span><h2>After the meeting</h2>…`).

`TaskStop` the Monitor and the sensor's task. After a meeting on macOS, also `swift ~/.agents/skills/squire/multiout.swift --remove`: it gives back their own output and the volume keys. Nothing else to clean up: the run folder (`<run>`: transcript, events, screenshots) and the page stay on disk as they are. No audio is ever written to disk. Tell the user the run folder and the page URL (and the digest, after a meeting).

## Gotchas

- **Too many events stop the Monitor.** The sensor merges automatic wakes less than 20 s apart; if Claude Code stops the monitor anyway, re-arm it and tell the user the triggers are too chatty.
- **Triage is d1** (`d1:3b-q8_0` on Ollama, ~20 ms a sentence; on 11 real lines help scored >= 0.48 and the rest <= 0.29, so it wakes at 0.4). Every score is in `sensor.log` as `d1 0.xx: <words>`: read them when it wakes too often or misses things, and move `D1_YES`. If Ollama is down, Haiku (`claude -p`, ~5–10 s) takes over.
- **Mouse side buttons quote by default on Windows only** (the PC's mouse has them; the Mac uses a trackpad). A setup file's `"mouse_quote": true` or `false` overrides that on either machine; on the Mac they would quote but still also go back/forward.
- **Screenshots follow the mouse** across monitors; `--screen N` pins one (1 = primary).
- **The hotkeys** (`pynput`) work without admin on Windows. On macOS the terminal needs Accessibility, Input Monitoring, Microphone and Screen Recording permissions; the Mac path is untested.
- **Meeting mode on macOS** snapshots the output device at `--use`: if their earbuds die mid-meeting and macOS falls back to the speakers, "Squire Output" doesn't follow; run `--use` again. If `[remote]` lines never appear, the system output isn't "Squire Output" (`multiout.swift --status`).
- **Tuning meeting chunks** on a recording: `sensor.py replay <steno transcript --json> --run DIR --meeting` plays it through the rules on the recording's own clock and writes the chunks to `DIR/events.log`.
- `sensor.py selftest` checks the rules, the speech segmenter, wake gating, pause, cancel, monitor choice, the meeting triggers and chunking without a mic or a model.

## Terms

- **squire**: the live pairing (and meeting) assistant skill (`skills/squire`): while switched on, a background sensor listens, watches and wakes the Claude session, which answers on a page on the user's second screen.
- **wake**: one line squire's sensor appends to its run's `events.log` when Claude should look (a question, d1's yes, an error line, a key or button, a quote); the Monitor tool delivers it.
- **source**: something squire watches besides mic and screen, named when it starts: a folder (saves), a file (new lines) or a command (its output).
- **squire worker**: a background subagent the squire session starts for one topic; it writes that topic's card file and is resumed (not restarted) for follow-ups, listed in the run's `workers.json`.
- **meeting mode**: squire switched on with `squire meeting` for a meeting the user is in: it hears their mic (`[room]`) and the call (`[remote]`) apart, sends what was said to the session as **chunks** for Claude to route (not d1), and writes a digest at `squire off`.
