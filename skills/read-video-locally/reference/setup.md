# Setup, models and measured boundaries

## Prerequisites

**Windows (the home PC, verified 2026-11-24)**: `ffmpeg`, `ffprobe`, `uv`, Python 3.12, Ollama with `gemma4:12b-it-q4_K_M` (the stills reader; `qwen2.5vl:7b` returned nothing usable), and `transcribe-media` with an engine (Bark, built under `~/.cache/transcribe-media/bark`, answered with no setup). `claude` on PATH for `--claude`. Not available there: mlx-vlm (so Qwen3-VL, `--montage`, `--engine qwen`), `lfm3-omni` and `crv` (not installed; omni is skipped in one second when it is not pulled). There is no bash on PATH and none is needed: the script runs `transcribe.py` with its own Python. To transcribe with another interpreter (a venv with onnx-asr) set `TRANSCRIBE_CMD` to that command line, e.g. `C:\path\python.exe C:\path\transcribe.py`; `WHISPER_CPP_BIN` and `WHISPER_CPP_MODEL` reach the whisper.cpp engine the same way, through the environment. `OLLAMA_HOST` may be a bind address such as `0.0.0.0`; it is read as this machine. Without `--whisper-model`, transcribe-media picks the engine; the Mac default stays `large-v3-turbo`.

**Mac (verified on Apple M3 Pro / 36 GB, macOS)**

- **ffmpeg / ffprobe** — `/opt/homebrew/bin` (audio extract + silence detection + frame sampling).
- **whisper** (OpenAI) — `/opt/homebrew/bin/whisper`, models `large-v3-turbo` (default) / `large-v3`. `--word_timestamps True` gives the per-word times that anchor deictic words ("here"/"this").
- **uv** — `read_video.py` declares its Python packages (`pillow`, `mlx-vlm`) in an inline script header, so `uv run --script` builds and caches its own environment (Apple-Silicon only; Qwen3-VL is first-class). Nothing is `pip install`ed by hand, and a Homebrew Python upgrade or a pruned cache just rebuilds it on the next run. A bare `python3` has no packages (the SKILL.md rule: always `uv run --script`). The Qwen3-VL model auto-downloads on first run.
- **Ollama + `lfm3-omni`** — `ollama pull lfm3-omni` (~2.7 GB resident). Without it, `auto` just falls back to Qwen3-VL.

### Model choice

- Default **`Qwen3-VL-8B-Instruct-8bit`** (~10 GB, fits 36 GB with headroom). The 4-bit (~4.5 GB) is faster/smaller but **degenerates on dense frames** (repeats tokens) and is flakier on fine-motion verdicts — use it only when speed matters and the question is coarse. Don't bother with bf16: 8-bit is near-lossless vs full precision and faster on Apple Silicon (inference is bandwidth-bound).
- **ollama's `qwen3-vl:8b` is image-only** — its runner does no temporal video encoding. Don't route video through ollama; mlx-vlm is the video path. (ollama stays fine for single images / read-image-locally.)

### Whisper model

- `large-v3-turbo` (default) is fast and accurate enough. Use `--whisper-model large-v3` for the best transcription when accuracy matters more than speed.

## Alignment & frame-density knob

Whisper word-times and Qwen3-VL frames share the clip's start (same file). `--fps` controls density: sampled frames ≈ `duration × fps` (merged by 2, capped at 768). Default `4` lands a word at 0:42.3 near a 0:42 frame; on clips over 30 s the default drops to keep about 120 frames (`UNIFORM_FRAME_BUDGET`), because a flat 4 fps on a 4.5-minute clip ran a 36 GB Mac out of GPU memory. An explicit `--fps` skips that cap. Only one run loads the model at a time: a second one waits on `~/.agents/state/read-video-locally/mlx.lock`. Densify around narrated moments if grounding is too coarse (the comment in `read_video.py` marks per-window densification as the upgrade path).

## Reliability boundary (measured)

- **Narrated verification is strong & stable.** The transcript anchors the model; per-claim verification with timestamps is accurate.
- **The real lever for motion is prompt framing, not model size.** A plain "does it slide or teleport?" made *both* 4-bit and 8-bit lazily call a smooth slide a "teleport". The fix (now baked into the silent-question prompt) is **enumeration framing**: make the model walk the frames one by one and note each position *before* judging. With that, the verdict is correct.
- **8-bit is what makes the enumeration reliable.** 4-bit, asked to enumerate, sometimes degenerated into repeated junk (`x=10, x=10, …`); 8-bit enumerates cleanly every time. That's why 8-bit is the default — the upgrade pays off *in combination with* the framing, not on its own.
- Subjective calls ("is the easing/juice right") still belong to a human.
