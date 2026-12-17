#!/usr/bin/env python3
"""Tiered read-image-locally reader: try local Ollama vision models first; signal fallback to native Claude.

Lets an agent offload image reading (expensive in vision tokens) to a local model when a local
model can do the job, and fall back to native image reading when it can't.

Usage:
  vision_judge.py <image> [--prompt "what to extract"] [--models lfm3-vl,gemma4:e4b,gemma4:12b] [--json] [--compare]

Prints a header line ([read-image-locally OK] model=... <latency>) then the model's answer.
On total local failure prints 'LOCAL_VISION_FAILED ...' and exits non-zero — the caller should
then read the image natively. Tiers are tried in order (cheap/fast first).
--compare asks every model instead (default lfm3-vl,gemma4:e4b), prints each answer under its own
header, then '[read-image-locally COMPARE] agree' or 'differ'.
--claude asks a throwaway Claude (Read tool only, no hooks, no session kept) instead of Ollama.
--private leaves nothing derived from the image on disk, and never tells the caller to Read the file.
"""
import argparse, base64, contextlib, json, os, re, shutil, subprocess, sys, tempfile, time, urllib.parse, urllib.request

DEFAULT_TIERS = "lfm3-vl,gemma4:e4b,gemma4:12b"
DEFAULT_PROMPT = (
    "Describe this image's key content. If it is a UI / HUD / dashboard / screenshot, extract the "
    "visible text labels with their values and any prominent colors, concisely."
)


def ollama_base(host: str | None = None) -> str:
    """Base URL for OLLAMA_HOST, which Ollama itself reads as a bind address: it may lack the scheme
    or port, and 0.0.0.0 / :: mean "this machine" and are not somewhere a client can connect."""
    host = (os.environ.get("OLLAMA_HOST") if host is None else host) or ""
    host = host.strip()
    if not host:
        return "http://localhost:11434"
    url = urllib.parse.urlsplit(host if "://" in host else "http://" + host)
    name = url.hostname or ""
    if name in ("", "0.0.0.0"):
        name = "127.0.0.1"
    elif name == "::":
        name = "::1"
    if ":" in name:
        name = f"[{name}]"
    port = url.port or (443 if url.scheme == "https" else 11434)
    return f"{url.scheme}://{name}:{port}"


def ollama_models() -> list | None:
    """Names of the installed models, or None when Ollama cannot be asked."""
    try:
        r = json.loads(urllib.request.urlopen(ollama_base() + "/api/tags", timeout=5).read())
        return [m["name"] for m in r.get("models", [])]
    except Exception:
        return None


def resolve_models(requested: list, installed: list | None) -> list:
    """Map a tier name to what is installed: `lfm3-vl` finds `lfm3-vl:latest`, `gemma4:12b` finds
    `gemma4:12b-it-q4_K_M`. A name with no match is dropped; with no install list (Ollama unreachable)
    every name is kept, so the failure that follows is the real one."""
    if installed is None:
        return list(requested)
    out = []
    for name in requested:
        hit = next((m for m in installed if m in (name, name + ":latest")), None) \
            or next((m for m in installed if m.startswith(name + "-")), None)
        if hit:
            out.append(hit)
    return out


def call(model: str, b64s: list, prompt: str, want_json: bool, think: bool | None = None):
    body = {"model": model, "prompt": prompt, "images": b64s, "stream": False,
            "keep_alive": "30m", "options": {"temperature": 0}}
    if think is not None:  # reasoning models can spend the whole answer in `thinking`
        body["think"] = think
    if want_json:
        body["format"] = "json"
    # Qwen3 reasoning models hide their answer in `thinking` under format:json — disable thinking
    # and let them emit the answer in `response` instead.
    if "qwen" in model.lower():
        body["think"] = False
        body.pop("format", None)
    req = urllib.request.Request(ollama_base() + "/api/generate", data=json.dumps(body).encode(),
                                 headers={"Content-Type": "application/json"})
    t0 = time.time()
    r = json.loads(urllib.request.urlopen(req, timeout=300).read())
    txt = (r.get("response") or "").strip() or (r.get("thinking") or "").strip()
    if not txt:
        raise ValueError("empty response")
    if want_json:
        json.loads(txt)  # validate it really is JSON
    return txt, time.time() - t0


