#!/usr/bin/env -S uv run --quiet --script
# /// script
# requires-python = ">=3.11"
# dependencies = [
#   "numpy", "sounddevice", "mss", "pillow", "pynput", "watchdog",
#   "onnx-asr[hub]",
#   "onnxruntime-gpu[cuda,cudnn]; sys_platform != 'darwin'",
#   "onnxruntime; sys_platform == 'darwin'",
#   "soundcard; sys_platform == 'win32'",
# ]
# ///
"""squire's sensor: turns your mic, screen, hotkey and sources into a run folder, and writes a
line to <run>/events.log whenever Claude should look. The squire skill tails that file with
Claude Code's Monitor tool.

  sensor.py run --run DIR --setup FILE [--page VIZDIR] [--screen N] [--no-mic]
  sensor.py run ... --meeting                     meeting mode: your mic and the call, meeting triage
  sensor.py replay TRANSCRIPT.json --run DIR [--meeting]   a recorded meeting through triage, for tuning
  sensor.py selftest                              check the rules without a mic or a model

Run folder: events.log (wakes), transcript.jsonl (what you said), sources.log (saves, file and
command output), frames/<epoch>.jpg (a screenshot every ~5 s when the screen changed),
sensor.log (status). No audio is ever written to disk.
"""

import argparse
import contextlib
import json
import os
import queue
import re
import shutil
import subprocess
import sys
import threading
import time
from collections import deque
from pathlib import Path

SR = 16000
BLOCK = 480  # 30 ms
WAKE_GAP = 20  # s between automatic wakes; the hotkey ignores it
HAIKU_EVERY = 15  # s, at most one Haiku triage call this often
SAID_WINDOW = 90  # s of speech sent with a wake

# Things you say that mean "help now", no model needed. Parakeet punctuates, so a "?" ends a question.
ASK = re.compile(
    r"\b(how (do|would|should|can|could) (we|i|you)|what('s| is| are| does) the|why (is|does|did|would)"
    r"|i (don't|do not|didn't) (know|understand|get)|not sure|no idea|confus|stuck|figure (it |this |that )?out"
    r"|how does (this|that|it)|what if we|is there a (way|better))\b",  # a bare "?" goes through d1: "Are you ready for D?" isn't a request
    re.I,
)
# Output lines worth a wake.
ERR = re.compile(
    r"\b(\w*error|\w*exception|traceback|failed|failing|fatal|panic|segfault|not ok)\b|✗|✘|\bFAIL\b", re.I
)
IGNORE_DIRS = {".git", "node_modules", ".venv", "venv", "__pycache__", "dist", "build", ".next", ".viz-data", "target"}

# d1 scores fillers high ("Um" 0.86, "Huh." 0.83, "Okay. Um I guess another" 0.81 on 2026-12-05), so a sentence needs this
# many words that aren't fillers before d1 is asked, and a take-back never wakes. Every real request in that run had 6+.
FRESH = re.compile(r"\bfresh start\b", re.I)  # said out loud, same as the key and the button
FILLERS = set("um uh uhh huh hmm mm okay ok oh so well yeah yep like hello hi alright right ah eh".split())
MIN_WORDS = 4
TAKE_BACK = re.compile(r"\b(never ?mind|forget (it|that)|nah)\b", re.I)
# Meeting mode. "Put a pin in that" sounds like an ordinary idiom to the room but means "look into what we were just
# discussing"; saying squire's name is a direct request. "Action item" is the team's phrase for each other: logged for
# the digest, never acted on. Homophones are Parakeet's own spellings seen on squire's name.
PIN = re.compile(r"\b(put|stick|place) a pin in\b|\bpin (that|this|it)\b", re.I)
NAME = re.compile(r"\b(squire|squier|esquire)\b", re.I)
ACTION = re.compile(r"\baction items?\b", re.I)
# A meeting's speech goes to Claude in chunks, judged there (sidebar's rules): d1 couldn't tell a meeting's moments
# from the rest (AUC 0.58 on a replayed 84-minute meeting; see the meeting-mode ADR). sidebar's measured cut: a chunk
# ends at 1.5 s of quiet or 30 s, holds at least 5 words, and here at most one goes every 20 s so the Monitor keeps up.
CHUNK_QUIET, CHUNK_SPAN, CHUNK_WORDS, CHUNK_EVERY = 1.5, 30, 5, 20


def substance(text: str) -> int:
    return sum(w not in FILLERS for w in re.findall(r"[a-z']+", text.lower()))


OLLAMA = os.environ.get("SQUIRE_OLLAMA", "http://127.0.0.1:11434")
D1 = os.environ.get("SQUIRE_D1", "")  # empty: the first d1:3b* this Ollama has (d1:3b-q8_0 on the PC, d1:3b on the Mac)
D1_YES = 0.4  # on 11 real lines (2026-12-05) help scored >= 0.48 and the rest <= 0.29
D1_YES_PARTIAL = 0.7  # half a sentence needs more certainty: "So now I'm trying to work" scored 0.58
D1_QUESTION = ("Would a strong assistant help them right now: are they asking a question, unsure, stuck, wondering how "
               "to do something, or asking the assistant for something? Small talk, narration and routine progress are no.")


def d1_help(text: str, earlier: str = "") -> float | None:
    """Liquid's d1 decision model on Ollama: p(they need help now), in ~20 ms. None when Ollama can't answer."""
    import urllib.request

    global D1
    if not D1:
        try:
            with urllib.request.urlopen(OLLAMA + "/api/tags", timeout=5) as r:
                names = [m["name"] for m in json.load(r)["models"]]
            D1 = next((n for n in names if n.startswith("d1:3b")), next((n for n in names if n.startswith("d1:")), ""))
        except Exception:
            return None
        if not D1:
            return None
    body = {"model": D1, "keep_alive": "60m", "questions": {"help": {"type": "noul", "instructions": D1_QUESTION}},
            "state": f"A programmer is pair-programming and talking out loud. Earlier: {earlier or '(nothing)'}\n"
                     f'Just now they said: "{text}"'}
    try:
        req = urllib.request.Request(OLLAMA + "/v1/systemone", json.dumps(body).encode(), {"Content-Type": "application/json"})
        with urllib.request.urlopen(req, timeout=10) as r:
            return float(json.load(r)["answers"]["help"]["noul"])
    except Exception:
        return None


HAIKU_PROMPT = """You are the triage step of a live pair-programming assistant. Below is what the programmer \
said out loud in the last couple of minutes, oldest first, and recent output from their tools.
Decide whether a strong assistant should step in RIGHT NOW without being asked: they are unsure, \
stuck, wondering how something works, about to make a mistake, planning something an assistant \
could prepare ahead of them, or need something explained to their pair. Small talk, reading code \
aloud, or routine progress is NO.
Answer on one line: either NO, or YES: <what they need, under 20 words>.

Already handled earlier (context only, never a reason for YES):
{earlier}

New speech since then:
{said}

Tool output:
{out}
"""


