"""Model-free tests for read_video.py's cross-platform parts: the stills engine (what a PC without
mlx-vlm uses), frame times chosen from a transcript, the plain --transcript mode, --claude, and the
--private promise. Needs ffmpeg; the crv control test also needs Pillow and is skipped without it.
    python3 tests/test_pc.py
"""
import contextlib
import importlib.util
import io
import json
import os
import re
import shutil
import stat
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
SCRIPT = HERE.parent / "read_video.py"

SEGS = [
    {"start": 0.5, "end": 3.0, "text": " This is the garage freezer.",
     "words": [{"start": 0.5, "end": 1.0, "word": " This"}]},
    {"start": 3.2, "end": 7.0, "text": " The box on the left is frozen peas.", "words": []},
]

FAKE_CLAUDE = r'''
import json, os, sys
settings = sys.argv[sys.argv.index("--settings") + 1]
json.dump({"argv": sys.argv[1:], "stdin": sys.stdin.read(), "cwd": os.getcwd(),
           "files": sorted(os.listdir(".")), "settings": open(settings).read()},
          open(os.environ["FAKE_CLAUDE_LOG"], "w"))
print("CLAUDE SAYS QX-4471")
'''

FAKE_CRV = r'''
import json, os, sys
out = sys.argv[sys.argv.index("-o") + 1]
os.makedirs(os.path.join(out, "frames"), exist_ok=True)
from PIL import Image
Image.new("RGB", (64, 48), "white").save(os.path.join(out, "frames", "f0.jpg"))
json.dump({"frames": [{"file": "f0.jpg", "timestamp": "00:00:01.000"}]}, open(os.path.join(out, "frames.json"), "w"))
open(os.environ["FAKE_CRV_LOG"], "w").write(os.environ.get("CRV_NO_MEMORY", "unset"))
'''


def fake_exe(bindir: Path, name: str, source: str) -> None:
    """A command called `name` on bindir that runs `source` with this Python (posix and Windows)."""
    impl = bindir / f"{name}_impl.py"
    impl.write_text(source)
    if os.name == "nt":
        (bindir / f"{name}.cmd").write_text(f'@"{sys.executable}" "{impl}" %*\r\n')
    else:
        exe = bindir / name
        exe.write_text(f"#!{sys.executable}\n" + source)
        exe.chmod(exe.stat().st_mode | stat.S_IEXEC)


def load(home: Path | None = None):
    """Import read_video.py fresh. With `home`, its state dir resolves inside that folder."""
    saved = {k: os.environ.get(k) for k in ("HOME", "USERPROFILE")}
    if home:
        os.environ["HOME"] = os.environ["USERPROFILE"] = str(home)
    sys.modules.pop("vision_judge", None)  # each load gets its own copy to stub
    try:
        spec = importlib.util.spec_from_file_location(f"rv_{id(home)}", SCRIPT)
        nv = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(nv)
    finally:
        for k, v in saved.items():
            if v is None:
                os.environ.pop(k, None)
            else:
                os.environ[k] = v
    return nv


def make_clip(path: Path, seconds: int = 8) -> None:
    subprocess.run(["ffmpeg", "-loglevel", "error", "-y", "-f", "lavfi", "-i",
                    f"testsrc=s=320x240:d={seconds}:r=10", "-pix_fmt", "yuv420p", str(path)], check=True)


def go(nv, *args):
    """Run main() like the command line; return (exit code, stdout, stderr)."""
    sys.argv = ["rv", *args]
    out, err, code = io.StringIO(), io.StringIO(), 0
    with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
        try:
            nv.main()
        except SystemExit as e:
            code = e.code if isinstance(e.code, int) else (print(e.code) or 3)
    return code, out.getvalue(), err.getvalue()


def snapshot(*roots: Path) -> set:
    return {str(p) for r in roots for p in r.rglob("*")}


