#!/usr/bin/env python3
"""Self-check for queue_feed.py and synthesize.py's end: cluster -> deduplicated queue item. No Ollama, no claude.

Run: python3 scripts/test_queue_feed.py   (a fake bag-of-words embedder and a stubbed `post` stand in for both)
"""
import json, os, subprocess, sys, tempfile, zlib
from types import SimpleNamespace

T = tempfile.mkdtemp()
os.environ["IMPROVE_QUEUE"] = os.path.join(T, "queue.jsonl")  # before the import: queue_feed reads it once
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np  # noqa: E402
import queue_feed as qf  # noqa: E402
import synthesize  # noqa: E402


def embed(texts):
    """Word-overlap vectors: texts sharing most words are close, texts sharing none are orthogonal."""
    m = np.zeros((len(texts), 4096))
    for i, t in enumerate(texts):
        for w in t.lower().split():
            m[i, zlib.crc32(w.encode()) % 4096] += 1
    return m / np.clip(np.linalg.norm(m, axis=1, keepdims=True), 1e-12, None)


def queue_lines():
    return [json.loads(l) for l in open(os.environ["IMPROVE_QUEUE"])] if os.path.exists(os.environ["IMPROVE_QUEUE"]) else []


def members(*rows):  # (session, ts)
    return [{"session_id": s, "ts": ts, "uuid": f"{s}-{ts}", "text": "x"} for s, ts in rows]


# evidence: distinct sessions and distinct UTC days, not moments
sess, days = qf.evidence(members(("a", "2026-12-01T01:00:00Z"), ("a", "2026-12-01T09:00:00Z"), ("b", "2026-12-01T10:00:00Z"),
                                 ("c", "2026-12-03T10:00:00Z"), ("c", None)))
assert sess == ["a", "b", "c"] and days == ["2026-12-01", "2026-12-03"], (sess, days)

# choose_key: the model's same_as wins, then the nearest item within DUP_DISTANCE, else the model's own key
long_title = "Make the agent wait with a Monitor until-loop instead of sleep then read"
items = {"sleep-wait": {"title": long_title, "why": "sleep N then cat is blocked", "status": "no"},
         "json-shape": {"title": "Look at the JSON shape before parsing it", "why": "capture first"}}
idx = qf.Index(items, embed)
assert qf.choose_key(idx, items, "json-shape", "whatever", "unrelated words here", "") == "json-shape"
assert qf.choose_key(idx, items, "not-a-key", "x", long_title + " please", "sleep N then cat is blocked") == "sleep-wait"
assert qf.choose_key(idx, items, "", "Brand New Problem!", "nothing alike at all", "") == "brand-new-problem"
assert qf.choose_key(idx, items, "", "", "nothing alike at all", "") == "nothing-alike-at-all"
assert [k for _, k in idx.nearest(long_title, 1)] == ["sleep-wait"]

# file_item: appends through queue.ts, accumulates evidence over the key's, never reopens a decision
base = {"key": "sleep-wait", "title": "Wait with Monitor", "kind": "add", "level": "tools", "rung": "hook", "why_not_lower": "w",
        "source": "dream", "pattern": "sleep", "why": "r"}
live = {}
qf.file_item(live, None, {**base, "evidence": ["a", "b"], "evidence_days": ["2026-12-01"]})
assert (queue_lines()[0]["sessions"], queue_lines()[0]["days"], queue_lines()[0]["status"]) == (2, 1, "open")
subprocess.run(["node", qf.QUEUE_TS, "set", "sleep-wait", "status=no"], check=True)
qf.file_item(live, None, {**base, "evidence": ["b", "c"], "evidence_days": ["2026-12-02"]})
last = queue_lines()[-1]
assert (last["sessions"], last["days"]) == (3, 2), last  # a, b, c over two days: b is counted once
top = subprocess.run(["node", qf.QUEUE_TS, "show", "sleep-wait"], capture_output=True, text=True, check=True).stdout
assert json.loads(top)["status"] == "no" and json.loads(top)["sessions"] == 3  # decision kept, counts refreshed
assert qf.load_items()["sleep-wait"]["evidence"] == ["a", "b", "c"]
os.remove(os.environ["IMPROVE_QUEUE"])

# synthesize end to end: stubbed model answers, fake embedder, temp state and queue
state = os.path.join(T, "state")
os.makedirs(state)


def cluster(cid, text, rows):
    ms = members(*rows)
    return {"cluster_id": cid, "cluster_key": cid * 4, "occurrences": len(ms), "session_count": len({m["session_id"] for m in ms}),
            "sessions": sorted({m["session_id"] for m in ms}), "projects": [], "exemplar": text, "members": ms}


