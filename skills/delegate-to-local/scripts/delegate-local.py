#!/usr/bin/env python3
"""Run one Claude Code turn on a local model (Ollama, or llama-server for --model qwen4), isolated from the user's setup.

usage: delegate-local.py [-C DIR] [--minutes N] [--model M] [--resume SESSION_ID] PROMPT

Writes ~/.agents/state/delegate-to-local/runs/<timestamp>/{result.md,session_id,meta.json,stdout.json,stderr.log}
and prints the run folder. Exit: 0 done, 1 run error, 2 pre-flight refused, 124 timed out.
"""
import argparse, json, os, re, secrets, signal, socket, subprocess, sys, time, urllib.request, uuid
from datetime import datetime

OLLAMA = "http://localhost:11434"
STATE = os.path.expanduser("~/.agents/state/delegate-to-local")
# --model qwen4: Qwen4-35B-A3B on a llama.cpp llama-server, because Ollama refuses it on 36 GB (ollama#20177).
QWEN4 = "qwen4"
LLAMA_SERVER = f"{STATE}/llama.cpp/build/bin/llama-server"
QWEN4_GGUF = f"{STATE}/models/qwen4-gguf/UD-IQ4_XS/Qwen4-35B-A3B-UD-IQ4_XS-00001-of-00002.gguf"
# The model's own chat template plus one branch: it rendered Claude Code's tool-search `tool_reference` blocks
# as a 500 ("Unexpected content part type tool_reference"); now they render as text.
QWEN4_TEMPLATE = os.path.join(os.path.dirname(os.path.realpath(__file__)), "..", "qwen4", "chat-template.jinja")
QWEN4_ARGS = ["-c", "131072", "--parallel", "1", "--jinja", "--chat-template-file", QWEN4_TEMPLATE,
              "-fa", "on", "--cache-ram", "2048",
              # The 11 GB engram table stays memory-mapped on SSD; ~23 GB is wired on the GPU.
              # No mlock: macOS refuses it here ("failed to mlock ... Resource temporarily unavailable").
              "--load-mode", "mmap", "--lazy-mode", "on", "-ot", "per_layer_token_embd=CPU",
              "--spec-type", "draft-mtp", "--spec-draft-n-max", "1",
              "--temp", "1.0", "--top-p", "0.95", "--top-k", "20", "--min-p", "0.0"]
GiB = 1024**3
# Or on the home PC (RTX 4070 Ti SUPER 16 GB, 31 GB RAM), measured 2026-12-05: 256k context with 8-bit KV and 37
# layers' experts in the PC's RAM, 50-54 tok/s decode. The Mac only sends requests, so its memory stays free.
PC = os.environ.get("DELEGATE_LOCAL_PC", "homepc")  # an ssh alias: its address lives in ~/.ssh/config, not here
PC_PORT = 8099  # the server listens only on the PC's tailnet address (run-server.ps1 finds it), with a per-run key
PC_DIR = "C:/AI/qwen4"
PC_SCRIPTS = os.path.join(os.path.dirname(os.path.realpath(__file__)), "..", "pc")
PC_GGUF = f"{PC_DIR}/Qwen4-35B-A3B-UD-IQ4_XS-00001-of-00002.gguf"
# shortcut: the probe saw decode collapse to 5-13 tok/s once the GPU's total passed ~15.9 GB, and this setup took
# it to ~15.2 GB; recalibrate from the server's own use once a full run on a quiet PC is measured.
PC_OTHERS_VRAM = 2 * GiB
QWEN4_GPU = 23 * GiB  # measured 2026-12-05 at 128k: wired rose 4.8 -> 28.2 GB on load (256k ran the GPU out of memory)
MARGIN = 1 * GiB  # 2026-12-05 stress trial (64k): 13.7 GiB wired before loading still decoded at 35-36 tok/s
HEADROOM = 6 * GiB  # with less spare than this, other apps get swapped out (that trial's swap went 10 -> 20 GB)
DEFAULT_MODEL = "inkling-2-mini"
KNOWN_SIZES = {DEFAULT_MODEL: "20 GB"}
BIG = 2 * 1024**3  # another model this size or larger leaves too little memory for ours
# The user's own hook helpers: unloaded rather than refused. session-eta skips while run.lock is held;
# herdr-autolabel skips while run.lock is held or another model is loaded and its own is not.
HELPERS = {"qwen3.5:9b": "session-eta", "qwen2.5-coder:7b": "herdr-autolabel"}