def now():
    return time.time()


def hms(t):
    return time.strftime("%H:%M:%S", time.localtime(t))


class Run:
    def __init__(self, folder: Path, page: Path | None):
        self.dir = folder
        (folder / "frames").mkdir(parents=True, exist_ok=True)
        self.page = page
        self.lock = threading.Lock()
        self.seq = sum(1 for _ in open(folder / "events.log", encoding="utf-8")) if (folder / "events.log").exists() else 0
        self.speech = deque()  # (t, text)
        self.output = deque(maxlen=40)  # (t, src, line)
        self.last_wake = 0.0
        self.last_frame = None
        self.auto, self.hotkey = True, True
        self.pending = []  # speech not yet triaged
        self.paused = False
        self.decide = d1_help  # swapped out in selftest
        self.mic = True
        self.meeting = False  # meeting mode: two streams (room, remote), chunks instead of d1, an actions.log
        self.chunk, self.chunk_t0, self.chunk_at, self.last_heard = [], 0.0, 0.0, 0.0  # meeting speech not yet sent
        self.fresh_at = 0.0  # speech before a fresh start is forgotten
        self.quote = None  # None, "on" (recording everything), or "ending" (the mic loop transcribes it)
        self.quote_t, self.quote_end_t, self.quote_frames = 0.0, 0.0, {}
        self.snap = threading.Event()  # asks the screen loop for a frame now
        self.snap_tags = []
        self.state = {"status": "starting", "wake": None, "frame_at": None, "cancelled": 0}

    def live(self, **changes):
        """What the page's live panel shows: status, the last few things heard, the newest frame, the last wake.
        Written to the page's .viz-data/, which the viz server serves without reloading the page."""
        if not self.page:
            return
        with self.lock:
            self.state.update(changes)
            heard = [{"at": hms(t), "text": x} for t, x in list(self.speech)[-4:]]
            data = json.dumps({**self.state, "heard": heard, "auto": self.auto, "hotkey": self.hotkey,
                               "paused": self.paused}, ensure_ascii=False)
        d = self.page / ".viz-data"
        d.mkdir(parents=True, exist_ok=True)
        try:
            (d / "live.json.tmp").write_text(data, encoding="utf-8")
            os.replace(d / "live.json.tmp", d / "live.json")
        except OSError:  # the server may hold the file open for a read; the next update wins
            pass

    def log(self, msg):
        with open(self.dir / "sensor.log", "a", encoding="utf-8") as f:
            f.write(f"{hms(now())} {msg}\n")

    def said(self, window=SAID_WINDOW, since=0.0):
        cut = max(now() - window, since, self.fresh_at)
        return " ".join(t for at, t in self.speech if at >= cut)

    def consider(self, text, partial=False):
        """Should this (possibly half-finished) sentence wake Claude? The rule first, then d1; Haiku only if d1 is down.
        With automatic wakes off (quote-only), nothing is judged at all, so d1 is never even loaded."""
        if not self.auto:
            return False
        if ASK.search(text):
            return self.wake("you asked or sounded unsure", text)
        if substance(text) < MIN_WORDS or TAKE_BACK.search(text):
            return False
        p = self.decide(text, self.said(60))
        if p is None:
            if not partial:
                with self.lock:
                    self.pending.append(text)  # triage_loop asks Haiku instead
            return False
        self.log(f"d1 {p:.2f}{' (partial)' if partial else ''}: {text[:80]}")
        return p >= (D1_YES_PARTIAL if partial else D1_YES) and self.wake(f"sounded like you need help (d1 {p:.2f})", text)

    def heard(self, text, t, woke=0, quiet=False, src=None):
        """A finished sentence. woke: the seq a partial of it already woke, so don't wake again: send the rest to it.
        quiet: only record it (a quote wakes Claude itself). src: "room" (your mic) or "remote" (the call), in meetings."""
        with self.lock:
            self.speech.append((t, f"[{src}] {text}" if src else text))
            self.last_heard = now()
        line = json.dumps({"t": t, "at": hms(t), "text": text, **({"src": src} if src else {})}, ensure_ascii=False) + "\n"
        with open(self.dir / "transcript.jsonl", "a", encoding="utf-8") as f:
            f.write(line)
        if self.page:  # the page's scrollable transcript reads this copy
            (self.page / ".viz-data").mkdir(parents=True, exist_ok=True)
            with open(self.page / ".viz-data" / "transcript.jsonl", "a", encoding="utf-8") as f:
                f.write(line)
        self.live(status="listening", heard_count=len(self.speech))
        if quiet:
            return
        if FRESH.search(text):
            self.fresh()
        elif self.meeting and ACTION.search(text):
            with open(self.dir / "actions.log", "a", encoding="utf-8") as f:
                f.write(f"{hms(t)} [{src}] {text}\n")
        elif self.meeting and (PIN.search(text) or NAME.search(text)) and not woke:
            # picked: a spoken request, like a quote, works with the keys off and in quote-only
            self.wake("you put a pin in it: look into what was just discussed" if PIN.search(text) else "you asked squire",
                      text, picked=True)
        elif self.meeting:
            if self.auto:
                with self.lock:
                    self.chunk_t0 = self.chunk_t0 if self.chunk else now()
                    self.chunk.append(f"[{src}] {text}" if src else text)
        elif woke:
            self.more(woke, text)
        else:
            self.consider(text)

    def chunk_tick(self):
        """Meeting mode, every second: send the speech gathered so far as one chunk once it's long enough."""
        with self.lock:
            t = now()
            if (not self.chunk or sum(len(x.split()) for x in self.chunk) < CHUNK_WORDS or t - self.chunk_at < CHUNK_EVERY
                    or t - self.last_heard < CHUNK_QUIET and t - self.chunk_t0 < CHUNK_SPAN):
                return
            text, self.chunk, self.chunk_at = " ".join(self.chunk), [], t
        self.emit(chunk=text, frame=self.last_frame)

    def emit(self, **fields):
        """Append one non-wake line to events.log under the next seq (so seq stays the line number)."""
        with self.lock:
            self.seq += 1
            with open(self.dir / "events.log", "a", encoding="utf-8") as f:
                f.write(json.dumps({"seq": self.seq, "at": hms(now()), **fields}, ensure_ascii=False) + "\n")
            return self.seq

    def more(self, seq, text):
        """The whole sentence, for a wake that fired mid-sentence; the orchestrator forwards it to that wake's worker."""
        self.emit(more=seq, said=text)

    def fresh(self):
        """Forget recent speech here; the orchestrator forgets its worker table. The next request starts clean."""
        with self.lock:
            self.fresh_at = now()
            self.pending.clear()
            self.chunk.clear()
        seq = self.emit(fresh=True)
        self.log("fresh start")
        self.live(status="fresh start: recent speech and topics forgotten", fresh=seq)

    def snap_now(self, tag):
        """Ask the screen loop for a frame right now, filed under quote_frames[tag]."""
        self.snap_tags.append(tag)
        self.snap.set()

    def toggle_quote(self):
        """Ctrl+Alt+Q: the first press starts recording everything said, the second ends it and wakes Claude with all
        of it and the screen at both ends, past every filter and switch."""
        if self.quote is None:
            self.paused = False
            self.quote, self.quote_t, self.quote_end_t, self.quote_frames = "on", now(), 0.0, {}
            self.snap_now("start")
            self.log("quote started")
            self.live(status="recording your quote… (Ctrl+Alt+Q ends it)", quoting=True)
        elif self.quote == "on":
            self.quote, self.quote_end_t = "ending", now()
            self.snap_now("end")
            self.log("quote ended")
            if not self.mic:
                threading.Thread(target=self.finish_quote, args=("",), daemon=True).start()

    def finish_quote(self, text):
        for _ in range(30):  # the end frame lands within one screen-loop turn
            if "end" in self.quote_frames:
                break
            time.sleep(0.05)
        if text:
            self.heard(text, self.quote_t, quiet=True)
        frames = [self.quote_frames.get(k) for k in ("start", "end") if self.quote_frames.get(k)]
        self.live(quoting=False)
        self.wake("your quote", text or "(no words heard)", picked=True, frames=frames, quote=True)
        self.quote = None  # last: a new quote can't start until this one is fully sent

    def toggle_pause(self):
        self.paused = not self.paused
        self.log("paused" if self.paused else "resumed")
        self.live(status="paused: not listening or watching (Ctrl+Alt+P resumes)" if self.paused else "listening")

    def cancel(self):
        """Tell Claude to drop the wake it's working on; the page shows it cancelled at once."""
        target = (self.state.get("wake") or {}).get("seq")
        if not target or target <= self.state["cancelled"]:
            return False
        self.emit(cancel=target)
        self.log(f"cancel {target}")
        self.live(cancelled=target, status=f"cancelled #{target}")
        return True

    def nav(self, d):
        """Step the page's card history (+1 older, -1 newer); the page reads live.nav and moves on each new n."""
        n = (self.state.get("nav") or {}).get("n", 0) + 1
        self.live(nav={"n": n, "d": d})
        self.log(f"key: {'older' if d > 0 else 'newer'} card")

    def uncancel(self, target):
        """Undo a cancel: Claude resumes wake target's worker."""
        self.emit(uncancel=target)
        self.log(f"uncancel {target}")
        if self.state.get("cancelled") == target:
            self.live(cancelled=0, status=f"un-cancelled #{target}")
        return True

    def saw(self, src, line):
        t = now()
        self.output.append((t, src, line))
        with open(self.dir / "sources.log", "a", encoding="utf-8") as f:
            f.write(f"{hms(t)} [{src}] {line}\n")

    def wake(self, why, detail="", forced=False, picked=False, **extra):
        """forced: a key or button, past the merge gap. picked: lines the user chose, or a quote, past every switch."""
        with self.lock:
            if not picked and (self.paused or forced and not self.hotkey or not forced and not self.auto):
                return False
            t = now()
            if not (forced or picked) and t - self.last_wake < WAKE_GAP:
                return False
            self.last_wake = t
            self.seq += 1
            self.pending.clear()
            event = {"seq": self.seq, "at": hms(t), "why": why, "detail": detail[:4000 if picked else 300],
                     "said": self.said()[-700:], "frame": self.last_frame, **extra}
            with open(self.dir / "events.log", "a", encoding="utf-8") as f:
                f.write(json.dumps(event, ensure_ascii=False) + "\n")
        self.log(f"wake {self.seq}: {why}")
        if self.page and (self.page / ".viz-data" / "live.jpg").exists():
            shutil.copy(self.page / ".viz-data" / "live.jpg", self.page / ".viz-data" / f"wake-{event['seq']}.jpg")
        self.live(status=f"woke Claude: {why}", wake={k: event[k] for k in ("seq", "at", "why", "detail", "said")})
        return True


