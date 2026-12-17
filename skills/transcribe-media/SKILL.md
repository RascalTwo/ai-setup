---
name: transcribe-media
description: "Transcribes spoken words from a local audio or video file into text; the canonical speech-to-text skill. Use for a transcript, captions, or \"what was said\" from a recording, voice memo, or clip on disk. Not for what a video shows (read-video-locally)."
compatibility: "Needs ffmpeg and one speech engine: bark, parakeet-mlx or mlx_whisper on Apple Silicon, or onnx-asr parakeet or whisper.cpp anywhere (see reference/setup.md)."
rascaltwo-ai-setup:
  kind: skill
  state: false
  requires:
    commands: [ffmpeg, parakeet-mlx, mlx_whisper]
---

**Before using this skill:** install `ffmpeg` and at least one speech engine; reference/setup.md lists each and its install command.

## The decision boundary (read this first)

If the recording is already in the steno catalog, use the `steno` skill first instead of re-transcribing.

Several skills touch audio/video — pick by **what you actually want out**:

- **Fresh transcript of the speech in a file → this skill.** Runs speech recognition (ASR) on the audio. Use for recordings that have no caption track, or when you want a clean re-transcription.
- **What the video *shows* (visual/motion) → `read-video-locally`.** It reasons over frames; it only uses Whisper internally to anchor narration to what's on screen.
- **An *already-embedded* subtitle/caption track → `extract-video-subtitles`.** Pure ffmpeg stream copy, no recognition — instant, but only works if the file already carries captions.
- **A Google Drive / Meet recording → `extract-gdrive-transcript`.** Browser-driven, for media you can't (or don't want to) download to disk first.

Turn recorded speech into text **locally**. The engine is chosen by **probing for it at runtime**, not by checking the platform — the first one installed, in this order:

| # | Engine | Where | Model |
|---|---|---|---|
| 1 | `bark` (English only) | Apple Silicon | `ConwayResearch/Underdog-Bark-3.0-Pro` |
| 2 | `parakeet-mlx` | Apple Silicon | `mlx-community/parakeet-tdt-0.6b-v3` |
| 3 | `mlx_whisper` | Apple Silicon | `mlx-community/whisper-large-v3-turbo` |
| 4 | `parakeet` (onnx-asr, CUDA if available) | anywhere, e.g. the PC | `nemo-parakeet-tdt-0.6b-v3` |
| 5 | `whisper.cpp` | anywhere | a `ggml-*.bin` |

Bark leads for English or no `--language`: it is built once (`bash bark/build.sh`), and until then, or when it errors on a file, Parakeet runs instead (`--engine bark` fails loudly). **Bark is English only and fails quietly on other languages**: pass `--language <code>` for anything else (steno always passes `en`). Force an engine with `--engine`; `--engine mlx_whisper` is the one-flag way back from Parakeet. To change or debug engine choice (why Bark and Parakeet lead, Bark's build, chunking and memory), read `reference/engines.md`. On the PC (the onnx Parakeet engine), read `reference/non-mlx-parakeet.md`.

Two things route around Parakeet automatically:
- **A `--model` names its family.** A Whisper model (read-video-locally passes one) gets a Whisper engine; a Parakeet model gets a Parakeet engine.
- **A `--language` Parakeet lacks** (it knows 25 European languages) goes to Whisper.

**Parakeet's own output is the source of truth**: it is kept as `<stem>.parakeet.json`, and every other format — including `<stem>.json` — is derived from it **in Whisper's shape** (`segments[].words[]`, the same `txt`/`srt`/`vtt`/`tsv` layout), so callers see one schema whatever engine ran. Parakeet does not report a language, so `language` in the derived json is what `--language` asked for, or `null`.

## Usage

```bash
~/.agents/skills/transcribe-media/transcribe.sh <media-file> [options] [-- <extra mlx_whisper flags>]
```

The script normalizes any input (audio or video) to 16 kHz mono wav, runs the selected engine,
writes outputs to a sibling `<stem>.transcript-<model-tag>/` folder, prints a
`[transcribe-media OK] …` header to stderr, and prints **the path to the transcript (in the
requested `--format`; `.txt` by default) as the last stdout line** — so a caller can capture
it directly (e.g. `--format json` for a machine-readable, word-timestamped transcript).

Three defaults exist to survive real-world screen recordings; all are overridable:

- **Every audio track is mixed**, not just ffmpeg's default pick. Screen recorders (OBS, Owl
  setups) split mic / system / room onto separate tracks, and any one of them may be the silent
  one — or the only one with the voices.
