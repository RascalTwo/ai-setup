# Setup and tests

## Prerequisites

- `ffmpeg`/`ffprobe` and Python 3 on PATH, plus at least one engine (install a Parakeet *and* a Whisper one, so the fallback exists; Bark additionally needs `uv` and `bash bark/build.sh`, about 5 min and 1.3 GB):
  - **Apple Silicon:** `parakeet-mlx` (`pip install parakeet-mlx` into the Homebrew Python) and `mlx_whisper` (`brew install mlx_whisper ffmpeg`).
  - **Elsewhere:** `pip install "onnx-asr[hub]" "onnxruntime-gpu[cuda,cudnn]"` (NVIDIA; plain `onnxruntime` for CPU) into the Python that **runs `transcribe.py`** — the engine runs in-process, so point the launcher at that interpreter. Whisper fallback: a built `whisper.cpp` binary on PATH or at `WHISPER_CPP_BIN`, and a `ggml-*.bin` via `--model` or `WHISPER_CPP_MODEL`.

`transcribe.sh` is a shim; the implementation is `transcribe.py`, so it runs on Windows too.

## Tests

`tests/test_convert.py` (stdlib `unittest`, no model needed) covers engine order and routing, the Parakeet → Whisper converter, and the exact text of every derived format. `tests/run-tests.sh` runs those, then synthesises a short spoken fixture (`say` on macOS, System.Speech under Git Bash on Windows) and puts **every installed engine** through the same checks: the spoken words come back, all five formats exist, the json is Whisper-shaped, the raw `.parakeet.json` is kept, `--keep-wav` works, speech on a non-default track is not lost, and pure silence is not a failure. Run after changing `transcribe.py`. `TRANSCRIBE_CMD` overrides the launcher (e.g. a venv's python + `transcribe.py`).