# ---- mic -> Parakeet -------------------------------------------------------------------------

def quote_part(run, t):
    """Where a block recorded at time t stands against the quote: "in" it, "after" a quote that has ended (time to
    send it), or None (no quote, or recorded before it started). By recording time, not by when the loop reaches it:
    a loop stalled on a slow transcription used to close the quote on old audio and lose what was said in it."""
    if run.quote is None or t < run.quote_t:
        return None
    if run.quote == "on" or t < run.quote_end_t:
        return "in"
    return "after"


class Segmenter:
    """Finds speech in a stream of per-block RMS levels. feed() returns "start", "end" or None.
    Adaptive noise floor; speech ends after 24 quiet blocks (~0.7 s) or 666 blocks (~20 s)."""

    def __init__(self, floor=0.003):
        self.floor, self.length, self.quiet = floor, 0, 0

    def feed(self, rms):
        loud = rms > max(self.floor * 2.5, 0.004)
        if not self.length:
            if not loud:
                self.floor = 0.95 * self.floor + 0.05 * rms
                return None
            self.length, self.quiet = 1, 0
            return "start"
        self.length += 1
        self.quiet = 0 if loud else self.quiet + 1
        if self.quiet >= 24 or self.length >= 666:
            self.length = 0
            return "end"
        return None


def load_asr(run: Run):
    """Parakeet, loaded once; returns recognize(samples) -> text. Locked, so a meeting's two streams can share it."""
    import onnx_asr
    import onnxruntime

    if hasattr(onnxruntime, "preload_dlls"):
        onnxruntime.preload_dlls()  # CUDA/cuDNN pip wheels aren't on the DLL path otherwise
    providers = [p for p in ("CUDAExecutionProvider", "CPUExecutionProvider") if p in onnxruntime.get_available_providers()]
    t0 = now()
    asr, lock = onnx_asr.load_model("nemo-parakeet-tdt-0.6b-v3", providers=providers), threading.Lock()
    run.log(f"parakeet loaded in {now() - t0:.1f}s on {providers[0]}")

    def recognize(audio):
        with lock:
            return asr.recognize(audio, sample_rate=SR).strip()
    return recognize


@contextlib.contextmanager
def mic_input(put):
    import sounddevice as sd

    with sd.InputStream(samplerate=SR, channels=1, dtype="float32", blocksize=BLOCK,
                        callback=lambda data, *_: put(data[:, 0].copy())):
        yield


CALL_DEVICE = "BlackHole"  # macOS: multiout.swift sends the call to the speakers and to BlackHole at once


