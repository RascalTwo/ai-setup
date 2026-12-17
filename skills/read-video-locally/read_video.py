#!/usr/bin/env -S uv run --script
# /// script
# requires-python = ">=3.10"
# dependencies = ["pillow", "mlx-vlm; sys_platform == 'darwin'"]
# ///
"""read-video-locally: understand a video locally and return TEXT (~0 Claude vision tokens).

Splits the job across two local models on a shared timeline (seconds into the clip):
  - Whisper  hears the English voice track  -> word-level timestamped transcript
             (via the `transcribe-media` skill — MLX Whisper; openai-whisper fallback)
  - Qwen3-VL (via mlx-vlm) sees the picture  -> reasons over sampled frames, each stamped
The transcript is fed to Qwen3-VL as timestamped text context, so "spoken X at 0:42" lines up
with "frame at 0:42 shows Y". A vision-only model thus behaves like an audio+video model.
Where mlx-vlm does not exist (anything but a Mac) the eyes are the "stills" engine instead: ffmpeg stills
picked from the transcript (a frame at each sentence's start and middle, even spacing over silence), read
by the Ollama vision models of read-image-locally. --claude gives the same stills and transcript to a
throwaway Claude; --private leaves nothing derived from the video on disk.

TWO modes, auto-detected from the audio track:
  1. Narrated  (audio present): the narration BECOMES the query list — each spoken comment is
     verified against the video. No hand-authored question needed.
  2. Silent    (no/empty audio, e.g. an agent's own screen-capture): Whisper is skipped; the
     caller's --question (or dense captioning) drives the model. This is how an agent verifies
     motion-over-time it can't judge from a single screenshot.

On any hard failure prints 'RVL_FAILED ...' and exits non-zero — the caller should then extract
frames with ffmpeg and read them natively (the read-image-locally sibling policy).
"""
import argparse, base64, difflib, hashlib, json, math, shlex, shutil, subprocess, sys, tempfile, os, re

# read-image-locally is the one Ollama vision engine; siblings are found the way transcribe-media is.
sys.path.insert(0, os.path.join(os.path.dirname(os.path.realpath(__file__)), "..", "read-image-locally"))
import vision_judge as vj  # noqa: E402

HAS_MLX = sys.platform == "darwin"  # mlx-vlm (Qwen3-VL) exists only on Apple Silicon Macs

SILENCE_DB = -50.0  # mean_volume at/below this (or no audio stream) => treat as silent
STATE_DIR = os.path.expanduser("~/.agents/state/read-video-locally")
CACHE_DIR = os.path.join(STATE_DIR, "cache")   # crv frame output, keyed by path+mtime+size
# crv's OWN corpus, not this skill's state. Any bare `crv` run writes it and
# `crv-ask` searches it, so redirecting it here would split the user's index in
# two and leave crv-ask finding nothing. Same line drawn for ~/.voicemode.
MEMORY_DB = os.path.expanduser("~/.crv/memory.db")  # crv owns this; we only add to it with --remember


def run(cmd, **kw):
    # utf-8 explicitly: Windows would decode ffmpeg's and the transcriber's output as cp1252
    return subprocess.run(cmd, capture_output=True, text=True, encoding="utf-8", errors="replace", **kw)


def has_speech(video: str) -> bool:
    """True if the video has an audio stream that isn't effectively silent."""
    probe = run(["ffprobe", "-v", "error", "-select_streams", "a",
                 "-show_entries", "stream=codec_type", "-of", "csv=p=0", video])
    if "audio" not in probe.stdout:
        return False
    vd = run(["ffmpeg", "-hide_banner", "-i", video, "-af", "volumedetect", "-f", "null", "-"])
    m = re.search(r"mean_volume:\s*(-?[\d.]+) dB", vd.stderr)
    return bool(m) and float(m.group(1)) > SILENCE_DB


def default_whisper_model(platform: str = sys.platform) -> str | None:
    """The Mac has always asked for MLX Whisper by name; elsewhere transcribe-media picks its own engine."""
    return "large-v3-turbo" if platform == "darwin" else None


def transcribe_cmd(system: str = os.name) -> list | None:
    """How to run transcribe-media here. TRANSCRIBE_CMD (the test launcher's override, split like a shell
    line) names another interpreter, e.g. a venv that has onnx-asr; otherwise bash + transcribe.sh on
    posix, this Python + transcribe.py on Windows (no bash there). None when the skill isn't installed."""
    if os.environ.get("TRANSCRIBE_CMD"):
        return [t.strip('"') for t in shlex.split(os.environ["TRANSCRIBE_CMD"], posix=system != "nt")]
    sibling = os.path.join(os.path.dirname(os.path.realpath(__file__)), "..", "transcribe-media")
    if system == "nt":
        return [sys.executable, os.path.join(sibling, "transcribe.py")]
    script = os.path.join(sibling, "transcribe.sh")
    return ["bash", script] if os.path.exists(script) else None


