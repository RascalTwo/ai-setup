# Backends

| backend | where | cap | accuracy | latency |
|---|---|---|---|---|
| `nimble-pc` | the Windows PC's 4070 Ti, 4-bit | 26 | 27.4% | **0.69s** |
| `ollama` | qwen2.5-coder:14b locally | 26 | 30.5% | 5.8s |
| `semif` | Qwen3.5-4B, MLX, in-process | 16 | 25.7% | ~2s |

`nimble-pc` is tried first and **is only alive while its server runs on the PC** — start it with
the Nimble server command in the home PC's machine note in basic-memory (`bm_search` for "home PC machine reference"; section "For ai-setup's personal skills").
It is not yet a service, so it dies with whatever session started it. The engine fails open to
the next backend and reports `fellback`.
