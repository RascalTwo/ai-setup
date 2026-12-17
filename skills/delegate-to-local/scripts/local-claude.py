#!/usr/bin/env python3
"""Open an interactive Claude Code, with the user's full setup, on Qwen4 served locally by llama-server.

usage: local-claude.py [--pc] [--effort E] [PROMPT]

herdr's prefix+a picker runs this for "Qwen4 (local)", and with --pc for "Qwen4 (PC)": the model then runs on the
home PC's GPU at 256k while claude, its tools and the user's files stay on this Mac. It shares delegate-local.py's memory gate, llama-server
start and run lock (so the hook helper models stay unloaded while the tab is open), and stops the server when
claude exits or the tab closes. Exit: claude's code, 1 server failed, 2 refused.
"""
import argparse, importlib.util, os, signal, subprocess, sys
from datetime import datetime

spec = importlib.util.spec_from_file_location(
    "dl", os.path.join(os.path.dirname(os.path.realpath(__file__)), "delegate-local.py"))
dl = importlib.util.module_from_spec(spec)
spec.loader.exec_module(dl)

# Qwen4's chat template accepts low, high and xhigh; Claude Code's medium gets a 400 from it.
EFFORT = {"low": "low", "medium": "high", "high": "high", "xhigh": "xhigh", "max": "xhigh"}


def context(args):
    return args[args.index("-c") + 1]


def claude_env(base, ctx, token):
    env = dl.child_env(dl.QWEN4, base, token)
    # The user's own setup, unlike a delegated run: their config folder and normal background traffic.
    env.pop("CLAUDE_CONFIG_DIR")
    env.pop("CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC")
    env["CLAUDE_CODE_MAX_CONTEXT_TOKENS"] = ctx  # tells Claude Code when an unrecognized model's window is full
    # auto-handoff (a Stop hook, which inherits this env) hands off well before the window fills; the user prefers
    # that to auto-compact. Claude Code holds ~20k back, and writing the handoff needs room.
    env["AUTO_HANDOFF_TOKENS"] = str(int(ctx) * 2 // 3)
    return env


def main():
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("prompt", nargs="?")
    ap.add_argument("--effort", choices=EFFORT, default="medium")
    ap.add_argument("--pc", action="store_true", help="run the model on the home PC")
    a = ap.parse_args()

    lock = f"{dl.STATE}/run.lock"
    if a.pc and (why := dl.pc_ready()):
        dl.refuse(f"{why}. Pick \"Qwen4 (local)\" to run it on this Mac instead.")
    dl.check_lock(lock)
    helpers = [] if a.pc else dl.preflight_qwen4(lock)
    open(lock, "w").write(str(os.getpid()))
    dl.unload(helpers)
    if not a.pc:
        dl.memory_gate(lock, 20 if helpers else 1)
    run = f"{dl.STATE}/runs/{datetime.now():%Y%m%d-%H%M%S}-interactive"
    os.makedirs(run)
    for sig in (signal.SIGTERM, signal.SIGHUP):  # the tab closing stops the server too, via the finally
        signal.signal(sig, lambda s, _: sys.exit(128 + s))
    server = None
    try:
        print(f"local-claude: loading Qwen4 on the {'PC' if a.pc else 'Mac'} (about 30 s)...", file=sys.stderr)
        server, base, token = dl.start_llama(run, a.pc)
        if not base:
            print(f"local-claude: llama-server did not start; see {run}/llama-server.log", file=sys.stderr)
            return 1
        cmd = ["claude", "--dangerously-skip-permissions", "--model", dl.QWEN4, "--effort", EFFORT[a.effort]]
        signal.signal(signal.SIGINT, signal.SIG_IGN)  # Ctrl-C belongs to claude in the foreground
        ctx = context(dl.pc_args(token) if a.pc else dl.QWEN4_ARGS)
        return subprocess.call(cmd + ([a.prompt] if a.prompt else []), env=claude_env(base, ctx, token))
    finally:
        # A closing tab may SIGKILL us soon after SIGHUP: signal the server and free the lock first, then wait.
        if server:
            try:
                os.killpg(server.pid, signal.SIGTERM)
            except ProcessLookupError:
                pass
        if os.path.exists(lock):
            os.remove(lock)
        if server:
            dl.kill_tree(server)


if __name__ == "__main__":
    sys.exit(main())