@contextlib.contextmanager
def call_input(put):
    """What the computer is playing (the call's other side): WASAPI loopback on Windows, BlackHole on macOS."""
    if sys.platform != "win32":
        import sounddevice as sd

        with sd.InputStream(device=CALL_DEVICE, samplerate=SR, channels=1, dtype="float32", blocksize=BLOCK,
                            callback=lambda data, *_: put(data[:, 0].copy())):
            yield
        return
    done = threading.Event()

    def pump():  # soundcard has no callback API; record() blocks, and returns nothing while nothing plays
        import soundcard as sc

        speaker = sc.default_speaker()
        with sc.get_microphone(id=str(speaker.name), include_loopback=True).recorder(samplerate=SR, channels=1) as rec:
            while not done.is_set():
                put(rec.record(numframes=BLOCK)[:, 0].astype("float32"))

    threading.Thread(target=pump, daemon=True).start()
    try:
        yield
    finally:
        done.set()


def mic_loop(run: Run, stop: threading.Event, recognize, src=None, open_input=mic_input):
    """One ear: src None (pairing) or "room" listens to your mic; "remote" to the call. Quotes are your mic's alone."""
    import numpy as np

    run.live(status="listening")
    blocks = queue.Queue()  # (recording time, samples)
    seg, buf, pre, began = Segmenter(), [], deque(maxlen=10), 0.0
    last_partial, woke, qbuf, last_lag_note = 0.0, 0, [], 0.0
    with open_input(lambda b: blocks.put((now(), b))):
        run.log(f"{src or 'mic'} open")
        while not stop.is_set():
            try:
                t, b = blocks.get(timeout=0.5)
            except queue.Empty:
                continue
            lag = now() - t
            if lag > 2 and now() - last_lag_note > 2:  # say so on the page instead of looking deaf
                last_lag_note = now()
                run.live(status=f"catching up: {lag:.0f}s behind")
            part = quote_part(run, t) if src != "remote" else None
            if part == "in":  # a quote takes every block recorded inside it: no segmenting, no triage
                if not qbuf and buf:  # the sentence already under way when the quote started joins it
                    qbuf, buf = buf, []
                qbuf.append(b)
                if lag < 1 and now() - last_partial >= 2 and len(qbuf) * BLOCK >= SR * 1.5:
                    last_partial = now()
                    if partial := recognize(np.concatenate(qbuf)):
                        run.live(status=f"quote: …{partial[-90:]}")
                continue
            if part == "after":  # the first block recorded after the quote ended: everything in it is here
                text = recognize(np.concatenate(qbuf)) if len(qbuf) * BLOCK >= SR * 0.3 else ""
                qbuf = []
                seg, buf, woke = Segmenter(), [], 0
                pre.clear()
                run.finish_quote(text)
                continue
            if run.paused:  # drop the half-heard sentence and start fresh on resume (a stale segmenter ended an empty buffer)
                seg, buf, woke = Segmenter(), [], 0
                pre.clear()
                continue
            state = seg.feed(float(np.sqrt(np.mean(b * b))))
            if state == "start":
                run.live(status="hearing you…")
                buf, began = [*pre, b], now()  # keep ~0.3 s before the onset so the first word isn't clipped
                last_partial, woke = now(), 0
            elif buf:
                buf.append(b)
            else:
                pre.append(b)
            # Mid-sentence: transcribe what's been said so far every ~2 s, so a long sentence can wake Claude
            # before it ends, and the page shows the words as they come. Parakeet does 9 s of audio in 0.3 s on CUDA.
            if run.auto and not run.meeting and lag < 1 and buf and state != "end" and now() - last_partial >= 2 and len(buf) * BLOCK >= SR * 1.5:
                last_partial = now()
                if partial := recognize(np.concatenate(buf)):
                    run.live(status=f"hearing: …{partial[-90:]}")
                    if not woke and run.consider(partial, partial=True):
                        woke = run.seq
            if state == "end" and not buf:
                pre.clear()
            elif state == "end":
                audio, buf = np.concatenate(buf), []
                pre.clear()
                run.live(status="transcribing…")
                if len(audio) >= SR * 0.4 and (text := recognize(audio)):
                    run.heard(text, began, woke, src=src)
                else:
                    run.live(status="listening")


def ears_loop(run: Run, stop: threading.Event):
    """Loads Parakeet, then listens: one ear for pairing, two in a meeting. Returns (so the sensor stops) if either dies."""
    recognize = load_asr(run)
    ears = [("room", mic_input), ("remote", call_input)] if run.meeting else [(None, mic_input)]
    threads = [threading.Thread(target=mic_loop, args=(run, stop, recognize, src, inp), daemon=True) for src, inp in ears]
    for t in threads:
        t.start()
    while all(t.is_alive() for t in threads) and not stop.wait(1):
        pass


# ---- triage ---------------------------------------------------------------------------------

def triage_loop(run: Run, stop: threading.Event, claude="claude"):
    last = 0.0
    while not stop.wait(1):
        if run.meeting:  # Claude judges the chunks; no Haiku
            run.chunk_tick()
            continue
        if run.paused or not run.auto or now() - last < HAIKU_EVERY or not run.pending:
            continue
        last = now()
        with run.lock:
            run.pending.clear()
        out = "\n".join(f"[{s}] {l}" for _, s, l in list(run.output)[-15:]) or "(none)"
        new = run.said(150, since=run.last_wake)  # speech that already woke Claude is context, not a new reason
        old = run.said(150)[: len(run.said(150)) - len(new)].strip()
        prompt = HAIKU_PROMPT.format(earlier=old or "(none)", said=new or "(silence)", out=out)
        run.live(status="asking Haiku if you need help…")
        try:
            r = subprocess.run([claude, "-p", "--model", "haiku"], input=prompt, capture_output=True,
                               text=True, encoding="utf-8", timeout=60)
            answer = r.stdout.strip().splitlines()[0] if r.stdout.strip() else ""
        except Exception as e:  # a failed triage call must not kill the sensor
            run.log(f"haiku failed: {e}")
            continue
        yes = answer.upper().startswith("YES")
        run.live(status="Haiku: yes" if yes else "Haiku: no help needed · listening")
        if yes:
            run.wake("Haiku: " + answer.partition(":")[2].strip())


# ---- screen ---------------------------------------------------------------------------------

def under(point, monitors):
    """The monitor (mss dict) holding point, else the first one."""
    x, y = point
    return next((m for m in monitors if m["left"] <= x < m["left"] + m["width"] and m["top"] <= y < m["top"] + m["height"]),
                monitors[0])


