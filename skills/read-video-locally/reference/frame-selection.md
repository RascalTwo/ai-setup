# Frame selection

The video path samples **uniformly** at `--fps`, which over-samples a static screencast (600 near-identical slides) and under-samples a fast-cut reel. [`claude-real-video`](https://github.com/HUANGCHIHHUNGLeo/claude-real-video) (`crv`, MIT, `pipx install claude-real-video`) solves *selection* and nothing else — no model, no API, just ffmpeg + Pillow + frame math — handing back scene-selected, deduplicated frames with timestamps. crv picks the frames, MLX Whisper still hears the audio, Qwen3-VL still does the reading. All local, still ~0 Claude vision tokens.

| Condition | Sampler | Why |
|---|---|---|
| clip ≥ 20s, `crv` on PATH | **crv** | long/static content: dedup is a large win |
| clip < 20s | **uniform** | see below — this is a correctness call |
| `crv` missing or failing | **uniform** + warning | crv is an optimization, never a hard dependency |
| first choice degenerates | **the other**, automatically | measured failure mode, detected and retried |

**Why short clips deliberately stay uniform.** crv's whole job is deleting near-duplicate frames — and a smooth tween *is* a run of near-duplicates. On a 5-second agent self-capture asking "did it slide or teleport?", dedup would eat the exact intermediate frames that answer the question. The real routing axis is the QUESTION (motion verdict vs. content), but sniffing the question is brittle, so duration stands in for it: agent captures are short and motion-shaped, real-world video is long and content-shaped. Override with `--frames crv|uniform` when the proxy is wrong.

**Degeneration retry.** Handed too many dense stills, Qwen3-VL loops one caption instead of reading each frame — measured twice: the same sentence for 14 consecutive frames, and later "similar to the previous one but a different layout" four times running. `looks_degenerate()` catches both (near-match on consecutive line bodies, not equality — an exact-match check misses the second), and the run retries with the other sampler.

Other flags: `--frames-dir DIR` to reuse an existing `crv -o DIR` output instead of running crv; `--remember` to let crv index the video (see privacy below). crv output is cached under `~/.agents/state/read-video-locally/cache/crv`, keyed by path+mtime+size, so a second question about the same video is fast (not with `--private`, which keeps it in a temp folder). The crv path belongs to the Mac engines; the stills engine picks its own frames.

- `--max-frames` (default 48) caps the stills; over the cap they're strided across the **full** range, so the first and last frame always survive. The kept frames are tiled into numbered contact sheets (`--tiles`, default 4x3) and read as images — **not** passed as loose stills. That is load-bearing, not cosmetic: measured on a 44-frame phone-UI capture, 24 raw stills made Qwen3-VL degenerate into one repeated caption for 14 consecutive frames, while the identical frames as sheets read every screen correctly. Same reason `--montage` exists.
- Useful `crv` flags: `--adaptive` (slow morphs/pans a fixed threshold misses), `--text-anchors` (force a frame per subtitle cue — good for lecture slides and talking heads), `--scene` to tune sensitivity, `--report` to open an HTML page and eyeball the threshold before committing.
- **Privacy:** crv indexes on-screen text of everything it watches into a memory db — a cross-video search corpus for `crv-ask`, *not* a reprocessing cache. This skill sets `CRV_NO_MEMORY=1` by default, because it gets pointed at client recordings and shouldn't quietly start a corpus. Pass `--remember` to opt in, and what it feeds is crv's own corpus at `~/.crv/memory.db` — where bare `crv` writes and `crv-ask` already reads, no env var needed. That db is **crv's, not this skill's**, which is why it does not live under `~/.agents/state/`: redirecting it would split the corpus in two and leave `crv-ask` searching the half this skill never wrote.

Reach for `--montage` instead when the question is a *fine-grained trajectory* over a couple of seconds (see `montage.md`); reach for `--frames-dir` when the clip is long, static-heavy, or downloaded from a URL.