def transcribe_segments(video: str, whisper_model: str | None) -> list:
    """Timestamped transcript as Whisper-shaped segments [{start,end,text,words[]}]. Delegates to the
    `transcribe-media` skill (the canonical speech-to-text primitive) and falls back to the openai-whisper
    CLI if that sibling isn't there. Both emit the same segments[].words[] JSON."""
    cmd = transcribe_cmd()
    with vj.temp_dir("rvl-") as d:
        if cmd:
            args = ["--model", whisper_model if re.search(r"[/\\]|\.bin$", whisper_model)
                    else f"mlx-community/whisper-{whisper_model}"] if whisper_model else []
            r = run([*cmd, video, "--output-dir", d, "--format", "json", "--language", "en", *args])
            if r.returncode != 0:
                raise RuntimeError(f"transcribe-media failed: {(r.stderr or r.stdout)[-400:]}")
        else:
            r = run(["whisper", video, "--model", whisper_model or "large-v3-turbo", "--language", "en",
                     "--word_timestamps", "True", "--output_format", "json", "--output_dir", d])
            if r.returncode != 0:
                raise RuntimeError(f"whisper failed: {r.stderr[-400:]}")
        jf = os.path.join(d, os.path.splitext(os.path.basename(video))[0] + ".json")
        with open(jf, encoding="utf-8") as fh:
            data = json.load(fh)
    return [{**s, "text": (s.get("text") or "".join(w["word"] for w in s.get("words", []))).strip()}
            for s in data.get("segments", [])]


def transcribe(video: str, whisper_model: str | None) -> list:
    """Word-level view of transcribe_segments: a list of {start,end,word}."""
    return [w for s in transcribe_segments(video, whisper_model) for w in s.get("words", [])]


def hms(sec: float) -> str:
    return f"{int(sec) // 3600:02d}:{int(sec) // 60 % 60:02d}:{int(sec) % 60:02d}"


def transcript_lines(segs: list) -> list:
    """One `00:00:02 text` line per spoken sentence."""
    return [f"{hms(s['start'])} {s['text'].strip()}" for s in segs if s["text"].strip()]


def fmt_ts(sec: float) -> str:
    return f"{int(sec) // 60}:{int(sec) % 60:02d}.{int((sec % 1) * 10)}"


def build_prompt(words: list, question: str | None, timeline: bool) -> str:
    """Shape the Qwen3-VL prompt. Video models are prompt-driven — never a generic caption."""
    if words:
        lines = " ".join(w["word"].strip() for w in words)
        # compact per-word timeline so the model can ground deictic words ("here"/"this")
        stamps = " ".join(f"[{fmt_ts(w['start'])}]{w['word'].strip()}" for w in words)
        head = (
            "A person is narrating this video. Below is their speech, first as plain text, then "
            "word-by-word with [m:ss.t] timestamps that share this clip's timeline.\n\n"
            f"NARRATION: {lines}\n\nTIMED: {stamps}\n\n"
            "Treat each spoken comment as a claim to VERIFY against the video. For each claim, "
            "state the timestamp, what was said, and whether the frames at that time confirm or "
            "contradict it. Describe the actual on-screen motion over time, not just static frames."
        )
        if question:
            head += f"\n\nAlso answer this specific question: {question}"
        return head
    if question:
        # Enumeration framing matters more than model size: asking the model to walk the frames
        # one by one before judging stops it from lazily summarizing fast motion as a "teleport".
        return (question + "\n\nFirst walk through the timestamped frames in order and note the "
                "position/state of the relevant subject in EACH frame. Only after that per-frame "
                "pass, answer — grounding the answer in how things change from frame to frame.")
    if timeline:
        return ("Give a timestamped description of the notable events and on-screen motion in this "
                "video. Use [m:ss] markers. Focus on what CHANGES over time (movement, appearance, "
                "disappearance, transitions), not a static description of any single frame.")
    raise SystemExit("RVL_FAILED: silent video and no --question given; pass --question or --timeline")


MLX_LOCK = os.path.expanduser("~/.agents/state/read-video-locally/mlx.lock")


def _generate(media_args: list, prompt: str, model: str, max_tokens: int) -> str:
    """Run mlx_vlm.generate over --video or --image and return just the assistant's answer."""
    import fcntl  # mlx is darwin-only, so this path never runs where fcntl is missing
    os.makedirs(os.path.dirname(MLX_LOCK), exist_ok=True)
    with open(MLX_LOCK, "w") as lock:
        # two runs each load ~9 GB of weights; together they ran the GPU out of memory (2026-12-12)
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            print("[rvl] another read-video-locally run holds the model; waiting for it", file=sys.stderr)
            fcntl.flock(lock, fcntl.LOCK_EX)
        r = run([sys.executable, "-m", "mlx_vlm.generate", "--model", model, *media_args,
                 "--max-tokens", str(max_tokens), "--temperature", "0",
                 "--repetition-penalty", "1.05",  # guard: quantized model can degenerate into repeats on dense frames
                 "--prompt", prompt])
    if r.returncode != 0:
        raise RuntimeError(f"mlx_vlm.generate failed: {r.stderr[-600:]}")
    out = r.stdout
    # the CLI echoes the prompt then the answer after the assistant turn; keep only the answer
    if "<|im_start|>assistant" in out:
        out = out.split("<|im_start|>assistant", 1)[1].lstrip("\n")
    # strip any trailing generation-stats block the CLI may append
    out = re.split(r"\n=+\s*\n(?:Files:|Prompt:)|\nPrompt:\s*\d", out)[0]
    return out.strip()


def ask_qwen(video: str, prompt: str, model: str, fps: float, max_tokens: int) -> str:
    return _generate(["--video", video, "--fps", str(fps)], prompt, model, max_tokens)


# ~120 frames = ~60 merged pairs x ~405 tokens = ~25k prompt tokens at 480p. A flat 4 fps on a
# 270 s clip was ~155k tokens, whose KV cache alone (~23 GB) ran a 36 GB Mac out of GPU memory.
# shortcut: budgets frames, not tokens; higher-resolution frames cost more each, so lower it if
# full-HD clips still run out of memory.
UNIFORM_FRAME_BUDGET = 120


