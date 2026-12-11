# Pre-flight refusals (exit 2)

The launcher checks before starting and refuses with a message saying what to do. Relay it to the user; act on it only with their go-ahead.

- **Ollama not answering**: start Ollama. It needs 0.40.18 or later; earlier versions run Inkling 2 Mini about 3x slower ([why this model](../../../docs/adr/2026-11-26-delegate-to-local-runs-inkling-2-mini-on-the-main-ollama.md)).
- **Model missing**: it names the download size and the `ollama pull` command. It never downloads by itself. Ask the user before pulling 20 GB.
- **Another model ≥ 2 GB loaded** (`ollama ps`): it names it and gives `ollama stop <name>`. Two big models don't fit in 36 GB. The user's own hook helpers are the exception: session-eta's `qwen3.5:9b` and herdr-autolabel's `qwen2.5-coder:7b` are unloaded automatically, and both hooks hold off while a run is going.
- **Another delegate-local run in progress**: runs go one at a time; there is no fan-out.

Swap and memory pressure are printed as a note only. Most of the swap is in use on an ordinary day.