class FrameTimes(unittest.TestCase):
    nv = load()

    def test_a_frame_at_each_sentences_start_and_middle(self):
        self.assertEqual(self.nv.pick_frame_times(SEGS, 8.0), [0.65, 1.75, 3.35, 5.1])

    def test_silence_gets_even_spacing(self):
        self.assertEqual(self.nv.pick_frame_times([], 12.0), [1.5, 4.5, 7.5, 10.5])

    def test_a_long_silent_stretch_between_sentences_is_filled(self):
        segs = [{"start": 0.0, "end": 1.0, "text": "a"}, {"start": 22.0, "end": 23.0, "text": "b"}]
        t = [0.0] + self.nv.pick_frame_times(segs, 24.0) + [24.0]
        self.assertLessEqual(max(b - a for a, b in zip(t, t[1:])), 3.0 + 1e-9, t)

    def test_cap_keeps_first_and_last(self):
        segs = [{"start": i * 4.0, "end": i * 4.0 + 3.0, "text": f"s{i}"} for i in range(100)]
        t = self.nv.pick_frame_times(segs, 400.0, cap=10)
        self.assertEqual(len(t), 10)
        self.assertEqual(t, sorted(t))
        self.assertAlmostEqual(t[0], 0.15)
        self.assertAlmostEqual(t[-1], 99 * 4.0 + 1.5, delta=2)

    def test_tiny_clip_still_gets_one_frame(self):
        self.assertEqual(self.nv.pick_frame_times([], 2.0), [1.0])
        self.assertEqual(self.nv.pick_frame_times([], 0.0), [0.0])


class Platform(unittest.TestCase):
    nv = load()

    def test_mlx_vlm_is_only_asked_for_on_darwin(self):
        head = SCRIPT.read_text().split("# ///")[1]
        deps = re.search(r"dependencies = \[(.*?)\]", head, re.S).group(1)
        self.assertIn("mlx-vlm; sys_platform == 'darwin'", deps)
        self.assertIn('"pillow"', deps)

    def test_uniform_fps_keeps_long_clips_within_the_frame_budget(self):
        f = self.nv.uniform_fps
        self.assertEqual(f(None, 10), 4.0)          # short clip: the full 4 fps
        self.assertLessEqual(f(None, 270) * 270, self.nv.UNIFORM_FRAME_BUDGET)  # the clip that ran out of memory
        self.assertEqual(f(2.5, 270), 2.5)          # an explicit --fps is honoured
        self.assertEqual(f(None, 0), 4.0)           # unknown duration

    def test_transcribe_launcher(self):
        nv = self.nv
        os.environ.pop("TRANSCRIBE_CMD", None)
        posix = nv.transcribe_cmd("posix")
        self.assertEqual(posix[0], "bash")
        self.assertTrue(posix[1].endswith("transcribe.sh"))
        win = nv.transcribe_cmd("nt")
        self.assertEqual(win[0], sys.executable)
        self.assertTrue(win[1].endswith("transcribe.py"))
        os.environ["TRANSCRIBE_CMD"] = r"C:\venv\Scripts\python.exe C:\tm\transcribe.py"
        try:
            self.assertEqual(nv.transcribe_cmd("nt"), [r"C:\venv\Scripts\python.exe", r"C:\tm\transcribe.py"])
        finally:
            del os.environ["TRANSCRIBE_CMD"]

    def test_default_whisper_model_only_on_mac(self):
        self.assertEqual(self.nv.default_whisper_model("darwin"), "large-v3-turbo")
        self.assertIsNone(self.nv.default_whisper_model("win32"))

    def test_omni_url_uses_a_connectable_host(self):
        os.environ["OLLAMA_HOST"] = "0.0.0.0"
        try:
            self.assertEqual(self.nv.omni_url(), "http://127.0.0.1:11434/v1/chat/completions")
        finally:
            del os.environ["OLLAMA_HOST"]

    def test_omni_missing_model_fails_before_any_work(self):
        nv = load()
        nv.vj.ollama_models = lambda: ["gemma4:12b-it-q4_K_M"]
        with self.assertRaisesRegex(RuntimeError, "not pulled"):
            nv.ask_omni("nope.mp4", "q")