def answers(models: list, b64s: list, prompt: str, want_json: bool = False, think: bool | None = None):
    """Yield (model, text, seconds) for each tier that answers, in order; a tier that fails is
    reported on stderr and skipped. Pass no images to ask a plain text question."""
    for model in resolve_models(models, ollama_models()):
        try:
            txt, dt = call(model, b64s, prompt, want_json, think)
        except Exception as e:
            print(f"[read-image-locally tier failed] model={model}: {e}", file=sys.stderr)
            continue
        yield model, txt, dt


LEFTOVERS = []  # temp folders that could not be deleted; report_leftovers() names them


def remove_tree(path: str, seconds: float = 5.0) -> bool:
    """Delete a folder, retrying for `seconds` (Windows holds files briefly after a process exits).
    True when it is gone."""
    deadline = time.time() + seconds
    while True:
        shutil.rmtree(path, ignore_errors=True)
        if not os.path.exists(path):
            return True
        if time.time() >= deadline:
            return False
        time.sleep(0.25)


@contextlib.contextmanager
def temp_dir(prefix: str):
    """A temp folder deleted on exit, however the block ends; one that will not go is remembered."""
    d = tempfile.mkdtemp(prefix=prefix)
    try:
        yield d
    finally:
        if not remove_tree(d):
            LEFTOVERS.append(d)


def report_leftovers() -> bool:
    """Name every undeleted temp folder on stderr; True if there was one."""
    for d in LEFTOVERS:
        print(f"LEFTOVER: could not delete {d}", file=sys.stderr)
    return bool(LEFTOVERS)


BARCODE_WORDS = re.compile(r"\b(bar ?codes?|upcs?|eans?|gtins?|qrs?)\b", re.I)


def barcodes(path) -> list | None:
    """Lines from barcodes.py, beside this file: one per code in the picture or video. None when it can't run."""
    script = os.path.join(os.path.dirname(os.path.realpath(__file__)), "barcodes.py")
    try:
        p = subprocess.run(["uv", "run", "--quiet", "--script", script, str(path)], capture_output=True, text=True,
                           encoding="utf-8", errors="replace", timeout=900)
    except (OSError, subprocess.TimeoutExpired) as e:
        print(f"[barcodes failed] {e}", file=sys.stderr)
        return None
    if p.returncode:
        print(f"[barcodes failed] {p.stderr.strip()[-300:]}", file=sys.stderr)
        return None
    return p.stdout.splitlines()


def barcodes_only(path) -> None:
    """--barcodes: print them and stop."""
    found = barcodes(path)
    if found is None:
        sys.exit(2)
    print("\n".join(found) or "no readable barcode")


def with_barcodes(path, prompt: str | None) -> str | None:
    """The prompt, plus the digits from the stripes when it asks about a barcode: far better than a model's, though a blur can fool them too."""
    if not prompt or not BARCODE_WORDS.search(prompt):
        return prompt
    found = barcodes(path)
    if found is None:
        return prompt
    for line in found or ["no readable barcode"]:
        print(f"[barcodes] {line}")
    if not found:
        return prompt
    return (prompt + "\n\nA barcode reader, which measures the stripes, found: " + "; ".join(found)
            + ". Use these digits as they are, unless marked unsure or the printed digits plainly differ.")


