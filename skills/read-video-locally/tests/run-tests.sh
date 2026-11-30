#!/bin/bash
# Self-check for read-video-locally. Builds tiny narrated + silent clips, then exercises the
# fast/cheap parts of the engine (no heavy Qwen3-VL load). Run after changing read_video.py.
set -euo pipefail
HERE="$(cd "$(dirname "$0")/.." && pwd)"
T="$(mktemp -d)"; trap 'rm -rf "$T"' EXIT
fail() { echo "FAIL: $*"; exit 1; }

# --- 0. model-free tests: stills engine, --transcript, --claude, --private (the same file runs on Windows)
uv run --quiet --with pillow python "$HERE/tests/test_pc.py" || fail "tests/test_pc.py"

# --- build fixtures: known narration + a moving box, plus a silent copy --------------------------
say -v Samantha -o "$T/n.aiff" "The red box appears now. Watch it slide to the right." 2>/dev/null \
  || fail "macOS 'say' unavailable"
DUR=$(ffprobe -v error -show_entries format=duration -of csv=p=0 "$T/n.aiff")
ffmpeg -hide_banner -loglevel error -f lavfi -i color=c=white:s=320x180:d=$DUR \
  -f lavfi -i color=c=red:s=40x40:d=$DUR \
  -filter_complex "[0][1]overlay=x='(W-40)*t/${DUR%.*}':y=70" -pix_fmt yuv420p "$T/m.mp4"
ffmpeg -hide_banner -loglevel error -i "$T/m.mp4" -i "$T/n.aiff" -c:v copy -c:a aac -shortest "$T/narrated.mp4"
ffmpeg -hide_banner -loglevel error -i "$T/m.mp4" -c copy "$T/silent.mp4"

# --- 1. silence detection: narrated has speech, silent does not ----------------------------------
uv run --quiet --with pillow python - "$HERE/read_video.py" "$T/narrated.mp4" "$T/silent.mp4" <<'PY' || fail "has_speech"
import importlib.util, sys
spec = importlib.util.spec_from_file_location("nv", sys.argv[1]); nv = importlib.util.module_from_spec(spec)
spec.loader.exec_module(nv)
assert nv.has_speech(sys.argv[2]) is True,  "narrated clip should have speech"
assert nv.has_speech(sys.argv[3]) is False, "silent clip should NOT have speech"
print("ok: has_speech narrated=True silent=False")
PY

# --- 2. whisper word-timestamps actually come back -----------------------------------------------
uv run --quiet --with pillow python - "$HERE/read_video.py" "$T/narrated.mp4" <<'PY' || fail "transcribe"
import importlib.util, sys
spec = importlib.util.spec_from_file_location("nv", sys.argv[1]); nv = importlib.util.module_from_spec(spec)
spec.loader.exec_module(nv)
words = nv.transcribe(sys.argv[2], "large-v3-turbo")
assert len(words) >= 5, f"expected several words, got {len(words)}"
assert all("start" in w and "word" in w for w in words), "words need start+word"
assert any("box" in w["word"].lower() for w in words), "should hear 'box'"
print(f"ok: transcribe -> {len(words)} word-stamps")
PY

# --- 3. prompt construction for all three modes --------------------------------------------------
uv run --quiet --with pillow python - "$HERE/read_video.py" <<'PY' || fail "build_prompt"
import importlib.util, sys
spec = importlib.util.spec_from_file_location("nv", sys.argv[1]); nv = importlib.util.module_from_spec(spec)
spec.loader.exec_module(nv)
w = [{"start":0.1,"end":0.3,"word":"box"}]
assert "VERIFY" in nv.build_prompt(w, None, False),        "narrated mode -> verify"
assert "specific question" in nv.build_prompt(w, "Q?", False), "narrated+question appends Q"
sq = nv.build_prompt([], "Q?", False)
assert "Q?" in sq and "per-frame" in sq, "silent+question uses the question + enumeration framing"
assert "timestamped description" in nv.build_prompt([], None, True), "timeline -> dense caption"
try:
    nv.build_prompt([], None, False); assert False, "silent+no-question should exit"