answers = iter([
    {"root_cause": "rc", "title": "Wait with a Monitor until-loop instead of sleep then read the output file", "rationale": "sleep N then cat is blocked by the harness",
     "key": "Sleep Then Read", "level": "rules", "rung": "hook", "why_not_lower": "a note is not read at that moment", "pattern": "sleep [0-9]+ && cat",
     "change_markdown": "## Change\nx"},
    # same problem, reworded: a different model key, no same_as; the embedding match must catch it
    {"root_cause": "rc", "title": "Wait with a Monitor until-loop instead of sleep then read the output file now", "rationale": "sleep N then cat is blocked by the harness",
     "key": "monitor-instead-of-sleep", "level": "tools", "rung": "hook", "why_not_lower": "w", "pattern": "sleep", "change_markdown": "## Change\ny"},
    # a different problem, but the model says it is the nearest item: same_as wins
    {"root_cause": "rc", "title": "Zebra giraffe", "rationale": "unrelated words", "key": "zebra", "same_as": "sleep-then-read", "level": "habit",
     "pattern": "p", "change_markdown": "## Change\nz"},
    {"root_cause": "rc", "title": "Ask for a pony", "rationale": "r", "key": "pony", "level": "habit", "pattern": "p", "change_markdown": "## Change\nh"},
    {"root_cause": "rc", "title": "Incomplete skill fix", "rationale": "r", "key": "inc", "level": "skills", "pattern": "p", "change_markdown": "c"},  # no rung
    {"root_cause": "rc", "title": "NO CHANGE WARRANTED", "rationale": "AGENTS.md already says so", "decline_reason": "already-fixed", "change_markdown": ""},
])
prompts = []
synthesize.post = lambda model, prompt, timeout: (prompts.append(prompt), (next(answers), {"cost_usd": 0.1}))[1]
live = qf.load_items()
queue = qf.Index(live, embed)
todo = [cluster("c001", "sleep then cat", [("a", "2026-12-01T00:00:00Z"), ("b", "2026-12-02T00:00:00Z")]),
        cluster("c002", "sleeping again", [("b", "2026-12-02T00:00:00Z"), ("c", "2026-12-04T00:00:00Z")]),
        cluster("c003", "zebra", [("d", "2026-12-05T00:00:00Z")]),
        cluster("c004", "pony", [("e", "2026-12-05T00:00:00Z")]),
        cluster("c005", "inc", [("f", "2026-12-05T00:00:00Z")]),
        cluster("c006", "decl", [("g", "2026-12-05T00:00:00Z")])]
index, spend = {}, {"cost_usd": 0.0, "in": 0, "out": 0, "calls": 0, "wall_s": 0.0, "filed": 0}
synthesize.synthesize(SimpleNamespace(model="m", timeout=1, max_members=12, dry_run=False), todo, "INV", state, live, queue, index, spend)

q = queue_lines()
assert [l["key"] for l in q] == ["sleep-then-read", "sleep-then-read", "sleep-then-read", "pony"], [l["key"] for l in q]
first, second, third, pony = q
assert (first["level"], first["rung"], first["kind"], first["source"]) == ("tools", "hook", "add", "dream")  # level follows the rung, not the model's "rules"
assert (first["sessions"], first["days"]) == (2, 2) and first["evidence"] == ["a", "b"] and first["pattern"] and first["why_not_lower"]
assert (second["sessions"], second["days"]) == (3, 3), second  # reworded problem re-added under the same key; b counted once
assert (third["kind"], third["level"], "rung" not in third, third["sessions"]) == ("habit", "habit", True, 4)  # same_as won, habit has no rung
assert pony["key"] == "pony" and pony["change"] == os.path.join(state, "changes", "pony.change.md")
assert open(third["change"]).read().endswith("## Change\nz\n") and "> cluster: `c003c003c003c003`" in open(third["change"]).read()  # the newest finding's text is the one kept
assert json.load(open(os.path.join(state, "changes", "sleep-then-read.json")))["id"] == "sleep-then-read"
assert index["c001" * 4] == index["c002" * 4] and "c005" * 4 not in index and index["c006" * 4] is None  # incomplete is retried, a decline is not
assert spend["filed"] == 4 and spend["calls"] == 6
assert json.load(open(os.path.join(state, "declined", "c006" * 4 + ".json")))["reason"] == "already-fixed"
assert "sleep-then-read [open]" in prompts[1] and "NEAREST THIS CLUSTER" in prompts[1]  # the second cluster is shown the item the first filed

# the prompt carries the whole AGENTS.md (no 12,000-char cut) and the ADR titles
repo = os.path.join(T, "repo")
os.makedirs(os.path.join(repo, "docs", "adr"))
open(os.path.join(repo, "AGENTS.md"), "w").write("a" * 20000 + "\nTAIL-RULE\n")
open(os.path.join(repo, "docs", "adr", "2026-12-12-fix-low.md"), "w").write("# Fix at the lowest rung\n\nStatus: Accepted\n")
inv = synthesize.inventory(repo)
assert "TAIL-RULE" in inv and "[...truncated]" not in inv and "2026-12-12-fix-low: Fix at the lowest rung" in inv

# main(): reads clusters.json, files into the queue, writes the cluster index; a second run has nothing to do
os.remove(os.environ["IMPROVE_QUEUE"])
st2 = os.path.join(T, "state2")
os.makedirs(st2)
json.dump({"clusters": [cluster("c001", "sleep then cat", [("a", "2026-12-01T00:00:00Z"), ("b", "2026-12-02T00:00:00Z")])]},
          open(os.path.join(st2, "clusters.json"), "w"))
answers = iter([{"root_cause": "rc", "title": "Wait with Monitor", "rationale": "r", "key": "sleep-wait", "level": "memory", "rung": "note",
                 "why_not_lower": "w", "pattern": "p", "change_markdown": "c"}])
qf.ollama_embedder = lambda state: embed
sys.argv = ["synthesize.py", "--state", st2, "--repo", repo, "--min-occurrences", "2"]
assert synthesize.main() == 0 and [l["key"] for l in queue_lines()] == ["sleep-wait"]
assert json.load(open(os.path.join(st2, "proposals-index.json"))) == {"c001" * 4: "sleep-wait"}
assert synthesize.main() == 0 and len(queue_lines()) == 1  # known cluster: no model call (the iterator is spent)
print("ok")
