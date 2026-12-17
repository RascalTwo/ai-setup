#!/usr/bin/env python3
"""Raster image(s) -> editable SVG with Baidu's Unlimited-SVG on the home PC's GPU. Run from the Mac; see SKILL.md.

  python3 trace_to_svg.py [--out DIR] [--wait SECONDS] [--max-tokens N] IMAGE...

Exit: 0 all traced, 1 some truncated or invalid, 2 the PC could not run it (asleep, GPU busy, ssh or job failed).
shortcut: one run at a time (a leftover trace-to-svg-* task blocks the next run), upgrade if parallel runs are ever wanted.
"""
import argparse, json, os, re, shutil, subprocess, sys, tempfile, time
from pathlib import Path

HOST = os.environ.get("TRACE_TO_SVG_PC", "homepc")
DISTRO = "Ubuntu-24.04"
NEED_FREE_MIB = 14000  # the model reserves ~13.2 GiB per image; it ran out of memory once with 5.4 GiB held by desktop apps
HERE = Path(__file__).parent
SSH = ["ssh", "-q", "-o", "BatchMode=yes", "-o", "ConnectTimeout=15", HOST]

def sh(cmd, timeout=60):
    """One cmd.exe command on the PC; (exit code, stdout)."""
    try:
        r = subprocess.run(SSH + [cmd], capture_output=True, text=True, timeout=timeout)
    except subprocess.TimeoutExpired:
        return 255, ""
    return r.returncode, r.stdout

def scp(*args):
    return subprocess.run(["scp", "-q", "-o", "BatchMode=yes", *args], capture_output=True, text=True)

def die(msg):
    print(f"trace-to-svg: {msg}", file=sys.stderr); sys.exit(2)

def gpu_used():
    code, out = sh("nvidia-smi --query-gpu=memory.used,memory.total --format=csv,noheader,nounits")
    try:
        used, total = (int(x) for x in out.strip().split(","))
    except ValueError:
        die(f"could not read the PC's GPU (nvidia-smi gave: {out.strip()[:200]!r})")
    return used, total

def gate(wait):
    """Wait up to `wait` seconds for enough free VRAM; fail naming what is on the GPU."""
    deadline = time.time() + wait
    while True:
        used, total = gpu_used()
        if total - used >= NEED_FREE_MIB: return
        if time.time() >= deadline: break
        print(f"GPU busy ({used} of {total} MiB used, need {NEED_FREE_MIB} MiB free); waiting", flush=True)
        time.sleep(10)
    _, procs = sh("nvidia-smi --query-compute-apps=process_name --format=csv,noheader")
    names = sorted({Path(p.strip().replace("\\", "/")).name for p in procs.splitlines() if p.strip() and "Insufficient" not in p})
    die(f"GPU busy: {used} of {total} MiB used, the model needs {NEED_FREE_MIB} MiB free. "
        f"The driver does not report per-process memory; apps on the GPU: {', '.join(names) or 'none listed'}. "
        "Close the heavy ones (games, browsers, video apps) and rerun, or raise --wait.")

def cleanup(job, task, done):
    """Stop the task and any model process, delete the job dir, and report what the PC looks like after."""
    sh(f"schtasks /end /tn {task} & schtasks /delete /tn {task} /f")
    if not done:
        sh(f"wsl -d {DISTRO} -e pkill -f svg_batch.py")
    sh(f'rmdir /s /q "{job}"')
    _, left = sh(f"wsl -d {DISTRO} -e pgrep -f svg_batch.py")
    used, total = gpu_used()
    print(f"PC clean: {'model process STILL RUNNING (pids ' + left.split()[0] + '...)' if left.strip() else 'no model process'}, GPU {used} of {total} MiB used")

def set_attr(tag, name, value):
    if re.search(rf'\s{name}="[^"]*"', tag):
        return re.sub(rf'(\s{name}=")[^"]*"', rf'\g<1>{value}"', tag, count=1)
    return tag[:-1] + f' {name}="{value}">'

def crop_to_input(svg, w, h):
    """The model draws on a square canvas with the input letterboxed in the middle: shrink the viewBox to that band."""
    m = re.search(r"<svg\b[^>]*>", svg)
    vb = re.search(r'viewBox="([-\d.\s,]+)"', m.group()) if m else None
    if not vb: return svg  # shortcut: leave a root tag without a viewBox as the model wrote it
    x, y, W, H = (float(n) for n in re.split(r"[\s,]+", vb.group(1).strip()))
    if w >= h: y, H = y + (H - H * h / w) / 2, H * h / w
    else: x, W = x + (W - W * w / h) / 2, W * w / h
    f = lambda n: f"{n:.2f}".rstrip("0").rstrip(".")
    tag = set_attr(set_attr(set_attr(m.group(), "viewBox", f"{f(x)} {f(y)} {f(W)} {f(H)}"), "width", f(W)), "height", f(H))
    return svg[:m.start()] + tag + svg[m.end():]

def render(svg_path, src, png, compare, w, h):
    rw, rh = (2048, round(2048 * h / w)) if w >= h else (round(2048 * w / h), 2048)
    subprocess.run(["rsvg-convert", "-w", str(rw), "-h", str(rh), "--background-color=white", str(svg_path), "-o", str(png)], check=True)
    with tempfile.TemporaryDirectory() as d:
        for i, f in enumerate((f"{src}[0]", png)):
            subprocess.run(["magick", f, "-auto-orient", "-background", "white", "-alpha", "remove", "-resize", "1200x900", "-depth", "8", f"{d}/{i}.png"], check=True)
        subprocess.run(["magick", f"{d}/0.png", f"{d}/1.png", "-background", "gray50", "-gravity", "center", "+append", str(compare)], check=True)

