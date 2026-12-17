---
name: read-image-locally
description: "Reads an image with a local Ollama vision model (~0 Claude vision tokens) for structured extraction: dashboard values, tables, log or screenshot text, errors, labeled fields; also scans barcodes and QR codes. Use for \"what does this say/show\" or \"scan this barcode\". Not for layout or aesthetic judgment (read natively)."
compatibility: Needs ollama running with a vision model pulled (ollama pull lfm3-vl, plus the gemma4 fallbacks) and uv; the scripts run with python3.
rascaltwo-ai-setup:
  kind: skill
  state: false
  integrates:
    ollama: local vision model
  requires:
    commands: [ollama, uv]
---

**Before using this skill:** Ollama must be running with a vision model pulled (`ollama pull lfm3-vl`; fallback tiers are listed below) and `uv` must be on PATH.

Offload image reading to a local vision model when the task is **structured extraction**, so it costs ~0 Claude vision tokens instead of the ~1–2k a native image `Read` adds to context every turn.

## The decision boundary (read this first)

Image reading is **intent-dependent**. The prompt you pass carries the intent — a local model is only as good as the extraction instruction you hand it.

- **Structured / known extraction → use this skill.** HUD/dashboard values, table contents, log or screenshot text, error messages, specific labeled fields, "what does this text say".
- **Holistic visual judgment → read natively with the `Read` tool.** Layout/aesthetics, "does this look right", subtle or ambiguous scenes, dense unfamiliar UIs, "why does this look off". A small local model returns a generic caption that silently misses these.

## Usage

```bash
python3 vision_judge.py <image> --prompt "<the specific extraction intent>" [--json] [--models lfm3-vl,gemma4:e4b,gemma4:12b] [--compare] [--claude] [--private] [--barcodes]
```

- Always pass the **specific** extraction intent as `--prompt` — never a generic "describe this image".
- Pass `--json` when you expect a structured shape; the engine validates the output is real JSON.
- Models are tried in tier order, cheap/fast first. Default `lfm3-vl,gemma4:e4b,gemma4:12b`.
- A tier name matches what is installed: `lfm3-vl` finds `lfm3-vl:latest`, `gemma4:12b` finds `gemma4:12b-it-q4_K_M`. Tiers that are not installed are skipped.
- `--claude` asks a throwaway Claude instead of Ollama: a copy of the image goes into a fresh temp folder, `claude -p --no-session-persistence` runs there with hooks off and Read as its only tool, and the folder is deleted afterwards, also on a timeout or error. The header reads `[read-image-locally OK] engine=claude`.
- `--private` leaves nothing derived from the image on disk, and its failure text never tells you to `Read` the file (the caller may be denied Read on it): it says to retry with `--claude`. It combines with `--claude`. Temp folders are deleted with retries; if one will not go (a locked file on Windows), its path is printed on stderr (`LEFTOVER: …`) and a `--private` run exits 4 even when it printed an answer, so delete that folder yourself.
- `--compare` asks every model instead (default `lfm3-vl,gemma4:e4b`), prints each answer under its own header, then `[read-image-locally COMPARE] agree` or `differ`. Use it when a wrong answer would cost more than the extra seconds.

Long exact strings (hashes, UUIDs, timestamps, commit ids, product keys) are the local models' weak spot, and neither tier is reliable on them: use `--compare`; on `differ`, or when the value matters, read the image natively. The tier fallback fires only on an error, never on a wrong answer, so a confident wrong ID from the first tier comes back as `OK`. When you choose or reorder tier models, or score a new one, read `reference/models.md`.

On success it prints a header line `[read-image-locally OK] model=… <latency>` followed by the answer.

```bash
# Read HUD values out of a screenshot
python3 vision_judge.py /tmp/frame.png --prompt "Extract the SCORE and LIVES values."

# Force a structured shape
python3 vision_judge.py /tmp/dash.png --json \
  --prompt 'Return {"cpu_pct":int,"mem_pct":int} from this dashboard.'
```

- `--barcodes` prints every barcode and QR code and stops. It measures the stripes (zxing-cpp) instead of asking a model. A blurred code can still be misread into one that passes its check digit, so when a wrong product would matter, check the name a lookup gives against the picture. A prompt that mentions a barcode, UPC, EAN, GTIN or QR runs it first by itself: the codes print as `[barcodes] UPC-A 884912379276` lines before the answer and go into the prompt. `barcodes.py` also takes a video.

## When the local answer is not enough

A barcode or QR code is read with `--barcodes` alone: look the code up, and ask a model only for what the lookup leaves missing.

A local answer that is missing, says it can't tell, or is for a value that matters (dates, ids, amounts) is the local model's limit, not proof the image (or a video's frames) is bad. Run again with `--claude`; for such values run both and compare.

## Fallback

If every local tier fails (Ollama down, model missing, empty/invalid output), the engine prints `LOCAL_VISION_FAILED …` and exits non-zero. Run again with `--claude`, or **read the image natively with the `Read` tool**; with `--private` use only `--claude`. read-image-locally is an optimization, never a hard dependency.

Tier order: `lfm3-vl` → `gemma4:e4b` → `gemma4:12b` → Claude.

`read-video-locally` shares the `--claude` and `--private` meanings above, this section and the Fallback: change them here only.

## Prerequisites

- Ollama with at least one tier model pulled (`ollama pull lfm3-vl`, plus the gemma4 fallbacks). `OLLAMA_HOST` may be unset, a bare host, `host:port`, a URL, or a bind address such as `0.0.0.0` (read as this machine). Check: `curl -s localhost:11434/api/tags`.
- macOS: the three tiers above. Windows (the home PC, 2026-11-24): `lfm3-vl` and `gemma4:e4b` are not installed, so the tier that answers is `gemma4:12b-it-q4_K_M` (read a sticker code correctly in 1.6 s); `qwen2.5vl:7b` is installed and returned nothing usable, so it is not a tier.
- Tried and not adopted: `molmo3:8b` (2026-12-06, Ollama 0.40.21) scored 90.0% on a 60-question set where `lfm3-vl` and `gemma4:12b` scored 96.7%, was no better on spatial questions, and its pointing output came back empty or mangled; `molmo3:4b` failed to load. Results: `~/.agents/state/molmo3-bakeoff/results/summary-table.md`.
- `--claude` needs `claude` on PATH, logged in.

## Tests

When you change the engine, read `tests/README.md` for what to run.

## Terms

- **private run**: `--private` on read-image-locally or read-video-locally: nothing derived from the media stays on disk, and a failure says to retry with `--claude`, never to Read the file.
