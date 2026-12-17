"""python3 -m unittest discover -s skills/delegate-to-local/scripts"""
import importlib.util, io, os, sys, tempfile, time, unittest
from unittest import mock

spec = importlib.util.spec_from_file_location("dl", os.path.join(os.path.dirname(__file__), "delegate-local.py"))
dl = importlib.util.module_from_spec(spec)
spec.loader.exec_module(dl)


class ChildEnv(unittest.TestCase):
    def test_parent_session_vars_dropped_and_local_endpoint_set(self):
        parent = {"PATH": "/bin", "CLAUDE_CODE_SESSION_ID": "x", "CLAUDE_CODE_MESSAGING_SOCKET": "/s",
                  "CLAUDE_CODE_SUBAGENT_MODEL": "sonnet", "ANTHROPIC_API_KEY": "real-key"}
        with mock.patch.dict(os.environ, parent, clear=True):
            env = dl.child_env("m:1")
        self.assertEqual(env["PATH"], "/bin")
        self.assertNotIn("CLAUDE_CODE_SESSION_ID", env)
        self.assertNotIn("CLAUDE_CODE_MESSAGING_SOCKET", env)
        self.assertEqual(env["ANTHROPIC_API_KEY"], "")
        self.assertEqual(env["ANTHROPIC_BASE_URL"], "http://localhost:11434")
        self.assertEqual(env["CLAUDE_CODE_SUBAGENT_MODEL"], "m:1")
        self.assertTrue(env["CLAUDE_CONFIG_DIR"].endswith("delegate-to-local/claudehome"))


class Preflight(unittest.TestCase):
    def fake(self, tags, ps):
        return lambda path: {"/api/version": {}, "/api/tags": {"models": tags}, "/api/ps": {"models": ps}}[path]

    def test_missing_model_refused(self):
        with mock.patch.object(dl, "ollama", self.fake([], [])), self.assertRaises(SystemExit) as e:
            dl.preflight("inkling-2-mini", "/nonexistent.lock")
        self.assertEqual(e.exception.code, 2)

    def test_other_big_model_refused_small_one_allowed(self):
        tags = [{"name": "q:1"}]
        with mock.patch.object(dl, "ollama", self.fake(tags, [{"name": "gemma4:12b", "size": 8 * 1024**3}])), \
                self.assertRaises(SystemExit):
            dl.preflight("q:1", "/nonexistent.lock")
        with mock.patch.object(dl, "ollama", self.fake(tags, [{"name": "phonon", "size": 177 * 1024**2},
                                                              {"name": "q:1", "size": 30 * 1024**3}])):
            dl.preflight("q:1", "/nonexistent.lock")  # no SystemExit

    def test_model_reporting_small_after_load_is_judged_by_its_weights(self):
        tags = [{"name": "q:1"}, {"name": "gemma4:12b", "size": 7600 * 1024**2}]
        with mock.patch.object(dl, "ollama", self.fake(tags, [{"name": "gemma4:12b", "size": 1100 * 1024**2}])), \
                self.assertRaises(SystemExit):
            dl.preflight("q:1", "/nonexistent.lock")

    def test_hook_helper_models_are_returned_for_unloading_not_refused(self):
        ps = [{"name": "qwen2.5-coder:7b", "size": 5 * 1024**3}]
        with mock.patch.object(dl, "ollama", self.fake([{"name": "q:1"}], ps)):
            self.assertEqual(dl.preflight("q:1", "/nonexistent.lock"), ["qwen2.5-coder:7b"])

    def test_bare_name_matches_its_own_loaded_latest_tag(self):
        tags = [{"name": "q:latest", "size": 20 * 1024**3}]
        with mock.patch.object(dl, "ollama", self.fake(tags, [{"name": "q:latest", "size": 20 * 1024**3}])):
            dl.preflight("q", "/nonexistent.lock")  # no SystemExit: the loaded model is the one asked for