except SystemExit as e:
    assert "RVL_FAILED" in str(e)
print("ok: build_prompt covers narrated / +question / silent / timeline / fail")
PY

# --- 4. fallback: missing file -> RVL_FAILED, non-zero --------------------------------------------
if uv run --quiet --with pillow python "$HERE/read_video.py" "$T/nope.mp4" >"$T/out" 2>&1; then
  fail "missing file should exit non-zero"
fi
grep -q "RVL_FAILED" "$T/out" || fail "missing file should print RVL_FAILED"
echo "ok: missing-file fallback -> RVL_FAILED"

# --- 5. montage prompt: neutral sensor contract, never leads the verdict -------------------------
uv run --quiet --with pillow python - "$HERE/read_video.py" <<'PY' || fail "montage_prompt"
import importlib.util, sys
spec = importlib.util.spec_from_file_location("nv", sys.argv[1]); nv = importlib.util.module_from_spec(spec)
spec.loader.exec_module(nv)
p = nv.montage_prompt("Rate the plate brightness.", 12)
assert "Rate the plate brightness." in p, "caller question must be carried through"
assert "exactly 12" in p and "integer" in p, "must enforce 12 bare integers"
assert not any(w in p.lower() for w in ("gradual", "sudden", "snap")), "prompt must NOT leak a verdict"
assert "9" in nv.montage_prompt(None, 9), "default prompt honours the tile count"
print("ok: montage_prompt is a neutral per-tile sensor contract")
PY

# --- 6. montage builder: trims the static tail; hard cut -> STEP, fade -> RAMP --------------------
# Tests the frame trim/sample/tile logic (the part that was buggy), measured with PIL — no model.
ffmpeg -hide_banner -loglevel error -f lavfi -i color=c=black:s=160x120:d=1.5 \
  -f lavfi -i color=c=0x00ff00:s=160x120:d=1.5 \
  -filter_complex "[0:v][1:v]concat=n=2:v=1[v]" -map "[v]" -pix_fmt yuv420p "$T/snap.mp4"
ffmpeg -hide_banner -loglevel error -f lavfi -i color=c=0x00ff00:s=160x120:d=3 \
  -vf "fade=t=in:st=0:d=3" -pix_fmt yuv420p "$T/fade.mp4"
uv run --quiet --with pillow python - "$HERE/read_video.py" "$T/snap.mp4" "$T/fade.mp4" "$T/mont.png" <<'PY' || fail "build_montage"
import importlib.util, sys
from PIL import Image
spec = importlib.util.spec_from_file_location("nv", sys.argv[1]); nv = importlib.util.module_from_spec(spec)
spec.loader.exec_module(nv)
def transitional(video):  # count montage tiles that are mid-green (neither dark nor full)
    cnt = nv.build_montage(video, sys.argv[4], "4x3", None)
    im = Image.open(sys.argv[4]).convert("RGB")
    tw, pad = 280, 6; th = round(tw * 120 / 160)  # source 160x120, no crop
    vals = []
    for n in range(cnt):
        c, r = n % 4, n // 4
        x = pad + c * (tw + pad) + tw // 2; y = pad + r * (th + pad) + th // 2
        vals.append(round(im.getpixel((x, y))[1] / 25.5))
    return vals, sum(1 for v in vals if 2 <= v <= 8)
sv, st = transitional(sys.argv[2]); fv, ft = transitional(sys.argv[3])
print(f"snap montage {sv} transitional={st}")
print(f"fade montage {fv} transitional={ft}")
assert st <= 2, f"hard cut should yield ~0 transitional tiles, got {st}: {sv}"
assert ft >= 4, f"fade should yield several transitional tiles, got {ft}: {fv}"
assert ft > st, "fade montage must show more transitional tiles than a hard cut"
print("ok: build_montage trims tail -> step(cut) vs ramp(fade)")
PY