def screen_loop(run: Run, stop: threading.Event, monitor=None, every=5.0):
    import mss
    from PIL import Image, ImageChops, ImageStat
    from pynput.mouse import Controller

    prev, mouse = None, Controller()
    with getattr(mss, "MSS", mss.mss)() as grab:  # newer mss renames mss.mss to mss.MSS; it also makes the process DPI-aware, so mouse and monitor share pixels
        while not stop.is_set():
            t = now()
            if run.paused:
                stop.wait(1)
                continue
            mon = grab.monitors[min(monitor, len(grab.monitors) - 1)] if monitor else under(mouse.position, grab.monitors[1:])
            shot = grab.grab(mon)
            img = Image.frombytes("RGB", shot.size, shot.rgb)
            small = img.convert("L").resize((64, 36))
            tags, run.snap_tags = run.snap_tags, []
            run.snap.clear()
            if tags or prev is None or ImageStat.Stat(ImageChops.difference(small, prev)).mean[0] > 1.5:
                if img.width > 1920:
                    img = img.resize((1920, round(img.height * 1920 / img.width)))
                path = run.dir / "frames" / f"{int(t)}.jpg"
                img.save(path, quality=70)
                run.last_frame = str(path)
                for tag in tags:
                    run.quote_frames[tag] = str(path)
                prev = small
                if run.page:
                    thumb = img.copy()
                    thumb.thumbnail((640, 400))
                    (run.page / ".viz-data").mkdir(exist_ok=True)
                    thumb.save(run.page / ".viz-data" / "live.jpg.tmp", "JPEG", quality=70)
                    try:
                        os.replace(run.page / ".viz-data" / "live.jpg.tmp", run.page / ".viz-data" / "live.jpg")
                    except OSError:
                        pass
                    run.live(frame_at=hms(t))
            run.snap.wait(max(0.5, every - (now() - t)))  # a snap request cuts the wait short


# ---- sources --------------------------------------------------------------------------------

def line_wake(run: Run, src: str, line: str, last_err: dict):
    run.saw(src, line)
    if ERR.search(line) and now() - last_err.get(src, 0) > 30 and run.wake(f"error in {src}", line):
        last_err[src] = now()  # only a wake that happened starts the source's quiet period


def file_loop(run: Run, stop: threading.Event, path: Path, last_err: dict, from_start=False):
    pos = 0 if from_start or not path.exists() else path.stat().st_size  # a file named at start: only what's new
    rest = b""
    while not stop.wait(1):
        if not path.exists():
            continue
        size = path.stat().st_size
        if size < pos:
            pos = 0  # truncated or replaced
        if size == pos:
            continue
        with open(path, "rb") as f:
            f.seek(pos)
            data = rest + f.read()
            pos = f.tell()
        *lines, rest = data.split(b"\n")
        for raw in lines:
            line = raw.decode("utf-8", "replace").lstrip("﻿").rstrip("\r")
            if line.strip():
                line_wake(run, path.name, line, last_err)


def terminals_loop(run: Run, stop: threading.Event, last_err: dict):
    """Any terminal-*.txt the user starts recording into the run folder becomes a file source, no restart."""
    seen = set()
    while not stop.wait(2):
        for path in sorted(run.dir.glob("terminal-*.txt")):
            if path not in seen:
                seen.add(path)
                run.log(f"watching terminal {path.name}")
                threading.Thread(target=file_loop, args=(run, stop, path, last_err, True), daemon=True).start()


def command_loop(run: Run, stop: threading.Event, cmd: str, last_err: dict):
    p = subprocess.Popen(cmd, shell=True, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                         text=True, encoding="utf-8", errors="replace", bufsize=1)
    for line in p.stdout:
        if stop.is_set():
            break
        if line.strip():
            line_wake(run, cmd[:40], line.rstrip(), last_err)
    p.terminate()
    run.saw(cmd[:40], f"(command ended, exit {p.wait()})")


def folder_watch(run: Run, folder: Path):
    from watchdog.events import FileSystemEventHandler
    from watchdog.observers import Observer

    seen = {}

    class Saves(FileSystemEventHandler):
        def on_modified(self, e):
            self.note(e)

        def on_created(self, e):
            self.note(e)

        def note(self, e):
            p = Path(e.src_path)
            if e.is_directory or IGNORE_DIRS & set(p.parts) or now() - seen.get(p, 0) < 2:
                return
            seen[p] = now()
            stat = subprocess.run(["git", "diff", "--stat", "--", str(p)], cwd=folder, capture_output=True,
                                  text=True, encoding="utf-8", errors="replace").stdout.strip().splitlines()
            run.saw("save", f"{p.relative_to(folder) if p.is_relative_to(folder) else p}  {stat[-1] if stat else ''}")

    obs = Observer()
    obs.schedule(Saves(), str(folder), recursive=True)
    obs.daemon = True
    obs.start()


# ---- hotkey and page toggles ----------------------------------------------------------------

HOTKEYS = {"hotkey": "<ctrl>+<alt>+l",  # not Ctrl+Alt+Space: Claude's quick-entry box owns it
           "pause_key": "<ctrl>+<alt>+p", "cancel_key": "<ctrl>+<alt>+x",
           "older_key": "<ctrl>+<alt>+[", "newer_key": "<ctrl>+<alt>+]",
           "quote_key": "<ctrl>+<alt>+q", "fresh_key": "<ctrl>+<alt>+r"}


def hotkey_start(run: Run, setup: dict):
    from pynput import keyboard

    k = {**HOTKEYS, **{n: setup[n] for n in HOTKEYS if n in setup}}
    actions = {k["hotkey"]: lambda: run.wake("you pressed the hotkey", forced=True),
               k["pause_key"]: run.toggle_pause, k["cancel_key"]: run.cancel,
               k["older_key"]: lambda: run.nav(1), k["newer_key"]: lambda: run.nav(-1),
               k["quote_key"]: run.toggle_quote, k["fresh_key"]: run.fresh}
    # A plain Listener feeding HotKeys, not GlobalHotKeys: GlobalHotKeys ignored synthetic key presses in a test
    # (2026-12-06) while this setup caught them, and a mouse button mapped in G HUB or AutoHotkey may send exactly those.
    hots = [keyboard.HotKey(keyboard.HotKey.parse(combo), fn) for combo, fn in actions.items()]
    listener = keyboard.Listener(on_press=lambda key: [h.press(listener.canonical(key)) for h in hots],
                                 on_release=lambda key: [h.release(listener.canonical(key)) for h in hots])
    listener.daemon = True
    listener.start()
    # On by default only on Windows: the PC's mouse has side buttons and their back/forward can be swallowed there;
    # the Mac is driven by a trackpad. A setup's "mouse_quote": true/false overrides it either way.
    if setup.get("mouse_quote", sys.platform == "win32"):
        mouse_quote_start(run)
        run.log("mouse side buttons: quote")


def mouse_quote_start(run: Run):
    """Either mouse side button (back/forward) starts a quote and the next press ends it, like Ctrl+Alt+Q. On Windows
    the button's own back/forward action is swallowed while the sensor runs; elsewhere it still happens too."""
    from pynput import mouse

    if sys.platform == "win32":
        WM_XBUTTONDOWN, WM_XBUTTONUP = 0x020B, 0x020C

        def side_button(msg, data):
            if msg in (WM_XBUTTONDOWN, WM_XBUTTONUP):
                if msg == WM_XBUTTONDOWN:  # off the hook's thread: Windows drops a hook that's slow to return
                    run.log("mouse side button")
                    threading.Thread(target=run.toggle_quote, daemon=True).start()
                listener.suppress_event()  # raises inside pynput: the press never reaches the app under the mouse
            return True

        listener = mouse.Listener(win32_event_filter=side_button)
    else:
        listener = mouse.Listener(on_click=lambda x, y, button, pressed: pressed
                                  and getattr(button, "name", "") in ("x1", "x2", "button8", "button9") and run.toggle_quote())
    listener.daemon = True
    listener.start()