class TimeLimit(unittest.TestCase):
    def test_lock_removed_mid_run_does_not_crash(self):
        tmp = tempfile.mkdtemp()
        open(f"{tmp}/claude", "w").write(f"#!/bin/sh\nrm -f {tmp}/run.lock\necho '{{}}'\n")
        os.chmod(f"{tmp}/claude", 0o755)
        argv = ["delegate-local.py", "-C", tmp, "go"]
        with mock.patch.object(dl, "STATE", tmp), mock.patch.object(dl, "preflight", lambda m, l: []), \
                mock.patch.dict(os.environ, {"PATH": f"{tmp}:{os.environ['PATH']}"}), \
                mock.patch.object(sys, "argv", argv):
            try:
                dl.main()
            except SystemExit:
                pass  # any exit code is fine; FileNotFoundError is the bug

    def test_overrun_kills_the_whole_tree_and_reports_timed_out(self):
        tmp = tempfile.mkdtemp()
        # A fake claude that starts a grandchild and never finishes.
        open(f"{tmp}/claude", "w").write(f"#!/bin/sh\nsleep 300 & echo $! > {tmp}/child.pid\nwait\n")
        os.chmod(f"{tmp}/claude", 0o755)
        argv = ["delegate-local.py", "--minutes", "0.03", "-C", tmp, "go"]
        with mock.patch.object(dl, "STATE", tmp), mock.patch.object(dl, "preflight", lambda m, l: []), \
                mock.patch.dict(os.environ, {"PATH": f"{tmp}:{os.environ['PATH']}"}), \
                mock.patch.object(sys, "argv", argv), self.assertRaises(SystemExit) as e:
            dl.main()
        self.assertEqual(e.exception.code, 124)
        run = os.path.join(tmp, "runs", os.listdir(f"{tmp}/runs")[0])
        self.assertIn("timed out after 0.03 min", open(f"{run}/result.md").read())
        self.assertTrue(open(f"{run}/session_id").read())  # resumable even after a timeout
        self.assertFalse(os.path.exists(f"{tmp}/run.lock"))
        pid = int(open(f"{tmp}/child.pid").read())
        time.sleep(0.2)  # let launchd reap the orphan
        self.assertFalse(dl.alive(pid), "the grandchild outlived the time limit")

    def test_stopping_the_launcher_stops_the_local_run(self):
        # Cancelling the launcher (a background task stopped) must not leave Qwen holding the model.
        import signal, subprocess
        tmp = tempfile.mkdtemp()
        open(f"{tmp}/claude", "w").write(f"#!/bin/sh\nsleep 300 & echo $! > {tmp}/child.pid\nwait\n")
        os.chmod(f"{tmp}/claude", 0o755)
        here = os.path.dirname(os.path.abspath(__file__))
        code = (f"import importlib.util,sys; s=importlib.util.spec_from_file_location('dl','{here}/delegate-local.py');"
                f"dl=importlib.util.module_from_spec(s); s.loader.exec_module(dl); dl.STATE='{tmp}';"
                f"dl.preflight=lambda m,l: []; sys.argv=['x','-C','{tmp}','go']; dl.main()")
        p = subprocess.Popen([sys.executable, "-c", code], env={**os.environ, "PATH": f"{tmp}:{os.environ['PATH']}"})
        for _ in range(100):
            if os.path.exists(f"{tmp}/child.pid") and open(f"{tmp}/child.pid").read().strip():
                break
            time.sleep(0.05)
        p.send_signal(signal.SIGTERM)
        p.wait(timeout=20)
        pid = int(open(f"{tmp}/child.pid").read())
        time.sleep(0.2)
        self.assertFalse(dl.alive(pid), "the local run outlived its launcher")
        self.assertFalse(os.path.exists(f"{tmp}/run.lock"))


