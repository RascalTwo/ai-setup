# Which model is good at what

Measured on 114 questions (generated screenshots plus the user's own; `eval/`, results in `~/.agents/state/read-image-locally/vision-bench/`). Overall the two are even (`lfm3-vl` 90.0% vs `gemma4:e4b` 89.3% on real screenshots), and `lfm3-vl` is about 2.7x faster, so it goes first.

- **Charts, tables, code, absent-or-present questions:** `lfm3-vl`. It read every chart value; `e4b` missed all the hardest ones.
- **Exact long strings (hashes, UUIDs, timestamps, commit ids, product keys):** `lfm3-vl` drops characters (`T18:44:52` read as `T44:52`) and `e4b` is better (56% vs 33%), but neither is reliable. Use `--compare`; on `differ`, or when the value matters, read the image natively.
- The fallback only fires on an error, never on a wrong answer, so a confident wrong ID from the first tier comes back as `OK`.
- `gemma4:12b` stays as the last local tier but was not shown to be more accurate, and was 5-20x slower.

To score a new model: `python3 eval/run.py --models lfm3-vl,gemma4:e4b,<new>` (one command; it adds a row to the existing results).
