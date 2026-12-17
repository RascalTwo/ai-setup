# Montage mode (`--montage`) — brief / fine changes the video path averages away

The video path samples frames as a temporal sequence and **merges adjacent pairs**, so a *brief* event (a fast tween, a 6-frame transition) buried in a mostly-static clip gets averaged into a gist — the model reports a flat "it's a green plate" and misses the change entirely. Montage mode reframes the **temporal** question as a **spatial** one: it tiles sampled frames into one numbered contact-sheet and reads it in **image mode** (Qwen3-VL resolves a grid of stills far better than a fast transition).

```bash
uv run --script read_video.py capture.mp4 --montage \
  --crop 320:200:415:290 \                 # ffmpeg W:H:X:Y — zoom the tiles onto the subject
  --tiles 5x4 \                            # grid (default 4x3=12); more tiles = finer time resolution
  --question "Rate the plate disc's green brightness (0=black, 10=max bright green)."
```

It samples frames **inside the active window** (it auto-trims the settled tail via frame-diff, so a brief transition fills the grid instead of getting 2 tiles while 10 are wasted on the static end), numbers them, and returns a **per-tile 0–10 trajectory** — e.g. snap → `0,0,0,0,0,3,6,9,10,10,10,10`, tween → `0,0,0,3,5,6,7,8,9,10,10,10`. **The caller computes the verdict** from the trajectory (count transitional tiles / rise-width); the prompt never names "snap/gradual" so the model can't be led.

**Boundaries (measured):**
- Use it for **"how many in-between states were there"** — position-over-time, presence/appearance, a scalar that ramps. For **easing-feel / continuity / bounce**, the still-grid hides it: use the video path or a human.
- The model **smears a hard edge by ~2–3 tiles** (reads an instant jump as a short ramp). So separating a true snap from a *sub-0.2s* scalar tween is **marginal** — raise `--tiles` and judge on rise-WIDTH, not "any intermediate value". For a pure colour/brightness trajectory a **direct pixel read** (PIL on the frames) is more reliable than any model — reach for the model when the per-frame question is *semantic* (where/what/whether), not a number you could measure directly.
- Needs **Pillow** for the sheet build (declared in the script header).

## Recording a silent clip to verify (no new dependency)

If the app exposes a screenshot/debug hook, drive a sequence, capture a frame burst, and stitch:

```bash
ffmpeg -framerate 10 -pattern_type glob -i '/tmp/burst/*.png' -pix_fmt yuv420p /tmp/capture.mp4
uv run --script read_video.py /tmp/capture.mp4 --question "Did <expected motion> happen? If not, describe what visually happened."
```

This works even where OS screen-recording is blocked for the app (e.g. Godot via computer-use).