def ollama(path, body=None):
    data = json.dumps(body).encode() if body else None
    with urllib.request.urlopen(urllib.request.Request(OLLAMA + path, data), timeout=30) as r:
        return json.load(r)


def refuse(msg):
    print(f"delegate-local: refused: {msg}", file=sys.stderr)
    sys.exit(2)


def alive(pid):
    try:
        os.kill(pid, 0)
        return True
    except ProcessLookupError:
        return False
    except PermissionError:
        return True


def preflight(model, lock):
    try:
        ollama("/api/version")
    except Exception as e:
        refuse(f"Ollama is not answering at {OLLAMA} ({e}). Start it: open -a Ollama (or `ollama serve`).")
    disk = {m["name"]: m.get("size", 0) for m in ollama("/api/tags")["models"]}
    names = set(disk)
    if model not in names and f"{model}:latest" in names:
        model = f"{model}:latest"  # Ollama lists a bare name under its :latest tag
    if model not in names:
        size = KNOWN_SIZES.get(model, f"see https://ollama.com/library/{model.split(':')[0]}/tags")
        refuse(f"{model} is not installed (download size {size}). Nothing was downloaded. "
               f"If you want it, run yourself: ollama pull {model}")
    # A just-loaded model can report far less than its weights (gemma4:12b showed 1.1 GB), so use the larger.
    for m in (loaded := ollama("/api/ps")["models"]):
        m["size"] = max(m.get("size", 0), disk.get(m["name"], 0))
    others = [m for m in loaded if m["name"] != model and m["size"] >= BIG]
    helpers = [m["name"] for m in others if m["name"] in HELPERS]
    others = [m for m in others if m["name"] not in HELPERS]
    if others:
        listed = ", ".join(f"{m['name']} ({m['size'] / 1024**3:.1f} GB)" for m in others)
        stops = "; ".join(f"ollama stop {m['name']}" for m in others)
        refuse(f"another large model is loaded in Ollama: {listed}. Unload it first: {stops}")
    check_lock(lock)
    # Swap is warn-only: on this Mac most of it is in use on an ordinary day.
    swap = subprocess.run(["sysctl", "-n", "vm.swapusage"], capture_output=True, text=True).stdout.strip()
    free = re.search(r"free percentage: (\d+)%",
                     subprocess.run(["memory_pressure", "-Q"], capture_output=True, text=True).stdout)
    print(f"delegate-local: note: swap {swap}; memory free {free.group(1) + '%' if free else '?'}", file=sys.stderr)
    return helpers


def check_lock(lock):
    if os.path.exists(lock):
        pid = int(open(lock).read().strip() or 0)
        if pid and alive(pid):
            refuse(f"another delegate-local run is in progress (pid {pid}); runs go one at a time.")


def preflight_qwen4(lock):
    if not os.path.exists(LLAMA_SERVER):
        refuse(f"llama-server is not built at {LLAMA_SERVER}. Build it as the skill's Qwen4 section says.")
    if not os.path.exists(QWEN4_GGUF):
        refuse(f"the Qwen4 GGUF is not at {QWEN4_GGUF} (download 32 GB; nothing was downloaded). "
               "If you want it, run yourself: hf download unsloth/Qwen4-35B-A3B-GGUF --include 'UD-IQ4_XS/*' "
               f"--local-dir {STATE}/models/qwen4-gguf")
    check_lock(lock)
    try:  # Ollama may be quit, which is fine here; other loaded models are left to the memory gate
        return [m["name"] for m in ollama("/api/ps")["models"] if m["name"] in HELPERS]
    except Exception:
        return []


def sh(*cmd):
    return subprocess.run(cmd, capture_output=True, text=True).stdout


def memory():
    """(total, wired, available) bytes. Wired is what Thursday's thrash had too much of; free% alone missed it."""
    total = int(sh("sysctl", "-n", "hw.memsize"))
    vm = sh("vm_stat")
    wired = int(re.search(r"wired down:\s+(\d+)", vm).group(1)) * int(re.search(r"page size of (\d+)", vm).group(1))
    free = int(re.search(r"free percentage: (\d+)%", sh("memory_pressure", "-Q")).group(1))
    return total, wired, total * free // 100