# --- 4. crv frame-source: stride keeps endpoints, missing files fail loudly ----------------------
uv run --quiet --with pillow python - "$HERE/read_video.py" <<'PY' || fail "crv_frames"
import importlib.util, json, os, sys, tempfile
spec = importlib.util.spec_from_file_location("nv", sys.argv[1])
nv = importlib.util.module_from_spec(spec); spec.loader.exec_module(nv)

d = tempfile.mkdtemp(); os.mkdir(os.path.join(d, "frames"))
meta = [{"file": f"frame_{i:03d}.jpg", "timestamp": f"00:00:{i:02d}.000"} for i in range(10)]
json.dump({"frames": meta}, open(os.path.join(d, "frames.json"), "w"))
for m in meta:
    open(os.path.join(d, "frames", m["file"]), "wb").close()

paths, tmap = nv.crv_frames(d, 4)
assert len(paths) == 4, paths
assert paths[0].endswith("frame_000.jpg"), paths[0]
assert paths[-1].endswith("frame_009.jpg"), paths[-1]   # tail must survive the cap
assert "#1=00:00:00.000" in tmap and "#4=00:00:09.000" in tmap, tmap

paths, _ = nv.crv_frames(d, 99)                          # cap above supply => everything, in order
assert len(paths) == 10, paths

os.remove(os.path.join(d, "frames", "frame_003.jpg"))    # a referenced frame vanished
try:
    nv.crv_frames(d, 99); raise SystemExit("expected RuntimeError on missing frame")
except RuntimeError as e:
    assert "missing" in str(e), e
print("crv_frames ok")
PY


# --- 5. router + degeneration detector ----------------------------------------------------------
ffmpeg -hide_banner -loglevel error -f lavfi -i testsrc=s=160x120:d=25 -pix_fmt yuv420p "$T/long.mp4"
uv run --quiet --with pillow python - "$HERE/read_video.py" "$T/silent.mp4" "$T/long.mp4" <<'PY' || fail "router"
import importlib.util, shutil, sys
spec = importlib.util.spec_from_file_location("nv", sys.argv[1])
nv = importlib.util.module_from_spec(spec); spec.loader.exec_module(nv)
short, long_ = sys.argv[2], sys.argv[3]

assert nv.duration(long_) > 20 > nv.duration(short), (nv.duration(short), nv.duration(long_))
assert nv.pick_sampler(short) == "uniform"                    # short stays uniform: dedup eats tweens
assert nv.pick_sampler(long_) == ("crv" if shutil.which("crv") else "uniform")

# the real measured failure: one caption repeated for consecutive frames
loop = "\n".join(f'- **#{i} (00:00:{i:02d}):** The user has typed "John" into the name field.'
                 for i in range(1, 15))
assert nv.looks_degenerate(loop)
good = "\n".join([
    '- **#4 (00:00:09):** The screen asks, "When\'s your birthday?" with a calendar view.',
    '- **#6 (00:00:14):** The screen asks, "What makes you smile?" and lists Family, Pets, Music.',
    '- **#9 (00:00:25):** The screen asks, "Which colors are you drawn to?" — a grid of swatches.',
    '- **#12 (00:00:32):** The screen asks, "How are you feeling about life right now?".'])
assert not nv.looks_degenerate(good), "false positive on varied output"
assert not nv.looks_degenerate("")                              # empty is handled elsewhere, not here

# near-repeat: only the ordinal changes. An exact-match detector misses this one entirely.
nearly = "\n".join(
    f'{i}. **Screen {i}: "Home" Screen** Content: This screen is similar to the previous one but '
    f'has a different layout. Duration: approximately 10-15 seconds before transitioning.'
    for i in range(1, 6))
assert nv.looks_degenerate(nearly), "near-duplicate run not caught"

# consecutive tiles of the SAME picker with real differences must NOT trip it
legit = "\n".join([
    '- **#9 (00:00:25):** "Which colors are you drawn to?" The user has selected Ruby (1 of 5).',
    '- **#10 (00:00:27):** The user has now selected Garnet and Ruby (2 of 5). Continue is active.',
    '- **#11 (00:00:29):** Magenta and Plum are added, making 4 of 5 chosen from the swatch grid.',
    '- **#12 (00:00:32):** A new screen asks "How are you feeling about life right now?".'])
