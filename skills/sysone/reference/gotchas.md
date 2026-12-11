# Gotchas that each cost hours

- **Hit-test every candidate** (`document.elementFromPoint`). A cookie modal otherwise leaves
  every element behind it in the action list and clicks land on the overlay — looks like the
  model is stuck for no reason.
- **Adopt new tabs** (`ctx.on("page")`). `target=_blank` otherwise leaves the agent reasoning
  about the old page, and the `done` gate reads success off the wrong document.
- **Wait ~1200ms after typing.** Async filters and autocompletes need to render, or a correct
  search looks like a failure.
- **Offer an honest give-up** (`blocked`). Without it, "stuck" can only be expressed as claiming
  success — that is a design flaw, not a model flaw.
- **Ollama adds ~18x overhead on embeddings** but is *faster* than a naive MLX port for
  decisions. Overhead only dominates when the compute is small. Measure each path.
- **`nomic-embed-text` wants no task prefix**; `search_query:`/`search_document:` cost 15 points.