def claude_answer(files: list, prompt: str, timeout: float = 300) -> str:
    """Ask a throwaway Claude about copies of `files`. It runs in a fresh temp folder with Read as its
    only tool, no hooks and no saved session; the folder is deleted however the run ends. The settings
    go in a file because PowerShell mangles inline JSON."""
    claude = shutil.which("claude")
    if not claude:
        raise RuntimeError("claude is not on PATH")
    with temp_dir("rvl-claude-") as root:
        work = os.path.join(root, "work")
        os.mkdir(work)
        names = []
        for f in files:
            name = os.path.basename(str(f))
            if name in names:
                name = f"{len(names)}-{name}"
            shutil.copy2(f, os.path.join(work, name))
            names.append(name)
        settings = os.path.join(root, "settings.json")
        with open(settings, "w") as fh:
            json.dump({"disableAllHooks": True}, fh)
        stdin = ("Read each of these image files in the current folder with the Read tool, then answer. "
                 f"Files: {', '.join(names)}\n\n{prompt}")
        p = subprocess.Popen([claude, "-p", "--no-session-persistence", "--settings", settings,
                              "--tools", "Read", "--allowedTools", "Read"], cwd=work,
                             stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                             text=True, encoding="utf-8", errors="replace")
        try:
            out, err = p.communicate(stdin, timeout=timeout)
        except subprocess.TimeoutExpired:
            if os.name == "nt":  # a .cmd shim or a child would otherwise outlive the kill and hold the folder
                subprocess.run(["taskkill", "/F", "/T", "/PID", str(p.pid)], capture_output=True)
            p.kill()
            p.communicate()
            raise RuntimeError(f"claude timed out after {timeout:g}s")
        if p.returncode != 0 or not out.strip():
            raise RuntimeError(f"claude failed (exit {p.returncode}): {(err or out).strip()[-300:]}")
        return out.strip()


def main() -> None:
    for stream in (sys.stdout, sys.stderr):  # Windows pipes default to cp1252
        if hasattr(stream, "reconfigure"):
            stream.reconfigure(encoding="utf-8", errors="replace")
    ap = argparse.ArgumentParser()
    ap.add_argument("image")
    ap.add_argument("--prompt", default=DEFAULT_PROMPT)
    ap.add_argument("--models", default=None,
                    help="comma-separated tier order, cheap/fast first (default lfm3-vl,gemma4:e4b,gemma4:12b)")
    ap.add_argument("--compare", action="store_true",
                    help="ask every model and print all answers (default models lfm3-vl,gemma4:e4b)")
    ap.add_argument("--json", action="store_true", help="require valid JSON output")
    ap.add_argument("--claude", action="store_true",
                    help="ask a throwaway Claude (Read only) instead of the local models")
    ap.add_argument("--private", action="store_true",
                    help="leave nothing derived from the image on disk; failures never tell the "
                         "caller to Read the file itself")
    ap.add_argument("--barcodes", action="store_true",
                    help="print every barcode and QR code, read from the stripes, and stop")
    a = ap.parse_args()
    try:
        read_image(a)
    finally:
        if report_leftovers() and a.private:
            sys.exit(4)  # a private picture is still on disk: say so even though there may be an answer


def read_image(a) -> None:
    # The caller may be denied Read on this file, so --private points at --claude, never at Read.
    next_step = ("retry with --claude" if a.private else "fall back to native image reading")

    if not os.path.isfile(a.image):
        print(f"LOCAL_VISION_FAILED: cannot read image: no such file {a.image}")
        sys.exit(2)

    if a.barcodes:
        return barcodes_only(a.image)
    a.prompt = with_barcodes(a.image, a.prompt)

    if a.claude:
        t0 = time.time()
        try:
            txt = claude_answer([a.image], a.prompt)
        except Exception as e:
            print(f"LOCAL_VISION_FAILED: claude: {e}")
            sys.exit(3)
        print(f"[read-image-locally OK] engine=claude {time.time() - t0:.1f}s")
        print(txt)
        return

    b64 = base64.b64encode(open(a.image, "rb").read()).decode()
    models = [m.strip() for m in (a.models or ("lfm3-vl,gemma4:e4b" if a.compare else DEFAULT_TIERS)).split(",")
              if m.strip()]
    got = []
    for model, txt, dt in answers(models, [b64], a.prompt, a.json):
        print(f"[read-image-locally OK] model={model} {dt:.1f}s")
        print(txt)
        if not a.compare:
            return
        got.append(" ".join(txt.lower().split()))

    if got:
        verdict = "agree" if len(set(got)) == 1 else "differ"
        print(f"[read-image-locally COMPARE] {verdict} ({len(got)} answered)")
        return

    print(f"LOCAL_VISION_FAILED: all local tiers failed — {next_step}")
    sys.exit(3)


if __name__ == "__main__":
    main()