def cards_loop(run: Run, stop: threading.Event):
    """Lists the page's card files (cards/<seq>-ack.html from the orchestrator, cards/<seq>.html from a worker)
    in live.json, so the page loads each one as it changes without reloading."""
    folder, last = run.page / ".viz-data" / "cards", None
    while not stop.wait(0.5):
        cards = {p.name: p.stat().st_mtime for p in folder.glob("*.html")} if folder.exists() else {}
        if cards != last:
            last = cards
            run.live(cards=cards)


def toggles_loop(run: Run, stop: threading.Event):
    """The page's buttons log through the viz feedback widget: {"type":"squire-toggle","auto":..,"hotkey":..} and
    {"type":"squire-action","action":"look|pause|cancel"}. Only lines written after the sensor started count."""
    log = run.page / ".viz-data" / "feedback.jsonl"
    done = len(log.read_text(encoding="utf-8", errors="replace").splitlines()) if log.exists() else 0
    actions = {"look": lambda e: run.wake("you pressed look now", forced=True), "pause": lambda e: run.toggle_pause(),
               "cancel": lambda e: run.cancel(),
               "uncancel": lambda e: run.uncancel(int(e.get("seq", 0))),
               "quote": lambda e: run.toggle_quote(), "fresh": lambda e: run.fresh(),
               "ask": lambda e: run.wake("you picked these lines: help with them", str(e.get("text", "")), picked=True)}
    while not stop.wait(0.5):
        if not log.exists():
            continue
        lines = log.read_text(encoding="utf-8", errors="replace").splitlines()
        for raw in lines[done:]:
            if '"squire-' not in raw:
                continue
            e = json.loads(raw)
            if e.get("type") == "squire-action" and e.get("action") in actions:
                run.log(f"page button: {e['action']}")
                actions[e["action"]](e)
            elif e.get("type") == "squire-toggle":
                run.auto, run.hotkey = e.get("auto", True), e.get("hotkey", True)
                run.log(f"toggles: auto={run.auto} hotkey={run.hotkey}")
                run.live()
        done = len(lines)


# ---- commands -------------------------------------------------------------------------------

SETUPS = Path.home() / ".agents/state/squire/setups"
VIZ = Path.home() / ".claude/skills/viz/viz.ts"
VIZ_PAGES = Path(os.environ.get("VIZ_PAGES_DIR") or Path.home() / ".agents/state/viz")


def setup_for(a) -> tuple[str, dict]:
    """The named setup, or a new one from --folder/--file/--command, saved under its name for next time."""
    srcs = ([{"kind": "folder", "path": str(Path(f).resolve())} for f in a.folder]
            + [{"kind": "file", "path": str(Path(f).resolve())} for f in a.file]
            + [{"kind": "command", "command": c} for c in a.command])
    if not srcs:
        name = a.setup or Path.cwd().name
        if (SETUPS / f"{name}.json").exists():
            return name, json.loads((SETUPS / f"{name}.json").read_text(encoding="utf-8"))
        srcs = [{"kind": "folder", "path": str(Path.cwd())}]
    name = a.setup or Path(next((x["path"] for x in srcs if x["kind"] == "folder"), Path.cwd())).name
    setup = {"sources": srcs}  # keys stay out unless the user sets them, so a new default reaches old setups
    SETUPS.mkdir(parents=True, exist_ok=True)
    (SETUPS / f"{name}.json").write_text(json.dumps(setup, indent=1), encoding="utf-8")
    return name, setup


def make_page(run_dir: Path) -> tuple[Path, str]:
    """A fresh card page from page/, through the viz CLI; returns its folder and URL."""
    slug, n = f"squire-{run_dir.name}", 1
    while (VIZ_PAGES / slug).exists():  # two starts in one minute share a run name
        n += 1
        slug = f"squire-{run_dir.name}-{n}"
    r = subprocess.run(["node", str(VIZ), "create", slug, "--from", str(Path(__file__).parent / "page"),
                        "--json"], capture_output=True, text=True, encoding="utf-8")
    if r.returncode:
        sys.exit(f"viz create failed: {r.stderr.strip() or r.stdout.strip()}")
    made = json.loads(r.stdout)
    return Path(made["dir"]), made["url"]


def cmd_run(a):
    run_dir = Path(a.run or Path.home() / ".agents/state/squire/runs" / time.strftime("%Y-%m-%d-%H%M"))
    name, setup = setup_for(a)
    page, url = (Path(a.page), "") if a.page else make_page(run_dir)
    run = Run(run_dir, page)
    if url and not a.no_open:
        import webbrowser

        webbrowser.open(url)
    # the first thing squire's Claude reads: everything it needs to tail the run and edit the page
    print(json.dumps({"squire": "starting", "run": str(run_dir), "events": str(run_dir / "events.log"), "page": str(page),
                      "url": url, "setup": name, "sources": setup["sources"],
                      "keys": {n: setup.get(n, d) for n, d in HOTKEYS.items()}}), flush=True)
    stop = threading.Event()
    last_err, workers = {}, []
    core = [threading.Thread(target=triage_loop, args=(run, stop), daemon=True),
            threading.Thread(target=screen_loop, args=(run, stop, a.screen), daemon=True)]
    if run.page:
        core.append(threading.Thread(target=toggles_loop, args=(run, stop), daemon=True))
        core.append(threading.Thread(target=cards_loop, args=(run, stop), daemon=True))
        (page / ".viz-data" / "cards").mkdir(parents=True, exist_ok=True)
    workers.append(threading.Thread(target=terminals_loop, args=(run, stop, last_err), daemon=True))
    run.mic = not a.no_mic
    if a.quote_only or setup.get("quote_only"):  # only the user's own keys, buttons, quotes and picks wake Claude
        run.auto = False
        run.log("quote-only: automatic wakes off")
    if a.meeting or setup.get("meeting"):
        run.meeting = True
        run.log("meeting mode: room and remote streams, chunks to Claude")
        run.live(meeting=True)
    if not a.no_mic:
        core.append(threading.Thread(target=ears_loop, args=(run, stop), daemon=True))
    for s in setup.get("sources", []):
        kind = s["kind"]
        if kind == "folder":
            folder_watch(run, Path(s["path"]))
        elif kind == "file":
            workers.append(threading.Thread(target=file_loop, args=(run, stop, Path(s["path"]), last_err), daemon=True))
        elif kind == "command":
            workers.append(threading.Thread(target=command_loop, args=(run, stop, s["command"], last_err), daemon=True))
        else:
            run.log(f"unknown source kind {kind!r}, skipped")
        run.log(f"watching {kind}: {s.get('path') or s.get('command')}")
    hotkey_start(run, setup)
    workers = core + workers
    for w in workers:
        w.start()
    run.log("sensor up")
    if a.no_mic:
        run.live(status="listening (mic off)")
    print(json.dumps({"squire": "sensor up"}), flush=True)
    try:
        while all(w.is_alive() for w in core):  # a command source may end on its own
            time.sleep(1)
        run.log("a worker died; see the traceback in this command's output")
        sys.exit(1)
    except KeyboardInterrupt:
        stop.set()


