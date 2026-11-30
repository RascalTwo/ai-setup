---
name: read-video-locally
description: "Understands what a video shows, locally, returning text (~0 vision tokens). Use for any question about a video file's content: what's in it, summarize this screen recording, what happens at 2:30, including silent demos; also scans every frame for barcodes and QR codes. Not for stills (read-image-locally), speech (transcribe-media), or finding which recording showed something (recall)."
rascaltwo-ai-setup:
  kind: skill
  state: true
  deletion-policy: delete
  integrates:
    crv: frame selection and on-screen-text index
    mlx-vlm: local video model (Apple Silicon only)
    ollama: lfm3-omni, the audio+picture engine, and the vision models that read stills
  requires:
    skills: [transcribe-media, read-image-locally]
    commands: [ffmpeg, uv]
---

Offload **video** understanding to local models so it costs ~0 Claude vision tokens instead of the
thousands a frame-by-frame native read would burn. Claude can't `Read` video; the best local video
model (Qwen3-VL) is vision-only and **cannot hear audio**. So the job is split on a shared timeline:

- **Whisper** hears the English voice → word-level timestamped transcript (the *spotlight*).
  Transcription is delegated to the **`transcribe-media`** skill (MLX Whisper, GPU-accelerated;
  falls back to the `openai-whisper` CLI if that skill isn't installed) — one speech-to-text engine, shared.
- **Qwen3-VL** (via mlx-vlm) sees the picture → reasons over timestamped sampled frames (the *eyes*).

The transcript is fed to Qwen3-VL as timestamped text, so "spoken X at 0:42" lines up with "frame at
0:42 shows Y". A vision-only model thus behaves like an audio+video model.

## Two engines (`--engine auto|omni|qwen`)

`auto` (the default) sends a `--question` about a clip **with audio, up to 3 min**, to
**`lfm3-omni`** (Ollama), which hears the audio track and sees 30 timestamped frames in one request,
so Whisper isn't involved. Everything else (silent clips, `--timeline`, no `--question`, `--montage`,
`--frames-dir`, longer clips) takes the Whisper + Qwen3-VL path below. If Omni errors or loops, the run
falls back to that path automatically (warning on stderr).

Measured 2026-10-31, 39 questions over 7 clips (60–100 s): with audio, Omni beat Whisper+Qwen3-VL
on what was said (5.5 vs 4.5 of 6), sound-plus-picture (5 vs 4 of 7) and small on-screen text (3.5 vs
1.5 of 9). It made up fewer answers (8 vs 13) and answered in about 1–10 s. Qwen3-VL was level or better on **order
of events** (3 vs 2.5 of 6), so pass **`--engine qwen` for "what happened first/next/in what order"
questions and for motion verdicts**. Neither engine is reliable: both got about half right. Treat an
exact value as a lead and confirm it with a native frame read when it matters. The 3-minute cap
exists because longer audio is untested, not because it's known to fail.

**Long recordings: how it sounded.** For "how did the meeting feel?", "what was that noise?", or who talked and how, pass **`--engine omni`** on a recording of any length. Past 3 minutes it asks the question of each 5-minute chunk (Ollama refuses audio over 10 minutes) and prints one answer per chunk under its time range, `[30:00–35:00] …`. A failed chunk prints `(no usable answer)`, and only if every chunk fails does the run fall back to Qwen3-VL. Measured on a 65-minute meeting (2026-10-31): the topics and quotes per chunk were mostly right, but the times it gives inside a chunk were made up, it missed a 2-minute silence, and its mood reads are plausible but unverified. So trust the chunk range, not finer times. For what was said and exactly when, use the transcript (`steno-transcripts`); this mode is for what a transcript can't hold: tone, laughter, voices and sounds.

## Off the Mac: the stills engine (`--engine stills`)

mlx-vlm exists only on Apple Silicon, so on any other machine (the home PC, Windows) the eyes are the **stills engine**, and `--engine auto` picks it there; pass `--engine stills` to use it on a Mac. It reuses `read-image-locally`'s Ollama reader instead of a second one:

1. `transcribe-media` hears the speech: sentences with times.
2. ffmpeg takes stills at times the transcript chooses: one at each sentence's start and one in its middle (the narrator says when to look), plus evenly spaced stills wherever 3 s or more would go unseen. At most 16; a silent clip gets even spacing alone, so it works from stills only.
3. An Ollama vision model writes a note per still, given the sentence being said and your question; then it answers from the transcript and the notes.

`--vision-models` sets the tiers (default `read-image-locally`'s). A run takes 3 to 70 s on the PC's RTX 4070 Ti SUPER (the first call loads the model). It misses what happens between stills (a 3 s gap), and its final answer can still blur two cards that read alike, so confirm a value that matters with `--claude`.

## Two modes (auto-detected from the audio track)

1. **Narrated** — audio present. The narration **becomes the query list**: each spoken comment is a
   claim verified against the video. You don't hand-author questions; the speaker's words are them.
2. **Silent** — no/empty audio (e.g. an agent's own screen-capture). Whisper is skipped; the
   caller's `--question` (or `--timeline`) drives the model. This upgrades agent self-verification
   from a flipbook of stills to **motion-over-time** — "did it animate or teleport?" — which a single
   screenshot can't answer. (Subjective "is it juicy/fun" stays a human call.)

## Usage

```bash
uv run --script read_video.py <video> [--question "..."] [--timeline] [--transcript] [--barcodes] [--claude] [--private] \
  [--engine auto|omni|qwen|stills] [--model mlx-community/Qwen3-VL-8B-Instruct-8bit] [--whisper-model large-v3-turbo] [--fps 4]
```

- **What is said, with times, and nothing else**: `--transcript` prints one `00:00:02 The box on the left is frozen peas.` line per sentence and stops. No header, no picture model.
- **`--barcodes`**: prints every barcode and QR code in any frame, with when it first showed, and stops. It reads the stripes in every frame (1.2 s for an 11 s 1080p clip on the PC), because a code is often readable in only 3 or 4 frames, which sampled stills miss. A `--question` that mentions a barcode, UPC, EAN, GTIN or QR runs it first by itself and prints `[barcodes] …` lines before the answer. A misread seen beside the real code is dropped, and a code seen in one frame is marked unsure: confirm it before using it. A code it doesn't print was never sharp enough to read: ask for a steady photo rather than trusting a model's digits.
- **`--claude`**: ask a throwaway Claude instead of a local vision model. It gets the stills (copied into a fresh temp folder) and the transcript as text, runs as `claude -p --no-session-persistence` with hooks off and Read as its only tool, and the folder is deleted afterwards, also on a timeout or error. The header reads `mode=claude`. Speech is still transcribed locally.
- **`--private`**: nothing derived from the video stays on disk: no crv cache, no montage sheet beside the video, everything else in one temp folder removed at the end, crv's memory db off (`--remember` is refused). Failures say to retry with `--claude` and never to read the file yourself, because the caller may be denied Read on it. Combines with `--claude`. Temp folders are deleted with retries; if one will not go (a locked file on Windows), its path is printed on stderr (`LEFTOVER: …`) and a `--private` run exits 4 even when it printed an answer, so delete that folder yourself.

- **Narrated clip** — just pass the video; the transcript drives verification automatically:
  `uv run --script read_video.py demo.mp4`
- **Silent clip, targeted question** (the agent-self-verify path):
  `uv run --script read_video.py /tmp/capture.mp4 --question "Does the red ingredient slide onto the plate, or jump there instantly?"`
- **Reusable text timeline** — run once, cache the text, query it many times without re-running the heavy model:
  `uv run --script read_video.py demo.mp4 --timeline > /tmp/demo.timeline.txt`

On success it prints `[read-video-locally OK] mode=…` (`omni`, `narrated` or `silent`) then the text answer.

**Always pass a specific intent.** Like read-image-locally, a video model is only as good as the prompt —
never expect a useful answer from a vague request. Narrated mode supplies the intent from speech;
silent mode needs your `--question` (or `--timeline` for dense captioning).

## When the local answer is not enough

A barcode or QR code is read with `--barcodes` alone: look the code up, and ask a model only for what the lookup leaves missing.

A local answer that is missing, says it can't tell, or is for a value that matters (dates, ids, amounts) is the local model's limit, not proof the video is bad. Run again with `--claude`; for such values run both and compare.

## Frame selection is automatic — you never choose a sampler

**There is one command. It routes internally.**

```bash
uv run --script read_video.py video.mp4 --question "..."
```

The video path samples **uniformly** at `--fps`, which over-samples a static screencast (600
near-identical slides) and under-samples a fast-cut reel. [`claude-real-video`](https://github.com/HUANGCHIHHUNGLeo/claude-real-video)
(`crv`, MIT, `pipx install claude-real-video`) solves *selection* and nothing else — no model, no
API, just ffmpeg + Pillow + frame math — handing back scene-selected, deduplicated frames with
timestamps. crv picks the frames, MLX Whisper still hears the audio, Qwen3-VL still does the
reading. All local, still ~0 Claude vision tokens.

| Condition | Sampler | Why |
|---|---|---|
| clip ≥ 20s, `crv` on PATH | **crv** | long/static content: dedup is a large win |
| clip < 20s | **uniform** | see below — this is a correctness call |
| `crv` missing or failing | **uniform** + warning | crv is an optimization, never a hard dependency |
| first choice degenerates | **the other**, automatically | measured failure mode, detected and retried |

**Why short clips deliberately stay uniform.** crv's whole job is deleting near-duplicate frames —
and a smooth tween *is* a run of near-duplicates. On a 5-second agent self-capture asking "did it
slide or teleport?", dedup would eat the exact intermediate frames that answer the question. The
real routing axis is the QUESTION (motion verdict vs. content), but sniffing the question is
brittle, so duration stands in for it: agent captures are short and motion-shaped, real-world video
is long and content-shaped. Override with `--frames crv|uniform` when the proxy is wrong.

**Degeneration retry.** Handed too many dense stills, Qwen3-VL loops one caption instead of reading
each frame — measured twice: the same sentence for 14 consecutive frames, and later "similar to the
previous one but a different layout" four times running. `looks_degenerate()` catches both (near-
match on consecutive line bodies, not equality — an exact-match check misses the second), and the
run retries with the other sampler.

Other flags: `--frames-dir DIR` to reuse an existing `crv -o DIR` output instead of running crv;
`--remember` to let crv index the video (see privacy below). crv output is cached under
`~/.agents/state/read-video-locally/cache/crv`, keyed by path+mtime+size, so a second question
about the same video is fast (not with `--private`, which keeps it in a temp folder). The crv path belongs to the Mac engines; the stills engine picks its own frames.

- `--max-frames` (default 48) caps the stills; over the cap they're strided across the **full**
  range, so the first and last frame always survive. The kept frames are tiled into numbered
  contact sheets (`--tiles`, default 4x3) and read as images — **not** passed as loose stills.
  That is load-bearing, not cosmetic: measured on a 44-frame phone-UI capture, 24 raw stills made
  Qwen3-VL degenerate into one repeated caption for 14 consecutive frames, while the identical
  frames as sheets read every screen correctly. Same reason `--montage` exists.
- Useful `crv` flags: `--adaptive` (slow morphs/pans a fixed threshold misses), `--text-anchors`
  (force a frame per subtitle cue — good for lecture slides and talking heads), `--scene` to tune
  sensitivity, `--report` to open an HTML page and eyeball the threshold before committing.
- **Privacy:** crv indexes on-screen text of everything it watches into a memory db — a
  cross-video search corpus for `crv-ask`, *not* a reprocessing cache. This skill sets
  `CRV_NO_MEMORY=1` by default, because it gets pointed at client recordings and shouldn't quietly
  start a corpus. Pass `--remember` to opt in, and what it feeds is crv's own corpus at
  `~/.crv/memory.db` — where bare `crv` writes and `crv-ask` already reads, no env var needed.
  That db is **crv's, not this skill's**, which is why it does not live under
  `~/.agents/state/`: redirecting it would split the corpus in two and leave `crv-ask` searching
  the half this skill never wrote.

Reach for `--montage` instead when the question is a *fine-grained trajectory* over a couple of
seconds; reach for `--frames-dir` when the clip is long, static-heavy, or downloaded from a URL.

## Montage mode (`--montage`) — brief / fine changes the video path averages away

The video path samples frames as a temporal sequence and **merges adjacent pairs**, so a *brief* event
(a fast tween, a 6-frame transition) buried in a mostly-static clip gets averaged into a gist — the
model reports a flat "it's a green plate" and misses the change entirely. Montage mode reframes the
**temporal** question as a **spatial** one: it tiles sampled frames into one numbered contact-sheet and
reads it in **image mode** (Qwen3-VL resolves a grid of stills far better than a fast transition).

```bash
uv run --script read_video.py capture.mp4 --montage \
  --crop 320:200:415:290 \                 # ffmpeg W:H:X:Y — zoom the tiles onto the subject
  --tiles 5x4 \                            # grid (default 4x3=12); more tiles = finer time resolution
  --question "Rate the plate disc's green brightness (0=black, 10=max bright green)."
```

It samples frames **inside the active window** (it auto-trims the settled tail via frame-diff, so a
brief transition fills the grid instead of getting 2 tiles while 10 are wasted on the static end),
numbers them, and returns a **per-tile 0–10 trajectory** — e.g. snap → `0,0,0,0,0,3,6,9,10,10,10,10`,
tween → `0,0,0,3,5,6,7,8,9,10,10,10`. **The caller computes the verdict** from the trajectory (count
transitional tiles / rise-width); the prompt never names "snap/gradual" so the model can't be led.

**Boundaries (measured):**
- Use it for **"how many in-between states were there"** — position-over-time, presence/appearance, a
  scalar that ramps. For **easing-feel / continuity / bounce**, the still-grid hides it: use the video
  path or a human.
- The model **smears a hard edge by ~2–3 tiles** (reads an instant jump as a short ramp). So separating
  a true snap from a *sub-0.2s* scalar tween is **marginal** — raise `--tiles` and judge on rise-WIDTH,
  not "any intermediate value". For a pure colour/brightness trajectory a **direct pixel read** (PIL on
  the frames) is more reliable than any model — reach for the model when the per-frame question is
  *semantic* (where/what/whether), not a number you could measure directly.
- Needs **Pillow** for the sheet build (declared in the script header).

## Recording a silent clip to verify (no new dependency)

If the app exposes a screenshot/debug hook, drive a sequence, capture a frame burst, and stitch:

```bash
ffmpeg -framerate 10 -pattern_type glob -i '/tmp/burst/*.png' -pix_fmt yuv420p /tmp/capture.mp4
uv run --script read_video.py /tmp/capture.mp4 --question "Did <expected motion> happen? If not, describe what visually happened."
```

This works even where OS screen-recording is blocked for the app (e.g. Godot via computer-use).

## Fallback

On any hard failure (mlx/Qwen3-VL load error, empty output, no Ollama vision model) the engine prints `RVL_FAILED …` and
exits non-zero. When that happens, run again with `--claude`, or **extract frames with ffmpeg and read them natively** (with `--private`, only `--claude`) — this skill
is an optimization, never a hard dependency:

```bash
ffmpeg -i video.mp4 -vf fps=2 /tmp/frames/f%03d.png   # then Read the frames
```

The Whisper step is best-effort: if it fails, the engine continues in silent mode (warns on stderr).

## Prerequisites

**Windows (the home PC, verified 2026-11-24)**: `ffmpeg`, `ffprobe`, `uv`, Python 3.12, Ollama with `gemma4:12b-it-q4_K_M` (the stills reader; `qwen2.5vl:7b` returned nothing usable), and `transcribe-media` with an engine (Bark, built under `~/.cache/transcribe-media/bark`, answered with no setup). `claude` on PATH for `--claude`. Not available there: mlx-vlm (so Qwen3-VL, `--montage`, `--engine qwen`), `lfm3-omni` and `crv` (not installed; omni is skipped in one second when it is not pulled). There is no bash on PATH and none is needed: the script runs `transcribe.py` with its own Python. To transcribe with another interpreter (a venv with onnx-asr) set `TRANSCRIBE_CMD` to that command line, e.g. `C:\path\python.exe C:\path\transcribe.py`; `WHISPER_CPP_BIN` and `WHISPER_CPP_MODEL` reach the whisper.cpp engine the same way, through the environment. `OLLAMA_HOST` may be a bind address such as `0.0.0.0`; it is read as this machine. Without `--whisper-model`, transcribe-media picks the engine; the Mac default stays `large-v3-turbo`.

**Mac (verified on Apple M3 Pro / 36 GB, macOS)**

- **ffmpeg / ffprobe** — `/opt/homebrew/bin` (audio extract + silence detection + frame sampling).
- **whisper** (OpenAI) — `/opt/homebrew/bin/whisper`, models `large-v3-turbo` (default) / `large-v3`.
  `--word_timestamps True` gives the per-word times that anchor deictic words ("here"/"this").
- **uv** — `read_video.py` declares its Python packages (`pillow`, `mlx-vlm`) in an inline script
  header, so `uv run --script` builds and caches its own environment (Apple-Silicon only; Qwen3-VL is
  first-class). Nothing is `pip install`ed by hand, and a Homebrew Python upgrade or a pruned cache
  just rebuilds it on the next run. Never call it with bare `python3`: that interpreter has no
  packages and ends in `RVL_FAILED` (2026-11-14: `python3` moved to 3.15, which had neither).
  The Qwen3-VL model auto-downloads on first run.

- **Ollama + `lfm3-omni`** — `ollama pull lfm3-omni` (~2.7 GB resident). Without it, `auto` just
  falls back to Qwen3-VL.

### Model choice
- Default **`Qwen3-VL-8B-Instruct-8bit`** (~10 GB, fits 36 GB with headroom). The 4-bit (~4.5 GB) is
  faster/smaller but **degenerates on dense frames** (repeats tokens) and is flakier on fine-motion
  verdicts — use it only when speed matters and the question is coarse. Don't bother with bf16: 8-bit
  is near-lossless vs full precision and faster on Apple Silicon (inference is bandwidth-bound).
- **ollama's `qwen3-vl:8b` is image-only** — its runner does no temporal video encoding. Don't route
  video through ollama; mlx-vlm is the video path. (ollama stays fine for single images / read-image-locally.)

### Whisper model
- `large-v3-turbo` (default) is fast and accurate enough. Use `--whisper-model large-v3` for the
  best transcription when accuracy matters more than speed.

## Alignment & frame-density knob

Whisper word-times and Qwen3-VL frames share the clip's start (same file). `--fps` controls density:
sampled frames ≈ `duration × fps` (merged by 2, capped at 768). Default `4` lands a word at 0:42.3
near a 0:42 frame. Densify around narrated moments if grounding is too coarse (the comment in
`read_video.py` marks per-window densification as the upgrade path).

## Reliability boundary (measured)

- **Narrated verification is strong & stable.** The transcript anchors the model; per-claim
  verification with timestamps is accurate.
- **The real lever for motion is prompt framing, not model size.** A plain "does it slide or
  teleport?" made *both* 4-bit and 8-bit lazily call a smooth slide a "teleport". The fix (now baked
  into the silent-question prompt) is **enumeration framing**: make the model walk the frames one by
  one and note each position *before* judging. With that, the verdict is correct.
- **8-bit is what makes the enumeration reliable.** 4-bit, asked to enumerate, sometimes degenerated
  into repeated junk (`x=10, x=10, …`); 8-bit enumerates cleanly every time. That's why 8-bit is the
  default — the upgrade pays off *in combination with* the framing, not on its own.
- Subjective calls ("is the easing/juice right") still belong to a human.

## Relationship to read-image-locally

`read-image-locally` is the **image** sibling (single still → text via Ollama). `read-video-locally` is the
**video** sibling (motion + speech → text via lfm3-omni, or Whisper + Qwen3-VL). Same philosophy: local model
returns text, ~0 Claude vision tokens, never ask for a generic caption.

## Tests

`tests/test_pc.py` (stdlib `unittest`, needs only ffmpeg; Pillow for one case) needs no model and runs on macOS and Windows: frame times from a transcript, mlx-vlm only on darwin, the `--transcript` lines, the stills engine with a stubbed reader, the exact `--claude` command line (a fake `claude` on PATH) and `--private` leaving nothing in the home, temp and media folders on success and on failure. `tests/run-tests.sh` runs it first, then builds a tiny narrated clip and a silent clip with ffmpeg + macOS `say`, then
checks: silence detection (narrated vs silent), Whisper word-timestamp output, prompt construction
for all three modes, and the `RVL_FAILED` fallback path. Run after changing the engine.