def memory_check(total, wired, avail):
    """refuse: the model can't fit beside what is wired; warn: it fits but other apps will be swapped out; go."""
    if wired + QWEN4_GPU + MARGIN > total:
        return "refuse"
    return "go" if avail >= QWEN4_GPU + HEADROOM else "warn"


def top_users(n=8):
    """The biggest memory users now, by footprint, helper processes folded into their app."""
    use = {}
    for line in sh("top", "-l", "1", "-o", "mem", "-stats", "pid,mem", "-n", "40").splitlines():
        m = re.match(r"\s*(\d+)\s+(\d+)([KMG])\+?\s*$", line)
        if not m:
            continue
        path = sh("ps", "-o", "comm=", "-p", m.group(1)).strip()
        name = re.search(r"([^/]+)\.app/", path) or re.search(r"([^/]+)$", path or "?")
        size = int(m.group(2)) * {"K": 1024, "M": 1024**2, "G": GiB}[m.group(3)]
        name = name.group(1) + (" (a VM: Colima, Docker, UTM...)" if "Virtualization" in name.group(1) else "")
        use[name] = use.get(name, 0) + size
    return "\n".join(f"  {s / GiB:5.1f} GB  {k}" for k, s in sorted(use.items(), key=lambda kv: -kv[1])[:n])


def memory_gate(lock, seconds):
    for _ in range(seconds):  # unloaded helper models take a few seconds to hand their memory back
        total, wired, avail = memory()
        if (verdict := memory_check(total, wired, avail)) != "refuse":
            break
        time.sleep(1)
    state = f"wired {wired / GiB:.1f} GB, available {avail / GiB:.1f} GB of {total / GiB:.0f} GB"
    if verdict == "refuse":
        os.remove(lock)
        refuse(f"qwen4 can't fit right now: it pins ~{QWEN4_GPU // GiB} GB and {state}, which is pinned and can't be "
               f"swapped. Biggest memory users now:\n{top_users()}\n"
               "Free some of these (quit an app, stop a VM, `ollama stop <model>`) and retry, or use the default model.")
    if verdict == "warn":
        print(f"delegate-local: note: qwen4 fits but other apps will be swapped out ({state}). "
              f"Biggest memory users now:\n{top_users()}", file=sys.stderr)


def pc_args(key):
    """The Mac's server flags, retargeted to the PC: its paths, 256k with 8-bit KV, experts split to its RAM."""
    a = list(QWEN4_ARGS)
    a[a.index("-c") + 1] = "262144"
    a[a.index(QWEN4_TEMPLATE)] = f"{PC_DIR}/chat-template.jinja"
    return ["-m", PC_GGUF, "--alias", QWEN4, "--port", str(PC_PORT), "--api-key", key,
            "-ctk", "q8_0", "-ctv", "q8_0", "-ngl", "99", "--n-cpu-moe", "37", *a]


def pc_host():
    """The PC's address from the user's ssh config (machine-local), so this public repo holds no address."""
    out = subprocess.run(["ssh", "-G", PC], capture_output=True, text=True).stdout
    return next((l.split()[1] for l in out.splitlines() if l.startswith("hostname ")), PC)


def ssh_pc(command, timeout=20):
    return subprocess.run(["ssh", "-o", "ConnectTimeout=5", "-o", "BatchMode=yes", PC, command],
                          capture_output=True, text=True, timeout=timeout)


def pc_ready():
    """None when the PC can serve qwen4 now, else the reason it can't."""
    try:
        r = ssh_pc(f'powershell -NoProfile -Command "nvidia-smi --query-gpu=memory.used --format=csv,noheader,nounits; '
                   f'Test-Path {PC_GGUF}"')  # the PC's ssh shell is cmd
    except subprocess.TimeoutExpired:
        r = None
    if not r or r.returncode != 0:
        return f"the PC isn't reachable over ssh ({PC})"
    lines = [l.strip() for l in r.stdout.splitlines() if l.strip()]
    if not lines or lines[-1] != "True":
        return f"the Qwen4 GGUF isn't on the PC at {PC_GGUF}"
    used = int(lines[0]) * 1024**2
    if used > PC_OTHERS_VRAM:
        return (f"other apps on the PC already use {used / GiB:.1f} GB of its GPU (Qwen4 needs that at most "
                f"{PC_OTHERS_VRAM / GiB:.0f} GB); close some there, or use the Mac")
    return None


