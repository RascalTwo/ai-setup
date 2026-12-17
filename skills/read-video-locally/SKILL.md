---
name: read-video-locally
description: "Understands what a video shows, locally, returning text (~0 vision tokens). Use for any question about a video file's content: what's in it, summarize this screen recording, what happens at 2:30, including silent demos; also scans every frame for barcodes and QR codes. Not for stills (read-image-locally), speech (transcribe-media), or finding which recording showed something (recall)."
compatibility: Needs ffmpeg, uv and ollama (vision models), plus the transcribe-media and read-image-locally skills' setup; the MLX video model runs on Apple Silicon only.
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

**Before using this skill:** `ffmpeg`, `uv` and Ollama must be installed, and the transcribe-media and read-image-locally skills set up; run the script as `uv run --script read_video.py`.

Offload **video** understanding to local models so it costs ~0 Claude vision tokens instead of the thousands a frame-by-frame native read would burn. Claude can't `Read` video; the best local video model (Qwen3-VL) is vision-only and **cannot hear audio**. So the job is split on a shared timeline:

- **Whisper** hears the English voice → word-level timestamped transcript (the *spotlight*). Transcription is delegated to the **`transcribe-media`** skill (MLX Whisper, GPU-accelerated; falls back to the `openai-whisper` CLI if that skill isn't installed) — one speech-to-text engine, shared.
- **Qwen3-VL** (via mlx-vlm) sees the picture → reasons over timestamped sampled frames (the *eyes*).

The transcript is fed to Qwen3-VL as timestamped text, so "spoken X at 0:42" lines up with "frame at 0:42 shows Y". A vision-only model thus behaves like an audio+video model.

## Engines (`--engine auto|omni|qwen|stills`)

`auto` (the default) sends a `--question` about a clip **with audio, up to 3 min**, to **`lfm3-omni`** (Ollama), which hears the audio track and sees 30 timestamped frames in one request. Everything else takes the Whisper + Qwen3-VL path, and off the Mac the **stills engine** (transcript-chosen stills read by read-image-locally's Ollama reader). Pass **`--engine qwen`** for "what happened first/next/in what order" questions and motion verdicts, and **`--engine omni`** for tone, laughter and sounds on a recording of any length. Neither engine is reliable: both got about half right. Treat an exact value as a lead and confirm it with a native frame read when it matters.

When you pick or override `--engine`, the clip is longer than 3 minutes, you need tone or sounds, or you are off the Mac, read `reference/engines.md`.

## Two modes (auto-detected from the audio track)

1. **Narrated** — audio present. The narration **becomes the query list**: each spoken comment is a claim verified against the video. You don't hand-author questions; the speaker's words are them.
2. **Silent** — no/empty audio (e.g. an agent's own screen-capture). Whisper is skipped; the caller's `--question` (or `--timeline`) drives the model. This upgrades agent self-verification from a flipbook of stills to **motion-over-time** — "did it animate or teleport?" — which a single screenshot can't answer. (Subjective "is it juicy/fun" stays a human call.) Before you trust a motion verdict, read "Reliability boundary" in `reference/setup.md`.

## Usage

```bash
uv run --script read_video.py <video> [--question "..."] [--timeline] [--transcript] [--barcodes] [--claude] [--private] \
  [--engine auto|omni|qwen|stills] [--model mlx-community/Qwen3-VL-8B-Instruct-8bit] [--whisper-model large-v3-turbo] [--fps 4]
```

Run it as `uv run --script`: a bare `python3` has no packages and ends in `RVL_FAILED`. When you choose `--model`, `--whisper-model` or `--fps`, or you are on Windows or the home PC, read `reference/setup.md`.

- **What is said, with times, and nothing else**: `--transcript` prints one `00:00:02 The box on the left is frozen peas.` line per sentence and stops. No header, no picture model.
- **`--barcodes`**: prints every barcode and QR code in any frame, with when it first showed, and stops. It reads the stripes in every frame (1.2 s for an 11 s 1080p clip on the PC), because a code is often readable in only 3 or 4 frames, which sampled stills miss. A `--question` that mentions a barcode, UPC, EAN, GTIN or QR runs it first by itself and prints `[barcodes] …` lines before the answer. A misread seen beside the real code is dropped, and a code seen in one frame is marked unsure: confirm it before using it. A code it doesn't print was never sharp enough to read: ask for a steady photo rather than trusting a model's digits.
- **`--claude`** and **`--private`** mean what they mean in `read-image-locally` (read it for the temp folder, `LEFTOVER` and exit 4 detail). Here `--claude` hands the throwaway Claude the stills (copied into a fresh temp folder) and the transcript as text; the header reads `mode=claude`; speech is still transcribed locally. Here `--private` also keeps no crv cache and no montage sheet beside the video, puts everything else in one temp folder removed at the end, and turns crv's memory db off (`--remember` is refused).

- **Narrated clip** — just pass the video; the transcript drives verification automatically:
  `uv run --script read_video.py demo.mp4`
- **Silent clip, targeted question** (the agent-self-verify path):
  `uv run --script read_video.py /tmp/capture.mp4 --question "Does the red ingredient slide onto the plate, or jump there instantly?"`
- **Reusable text timeline** — run once, cache the text, query it many times without re-running the heavy model:
  `uv run --script read_video.py demo.mp4 --timeline > /tmp/demo.timeline.txt`

On success it prints `[read-video-locally OK] mode=…` (`omni`, `narrated` or `silent`) then the text answer.

**Always pass a specific intent.** Like read-image-locally, a video model is only as good as the prompt — never expect a useful answer from a vague request. Narrated mode supplies the intent from speech; silent mode needs your `--question` (or `--timeline` for dense captioning).

## When the local answer is not enough

When an answer is missing, says it can't tell, or is for a value that matters, or the question is about a barcode or QR code, follow "When the local answer is not enough" in `read-image-locally`: it applies unchanged to video.

## Frame selection is automatic

There is one command, and it routes internally between uniform sampling and `crv` scene selection:

```bash
uv run --script read_video.py video.mp4 --question "..."
```

Overrides: `--frames crv|uniform`, `--frames-dir DIR` (reuse a `crv -o DIR` output; for a clip that is long, static-heavy or downloaded from a URL), `--max-frames` (default 48). When an answer looks degenerate (one caption repeated), the clip is long or static, or you need `--frames`, `--frames-dir`, `--max-frames`, crv flags or `--remember`, read `reference/frame-selection.md`.

## Montage mode (`--montage`)

`--montage` tiles frames into one numbered contact sheet and returns a per-tile 0–10 trajectory, for a brief or fine change (a fast tween, a 6-frame transition) that the video path averages away. When the question is a fine trajectory over seconds (a brief transition, how many in-between states) or you must record a silent clip to verify, read `reference/montage.md`.

## Fallback

On any hard failure (mlx/Qwen3-VL load error, empty output, no Ollama vision model) the engine prints `RVL_FAILED …` and exits non-zero. Follow the Fallback in `read-image-locally` (rerun with `--claude`; with `--private` only `--claude`; or read natively), where reading natively means extracting frames with ffmpeg and reading them: this skill is an optimization, never a hard dependency.

```bash
ffmpeg -i video.mp4 -vf fps=2 /tmp/frames/f%03d.png   # then Read the frames
```

The Whisper step is best-effort: if it fails, the engine continues in silent mode (warns on stderr). When `RVL_FAILED` names a missing tool or model, read "Prerequisites" in `reference/setup.md`.

## Tests

When you change the engine, read `tests/README.md` for what to run.

## Terms

- **stills engine**: read-video-locally's way to see a video without mlx-vlm (the default off the Mac, `--engine stills` on it): transcript-chosen ffmpeg stills, each read by an Ollama vision model via read-image-locally, then answered from transcript and notes.
- **private run**: `--private` on read-image-locally or read-video-locally: nothing derived from the media stays on disk, and a failure says to retry with `--claude`, never to Read the file.