class Qwen4(unittest.TestCase):
    G = 1024**3

    def test_memory_check_matches_the_measured_machines(self):
        G = self.G
        self.assertEqual(dl.memory_check(36 * G, int(4.8 * G), int(29.5 * G)), "go")  # quiet machine, 128k: 39 tok/s
        self.assertEqual(dl.memory_check(36 * G, int(10 * G), int(20 * G)), "warn")  # fits; other apps get swapped
        self.assertEqual(dl.memory_check(36 * G, int(13 * G), int(18 * G)), "refuse")  # 23 GB more can't be wired

    def test_gate_refuses_naming_memory_users_and_releases_the_lock(self):
        tmp = tempfile.mkdtemp()
        lock = f"{tmp}/run.lock"
        open(lock, "w").write(str(os.getpid()))
        err = io.StringIO()
        with mock.patch.object(dl, "memory", lambda: (36 * self.G, 15 * self.G, 14 * self.G)), \
                mock.patch.object(dl, "top_users", lambda: "    6.3 GB  some VM"), \
                mock.patch.object(sys, "stderr", err), self.assertRaises(SystemExit) as e:
            dl.memory_gate(lock, 1)
        self.assertEqual(e.exception.code, 2)
        self.assertIn("some VM", err.getvalue())
        self.assertFalse(os.path.exists(lock))

    def test_missing_server_or_weights_refused_before_anything_starts(self):
        with mock.patch.object(dl, "LLAMA_SERVER", "/nonexistent/llama-server"), self.assertRaises(SystemExit) as e:
            dl.preflight_qwen4("/nonexistent.lock")
        self.assertEqual(e.exception.code, 2)

    def run_main(self, server_body):
        tmp = tempfile.mkdtemp()
        # A fake llama-server: serves /health on the --port it is given, records its pid.
        open(f"{tmp}/llama-server", "w").write(
            f"#!{sys.executable}\nimport os,sys,http.server\nopen('{tmp}/server.pid','w').write(str(os.getpid()))\n"
            f"port=int(sys.argv[sys.argv.index('--port')+1])\n{server_body}\n")
        open(f"{tmp}/claude", "w").write(f"#!/bin/sh\necho \"$ANTHROPIC_BASE_URL\" > {tmp}/base\necho '{{}}'\n")
        for f in ("llama-server", "claude"):
            os.chmod(f"{tmp}/{f}", 0o755)
        argv = ["delegate-local.py", "--model", "qwen4", "-C", tmp, "go"]
        with mock.patch.object(dl, "STATE", tmp), mock.patch.object(dl, "LLAMA_SERVER", f"{tmp}/llama-server"), \
                mock.patch.object(dl, "QWEN4_GGUF", f"{tmp}/claude"), mock.patch.object(dl, "ollama", mock.Mock(side_effect=OSError)), \
                mock.patch.object(dl, "pc_ready", lambda: "test: no PC"), \
                mock.patch.object(dl, "memory", lambda: (36 * self.G, 5 * self.G, 28 * self.G)), \
                mock.patch.dict(os.environ, {"PATH": f"{tmp}:{os.environ['PATH']}"}), \
                mock.patch.object(sys, "argv", argv), self.assertRaises(SystemExit) as e:
            dl.main()
        time.sleep(0.2)
        return tmp, e.exception.code

    def test_run_points_claude_at_the_server_and_stops_it_after(self):
        tmp, code = self.run_main(
            "class H(http.server.BaseHTTPRequestHandler):\n"
            "    def do_GET(s): s.send_response(200); s.end_headers(); s.wfile.write(b'ok')\n"
            "http.server.HTTPServer(('127.0.0.1',port),H).serve_forever()")
        self.assertEqual(code, 0)
        self.assertRegex(open(f"{tmp}/base").read(), r"^http://127\.0\.0\.1:\d+$")
        self.assertFalse(dl.alive(int(open(f"{tmp}/server.pid").read())), "llama-server outlived the run")
        self.assertFalse(os.path.exists(f"{tmp}/run.lock"))

    def test_server_that_dies_on_start_is_an_error_not_a_hang(self):
        tmp, code = self.run_main("sys.exit(3)")
        self.assertEqual(code, 1)
        self.assertFalse(os.path.exists(f"{tmp}/run.lock"))
        run = os.path.join(tmp, "runs", os.listdir(f"{tmp}/runs")[0])
        self.assertIn("llama-server did not start", open(f"{run}/result.md").read())

    def test_server_dies_with_its_launcher_even_on_sigkill(self):
        import signal, subprocess
        tmp = tempfile.mkdtemp()
        open(f"{tmp}/llama-server", "w").write(f"#!/bin/sh\necho $$ > {tmp}/server.pid\nexec sleep 300\n")
        os.chmod(f"{tmp}/llama-server", 0o755)
        here = os.path.dirname(os.path.abspath(__file__))
        # A launcher that starts the (fake, never-healthy) server, then hangs until killed.
        code = (f"import importlib.util,os,time; s=importlib.util.spec_from_file_location('dl','{here}/delegate-local.py');"
                f"dl=importlib.util.module_from_spec(s); s.loader.exec_module(dl); dl.LLAMA_SERVER='{tmp}/llama-server';"
                f"dl.urllib.request.urlopen=lambda *a, **k: None; dl.start_llama('{tmp}'); time.sleep(300)")
        launcher = subprocess.Popen([sys.executable, "-c", code])
        for _ in range(100):
            if os.path.exists(f"{tmp}/server.pid") and open(f"{tmp}/server.pid").read().strip():
                break
            time.sleep(0.05)
        server = int(open(f"{tmp}/server.pid").read())
        self.assertTrue(dl.alive(server))
        launcher.send_signal(signal.SIGKILL)
        launcher.wait()
        for _ in range(50):
            if not dl.alive(server):
                break
            time.sleep(0.1)
        self.assertFalse(dl.alive(server), "llama-server outlived a SIGKILLed launcher")

    def test_server_uses_the_template_that_renders_tool_search_blocks(self):
        # Without it, Claude Code's tool search (`tool_reference` blocks) gets a 500 from Qwen4's own template.
        self.assertIn(dl.QWEN4_TEMPLATE, dl.QWEN4_ARGS)
        self.assertIn("tool_reference", open(dl.QWEN4_TEMPLATE).read())