def cmd_replay(a):
    """Plays a recorded transcript through the rules and d1 as if live, on a clock that follows the recording, and
    writes the wakes to <run>/events.log. Their "at" is the time into the recording. For tuning triage on a real meeting."""
    global now
    data = json.loads(Path(a.transcript).read_text(encoding="utf-8"))
    lines = data["lines"] if isinstance(data, dict) else data  # steno's `transcript --json`, or a bare list of lines
    midnight = time.mktime(time.localtime()[:3] + (0, 0, 0, 0, 0, -1))  # so hms() of a recording time reads as its offset
    clock, real_now = [midnight], now
    now = lambda: clock[0]
    try:
        run = Run(Path(a.run), None)
        run.meeting = a.meeting
        n = 0
        for line in lines:
            if line["start"] < a.from_ or a.until and line["start"] > a.until or not line["text"].strip():
                continue
            clock[0] = midnight + line["start"]
            run.chunk_tick()  # the quiet before this line may end a chunk
            clock[0] = midnight + line["end"]  # a sentence is judged once it has been said
            run.heard(line["text"].strip(), midnight + line["start"], src=line.get("src"))
            n += 1
        clock[0] += CHUNK_EVERY + CHUNK_SPAN
        run.chunk_tick()
    finally:
        now = real_now
    print(json.dumps({"replayed": n, "events": run.seq, "log": str(run.dir / "events.log")}))


