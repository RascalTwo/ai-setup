---
name: trace-to-svg
description: "Turns a raster image into an editable SVG with Baidu's Unlimited-SVG model on the home PC's GPU (the PC must be awake). Use for \"vectorize\", \"trace to SVG\", \"make this an SVG\" on logos, icons, diagrams, simple UI and flat art. Not for photos or dense illustrations: they are re-drawn or cut off at the token cap."
compatibility: Needs python3, ssh, scp, rsvg-convert and ImageMagick (magick) locally, and the home PC reachable as ssh homepc with the model installed in WSL.
rascaltwo-ai-setup:
  kind: skill
  personal: true
  state: false
  integrates:
    unlimited-svg: baidu/Unlimited-SVG, run through Transformers in WSL on the home PC
  requires:
    commands: [ssh, scp, rsvg-convert, magick]
    manual: [Home PC reachable as ssh homepc with the model installed in WSL (see the ADR)]
---

The model reads an image and writes SVG source token by token, so the result is real shapes, paths and text you can edit, not an embedded bitmap. It runs on the home PC (RTX 4070 Ti SUPER); nothing leaves the user's machines.

## Is the image a fit?

| Image | Result |
|---|---|
| Logo, icon | Near-perfect, 20-30 s |
| Diagram, PR hero | Strong, 1-2 min; a few misread words |
| Simple UI screenshot | Half good |
| Photo, dense illustration | Re-drawn loosely, or cut off at the token cap (no SVG) |

Say so before tracing a photo or a dense illustration; offer a crop or a simpler source.

## Run it

```bash
~/.agents/skills/trace-to-svg/trace_to_svg.py [--out DIR] [--wait SECONDS] [--max-tokens N] IMAGE...
```

Pass every image of one request in **one call**: loading the model takes 3-5 minutes, each image after it 20 s to 2.5 min. Run it as a background Bash call (`run_in_background: true`); it prints `LOAD` and one `STAT` line per image as they finish.

Per image `name.ext` it writes, next to the input or in `--out`:

- `name.svg`: the SVG, its viewBox cropped to the input's aspect ratio.
- `name.svg.png`: that SVG rendered, 2048 px on the long side.
- `name.compare.png`: input and render side by side.

The final summary gives per image the status (`OK`, `TRUNCATED at the token cap`, `INVALID`), seconds and tokens, then the model load time, the total and the token cap. A truncated or invalid image has no `.svg`; the model's raw text is kept as `name.raw.txt`. Exit 0 all `OK`, 1 some not, 2 the PC could not run it.

## Check the result

Read `name.compare.png` natively (`Read`): diagrams and UI screenshots misread words and drift in spacing, and only the picture shows it. Report what differs; do not call a half-good trace done.

## When the PC will not run it (exit 2)

Report the script's message to the user and stop:

- **Unreachable:** the PC is asleep or off. Do not retry; the user wakes it.
- **GPU busy:** the model needs about 14 GB of the 16 GB free. The message names the apps on the GPU. The user closes them; `--wait 600` waits up to ten minutes for that. Never stop apps on the PC yourself.
- **Another run is on the PC:** only one at a time.

The script always removes its job folder and scheduled task, stops the model process, and ends with a `PC clean:` line saying what the GPU and WSL look like. If that line says a model process is still running, tell the user.

The model, its venv and the reason for this setup: `docs/adr/2026-12-06-trace-images-to-svg-on-the-home-pc-gpu.md` in the ai-setup repo.
