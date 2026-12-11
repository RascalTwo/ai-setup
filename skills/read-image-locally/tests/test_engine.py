"""Model-free tests for vision_judge.py: Ollama host handling, model-name resolution,
the --claude command line and the --private promise. Stdlib only, runs on macOS and Windows:
    python3 tests/test_engine.py
"""
import contextlib
import importlib.util
import io
import json
import os
import stat
import subprocess
import sys
import shutil
import tempfile
import threading
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
ENGINE = HERE.parent / "vision_judge.py"
PNG = HERE / "assets" / "hud.png"

spec = importlib.util.spec_from_file_location("vj", ENGINE)
vj = importlib.util.module_from_spec(spec)
spec.loader.exec_module(vj)

FAKE_CLAUDE = r'''
import json, os, sys, time
settings = sys.argv[sys.argv.index("--settings") + 1]
log = {"argv": sys.argv[1:], "stdin": sys.stdin.read(), "cwd": os.getcwd(),
       "files": sorted(os.listdir(".")), "settings": open(settings).read()}
json.dump(log, open(os.environ["FAKE_CLAUDE_LOG"], "w"))
time.sleep(float(os.environ.get("FAKE_CLAUDE_SLEEP", "0")))
print("FAKE ANSWER QX-4471")
'''


def fake_claude(bindir: Path) -> None:
    """Put a `claude` on bindir that records how it was called (works on posix and Windows)."""
    impl = bindir / "claude_impl.py"
    impl.write_text(FAKE_CLAUDE)
    if os.name == "nt":
        (bindir / "claude.cmd").write_text(f'@"{sys.executable}" "{impl}" %*\r\n')
    else:
        exe = bindir / "claude"
        exe.write_text(f"#!{sys.executable}\n" + FAKE_CLAUDE)
        exe.chmod(exe.stat().st_mode | stat.S_IEXEC)


def lock(folder: Path):
    """Make deleting `folder` fail like a locked file on Windows; returns the function that unlocks it."""
    if os.name == "nt":
        handle = open(next(folder.rglob("*")), "rb")  # an open handle blocks the delete
        return handle.close
    folder.chmod(0o500)
    return lambda: folder.chmod(0o700)


def snapshot(*roots: Path) -> set:
    return {str(p) for r in roots for p in r.rglob("*")}


class OllamaHost(unittest.TestCase):
    def test_unset_means_this_machine(self):
        saved = os.environ.pop("OLLAMA_HOST", None)
        try:
            self.assertEqual(vj.ollama_base(), "http://localhost:11434")
            self.assertEqual(vj.ollama_base(""), "http://localhost:11434")
        finally:
            if saved is not None:
                os.environ["OLLAMA_HOST"] = saved

    def test_normalises(self):
        cases = {
            "0.0.0.0": "http://127.0.0.1:11434",       # a bind address, not somewhere to connect
            "0.0.0.0:11434": "http://127.0.0.1:11434",
            "0.0.0.0:8000": "http://127.0.0.1:8000",
            "http://x:1": "http://x:1",
            "http://x:1/": "http://x:1",
            "box.lan": "http://box.lan:11434",
            "https://box.lan": "https://box.lan:443",
            "[::]:11434": "http://[::1]:11434",
        }
        for given, want in cases.items():
            self.assertEqual(vj.ollama_base(given), want, given)

    def test_reads_the_environment(self):
        os.environ["OLLAMA_HOST"] = "0.0.0.0:11434"
        try:
            self.assertEqual(vj.ollama_base(), "http://127.0.0.1:11434")
        finally:
            del os.environ["OLLAMA_HOST"]