def start_llama(run, pc=False):
    """Start Qwen4's llama-server, on this Mac or the PC; return (process, base URL, key), URL None if never healthy.

    A guard watches this launcher: when it exits however it exits, even by SIGKILL (a closed tab), the server is
    stopped within ~2 s, so ~23 GB on the Mac, or the PC's GPU, can't be left held."""
    log = open(f"{run}/llama-server.log", "w")
    if pc:
        key = secrets.token_hex(16)
        subprocess.run(["scp", "-q", f"{PC_SCRIPTS}/run-server.ps1", f"{PC_SCRIPTS}/stop-server.ps1", QWEN4_TEMPLATE,
                        f"{PC}:{PC_DIR}/"], capture_output=True, timeout=60)
        ps = f"powershell -NoProfile -ExecutionPolicy Bypass -File {PC_DIR}/"
        server = ["ssh", "-o", "BatchMode=yes", PC, f'{ps}run-server.ps1 -ArgLine "{" ".join(pc_args(key))}"']
        stop, url = f"ssh -o BatchMode=yes {PC} '{ps}stop-server.ps1'", f"http://{pc_host()}:{PC_PORT}"
    else:
        with socket.socket() as s:
            s.bind(("127.0.0.1", 0))
            port = s.getsockname()[1]
        key, stop, url = "local", ":", f"http://127.0.0.1:{port}"
        server = [LLAMA_SERVER, "-m", QWEN4_GGUF, "--alias", QWEN4, "--host", "127.0.0.1", "--port", str(port),
                  *QWEN4_ARGS]
    guard = ('P=$1; STOP=$2; shift 2; "$@" & S=$!; trap \'kill $S; eval "$STOP"; wait $S; exit\' TERM INT HUP; '
             'while kill -0 "$P" 2>/dev/null && kill -0 $S 2>/dev/null; do sleep 2; done; '
             'kill $S 2>/dev/null; eval "$STOP"; wait $S')
    p = subprocess.Popen(["/bin/sh", "-c", guard, "guard", str(os.getpid()), stop, *server],
                         stdin=subprocess.DEVNULL, stdout=log, stderr=log, start_new_session=True)
    for _ in range(300):
        if p.poll() is not None:
            return p, None, key
        try:
            urllib.request.urlopen(url + "/health", timeout=2)  # 503 (an HTTPError) while loading
            return p, url, key
        except Exception:
            time.sleep(1)
    return p, None, key


def unload(helpers):
    for name in helpers:
        ollama("/api/generate", {"model": name, "keep_alive": 0})
        print(f"delegate-local: note: unloaded {name} ({HELPERS[name]}'s model)", file=sys.stderr)


def child_env(model, base=OLLAMA, token="ollama"):
    # Drop the parent session's CLAUDE*/ANTHROPIC* vars (session id, messaging socket, subagent model, auth).
    env = {k: v for k, v in os.environ.items() if not k.startswith(("CLAUDE", "ANTHROPIC"))}
    env.update(
        ANTHROPIC_BASE_URL=base, ANTHROPIC_AUTH_TOKEN=token, ANTHROPIC_API_KEY="",
        CLAUDE_CONFIG_DIR=f"{STATE}/claudehome", CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC="1",
        # Every model alias Claude Code might ask for (subagents, background calls) maps to the local model.
        ANTHROPIC_DEFAULT_OPUS_MODEL=model, ANTHROPIC_DEFAULT_SONNET_MODEL=model,
        ANTHROPIC_DEFAULT_HAIKU_MODEL=model, CLAUDE_CODE_SUBAGENT_MODEL=model,
    )
    return env


def kill_tree(p):
    for sig in (signal.SIGTERM, signal.SIGKILL):
        try:
            os.killpg(p.pid, sig)
        except ProcessLookupError:
            return
        try:
            p.wait(timeout=10)
            return
        except subprocess.TimeoutExpired:
            pass