def cmd_selftest(_):
    assert ASK.search("How do we round this?")
    assert ASK.search("I'm not sure how the math works here")
    assert ASK.search("so what's the deal with this endpoint?")
    assert not ASK.search("okay let's rename this variable")
    assert ERR.search("FAIL src/total.test.ts")
    assert ERR.search("TypeError: cannot read properties of undefined")
    assert not ERR.search("all 12 tests passed")
    seg = Segmenter()
    states = [seg.feed(x) for x in [0.001] * 40 + [0.05] * 30 + [0.001] * 40 + [0.05] * 30 + [0.001] * 40]
    assert states.count("start") == 2 and states.count("end") == 2 and states.index("start") == 40, states
    seg = Segmenter()
    assert [seg.feed(0.05) for _ in range(700)].index("end") == 665, "long speech is cut at ~20 s"
    import tempfile

    with tempfile.TemporaryDirectory() as d:
        run = Run(Path(d), None)
        run.decide = lambda text, earlier: 0.9 if "pennies" in text else 0.1
        assert not run.consider("okay let's rename this variable"), "d1 says no"
        assert run.consider("the pennies never add up", partial=True) and run.seq == 1, "d1 says yes, even mid-sentence"
        run.heard("the pennies never add up right", now(), woke=1)
        last = json.loads((Path(d) / "events.log").read_text(encoding="utf-8").splitlines()[-1])
        assert run.seq == 2 and last["more"] == 1 and last["said"].endswith("right"), "the finished sentence follows its wake"
        run.decide = lambda text, earlier: None
        run.last_wake = 0
        run.heard("hmm that rounding looks odd to me", now())
        assert run.pending == ["hmm that rounding looks odd to me"] and run.seq == 2, "d1 down: Haiku's queue gets it"
        run.decide = lambda text, earlier: 0.99
        assert not run.consider("Um, okay. I guess another"), "fillers never reach d1"
        assert not run.consider("Nah, I guess not. Never mind."), "a take-back never wakes"
        assert not ASK.search("Are you ready for D?"), "a bare question mark isn't the instant rule"
    with tempfile.TemporaryDirectory() as d:
        run = Run(Path(d), None)
        run.decide = lambda text, earlier: 0.0
        run.heard("how do we split the invoice?", now())
        assert run.seq == 1, "a question wakes at once"
        run.heard("what is the tax rule?", now())
        assert run.seq == 1, "a second auto wake within WAKE_GAP is merged"
        assert run.wake("hotkey", forced=True) and run.seq == 2, "the hotkey ignores the gap"
        run.auto = False
        run.last_wake = 0
        assert not run.wake("auto"), "auto wakes off"
        last_err = {}
        line_wake(run, "test.log", "TypeError: boom", last_err)
        assert "test.log" not in last_err, "a refused wake doesn't start the error quiet period"
        run.auto, run.last_wake = True, 0
        line_wake(run, "test.log", "TypeError: boom again", last_err)
        assert run.seq == 3 and "test.log" in last_err
        e = json.loads((Path(d) / "events.log").read_text(encoding="utf-8").splitlines()[0])
        assert e["seq"] == 1 and "invoice" in e["said"]
        run.speech.append((now() + 1, "and the next bit"))
        assert run.said(since=run.last_wake + 0.5) == "and the next bit", "speech after a wake is the only new speech"
    with tempfile.TemporaryDirectory() as d:
        run = Run(Path(d) / "run", Path(d) / "page")
        run.decide = lambda text, earlier: 0.0
        run.heard("what is the tax rule?", now())
        live = json.loads((Path(d) / "page" / ".viz-data" / "live.json").read_text(encoding="utf-8"))
        assert live["wake"]["seq"] == 1 and live["heard"][-1]["text"] == "what is the tax rule?", live
    with tempfile.TemporaryDirectory() as d:
        run = Run(Path(d), None)
        asked = []
        run.decide = lambda text, earlier: asked.append(text) or 0.99
        run.auto = False
        assert not run.consider("how do we round the invoice totals here?") and not asked, "quote-only judges nothing"
        assert run.wake("look now", forced=True), "a key still wakes in quote-only"
    with tempfile.TemporaryDirectory() as d:
        run = Run(Path(d) / "run", Path(d) / "page")
        assert not run.cancel(), "nothing to cancel before a wake"
        run.wake("hotkey", forced=True)
        assert run.cancel() and not run.cancel(), "a wake cancels once"
        lines = [json.loads(l) for l in (Path(d) / "run" / "events.log").read_text(encoding="utf-8").splitlines()]
        assert lines[-1] == {"seq": 2, "at": lines[-1]["at"], "cancel": 1}, "a cancel takes the next seq, so seq == line number"
        run.toggle_pause()
        assert not run.wake("hotkey", forced=True), "nothing wakes while paused"
        assert run.wake("picked", "x" * 1000, picked=True), "lines picked on the page wake even while paused"
        picked = json.loads((Path(d) / "run" / "events.log").read_text(encoding="utf-8").splitlines()[-1])
        assert len(picked["detail"]) == 1000, "picked lines aren't cut to 300 characters"
        run.toggle_pause()
        assert run.wake("hotkey", forced=True)
    with tempfile.TemporaryDirectory() as d:
        run = Run(Path(d) / "run", Path(d) / "page")
        run.decide = lambda text, earlier: 0.0
        run.heard("we were talking about tax rounding", now())
        run.fresh()
        assert run.said() == "", "a fresh start forgets recent speech"
        run.heard("okay, fresh start please", now())
        assert json.loads((Path(d) / "run" / "events.log").read_text(encoding="utf-8").splitlines()[-1]).get("fresh"), "said aloud"
        run.mic, run.paused = False, True
        run.toggle_quote()
        assert run.quote == "on" and not run.paused, "a quote resumes a pause"
        run.quote_frames = {"start": "a.jpg", "end": "b.jpg"}  # no screen loop in the test
        run.toggle_quote()
        for _ in range(40):
            if run.quote is None:
                break
            time.sleep(0.05)
        q = json.loads((Path(d) / "run" / "events.log").read_text(encoding="utf-8").splitlines()[-1])
        assert q["quote"] and q["frames"] == ["a.jpg", "b.jpg"] and q["why"] == "your quote", q
    with tempfile.TemporaryDirectory() as d:
        run = Run(Path(d), None)
        assert quote_part(run, 5.0) is None, "no quote"
        run.quote, run.quote_t = "on", 10.0
        assert quote_part(run, 9.9) is None and quote_part(run, 30.0) == "in", "open quote: from its start on"
        run.quote, run.quote_end_t = "ending", 15.0
        assert quote_part(run, 14.9) == "in", "backlog recorded before the second press still belongs to the quote"
        assert quote_part(run, 15.1) == "after", "audio after the second press closes it"
    with tempfile.TemporaryDirectory() as d:  # meeting mode
        run = Run(Path(d), None)
        run.meeting, run.auto = True, False  # the spoken triggers work in quote-only too
        run.decide = lambda text, earlier: 1 / 0  # d1 never runs in a meeting
        run.heard("So the action item is InfoSec checks whether we can install it.", now(), src="remote")
        assert run.seq == 0 and "[remote] So the action item" in (Path(d) / "actions.log").read_text(), "logged, never woken"
        run.heard("Okay, let me put a pin in that.", now(), src="room")
        e = json.loads((Path(d) / "events.log").read_text(encoding="utf-8").splitlines()[-1])
        assert run.seq == 1 and e["why"].startswith("you put a pin in it") and "[room] Okay" in e["said"], e
        run.heard("Squire, does npm do workspaces natively?", now(), src="room")
        assert run.seq == 2, "saying its name wakes at once, past the merge gap"
        assert json.loads((Path(d) / "transcript.jsonl").read_text().splitlines()[0])["src"] == "remote"
        assert not PIN.search("the pinned version") and not NAME.search("a square root"), "near misses stay quiet"
        run.heard("Can NPM do that natively now?", now(), src="remote")
        run.chunk_tick()
        assert run.seq == 2 and not run.chunk, "quote-only: chunks aren't even gathered"
    with tempfile.TemporaryDirectory() as d:  # replay: the recording's own clock cuts the chunks
        tape = Path(d) / "tape.json"
        lines = [(0, "We could use TanStack router for this."), (2, "Does it actually use React router?"),
                 (10, "And the licensing on Storybook, check that."),  # sends the first chunk: quiet since 3 s
                 (14, "Can NPM do that natively now?"),  # quiet again, but within 20 s of the last chunk: held
                 (40, "Okay.")]  # one word: never enough for a chunk of its own
        tape.write_text(json.dumps({"lines": [{"start": t, "end": t + 1, "text": x, "src": "room"} for t, x in lines]}))
        cmd_replay(argparse.Namespace(transcript=str(tape), run=str(Path(d) / "run"), meeting=True, from_=0, until=0))
        events = [json.loads(l) for l in (Path(d) / "run" / "events.log").read_text().splitlines()]
        assert [e["at"] for e in events] == ["00:00:10", "00:00:40"], events
        assert events[0]["chunk"] == "[room] We could use TanStack router for this. [room] Does it actually use React router?"
        assert events[1]["chunk"] == "[room] And the licensing on Storybook, check that. [room] Can NPM do that natively now?"
        assert now() > 1e9, "the real clock is back"
    mons = [{"left": -1920, "top": 0, "width": 1920, "height": 1080}, {"left": 0, "top": 0, "width": 2560, "height": 1440}]
    assert under((-5, 500), mons) is mons[0] and under((100, 100), mons) is mons[1] and under((9999, 0), mons) is mons[0]
    print("selftest ok")


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = p.add_subparsers(dest="cmd", required=True)
    r = sub.add_parser("run")
    r.add_argument("--setup", help="setup name: loads it, or saves the sources given here under it")
    r.add_argument("--folder", action="append", default=[], help="a folder to watch for saves (repeatable)")
    r.add_argument("--file", action="append", default=[], help="a file to read new lines from (repeatable)")
    r.add_argument("--command", action="append", default=[], help="a command to run and read (repeatable)")
    r.add_argument("--run", help="run folder (default ~/.agents/state/squire/runs/<now>)")
    r.add_argument("--page", help="use this viz folder instead of creating one")
    r.add_argument("--screen", type=int, help="pin to this mss monitor (1 = primary); default: the one the mouse is on")
    r.add_argument("--no-mic", action="store_true")
    r.add_argument("--no-open", action="store_true", help="don't open the page in the browser")
    r.add_argument("--meeting", action="store_true",
                   help="meeting mode: hear the call too (room and remote streams), meeting triage, an actions.log")
    r.add_argument("--quote-only", action="store_true",
                   help="start with automatic wakes off: only quotes, keys, buttons and picked lines wake Claude")
    r.set_defaults(fn=cmd_run)
    rp = sub.add_parser("replay", help="play a recorded transcript through triage on its own clock")
    rp.add_argument("transcript", help="steno's `transcript --json` output, or a JSON list of {start, end, text[, src]}")
    rp.add_argument("--run", required=True, help="run folder to write events.log, transcript.jsonl and sensor.log to")
    rp.add_argument("--meeting", action="store_true", help="judge it with the meeting rules")
    rp.add_argument("--from", dest="from_", type=float, default=0, help="start at this many seconds in")
    rp.add_argument("--until", type=float, default=0, help="stop after this many seconds")
    rp.set_defaults(fn=cmd_replay)
    sub.add_parser("selftest").set_defaults(fn=cmd_selftest)
    a = p.parse_args()
    a.fn(a)


if __name__ == "__main__":
    main()