def uniform_fps(requested: float | None, seconds: float) -> float:
    """--fps when given; unset, 4 fps capped so the whole clip stays within UNIFORM_FRAME_BUDGET frames."""
    if requested is not None:
        return requested
    return 4.0 if seconds <= 0 else round(min(4.0, UNIFORM_FRAME_BUDGET / seconds), 3)


def crv_frames(frames_dir: str, cap: int) -> tuple[list[str], str]:
    """Load a claude-real-video (`crv`) output dir as the frame source: scene-change selected and
    deduplicated, so a static screencast collapses instead of burning the budget on 600 identical
    stills. Returns (image paths in time order, a '#n=timestamp' map to paste into the prompt).

    This is the fix for the video path's blind spot: --fps samples uniformly, which over-samples a
    slide and under-samples a fast cut. crv picks frames that actually differ; we still read them.
    """
    meta = json.load(open(os.path.join(frames_dir, "frames.json")))["frames"]
    if not meta:
        raise RuntimeError(f"no frames in {frames_dir}/frames.json")
    if len(meta) > cap > 1:
        # even stride spanning the FULL range, not head-truncation — endpoints stay in, because the
        # tail of a clip is usually where the payoff is (a plain len/cap step drops the last frame)
        last = len(meta) - 1
        meta = [meta[round(i * last / (cap - 1))] for i in range(cap)]
    paths = [os.path.join(frames_dir, "frames", m["file"]) for m in meta]
    missing = [p for p in paths if not os.path.exists(p)]
    if missing:
        raise RuntimeError(f"frames.json lists {len(missing)} missing file(s), e.g. {missing[0]}")
    tmap = ", ".join(f"#{i + 1}={m['timestamp']}" for i, m in enumerate(meta))
    return paths, tmap


OMNI_MODEL = "lfm3-omni"


def omni_url() -> str:
    return vj.ollama_base() + "/v1/chat/completions"


OMNI_MAX_SECONDS = 180.0  # shortcut: tested on 60-100 s clips only; raise after testing longer audio
# Longer recordings go to Omni in pieces: Ollama refuses audio over 600 s, and 5-min chunks were what
# the 65-min meeting test used (2026-10-31: topics right per chunk, within-chunk times made up).
OMNI_CHUNK_SECONDS = 300.0


def ask_omni(video: str, question: str, frames: int = 30, width: int = 640,
             start: float = 0.0, length: float | None = None) -> str:
    """lfm3-omni (Ollama) hears the audio AND sees timestamped frames in one request, so no Whisper
    hand-off. Measured 2026-10-31 on 39 questions over 7 clips: beat the Whisper+Qwen3-VL path on what was said,
    sound-plus-picture and small-text questions, made up fewer answers (8 vs 13), was level on order of events."""
    import urllib.request
    installed = vj.ollama_models()
    if installed is not None and not vj.resolve_models([OMNI_MODEL], installed):
        raise RuntimeError(f"{OMNI_MODEL} is not pulled in Ollama")
    whole = length is None
    d = duration(video) if whole else length
    ts = [start + (i + 0.5) * d / frames for i in range(frames)]
    span = (f"a {int(d)}-second video" if whole else
            f"the part from {fmt_mmss(start)} to {fmt_mmss(start + d)} of a longer recording")
    with vj.temp_dir("rvl-") as tmp:
        content = [{"type": "text", "text": f"These are {frames} frames sampled evenly, in order, from "
                    f"{span}, followed by its audio track. Each frame is preceded by its timestamp."}]
        for i, t in enumerate(ts):
            jpg = os.path.join(tmp, f"f{i:02d}.jpg")
            r = run(["ffmpeg", "-loglevel", "error", "-y", "-ss", f"{t:.2f}", "-i", video,
                     "-frames:v", "1", "-vf", f"scale={width}:-1", "-q:v", "4", jpg])
            if r.returncode != 0:
                raise RuntimeError(f"frame extract failed: {r.stderr[-300:]}")
            content += [{"type": "text", "text": f"[{fmt_mmss(t)}]"},
                        {"type": "image_url", "image_url": {"url": "data:image/jpeg;base64,"
                                                            + base64.b64encode(open(jpg, "rb").read()).decode()}}]
        wav = os.path.join(tmp, "a.wav")
        r = run(["ffmpeg", "-loglevel", "error", "-y", *([] if whole else ["-ss", f"{start:.2f}", "-t", f"{d:.2f}"]),
                 "-i", video, "-vn", "-ac", "1", "-ar", "16000", wav])
        if r.returncode != 0:
            raise RuntimeError(f"audio extract failed: {r.stderr[-300:]}")
        content.append({"type": "input_audio", "input_audio": {
            "data": base64.b64encode(open(wav, "rb").read()).decode(), "format": "wav"}})
    content.append({"type": "text", "text": question + " Answer concisely and only from what is in the clip."
                    + ("" if whole else " Answer for this part only, and do not give times within it.")})
    body = json.dumps({"model": OMNI_MODEL, "stream": False, "max_tokens": 600,
                       "messages": [{"role": "user", "content": content}]}).encode()
    req = urllib.request.Request(omni_url(), body, {"Content-Type": "application/json"})
    return json.load(urllib.request.urlopen(req, timeout=900))["choices"][0]["message"]["content"].strip()


def fmt_mmss(sec: float) -> str:
    return f"{int(sec) // 60}:{int(sec) % 60:02d}"