- **Loudness is normalized** to -16 LUFS. Far-field room audio often lands near -36 dB, and
  Whisper hallucinates repetition loops on speech that quiet. `LRA=11` keeps the dynamic range
  and `TP=-1.5` prevents clipping, so this is not "make everything loud". Applied to the
  throwaway wav only — the source file is never modified.
- **`--condition-on-previous-text False`**, because Whisper feeding its own output back as the
  next window's prompt is what sustains a loop once it starts. Normalization alone does *not*
  prevent this on real recordings. Pass `-- --condition-on-previous-text True` to restore.

The script then **fails** (non-zero, `TRANSCRIBE_FAILED`) if the transcript came back stuck
repeating itself — 50+ identical lines in a row, which is Whisper looping rather than
transcribing. Partial output is kept for inspection.

```bash
# Simplest: transcribe a screen recording (writes txt/vtt/srt/tsv/json alongside it)
~/.agents/skills/transcribe-media/transcribe.sh ~/Movies/"2026-07-15 16-33-32.mkv"

# Capture just the transcript path for downstream use
transcript=$(~/.agents/skills/transcribe-media/transcribe.sh meeting.mp4 --format txt --language en | tail -1)

# Maximize accuracy over speed on a hard recording
~/.agents/skills/transcribe-media/transcribe.sh interview.wav --model mlx-community/whisper-large-v3

# Forward raw mlx_whisper flags (e.g. tame a repetition loop on trailing silence)
~/.agents/skills/transcribe-media/transcribe.sh talk.mkv -- --condition-on-previous-text False
```

Options: `--model` · `--output-dir` · `--format {txt,vtt,srt,tsv,json,all}` (default `all`) ·
`--language <code>` (omit to auto-detect; specifying `en` is faster and avoids misdetection) ·
`--keep-wav` · `--engine {auto,bark,parakeet-mlx,mlx_whisper,parakeet,whisper.cpp}` (default `auto`). Everything after `--`
is passed straight to the engine.

With `whisper.cpp`, `--model` is a path to a `ggml-*.bin` rather than a Hugging Face repo, and
the binary is found via `PATH`, `WHISPER_CPP_BIN`, or `WHISPER_CPP_DIR`. Its JSON output is
rewritten into Whisper's own schema, so callers see one shape regardless of engine.

## Attribution

Underdog Bark 3.0 by ConwayResearch, licensed CC-BY-NC-4.0, non-commercial (https://huggingface.co/ConwayResearch/Underdog-Bark-3.0-Pro), a fine-tune of NVIDIA Parakeet TDT 0.6B v3. `bark/build.sh` converts the weights to MLX layout (fp16); `bark/bark.py`'s tensor renames follow the vendor's `bark_mlx.py`.

## Gotchas

- **Silence hallucination (Whisper).** Whisper invents phrases over quiet or silent audio and loops on them — real examples from one meeting archive: 1,992 consecutive `Next.`, 2,625 × `Up.`, 1,027 × `Yeah.`. The defaults above (track mixing, loudness normalization, no previous-text conditioning) prevent this in the cases seen so far, and the stuck-repeating check catches what slips through. **The danger is that a looped transcript looks healthy**: correct file size, plausible word count, evenly spaced timestamps, `OK` header. Only the words differ. Verify content, never structure — `sort -u file.txt | wc -l` against total lines is the cheapest tell. If a run still fails, escalate to `--model mlx-community/whisper-large-v3`.
- **First run per model downloads it** (turbo ≈ few hundred MB) to `~/.cache/huggingface`; cached after that.
- The intermediate `audio.wav` is removed on **every** exit — success, failure, or interrupt — via an `EXIT` trap, unless you pass `--keep-wav`. It is ~100 MB per hour of audio, so the older "clean up only on success" behavior silently stranded gigabytes on the failure paths.

## Fallback

If the selected engine errors, the script prints `TRANSCRIBE_FAILED …` and exits non-zero,
echoing the tail of `engine.log`. When no engine is installed it says so rather than
guessing. Last-resort path: the plain `whisper <file>` CLI (CPU, slow) produces the same
output formats.

## Setup and tests

To install an engine or edit `transcribe.py`, read `reference/setup.md` (prerequisites, and the tests to run after a change).