def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("images", nargs="+", type=Path)
    ap.add_argument("--out", type=Path, help="output dir (default: next to each input)")
    ap.add_argument("--wait", type=int, default=180, help="seconds to wait for free GPU memory (default 180)")
    ap.add_argument("--max-tokens", type=int, default=30000, help="token cap per image (default 30000)")
    a = ap.parse_args()
    for p in a.images:
        if not p.is_file(): die(f"not a file: {p}")
    outs = [(a.out or p.parent) / p.stem for p in a.images]
    if len(set(outs)) < len(outs): die("two inputs share a name; they would overwrite each other's output")
    for cmd in ("rsvg-convert", "magick"):
        if not shutil.which(cmd): die(f"{cmd} not found on this Mac (brew install {'librsvg' if cmd == 'rsvg-convert' else 'imagemagick'})")

    t_start = time.time()
    code, host = sh("hostname")
    if code != 0: die(f"the PC is unreachable over ssh ({HOST}); it is probably asleep or off. Check `tailscale status`, wake it, rerun.")
    code, tasks = sh("schtasks /query /fo csv /nh | findstr /c:trace-to-svg-")
    if tasks.strip(): die("another trace-to-svg run is on the PC (or a crashed one left its task); if none is running, `ssh homepc schtasks /delete /tn <name> /f` the one listed: " + tasks.split(",")[0])
    gate(a.wait)

    run = time.strftime("%y%m%d-%H%M%S"); task = f"trace-to-svg-{run}"
    job = rf"%USERPROFILE%\trace-to-svg\{run}"; rel = f"trace-to-svg/{run}"
    done = False
    local = Path(tempfile.mkdtemp(prefix="trace-to-svg-"))
    try:
        if sh(rf'mkdir "{job}\in" "{job}\out"')[0] != 0: die("could not make the job dir on the PC")
        for i, p in enumerate(a.images):
            if scp(str(p), f"{HOST}:{rel}/in/i{i}{p.suffix.lower()}").returncode: die(f"could not copy {p} to the PC")
        if scp(str(HERE / "pc/svg_batch.py"), str(HERE / "pc/run.sh"), f"{HOST}:{rel}/").returncode: die("could not copy the job scripts to the PC")
        tr = f'wsl -d {DISTRO} --cd {job} -e env SVG_MAX_NEW={a.max_tokens} bash run.sh'
        sh(f'schtasks /create /tn {task} /tr "{tr}" /sc once /st 00:00 /ru %USERNAME% /f')
        if sh(f"schtasks /run /tn {task}")[0] != 0: die("could not start the scheduled task on the PC")
        print(f"started {task} on the PC: {len(a.images)} image(s); the model load alone takes 3-5 minutes", flush=True)

        seen, limit = 0, time.time() + 600 + 1500 * len(a.images)  # worst case per image: 30K tokens at ~20 tok/s
        while time.time() < limit:
            time.sleep(10)
            _, out = sh(rf'type "{job}\job.log" & if exist "{job}\done" echo __DONE__')
            lines = out.splitlines()
            for ln in lines[seen:]:
                if ln.startswith(("LOAD", "STAT", "ALL_DONE")) or "Error" in ln or "Traceback" in ln: print(ln[:300], flush=True)
            seen = len(lines)
            if "__DONE__" in lines: done = True; break
        else:
            print("timed out waiting for the job; stopping it and keeping what finished", file=sys.stderr)
        scp("-r", f"{HOST}:{rel}/out", f"{HOST}:{rel}/job.log", str(local))
    finally:
        cleanup(job, task, done)

    try: stats = json.loads((local / "out/stats.json").read_text())
    except FileNotFoundError:
        log = (local / "job.log").read_text(errors="replace")[-1500:] if (local / "job.log").exists() else "(no job.log)"
        shutil.rmtree(local, ignore_errors=True)
        die(f"the job produced no results. Tail of its log:\n{log}")
    rows, bad = [], 0
    for i, p in enumerate(a.images):
        s = next((s for s in stats["stats"] if s["image"] == f"i{i}"), None)
        base = outs[i]; base.parent.mkdir(parents=True, exist_ok=True)
        if s and s["status"] == "ok":
            w, h = (int(n) for n in subprocess.run(["magick", f"{p}[0]", "-auto-orient", "-format", "%w %h", "info:"], capture_output=True, text=True, check=True).stdout.split())
            svg = base.parent / f"{p.stem}.svg"
            svg.write_text(crop_to_input(((local / "out") / f"i{i}.svg").read_text(), w, h))
            render(svg, p, base.parent / f"{p.stem}.svg.png", base.parent / f"{p.stem}.compare.png", w, h)
            rows.append(f"OK        {p.name}: {s['seconds']}s, {s['tokens']} tokens -> {svg}")
        else:
            bad += 1
            raw = local / "out" / f"i{i}.raw.txt"
            if raw.exists(): shutil.copy(raw, base.parent / f"{p.stem}.raw.txt")
            why = "TRUNCATED at the token cap" if s and s["hit_cap"] else "INVALID" if s else "NOT RUN"
            rows.append(f"{why}: {p.name}" + (f", {s['seconds']}s, {s['tokens']} tokens, {s['error']}" if s else "")
                        + (f"; raw model output kept at {base.parent / (p.stem + '.raw.txt')}" if raw.exists() else ""))
    shutil.rmtree(local, ignore_errors=True)
    print(f"\nmodel load {stats['load_s']}s, total {round(time.time() - t_start)}s, token cap {stats['max_new']}\n" + "\n".join(rows))
    sys.exit(1 if bad else 0)

if __name__ == "__main__":
    main()