def main():
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("prompt")
    ap.add_argument("-C", dest="cwd", default=os.getcwd(), help="working folder (default: current)")
    ap.add_argument("--minutes", type=float, default=30, help="time limit (default 30)")
    ap.add_argument("--model", default=DEFAULT_MODEL)
    ap.add_argument("--resume", metavar="SESSION_ID", help="continue a previous run's session")
    a = ap.parse_args()

    os.makedirs(f"{STATE}/claudehome", exist_ok=True)
    lock = f"{STATE}/run.lock"
    qwen4 = a.model == QWEN4
    # qwen4 runs on the PC when it can (more context, faster, and this Mac's memory stays free), else here.
    pc = qwen4 and not (why := pc_ready())
    if qwen4:
        print(f"delegate-local: note: qwen4 on the {'PC' if pc else f'Mac ({why})'}", file=sys.stderr)
    check_lock(lock)
    helpers = [] if pc else preflight_qwen4(lock) if qwen4 else preflight(a.model, lock)
    open(lock, "w").write(str(os.getpid()))  # before unloading, so session-eta can't reload in between
    unload(helpers)
    if qwen4 and not pc:
        memory_gate(lock, 20 if helpers else 1)
    run = f"{STATE}/runs/{datetime.now():%Y%m%d-%H%M%S}"
    os.makedirs(run)

    cmd = ["claude", "-p", "--model", a.model, "--output-format", "json",
           "--dangerously-skip-permissions", "--safe-mode", "--strict-mcp-config"]
    # Pick the session id up front so even a timed-out run can be resumed.
    session = a.resume or str(uuid.uuid4())
    cmd += ["--resume", session] if a.resume else ["--session-id", session]
    cmd.append(a.prompt)
    print(f"delegate-local: run folder {run}", file=sys.stderr)
    procs = []  # claude, and llama-server for qwen4: every exit path stops them all

    def stop(sig, _):  # the launcher being stopped stops the local run too
        sys.exit(128 + sig)  # the finally below does the stopping
    for sig in (signal.SIGTERM, signal.SIGINT, signal.SIGHUP):
        signal.signal(sig, stop)
    t0 = time.time()
    try:
        base, token = OLLAMA, "ollama"
        if qwen4:
            server, base, token = start_llama(run, pc)
            procs.append(server)
            if not base:
                open(f"{run}/result.md", "w").write(f"status: error: llama-server did not start; see {run}/llama-server.log\n")
                print(f"error: llama-server did not start. See {run}/llama-server.log")
                sys.exit(1)
        with open(f"{run}/stdout.json", "w") as out, open(f"{run}/stderr.log", "w") as err:
            p = subprocess.Popen(cmd, cwd=a.cwd, env=child_env(a.model, base, token), stdin=subprocess.DEVNULL,
                                 stdout=out, stderr=err, start_new_session=True)
            procs.append(p)
            try:
                p.wait(timeout=a.minutes * 60)
                timed_out = False
            except subprocess.TimeoutExpired:
                timed_out = True
    finally:
        for proc in reversed(procs):
            kill_tree(proc)
        if os.path.exists(lock):
            os.remove(lock)

    secs = round(time.time() - t0)
    result = None
    try:
        out = json.load(open(f"{run}/stdout.json"))
        session, result = out.get("session_id") or session, out.get("result")
        is_error = bool(out.get("is_error"))
    except (ValueError, OSError):
        is_error = True
    if timed_out:
        status = f"timed out after {a.minutes:g} min"
    elif p.returncode != 0 or is_error:
        status = f"error (exit {p.returncode}); see {run}/stderr.log and stdout.json"
    else:
        status = "done"
    open(f"{run}/result.md", "w").write(f"status: {status}\n\n{result or ''}\n")
    open(f"{run}/session_id", "w").write(session)
    json.dump(dict(status=status, seconds=secs, model=a.model, cwd=a.cwd, session_id=session,
                   resume=a.resume, prompt=a.prompt), open(f"{run}/meta.json", "w"), indent=1)
    print(f"{status} in {secs}s. Result: {run}/result.md  Session: {session}")
    sys.exit(124 if timed_out else 0 if status == "done" else 1)


if __name__ == "__main__":
    main()