class PC(unittest.TestCase):
    def ready(self, stdout, code=0):
        r = mock.Mock(returncode=code, stdout=stdout)
        with mock.patch.object(dl, "ssh_pc", lambda *a, **k: r):
            return dl.pc_ready()

    def test_ready_only_with_the_model_there_and_the_gpu_free_enough(self):
        self.assertIsNone(self.ready("1495\nTrue\n"))
        self.assertIn("5.0 GB", self.ready("5120\nTrue\n"))  # other apps hold the GPU
        self.assertIn("GGUF", self.ready("1495\nFalse\n"))
        self.assertIn("reachable", self.ready("", 255))

    def test_server_listens_only_on_the_tailnet_with_the_runs_key(self):
        a = dl.pc_args("k1")
        self.assertNotIn("--host", a)  # run-server.ps1 binds the PC's own tailnet address
        self.assertIn("tailscale.exe' ip -4", open(f"{dl.PC_SCRIPTS}/run-server.ps1").read())
        self.assertEqual(a[a.index("--api-key") + 1], "k1")
        self.assertEqual(a[a.index("-c") + 1], "262144")
        self.assertNotIn(dl.QWEN4_TEMPLATE, a)  # the PC's copy, not this Mac's path

    def test_pc_server_is_stopped_when_the_launcher_is_sigkilled(self):
        import signal, subprocess
        tmp = tempfile.mkdtemp()
        # Fake ssh: run-server sleeps like a server; stop-server records that it was called.
        open(f"{tmp}/ssh", "w").write(f"#!/bin/sh\ncase \"$*\" in *run-server*) echo $$ > {tmp}/server.pid; exec sleep 300;; "
                                      f"*stop-server*) touch {tmp}/stopped;; esac\n")
        open(f"{tmp}/scp", "w").write("#!/bin/sh\n")
        for f in ("ssh", "scp"):
            os.chmod(f"{tmp}/{f}", 0o755)
        here = os.path.dirname(os.path.abspath(__file__))
        code = (f"import importlib.util,time; s=importlib.util.spec_from_file_location('dl','{here}/delegate-local.py');"
                f"dl=importlib.util.module_from_spec(s); s.loader.exec_module(dl);"
                f"dl.urllib.request.urlopen=lambda *a, **k: None; dl.start_llama('{tmp}', pc=True); time.sleep(300)")
        launcher = subprocess.Popen([sys.executable, "-c", code], env={**os.environ, "PATH": f"{tmp}:{os.environ['PATH']}"})
        for _ in range(100):
            if os.path.exists(f"{tmp}/server.pid") and open(f"{tmp}/server.pid").read().strip():
                break
            time.sleep(0.05)
        launcher.send_signal(signal.SIGKILL)
        launcher.wait()
        for _ in range(50):
            if os.path.exists(f"{tmp}/stopped"):
                break
            time.sleep(0.1)
        self.assertTrue(os.path.exists(f"{tmp}/stopped"), "the PC's server was never told to stop")


lc_spec = importlib.util.spec_from_file_location("lc", os.path.join(os.path.dirname(__file__), "local-claude.py"))
lc = importlib.util.module_from_spec(lc_spec)
lc_spec.loader.exec_module(lc)


class LocalClaude(unittest.TestCase):
    def test_effort_never_sends_a_level_qwen4_rejects(self):
        self.assertEqual(set(lc.EFFORT.values()) - {"low", "high", "xhigh"}, set())
        self.assertEqual(lc.EFFORT["medium"], "high")

    def test_env_keeps_the_users_setup_and_points_at_the_server(self):
        with mock.patch.dict(os.environ, {"PATH": "/bin", "CLAUDE_CODE_SESSION_ID": "x"}, clear=True):
            env = lc.claude_env("http://127.0.0.1:9", "131072", "k")
        self.assertNotIn("CLAUDE_CONFIG_DIR", env)  # the user's own config, hooks, skills, MCP
        self.assertNotIn("CLAUDE_CODE_SESSION_ID", env)
        self.assertEqual(env["ANTHROPIC_BASE_URL"], "http://127.0.0.1:9")
        self.assertEqual(env["CLAUDE_CODE_MAX_CONTEXT_TOKENS"], "131072")
        self.assertLess(int(env["AUTO_HANDOFF_TOKENS"]), 131072 - 20000)  # hands off before Claude Code's reserve
        self.assertEqual(env["ANTHROPIC_DEFAULT_SONNET_MODEL"], "qwen4")


if __name__ == "__main__":
    unittest.main()
