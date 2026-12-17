#!/usr/bin/env -S uv run --script
# /// script
# requires-python = ">=3.10"
# dependencies = ["zxing-cpp==3.1.1", "pillow"]
# ///
"""Every barcode and QR code in a picture or a video, by reading the stripes: no model guessing at digits.

A blurred code can still be misread into another that passes its check digit. In a video, a misread shows up beside the
real one for a frame or two and is dropped; a code seen in one frame only is marked unsure. A picture has no second look.

Prints one line per code, most-seen first: `UPC-A 884912379276` for a picture, and for a video also when it was first
readable and in how many frames. A code is often readable in a handful of frames only, so every frame is read.
Prints nothing when there are none. Writes nothing to disk. Exit 2: can't read the file."""
import collections, concurrent.futures, json, os, subprocess, sys
import zxingcpp
from PIL import Image, ImageOps

KINDS = [zxingcpp.BarcodeFormat[n] for n in ("EAN13", "EAN8", "UPCA", "UPCE", "QRCode", "DataMatrix", "Code128") if n in zxingcpp.BarcodeFormat.__members__]
WEAK = {"EAN-8", "UPC-E"}  # short enough that noise passes their check digit now and then: believed only when seen twice
PICTURES = {".jpg", ".jpeg", ".png", ".webp", ".bmp", ".gif", ".tif", ".tiff"}


def kind_and_text(b):
    kind, text = str(b.format).split(".")[-1].replace(" ", "").replace("-", ""), b.text
    if len(text) == 13 and text.startswith("0") and text.isdigit() and kind == "EAN13":
        return "UPC-A", text[1:]  # the 12 digits printed under a US barcode
    return {"EAN13": "EAN-13", "EAN8": "EAN-8", "UPCA": "UPC-A", "UPCE": "UPC-E", "QRCode": "QR"}.get(kind, kind), text


def misread_of(text, frames, others):
    """True when another code of the same length differs in a few digits only, and was seen far more."""
    return any(len(o) == len(text) and len(of) >= 4 * len(frames) and 0 < sum(a != b for a, b in zip(o, text)) <= 4 for o, of in others)


def read(im):
    return [kind_and_text(b) for b in zxingcpp.read_barcodes(im, formats=KINDS)]


def in_picture(path):
    im = ImageOps.exif_transpose(Image.open(path)).convert("L")
    found = read(im)
    if not found:  # dark, or turned about 45 degrees, where the plain pass misses
        bright = ImageOps.autocontrast(im, cutoff=1)
        found = read(bright) or read(bright.rotate(45, expand=True, resample=Image.BILINEAR, fillcolor=255))
    return [f"{k} {t}" for k, t in dict.fromkeys(found)]


def in_video(path):
    probe = subprocess.run(["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height,avg_frame_rate", "-of", "json", path],
                           capture_output=True, text=True)
    s = json.loads(probe.stdout)["streams"][0]
    w, h = s["width"], s["height"]
    top, _, bottom = s["avg_frame_rate"].partition("/")
    fps = float(top) / float(bottom or 1)
    ff = subprocess.Popen(["ffmpeg", "-v", "error", "-noautorotate", "-i", path, "-map", "0:v:0", "-fps_mode", "passthrough", "-f", "rawvideo", "-pix_fmt", "gray", "-"],
                          stdout=subprocess.PIPE)
    seen = collections.defaultdict(list)
    workers = min(8, os.cpu_count() or 1)
    with concurrent.futures.ThreadPoolExecutor(workers) as pool:
        waiting, n = collections.deque(), 0
        def take():
            i, job = waiting.popleft()
            for code in job.result():
                seen[code].append(i)
        while len(frame := ff.stdout.read(w * h)) == w * h:
            waiting.append((n, pool.submit(read, Image.frombytes("L", (w, h), frame))))
            n += 1
            if len(waiting) > workers * 3:  # a long video must not pile up in memory
                take()
        while waiting:
            take()
    if ff.wait() != 0 or n == 0:
        raise OSError("ffmpeg could not read the video")
    out = []
    for (kind, text), frames in sorted(seen.items(), key=lambda kv: -len(kv[1])):
        if kind in WEAK and len(frames) < 2:
            continue
        if misread_of(text, frames, [(t, f) for (k, t), f in seen.items() if k == kind]):
            continue
        t = frames[0] / fps
        out.append(f"{kind} {text} first at {int(t) // 60}:{t % 60:04.1f}, in " + ("1 frame: unsure, it may be a misread" if len(frames) == 1 else f"{len(frames)} frames"))
    return out


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    path = sys.argv[1]
    try:
        lines = (in_picture if os.path.splitext(path)[1].lower() in PICTURES else in_video)(path)
    except (OSError, KeyError, IndexError, ValueError) as e:
        print(f"BARCODES_FAILED: {e}", file=sys.stderr)
        sys.exit(2)
    print("\n".join(lines), end="\n" if lines else "")