class ResolveModels(unittest.TestCase):
    installed = ["gemma4:12b-it-q4_K_M", "qwen2.5vl:7b"]

    def test_tier_names_find_the_installed_tag(self):
        self.assertEqual(vj.resolve_models(["lfm3-vl", "gemma4:e4b", "gemma4:12b"], self.installed),
                         ["gemma4:12b-it-q4_K_M"])

    def test_exact_name_wins_and_repeats_stay(self):
        self.assertEqual(vj.resolve_models(["qwen2.5vl:7b", "qwen2.5vl:7b"], self.installed),
                         ["qwen2.5vl:7b", "qwen2.5vl:7b"])

    def test_a_bare_name_finds_its_latest_tag(self):
        self.assertEqual(vj.resolve_models(["lfm3-vl"], ["lfm3-vl:latest"]), ["lfm3-vl:latest"])

    def test_unknown_install_list_keeps_every_name(self):
        self.assertEqual(vj.resolve_models(["a", "b"], None), ["a", "b"])


class RemoveTree(unittest.TestCase):
    def make(self):
        d = Path(tempfile.mkdtemp())
        (d / "a.txt").write_text("x")
        return d

    def test_retries_until_the_lock_lets_go(self):
        d = self.make()
        unlock = lock(d)
        threading.Timer(1.0, unlock).start()
        self.assertTrue(vj.remove_tree(str(d), seconds=8))
        self.assertFalse(d.exists())

    def test_reports_a_folder_it_could_not_delete(self):
        d = self.make()
        unlock = lock(d)
        try:
            self.assertFalse(vj.remove_tree(str(d), seconds=1))
            self.assertTrue(d.exists())
        finally:
            unlock()
            shutil.rmtree(d)