def ask_omni_chunked(video: str, question: str) -> tuple[str, int]:
    """Ask the question of each OMNI_CHUNK_SECONDS piece; label each answer with its time range.
    Returns (text, usable chunks). The model's own times inside a chunk were made up in testing, so
    the chunk range is the only timing given."""
    d, out, ok, start = duration(video), [], 0, 0.0
    while start < d - 1:
        length = min(OMNI_CHUNK_SECONDS, d - start)
        try:
            ans = ask_omni(video, question, start=start, length=length)
        except Exception as e:
            print(f"[rvl] omni chunk {fmt_mmss(start)} failed: {e}", file=sys.stderr); ans = ""
        good = bool(ans) and not looks_degenerate(ans)
        ok += good
        out.append(f"[{fmt_mmss(start)}–{fmt_mmss(start + length)}] " + (ans if good else "(no usable answer)"))
        start += length
    return "\n\n".join(out), ok


CRV_MIN_SECONDS = 20.0  # below this, uniform wins — see pick_sampler()


def duration(video: str) -> float:
    r = run(["ffprobe", "-v", "error", "-show_entries", "format=duration",
             "-of", "csv=p=0", video])
    try:
        return float(r.stdout.strip())
    except ValueError:
        return 0.0


def pick_sampler(video: str) -> str:
    """'crv' or 'uniform'. The real axis is the QUESTION (a motion verdict wants every frame; a
    content question wants deduped ones), but sniffing the question is brittle, so duration stands
    in for it: agent self-captures are short and motion-shaped, real-world video is long and
    content-shaped. Short clips deliberately stay uniform — crv's job is deleting near-duplicates,
    and a smooth tween IS a run of near-duplicates, so dedup would eat the frames that answer
    'did it slide or teleport?'. That is a correctness call, not a speed one."""
    if not shutil.which("crv"):
        return "uniform"
    return "crv" if duration(video) >= CRV_MIN_SECONDS else "uniform"


def run_crv(video: str, root: str | None = None) -> str:
    """Select frames with claude-real-video; return its output dir. Cached per (path, mtime, size)
    so a second question about the same video doesn't re-extract.

    CRV_NO_MEMORY=1: crv otherwise indexes on-screen text of everything it sees into its memory db.
    That is a cross-video search corpus for `crv-ask`, NOT a reprocessing cache — and this skill is
    run on client material. Opt in with --remember, or just run bare `crv` when you want the index.
    With --remember this contributes to crv's own index at ~/.crv/memory.db, which is
    where `crv-ask` already looks. Nothing is redirected.
    """
    key = hashlib.sha1(f"{os.path.realpath(video)}:{os.path.getmtime(video)}:"
                       f"{os.path.getsize(video)}".encode()).hexdigest()[:16]
    out = os.path.join(root or os.path.join(CACHE_DIR, "crv"), key)
    if os.path.exists(os.path.join(out, "frames.json")):
        return out
    os.makedirs(os.path.dirname(out), exist_ok=True)
    env = {**os.environ}
    if root or not os.environ.get("RVL_CRV_REMEMBER"):  # an explicit root is --private's temp folder
        env["CRV_NO_MEMORY"] = "1"
    # --no-transcribe: crv ships its own Whisper, but this skill already has the MLX one (GPU).
    r = subprocess.run([shutil.which("crv") or "crv", video, "-o", out, "--no-transcribe", "--overwrite"],
                       capture_output=True, text=True, env=env)
    if r.returncode != 0 or not os.path.exists(os.path.join(out, "frames.json")):
        shutil.rmtree(out, ignore_errors=True)
        raise RuntimeError(f"crv failed: {(r.stderr or r.stdout)[-400:]}")
    return out


def looks_degenerate(answer: str, run_len: int = 4, sim: float = 0.93) -> bool:
    """True if the model looped one caption instead of reading each frame. Two measured failures:
    24 raw phone screenshots produced the SAME sentence for 14 consecutive frames (exact repeat),
    and a later run emitted 'similar to the previous one but a different layout' four times running
    (near repeat, only the ordinal changed). So compare consecutive line bodies for near-identity,
    not equality — an exact-match check misses the second failure entirely."""
    bodies = []
    for line in answer.splitlines():
        # strip the index/timestamp/markdown scaffolding wholesale — a per-line timestamp differs
        # every line, so leaving any of it in makes identical captions compare as distinct
        body = " ".join(re.sub(r"[\d:().,\[\]#*_>-]+", " ", line).lower().split())
        if len(body) > 25:
            bodies.append(body)
    longest = run = 1
    for i in range(1, len(bodies)):
        near = (bodies[i] == bodies[i - 1]
                or difflib.SequenceMatcher(None, bodies[i], bodies[i - 1]).ratio() >= sim)
        run = run + 1 if near else 1
        longest = max(longest, run)
    return longest >= run_len


