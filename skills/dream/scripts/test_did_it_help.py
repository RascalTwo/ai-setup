#!/usr/bin/env python3
"""Self-check for did_it_help.py. No Ollama: a stub embedder puts moments on or off the pattern by their text.

Run: python3 scripts/test_did_it_help.py
"""
import json, os, subprocess, sys, tempfile
from datetime import datetime, timedelta, timezone

T = tempfile.mkdtemp()
os.environ["IMPROVE_QUEUE"] = os.path.join(T, "queue.jsonl")  # before the import: queue_feed reads it once
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np  # noqa: E402
import did_it_help as d  # noqa: E402
import queue_feed as qf  # noqa: E402

NOW = datetime(2026, 12, 12, tzinfo=timezone.utc)
LANDED = NOW - timedelta(days=30)
iso = lambda t: t.strftime("%Y-%m-%dT%H:%M:%SZ")  # noqa: E731

# due: merged dream fixes with a pattern, no verdict yet, landed a full window ago
base = {"status": "merged", "landed_at": iso(LANDED), "pattern": "p", "source": "dream"}
items = {"ok": {**base, "key": "ok"}, "young": {**base, "key": "young", "landed_at": iso(NOW - timedelta(days=10))},
         "judged": {**base, "key": "judged", "verdict": "helped"}, "open": {**base, "key": "open", "status": "open"},
         "news": {**base, "key": "news", "source": "upgrade"}, "nopat": {**base, "key": "nopat", "pattern": ""}}
assert [i["key"] for i in d.due(items, NOW)] == ["ok"]

# window_counts: matches and active sessions on each side; moments outside both windows ignored
moments = [{"session_id": s, "ts": iso(LANDED + timedelta(days=off))} for s, off in
           [("a", -20), ("b", -10), ("b", -5), ("c", 3), ("d", 40), ("e", -40)]]
c = d.window_counts(moments, np.array([True, True, False, True, True, True]), LANDED)
assert c == {"before": 2, "after": 1, "sessions_before": 2, "sessions_after": 1}, c

# verdict: the rate per active session, +1 smoothed
assert d.verdict({"before": 10, "after": 1, "sessions_before": 10, "sessions_after": 10}) == "helped"
assert d.verdict({"before": 5, "after": 5, "sessions_before": 10, "sessions_after": 10}) == "no-change"
assert d.verdict({"before": 2, "after": 10, "sessions_before": 10, "sessions_after": 10}) == "worse"
assert d.verdict({"before": 0, "after": 0, "sessions_before": 0, "sessions_after": 0}) == "no-change"
# twice as many sessions after, same count: the rate halved
assert d.verdict({"before": 9, "after": 9, "sessions_before": 9, "sessions_after": 19}) == "helped"

# end to end through the real queue.ts: a fix that didn't help gets its verdict and a take-out item
state = os.path.join(T, "state")
os.makedirs(os.path.join(state, "candidates"))
rows = [("s1", -20, "hit"), ("s2", -10, "hit"), ("s3", -3, "miss"), ("s4", 5, "hit"), ("s5", 9, "hit"), ("s6", 12, "miss")]
with open(os.path.join(state, "candidates", "x.jsonl"), "w") as fh:
    for s, off, text in rows:
        fh.write(json.dumps({"session_id": s, "ts": iso(datetime.now(timezone.utc) - timedelta(days=30 - off)), "text": text}) + "\n")
landed = iso(datetime.now(timezone.utc) - timedelta(days=30))
item = {"key": "sleep-read", "title": "Use Monitor, not sleep then read", "kind": "add", "level": "tools", "rung": "hook",
        "source": "dream", "sessions": 4, "days": 3, "pattern": "sleep then read"}
assert subprocess.run(["node", qf.QUEUE_TS, "add", json.dumps(item)]).returncode == 0
assert subprocess.run(["node", qf.QUEUE_TS, "set", "sleep-read", "status=merged", f"landed_at={landed}", "branch=fix/sleep"]).returncode == 0

vec = lambda t: np.array([1.0, 0.0]) if t in ("hit", "sleep then read") else np.array([0.0, 1.0])  # noqa: E731
d.cluster.embed_all = lambda cands, *a: np.stack([vec(c["text"]) for c in cands])
qf.ollama_embedder = lambda state: (lambda texts: np.stack([vec(t) for t in texts]))
sys.argv = ["did_it_help.py", "--state", state]
assert d.main() == 0
got = qf.load_items()
assert got["sleep-read"]["verdict"] == "no-change", got["sleep-read"]
assert got["sleep-read"]["verdict_numbers"].startswith("2 matching moments in 3 active sessions"), got["sleep-read"]
t = got["take-out-sleep-read"]
assert t["kind"] == "take-out" and t["status"] == "open" and t["evidence"] == ["fix/sleep"], t

# a second night: already judged, nothing new
n = len(open(os.environ["IMPROVE_QUEUE"]).readlines())
assert d.main() == 0 and len(open(os.environ["IMPROVE_QUEUE"]).readlines()) == n
print("did_it_help: ok")