class ClaudeFlag(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.bin = Path(self.tmp.name) / "bin"
        self.bin.mkdir()
        fake_claude(self.bin)
        self.log = Path(self.tmp.name) / "log.json"
        self.env = {**os.environ, "PATH": f"{self.bin}{os.pathsep}{os.environ['PATH']}",
                    "FAKE_CLAUDE_LOG": str(self.log)}
        self.saved = dict(os.environ)
        os.environ.update(self.env)

    def tearDown(self):
        os.environ.clear()
        os.environ.update(self.saved)
        self.tmp.cleanup()

    def test_command_line_and_cleanup(self):
        answer = vj.claude_answer([PNG], "What is the SCORE?")
        self.assertEqual(answer, "FAKE ANSWER QX-4471")
        log = json.loads(self.log.read_text())
        argv = log["argv"]
        self.assertEqual(argv[:2], ["-p", "--no-session-persistence"])
        self.assertEqual(argv[argv.index("--tools") + 1], "Read")
        self.assertEqual(argv[argv.index("--allowedTools") + 1], "Read")
        self.assertEqual(json.loads(log["settings"]), {"disableAllHooks": True})
        self.assertIn("What is the SCORE?", log["stdin"])       # the prompt travels on stdin
        self.assertIn("hud.png", log["stdin"])
        self.assertEqual(log["files"], ["hud.png"])             # only the copy is in its cwd
        self.assertNotEqual(Path(log["cwd"]).resolve(), PNG.parent.resolve())
        self.assertFalse(Path(log["cwd"]).exists(), "temp folder must be gone")
        self.assertTrue(PNG.exists(), "the original is never touched")

    def test_timeout_still_cleans_up(self):
        os.environ["FAKE_CLAUDE_SLEEP"] = "20"
        with self.assertRaises(RuntimeError):
            vj.claude_answer([PNG], "q", timeout=2)
        log = json.loads(self.log.read_text())
        self.assertFalse(Path(log["cwd"]).exists(), "temp folder must be gone after a timeout")


class Leftover(unittest.TestCase):
    """A temp folder that cannot be deleted is named on stderr, and a --private run then exits 4."""

    def run_main(self, *args):
        tmp = tempfile.TemporaryDirectory()
        bindir = Path(tmp.name)
        fake_claude(bindir)
        saved = dict(os.environ)
        os.environ.update({"PATH": f"{bindir}{os.pathsep}{os.environ['PATH']}",
                           "FAKE_CLAUDE_LOG": str(bindir / "log.json")})
        stuck = []
        real = vj.remove_tree
        vj.remove_tree = lambda path, seconds=5: stuck.append(path) or False
        sys.argv = ["vj", str(PNG), "--prompt", "q", "--claude", *args]
        out, err, code = io.StringIO(), io.StringIO(), 0
        try:
            with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
                try:
                    vj.main()
                except SystemExit as e:
                    code = e.code
        finally:
            vj.remove_tree = real
            vj.LEFTOVERS.clear()
            os.environ.clear()
            os.environ.update(saved)
            tmp.cleanup()
            for path in stuck:
                shutil.rmtree(path, ignore_errors=True)
        return code, out.getvalue(), err.getvalue(), stuck

    def test_private_run_fails_loudly_even_with_an_answer(self):
        code, out, err, stuck = self.run_main("--private")
        self.assertEqual(code, 4)
        self.assertIn("FAKE ANSWER", out)
        self.assertEqual(len(stuck), 1)
        self.assertIn(stuck[0], err)

    def test_plain_run_only_warns(self):
        code, out, err, stuck = self.run_main()
        self.assertEqual(code, 0)
        self.assertIn(stuck[0], err)


class PrivateRun(unittest.TestCase):
    def run_engine(self, home: Path, tmp: Path, *args: str, path_prefix: Path | None = None):
        env = {**os.environ, "HOME": str(home), "USERPROFILE": str(home), "TMPDIR": str(tmp),
               "TEMP": str(tmp), "TMP": str(tmp), "OLLAMA_HOST": "127.0.0.1:1",
               "PYTHONIOENCODING": "utf-8"}
        if path_prefix:
            env["PATH"] = f"{path_prefix}{os.pathsep}{env['PATH']}"
        return subprocess.run([sys.executable, str(ENGINE), str(PNG), *args], env=env,
                              capture_output=True, text=True, encoding="utf-8", timeout=120)

    def test_failure_leaves_nothing_and_never_says_read_it_yourself(self):
        with tempfile.TemporaryDirectory() as h, tempfile.TemporaryDirectory() as t:
            home, tmp = Path(h), Path(t)
            before = snapshot(home, tmp)
            r = self.run_engine(home, tmp, "--private", "--models", "not-a-model:zzz")
            self.assertNotEqual(r.returncode, 0)
            self.assertIn("LOCAL_VISION_FAILED", r.stdout)
            self.assertNotIn("native", r.stdout.lower())
            self.assertNotIn("Read tool", r.stdout)
            self.assertIn("--claude", r.stdout)
            self.assertEqual(snapshot(home, tmp), before)

    def test_plain_failure_still_tells_the_caller_to_read_natively(self):
        with tempfile.TemporaryDirectory() as h, tempfile.TemporaryDirectory() as t:
            r = self.run_engine(Path(h), Path(t), "--models", "not-a-model:zzz")
            self.assertIn("native image reading", r.stdout)

    def test_private_claude_leaves_nothing(self):
        with tempfile.TemporaryDirectory() as h, tempfile.TemporaryDirectory() as t, \
                tempfile.TemporaryDirectory() as b:
            home, tmp, binp = Path(h), Path(t), Path(b)
            fake_claude(binp)
            before = snapshot(home, tmp)
            log = binp / "log.json"
            os.environ["FAKE_CLAUDE_LOG"] = str(log)
            try:
                r = self.run_engine(home, tmp, "--private", "--claude", "--prompt", "what is the score",
                                    path_prefix=binp)
            finally:
                del os.environ["FAKE_CLAUDE_LOG"]
            self.assertEqual(r.returncode, 0, r.stderr)
            self.assertIn("[read-image-locally OK] engine=claude", r.stdout)
            self.assertIn("FAKE ANSWER QX-4471", r.stdout)
            self.assertEqual(snapshot(home, tmp), before)


if __name__ == "__main__":
    unittest.main()