def crv_grids(paths: list, tiles: str, out_dir: str) -> list:
    """Tile crv's selected frames into numbered contact sheets — tile #n is the #n of the timestamp
    map from crv_frames(), so the model can cite real times. Sheets, not loose stills: see paste_grid."""
    from PIL import Image
    cols, rows = (int(x) for x in tiles.lower().split("x"))
    per = cols * rows
    sheets = []
    for start in range(0, len(paths), per):
        chunk = paths[start:start + per]
        out = os.path.join(out_dir, f"sheet_{len(sheets) + 1:02d}.png")
        paste_grid([Image.open(p).convert("RGB") for p in chunk],
                   [str(start + i + 1) for i in range(len(chunk))],
                   cols, -(-len(chunk) // cols), out)   # last sheet may be short: only the rows it needs
        sheets.append(out)
    return sheets


def build_montage(video: str, out_png: str, tiles: str, crop: str | None) -> int:
    """Sample frames evenly across the clip, optionally crop to an ROI, number them, and tile into
    one image. Returns the tile count. A montage turns a brief/fine TEMPORAL change into a SPATIAL
    one — Qwen3-VL reads a grid of stills far more reliably than it resolves a fast transition in
    the video path (where a short event gets averaged into a static-looking gist)."""
    try:
        from PIL import Image, ImageDraw, ImageFont
    except ImportError:
        raise RuntimeError("montage needs Pillow: pip install pillow")
    cols, rows = (int(x) for x in tiles.lower().split("x"))
    count = cols * rows
    with vj.temp_dir("rvl-") as d:
        # ponytail: extract all frames then subsample — fine for short capture clips; for a long
        # video add an `fps=` pre-filter to cap extraction.
        r = run(["ffmpeg", "-hide_banner", "-i", video, "-vsync", "0",
                 os.path.join(d, "f_%05d.png")])
        frames = sorted(f for f in os.listdir(d) if f.endswith(".png"))
        if len(frames) < count:
            raise RuntimeError(f"montage: only {len(frames)} frames, need >= {count} for {tiles}")
        # Trim the settled tail before sampling: a brief transition (often early) must FILL the grid,
        # not get 2 tiles while a long static tail wastes the other 10 (which makes the model invent
        # a ramp across near-duplicate tiles). Find where motion stops via frame-to-frame diff, keep a
        # short hold, then sample within [0, settle+hold].
        grays = [Image.open(os.path.join(d, f)).convert("L").resize((32, 32)).tobytes() for f in frames]
        def mad(a, b):
            return sum(abs(x - y) for x, y in zip(a, b)) / len(a)
        diffs = [mad(grays[i - 1], grays[i]) for i in range(1, len(grays))]
        peak = max(diffs) if diffs else 0.0
        # last frame whose change exceeds 12% of the peak change = the motion's settle point
        settle = max((i + 1 for i, dv in enumerate(diffs) if dv > peak * 0.12), default=len(frames) - 1)
        end = min(len(frames) - 1, settle + max(2, count // 6))
        # Sample WITHIN the active window even if it's shorter than the grid — a snap has only ~2
        # distinct states, so duplicating them (6 black + 6 green) is the CORRECT step signature.
        # Falling back to the full clip here would re-bury the transition.
        window = frames[: end + 1] if end >= 1 else frames
        idx = [round(i * (len(window) - 1) / (count - 1)) for i in range(count)]
        frames = window
        box = None
        if crop:  # ffmpeg-style "W:H:X:Y" -> PIL (left, upper, right, lower)
            w, h, x, y = (int(v) for v in crop.split(":"))
            box = (x, y, x + w, y + h)
        images = [Image.open(os.path.join(d, frames[i])).convert("RGB") for i in idx]  # convert = load
        if box:
            images = [im.crop(box) for im in images]
    paste_grid(images, [str(n) for n in range(1, count + 1)], cols, rows, out_png)
    return count


def paste_grid(images: list, labels: list, cols: int, rows: int, out_png: str, tw: int = 280) -> None:
    """Number each still and tile them into ONE sheet. Shared by --montage and --frames-dir: reading
    a numbered grid as a single image is what stops Qwen3-VL degenerating into a repeated caption
    when handed a pile of dense stills (measured: 24 raw phone screenshots -> the model looped one
    line for 14 of them; the same frames as sheets read correctly)."""
    from PIL import Image, ImageDraw, ImageFont
    th = round(tw * images[0].height / images[0].width)
    try:
        font = ImageFont.truetype("/System/Library/Fonts/Supplemental/Arial Bold.ttf", round(th * 0.22))
    except Exception:
        font = ImageFont.load_default()
    tiles_img = []
    for im, label in zip(images, labels):
        im = im.resize((tw, th))
        dr = ImageDraw.Draw(im)
        dr.rectangle([2, 2, 6 + dr.textlength(label, font=font), 4 + round(th * 0.24)], fill="black")
        dr.text((5, 2), label, fill="yellow", font=font)
        tiles_img.append(im)
    pad = 6
    canvas = Image.new("RGB", (cols * tw + (cols + 1) * pad, rows * th + (rows + 1) * pad), "white")
    for n, im in enumerate(tiles_img):
        c, rr = n % cols, n // cols
        canvas.paste(im, (pad + c * (tw + pad), pad + rr * (th + pad)))
    canvas.save(out_png)


def montage_prompt(question: str | None, count: int) -> str:
    """Neutral, NON-leading prompt. The model is a SENSOR (per-tile reading), never the judge —
    naming a verdict ("snap"/"gradual") or the expected levels makes it parrot the framing instead
    of reading pixels. The caller computes the verdict from the returned trajectory."""
    grid = (f"This is a grid of {count} numbered frames of one scene in time order (tile 1 = "
            f"earliest; read left-to-right, top-to-bottom).")
    if question:
        # caller says WHAT to measure per tile; we enforce the bare-integer sensor contract
        return (f"{grid}\n\n{question}\n\nFor EACH tile 1..{count} give exactly one integer 0-10. "
                f"Reply with exactly {count} comma-separated integers in tile order and NOTHING "
                f"else. Do not name or describe the change in words.")
    return (f"{grid} For EACH tile 1..{count}, output one integer 0-10 rating how far the main "
            f"on-screen change has progressed in that tile (0 = initial state, 10 = final state). "
            f"Reply with exactly {count} comma-separated integers in tile order and nothing else.")


STILLS_CAP = 16     # shortcut: one Ollama call per still, so this bounds a run; --max-frames is crv's cap, not this
STILL_GAP = 3.0     # longest stretch of the clip left without a still


def pick_frame_times(segs: list, dur: float, cap: int = STILLS_CAP) -> list:
    """Seconds at which to take stills: one at each spoken sentence's start and one in its middle (the
    narrator says when to look), then evenly spaced stills wherever more than STILL_GAP seconds go
    unseen (silence, or a silent clip). Over `cap`, an even stride keeps the first and last."""
    if dur <= 0:
        return [0.0]
    last = max(dur - 0.2, 0.0)
    pts = {min(max(round(t, 2), 0.0), last) for s in segs for t in
           ([s["start"] + 0.15] + ([(s["start"] + s["end"]) / 2] if s["end"] - s["start"] > 1.5 else []))}
    if not pts:  # nothing spoken: even spacing over the whole clip, each still mid-stretch
        n = math.ceil(dur / STILL_GAP)
        pts = {round((i + 0.5) * dur / n, 2) for i in range(n)}
    edges = [0.0, *sorted(pts), dur]
    for a, b in zip(edges, edges[1:]):
        k = math.ceil((b - a) / STILL_GAP) - 1
        pts |= {round(a + (b - a) * j / (k + 1), 2) for j in range(1, k + 1)}
    pts = sorted(pts)
    if len(pts) > cap:
        pts = [pts[round(i * (len(pts) - 1) / (cap - 1))] for i in range(cap)]
    return pts


def extract_frames(video: str, times: list, out_dir: str) -> list:
    """One jpg per time, 1280 px wide at most so small print stays legible. Returns [(time, path)]."""
    frames = []
    for i, t in enumerate(times):
        jpg = os.path.join(out_dir, f"f{i + 1:02d}_{int(t) // 60}m{int(t) % 60:02d}s.jpg")
        r = run(["ffmpeg", "-loglevel", "error", "-y", "-ss", f"{t:.2f}", "-i", video, "-frames:v", "1",
                 "-vf", "scale='min(1280,iw)':-2", "-q:v", "3", jpg])
        if r.returncode != 0 or not os.path.exists(jpg):
            raise RuntimeError(f"frame extract at {fmt_mmss(t)} failed: {r.stderr[-300:]}")
        frames.append((t, jpg))
    return frames


def stills_task(segs: list, question: str | None, timeline: bool) -> str:
    if question:
        return question
    if timeline:
        return ("Give a timestamped description of the notable events in this video. Use [m:ss] markers. "
                "Focus on what CHANGES over time, not a static description of any single still.")
    if segs:
        return ("Treat each spoken comment as a claim to VERIFY against the stills. For each, state the "
                "time, what was said, and whether the stills at that time confirm or contradict it.")
    raise SystemExit("RVL_FAILED: silent video and no --question given; pass --question or --timeline")


def read_stills(video: str, segs: list, task: str, work: str, models: list, claude: bool) -> tuple[str, str]:
    """Answer `task` from what is said (the transcript) and what is seen (stills picked from it).
    Returns (answer, header tail). Claude gets the stills and the transcript in one go; the local path
    has an Ollama vision model write notes per still, then answers from transcript + notes."""
    frames = extract_frames(video, pick_frame_times(segs, duration(video)), work)
    said = "\n".join(transcript_lines(segs)) or "(nobody speaks)"
    if claude:
        listing = ", ".join(f"{os.path.basename(p)} = {fmt_mmss(t)}" for t, p in frames)
        prompt = (f"These are {len(frames)} stills from one video, in time order ({listing}). "
                  f"What the person said, with times:\n{said}\n\n{task}\n"
                  "Answer from what is said and what is shown. Copy codes and numbers exactly, character "
                  "for character; if the stills do not show something, say so.")
        return vj.claude_answer([p for _, p in frames], prompt), f"frames={len(frames)}"
    notes, model = [], None
    for t, path in frames:
        heard = next((s["text"].strip() for s in segs if s["start"] - 0.5 <= t <= s["end"] + 0.5), "")
        prompt = (f"This is one still from a video, at {fmt_mmss(t)}."
                  + (f' The person was saying: "{heard}".' if heard else "")
                  + f" The question about the video is: {task}\nList exactly what is visible that matters "
                  "for it: every piece of text, code and number copied character for character, and the "
                  "objects. If nothing matters, say 'nothing relevant'.")
        with open(path, "rb") as fh:
            got = next(vj.answers(models, [base64.b64encode(fh.read()).decode()], prompt, think=False), None)
        model = model or (got[0] if got else None)
        notes.append(f"[{fmt_mmss(t)}] " + (" / ".join(l.strip() for l in got[1].splitlines() if l.strip())
                                              if got else "(unreadable)"))
    if model is None:
        raise RuntimeError("no local vision model could read the stills")
    prompt = (f"Question: {task}\n\nWhat was said, with times:\n{said}\n\n"
              "What the stills showed, one note per still, in time order:\n" + "\n".join(notes)
              + "\n\nAnswer the question using only the two parts above. A card or object that shows in "
              "several stills in a row is one item. Copy codes exactly as a note writes them. If the notes "
              "disagree or none shows the answer, say so. Answer in plain words, one short line per part "
              "of the question.")
    got = next(vj.answers([model], [], prompt, think=False), None)
    if not got:
        raise RuntimeError("the vision model gave no final answer")
    return got[1], f"frames=stills:{len(frames)} model={model}"


def main() -> None:
    ap = argparse.ArgumentParser(description="Understand a (possibly narrated) video locally; return text.")
    ap.add_argument("video")
    ap.add_argument("--question", help="specific question; required for silent video unless --timeline")
    ap.add_argument("--timeline", action="store_true",
                    help="dense timestamped description (reusable, cache it)")
    ap.add_argument("--model", default="mlx-community/Qwen3-VL-8B-Instruct-8bit",
                    help="mlx-vlm model repo/path. 8bit (~10GB) is the default — it enumerates "
                         "frames reliably; 4bit is faster/smaller but degenerates on dense frames.")
    ap.add_argument("--whisper-model", default=default_whisper_model(),
                    help="default: large-v3-turbo on a Mac; elsewhere transcribe-media picks its engine")
    ap.add_argument("--fps", type=float, default=None,
                    help="frames/sec sampled (sampled = duration*fps, merged by 2, capped at 768). "
                         "Default: 4, lowered on clips over 30 s to keep ~120 frames, which fit in "
                         "memory. Too few frames and smooth motion can read as teleporting; too many "
                         "run out of GPU memory or make the 4-bit model degenerate. Passing --fps "
                         "skips the cap.")
    # ponytail: uniform fps; densify around narrated windows only if alignment proves too coarse
    ap.add_argument("--max-tokens", type=int, default=1200)
    ap.add_argument("--montage", action="store_true",
                    help="brief/fine-change mode: tile sampled frames into ONE numbered image and "
                         "read it in image mode (Qwen resolves a grid of stills far better than a "
                         "fast transition in the video path). Returns a per-tile 0-10 trajectory; "
                         "the CALLER computes snap-vs-gradual. Best for 'how many in-between states' "
                         "questions — for easing-feel/continuity use the video path or a human.")
    ap.add_argument("--crop", help="montage ROI as ffmpeg 'W:H:X:Y' to zoom the tiles on the subject")
    ap.add_argument("--tiles", default="4x3", help="montage grid, e.g. 4x3 (default) = 12 frames")
    ap.add_argument("--frames", choices=("auto", "crv", "uniform"), default="auto",
                    help="frame source. auto (default): crv for clips >=20s when it's installed, "
                         "uniform below that — and if the first choice's answer degenerates, the "
                         "other is tried automatically. Force one to pin the behaviour.")
    ap.add_argument("--frames-dir",
                    help="use an EXISTING claude-real-video output dir (`crv <video> -o DIR`) "
                         "instead of letting this skill run crv itself. Implies --frames crv.")
    ap.add_argument("--remember", action="store_true",
                    help="let crv index this video's on-screen text into its own corpus at "
                         "~/.crv/memory.db, where `crv-ask` already looks. Off by default: this "
                         "skill gets pointed at client material and shouldn't quietly start a corpus.")
    ap.add_argument("--max-frames", type=int, default=48,
                    help="cap on --frames-dir stills (image mode has no 2:1 merge to lean on)")
    ap.add_argument("--engine", choices=("auto", "omni", "qwen", "stills"), default="auto",
                    help="auto (default): lfm3-omni for a --question on a clip with audio up to 3 min, "
                         "else Whisper+Qwen3-VL on a Mac and the stills engine elsewhere. Pass omni for "
                         "how-it-sounded questions (mood, voices, noises) on longer recordings: it answers "
                         "per 5-min chunk. Pass qwen for order-of-events questions or motion verdicts "
                         "(Mac only). Pass stills to read transcript-chosen stills with Ollama vision "
                         "models, which is what a non-Mac always does. omni falls back on failure.")
    ap.add_argument("--vision-models", default=vj.DEFAULT_TIERS,
                    help="stills engine: Ollama vision models to try, in order (read-image-locally's tiers)")
    ap.add_argument("--transcript", action="store_true",
                    help="print only what is said, one `hh:mm:ss text` line per sentence, and stop")
    ap.add_argument("--claude", action="store_true",
                    help="answer with a throwaway Claude (Read only) given the stills and the transcript, "
                         "instead of a local vision model")
    ap.add_argument("--private", action="store_true",
                    help="leave nothing derived from the video on disk (no crv cache, no sheet beside the "
                         "video), and never tell the caller to read the file itself")
    ap.add_argument("--barcodes", action="store_true",
                    help="print every barcode and QR code in any frame, read from the stripes, and stop")
    a = ap.parse_args()
    for stream in (sys.stdout, sys.stderr):  # Windows pipes default to cp1252
        if hasattr(stream, "reconfigure"):
            stream.reconfigure(encoding="utf-8", errors="replace")

    if not os.path.exists(a.video):
        print(f"RVL_FAILED: no such file: {a.video}"); sys.exit(2)
    if a.private and a.remember:
        print("RVL_FAILED: --private and --remember contradict: --remember keeps what crv read."); sys.exit(2)
    if a.claude and a.montage:
        print("RVL_FAILED: --claude does not combine with --montage (a local sensor reading)."); sys.exit(2)
    if a.barcodes:
        return vj.barcodes_only(a.video)
    a.question = vj.with_barcodes(a.video, a.question)
    # one folder for everything this run derives from the video, removed however the run ends
    try:
        with vj.temp_dir("rvl-") as work:
            read(a, work)
    finally:
        if vj.report_leftovers() and a.private:
            sys.exit(4)  # a private picture is still on disk: say so even though there may be an answer


def read(a, work: str) -> None:
    # The caller may be denied Read on this video, so --private points at --claude, never at Read.
    fallback = ("Retry with --claude; do not read the video yourself." if a.private
                else "Fall back: extract frames with ffmpeg and read them natively.")

    if a.transcript:
        try:
            segs = transcribe_segments(a.video, a.whisper_model) if has_speech(a.video) else []
        except Exception as e:
            print(f"RVL_FAILED: {e}"); sys.exit(3)
        if not segs:
            print("[rvl] no speech found", file=sys.stderr)
        print("\n".join(transcript_lines(segs)))
        return

    if a.montage:
        out_png = os.path.join(work, "montage.png") if a.private else os.path.splitext(a.video)[0] + ".montage.png"
        try:
            count = build_montage(a.video, out_png, a.tiles, a.crop)
            answer = _generate(["--image", out_png], montage_prompt(a.question, count), a.model, a.max_tokens)
        except Exception as e:
            print(f"RVL_FAILED: {e}\n{fallback}")
            sys.exit(3)
        if not answer:
            print(f"RVL_FAILED: empty model output. {fallback}"); sys.exit(3)
        print(f"[read-video-locally OK] mode=montage model={a.model} tiles={a.tiles}"
              + ("" if a.private else f" sheet={out_png}"))
        print(answer)
        return

    speech = has_speech(a.video)
    if not a.claude and (a.engine == "omni" or (a.engine == "auto" and speech and a.question and not a.timeline
                                                and not a.frames_dir and duration(a.video) <= OMNI_MAX_SECONDS)):
        try:
            if not a.question:
                raise RuntimeError("--engine omni needs --question")
            if duration(a.video) > OMNI_MAX_SECONDS:
                answer, ok = ask_omni_chunked(a.video, a.question)
                if ok:
                    print(f"[read-video-locally OK] mode=omni-chunked model={OMNI_MODEL} "
                          f"chunk={int(OMNI_CHUNK_SECONDS)}s usable={ok}")
                    print(answer)
                    return
                raise RuntimeError("no chunk gave a usable answer")
            answer = ask_omni(a.video, a.question)
            if answer and not looks_degenerate(answer):
                print(f"[read-video-locally OK] mode=omni model={OMNI_MODEL} audio={'yes' if speech else 'no'}")
                print(answer)
                return
            print("[rvl] omni gave empty/repeated output; falling back", file=sys.stderr)
        except Exception as e:
            print(f"[rvl] omni failed, falling back: {e}", file=sys.stderr)

    stills = a.claude or a.engine == "stills" or (a.engine != "qwen" and not HAS_MLX)
    segs, words, mode = [], [], "silent"
    try:
        if speech:
            if stills:
                segs = transcribe_segments(a.video, a.whisper_model)
                words = [w for s in segs for w in s.get("words", [])]
            else:
                words = transcribe(a.video, a.whisper_model)
            mode = "narrated"
    except Exception as e:
        print(f"[rvl] whisper step failed, continuing without narration: {e}", file=sys.stderr)

    if stills:
        try:
            answer, tail = read_stills(a.video, segs, stills_task(segs, a.question, a.timeline), work,
                                       [m.strip() for m in a.vision_models.split(",") if m.strip()], a.claude)
        except RuntimeError as e:
            print(f"RVL_FAILED: {e}\n{fallback}")
            sys.exit(3)
        print(f"[read-video-locally OK] mode={'claude' if a.claude else mode} {tail} words={len(words)}")
        print(answer)
        return

    prompt = build_prompt(words, a.question, a.timeline)
    if a.remember:
        os.environ["RVL_CRV_REMEMBER"] = "1"

    def via_crv() -> tuple[str, str]:
        paths, tmap = crv_frames(a.frames_dir or run_crv(a.video, os.path.join(work, "crv") if a.private else None),
                                 a.max_frames)
        sheets = crv_grids(paths, a.tiles, work)
        p = (f"The image(s) are numbered contact sheets of {len(paths)} scene-selected stills from "
             f"ONE video, in chronological order (tile 1 is earliest). Tile number -> source "
             f"timestamp: {tmap}. Consecutive tiles are TIME PASSING in one recording, not separate "
             f"pictures; cite the timestamp above, and never repeat the same description for "
             f"consecutive tiles without re-reading each tile's actual content. The tiles are NOT "
             f"evenly spaced in time — they were chosen where the picture changed — so derive any "
             f"duration ONLY by subtracting the timestamps above, never from tile adjacency.\n\n"
             + prompt)
        return _generate(["--image", *sheets], p, a.model, a.max_tokens), \
            f"crv:{len(paths)}f/{len(sheets)}sheet"

    def via_uniform() -> tuple[str, str]:
        fps = uniform_fps(a.fps, duration(a.video))
        return ask_qwen(a.video, prompt, a.model, fps, a.max_tokens), f"uniform:fps={fps}"

    fns = {"crv": via_crv, "uniform": via_uniform}
    if a.frames_dir or a.frames != "auto":
        order = ["crv" if a.frames_dir else a.frames]
    else:
        # route, then keep the OTHER sampler as the retry — the two fail on opposite content, so
        # whichever the router picked wrong, its counterpart is the one that recovers it
        first = pick_sampler(a.video)
        order = [first, "uniform" if first == "crv" else "crv"]

    answer = src = None
    for i, name in enumerate(order):
        try:
            answer, src = fns[name]()
        except Exception as e:
            print(f"[rvl] {name} sampler failed: {e}", file=sys.stderr)
            answer = None
            continue
        if not answer or looks_degenerate(answer):
            last = i + 1 == len(order)
            why = "empty output" if not answer else "one caption repeated across frames"
            print(f"[rvl] {name} degraded ({why})"
                  + ("" if last else f"; retrying via {order[i + 1]}"), file=sys.stderr)
            if not last:
                answer = None
                continue
        break
    if not answer:
        print(f"RVL_FAILED: no sampler produced usable output.\n{fallback}")
        sys.exit(3)

    print(f"[read-video-locally OK] mode={mode} frames={src} model={a.model} words={len(words)}")
    print(answer)


if __name__ == "__main__":
    main()