assert not nv.looks_degenerate(legit), "false positive on a legitimately similar sequence"
print("router + degeneration ok")
PY

# --- 6. engine routing: omni for audio+question, qwen otherwise, qwen on omni failure (models stubbed)
uv run --quiet --with pillow python - "$HERE/read_video.py" "$T/narrated.mp4" "$T/silent.mp4" <<'PY' || fail "engine routing"
import contextlib, importlib.util, io, sys
spec = importlib.util.spec_from_file_location("nv", sys.argv[1])
nv = importlib.util.module_from_spec(spec); spec.loader.exec_module(nv)
narr, silent = sys.argv[2], sys.argv[3]
calls = []
nv.transcribe = lambda v, m: [{"start": 0.0, "end": 0.5, "word": "red"}]
nv._generate = lambda media, p, m, t: calls.append("qwen") or "qwen answer"
def go(*args):
    sys.argv = ["rv", *args]; calls.clear(); out = io.StringIO()
    with contextlib.redirect_stdout(out), contextlib.redirect_stderr(io.StringIO()):
        nv.main()
    return out.getvalue()
nv.ask_omni = lambda v, q: calls.append("omni") or "omni answer"
assert "mode=omni" in go(narr, "--question", "q?") and calls == ["omni"], calls
assert "mode=omni" not in go(silent, "--question", "q?") and "omni" not in calls, calls
assert "mode=omni" not in go(narr, "--question", "q?", "--engine", "qwen") and "omni" not in calls, calls
assert "mode=omni" not in go(narr) and "omni" not in calls, calls       # no question: narration-verify path
def boom(v, q): calls.append("omni"); raise RuntimeError("ollama down")
nv.ask_omni = boom
assert "mode=narrated" in go(narr, "--question", "q?") and calls == ["omni", "qwen"], calls
print("engine routing ok")
PY

# --- 7. long recordings: omni answers per chunk, labels each with its range, falls back only if all fail
uv run --quiet --with pillow python - "$HERE/read_video.py" "$T/long.mp4" <<'PY' || fail "omni chunking"
import contextlib, importlib.util, io, sys
spec = importlib.util.spec_from_file_location("nv", sys.argv[1])
nv = importlib.util.module_from_spec(spec); spec.loader.exec_module(nv)
long_ = sys.argv[2]                                   # 25 s
nv.OMNI_MAX_SECONDS = nv.OMNI_CHUNK_SECONDS = 10.0    # -> chunks 0-10, 10-20, 20-25
calls = []
nv._generate = lambda media, p, m, t: calls.append("qwen") or "qwen answer"
def go(*args):
    sys.argv = ["rv", *args]; calls.clear(); out = io.StringIO()
    with contextlib.redirect_stdout(out), contextlib.redirect_stderr(io.StringIO()):
        nv.main()
    return out.getvalue()
nv.ask_omni = lambda v, q, start=0.0, length=None: calls.append((start, length)) or f"part {int(start)}"
out = go(long_, "--question", "how did it feel?", "--engine", "omni")
assert calls == [(0.0, 10.0), (10.0, 10.0), (20.0, nv.duration(long_) - 20.0)], calls
assert "mode=omni-chunked" in out and "[0:00–0:10] part 0" in out and "[0:20–0:25] part 20" in out, out
def flaky(v, q, start=0.0, length=None):
    calls.append(start)
    if start == 10.0: raise RuntimeError("timeout")
    return "fine"
nv.ask_omni = flaky
out = go(long_, "--question", "q?", "--engine", "omni")
assert "[0:10–0:20] (no usable answer)" in out and "usable=2" in out, out
nv.ask_omni = lambda v, q, start=0.0, length=None: ""
out = go(long_, "--question", "q?", "--engine", "omni")
assert "mode=omni" not in out and "qwen" in calls, (out, calls)   # every chunk empty -> Qwen path
print("omni chunking ok")
PY

echo "ALL TESTS PASSED"