class Engines(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.dir = Path(self.tmp.name)
        self.clip = self.dir / "talk.mp4"
        make_clip(self.clip)
        self.nv = load()
        self.nv.has_speech = lambda v: True
        self.nv.transcribe_segments = lambda v, m: SEGS
        self.nv.HAS_MLX = False
        self.prompts = []

        def answers(models, b64s, prompt, want_json=False, think=None):
            self.prompts.append((len(b64s), prompt))
            yield "fake-vl", ("sticker QX-4471" if b64s else "FINAL ANSWER"), 0.1
        self.nv.vj.answers = answers
        self.nv.vj.ollama_models = lambda: None

    def tearDown(self):
        self.tmp.cleanup()

    def test_plain_transcript_prints_time_and_text_only(self):
        code, out, _ = go(self.nv, str(self.clip), "--transcript")
        self.assertEqual(code, 0)
        self.assertEqual(out, "00:00:00 This is the garage freezer.\n00:00:03 The box on the left is frozen peas.\n")

    def test_without_mlx_the_stills_engine_hears_and_sees(self):
        code, out, err = go(self.nv, str(self.clip), "--question", "what is the code?")
        self.assertEqual(code, 0, err)
        self.assertIn("[read-video-locally OK] mode=narrated frames=stills:4", out)
        self.assertIn("FINAL ANSWER", out)
        frames = [p for n, p in self.prompts if n == 1]
        self.assertEqual(len(frames), 4)
        self.assertIn("This is the garage freezer.", frames[0])    # the sentence says what to look for
        synth = [p for n, p in self.prompts if n == 0]
        self.assertEqual(len(synth), 1)
        self.assertIn("what is the code?", synth[0])
        self.assertIn("The box on the left is frozen peas.", synth[0])
        self.assertEqual(synth[0].count("sticker QX-4471"), 4)

    def test_silent_clip_works_from_stills_alone(self):
        self.nv.has_speech = lambda v: False
        code, out, err = go(self.nv, str(self.clip), "--question", "what is on screen?")
        self.assertEqual(code, 0, err)
        self.assertIn("mode=silent frames=stills:", out)

    def test_silent_clip_without_a_question_still_asks_for_one(self):
        self.nv.has_speech = lambda v: False
        code, out, _ = go(self.nv, str(self.clip))
        self.assertNotEqual(code, 0)
        self.assertIn("RVL_FAILED", out)

    def test_the_mac_keeps_its_engines(self):
        self.nv.HAS_MLX = True
        calls = []
        self.nv._generate = lambda media, p, m, t: calls.append("qwen") or "qwen answer"
        self.nv.ask_omni = lambda v, q: (_ for _ in ()).throw(RuntimeError("omni off"))
        code, out, _ = go(self.nv, str(self.clip), "--question", "q?")
        self.assertEqual(code, 0)
        self.assertEqual(calls, ["qwen"])
        self.assertEqual(self.prompts, [])


class ClaudeFlag(unittest.TestCase):
    def test_claude_gets_stills_and_transcript(self):
        with tempfile.TemporaryDirectory() as d:
            d = Path(d)
            bindir = d / "bin"
            bindir.mkdir()
            fake_exe(bindir, "claude", FAKE_CLAUDE)
            clip = d / "talk.mp4"
            make_clip(clip)
            nv = load()
            nv.has_speech = lambda v: True
            nv.transcribe_segments = lambda v, m: SEGS
            log = d / "log.json"
            os.environ["FAKE_CLAUDE_LOG"] = str(log)
            old_path = os.environ["PATH"]
            os.environ["PATH"] = f"{bindir}{os.pathsep}{old_path}"
            try:
                code, out, err = go(nv, str(clip), "--question", "what is the sticker code?", "--claude")
            finally:
                os.environ["PATH"] = old_path
                del os.environ["FAKE_CLAUDE_LOG"]
            self.assertEqual(code, 0, err)
            self.assertIn("[read-video-locally OK] mode=claude frames=4", out)
            self.assertIn("CLAUDE SAYS QX-4471", out)
            rec = json.loads(log.read_text())
            self.assertEqual(len(rec["files"]), 4)
            self.assertTrue(all(f.endswith(".jpg") for f in rec["files"]), rec["files"])
            self.assertIn("what is the sticker code?", rec["stdin"])
            self.assertIn("00:00:03 The box on the left is frozen peas.", rec["stdin"])
            self.assertIn("--tools", rec["argv"])
            self.assertFalse(Path(rec["cwd"]).exists())


class PrivateRun(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        d = Path(self.tmp.name)
        self.home, self.scratch, self.media = d / "home", d / "tmp", d / "media"
        for p in (self.home, self.scratch, self.media):
            p.mkdir()
        self.clip = self.media / "talk.mp4"
        make_clip(self.clip)
        self.saved_tempdir = tempfile.tempdir
        tempfile.tempdir = str(self.scratch)
        self.nv = load(self.home)
        self.nv.has_speech = lambda v: True
        self.nv.transcribe_segments = lambda v, m: SEGS
        self.nv.HAS_MLX = False
        self.nv.vj.ollama_models = lambda: None

        def answers(models, b64s, prompt, want_json=False, think=None):
            yield "fake-vl", "an answer", 0.1
        self.nv.vj.answers = answers

    def tearDown(self):
        tempfile.tempdir = self.saved_tempdir
        self.tmp.cleanup()

    def everything(self):
        return snapshot(self.home, self.scratch, self.media)

    def test_success_leaves_nothing(self):
        before = self.everything()
        code, out, err = go(self.nv, str(self.clip), "--question", "q?", "--private")
        self.assertEqual(code, 0, err)
        self.assertEqual(self.everything(), before)

    def test_failure_leaves_nothing_and_never_says_read_it_yourself(self):
        self.nv.vj.answers = lambda *a, **k: iter(())
        before = self.everything()
        code, out, err = go(self.nv, str(self.clip), "--question", "q?", "--private")
        self.assertEqual(code, 3)
        self.assertIn("RVL_FAILED", out)
        self.assertIn("--claude", out)
        self.assertNotIn("native", out.lower())
        self.assertEqual(self.everything(), before)

    def test_plain_failure_still_says_read_natively(self):
        self.nv.vj.answers = lambda *a, **k: iter(())
        code, out, _ = go(self.nv, str(self.clip), "--question", "q?")
        self.assertIn("natively", out)

    def test_transcript_mode_leaves_nothing(self):
        before = self.everything()
        code, out, _ = go(self.nv, str(self.clip), "--transcript", "--private")
        self.assertEqual(code, 0)
        self.assertEqual(self.everything(), before)

    def test_a_folder_that_cannot_be_deleted_is_named_and_fails_a_private_run(self):
        stuck = []
        self.nv.vj.remove_tree = lambda path, seconds=5: stuck.append(path) or False
        try:
            for extra in (["--question", "q?"], ["--transcript"]):
                stuck.clear()
                self.nv.vj.LEFTOVERS.clear()
                code, out, err = go(self.nv, str(self.clip), *extra, "--private")
                self.assertEqual(code, 4, (extra, out, err))
                self.assertTrue(stuck and all(p in err for p in stuck), (stuck, err))
                code, out, err = go(self.nv, str(self.clip), *extra)   # not private: a warning only
                self.assertEqual(code, 0, err)
                self.assertIn(stuck[-1], err)
        finally:
            for p in set(self.nv.vj.LEFTOVERS) | set(stuck):
                shutil.rmtree(p, ignore_errors=True)
            self.nv.vj.LEFTOVERS.clear()

    def test_private_refuses_remember(self):
        code, out, _ = go(self.nv, str(self.clip), "--question", "q?", "--private", "--remember")
        self.assertEqual(code, 2)
        self.assertIn("RVL_FAILED", out)

    def test_private_montage_does_not_write_beside_the_video(self):
        self.nv.build_montage = lambda v, out, tiles, crop: Path(out).write_bytes(b"x") or 12
        self.nv._generate = lambda media, p, m, t: "1,2,3"
        before = self.everything()
        code, out, err = go(self.nv, str(self.clip), "--montage", "--private", "--question", "q")
        self.assertEqual(code, 0, err)
        self.assertEqual(self.everything(), before)

    @unittest.skipUnless(importlib.util.find_spec("PIL"), "needs Pillow")
    def test_crv_cache_is_written_normally_and_skipped_when_private(self):
        bindir = Path(self.tmp.name) / "bin"
        bindir.mkdir()
        fake_exe(bindir, "crv", FAKE_CRV)
        crvlog = Path(self.tmp.name) / "crv.log"
        os.environ["FAKE_CRV_LOG"] = str(crvlog)
        old_path = os.environ["PATH"]
        os.environ["PATH"] = f"{bindir}{os.pathsep}{old_path}"
        self.nv.HAS_MLX = True
        self.nv._generate = lambda media, p, m, t: "qwen answer"
        self.nv.has_speech = lambda v: False
        try:
            before = self.everything()
            code, _, err = go(self.nv, str(self.clip), "--question", "q?", "--frames", "crv")
            self.assertEqual(code, 0, err)
            self.assertTrue(any("cache" in p and "crv" in p for p in self.everything() - before),
                            "control: a normal run caches crv frames")
            self.assertEqual(crvlog.read_text(), "1")             # crv's memory db stays off
            for p in list(self.home.rglob("*"))[::-1]:
                p.unlink() if p.is_file() else p.rmdir()
            before = self.everything()
            code, _, err = go(self.nv, str(self.clip), "--question", "q?", "--frames", "crv", "--private")
            self.assertEqual(code, 0, err)
            self.assertEqual(self.everything(), before)
        finally:
            os.environ["PATH"] = old_path
            del os.environ["FAKE_CRV_LOG"]


if __name__ == "__main__":
    unittest.main()
