"""dream: the queue end of the pipeline. synthesize.py and tend-memory.py file their findings here.

One finding = one improvement-queue item (contract: skills/upgrade-ai-setup/reference/queue.md). Before
a finding is appended it is matched against the items already there, any status, so a problem seen on
a second night re-adds the key it already has instead of minting a new one. queue.ts does the append
(and keeps decisions); this file never writes the queue itself.
"""
import json, os, re, subprocess, time

import numpy as np

import cluster

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
QUEUE_TS = os.path.join(SCRIPT_DIR, "..", "..", "upgrade-ai-setup", "scripts", "queue.ts")
QUEUE = os.environ.get("IMPROVE_QUEUE") or os.path.expanduser("~/.agents/state/upgrade-ai-setup/queue.jsonl")

# Cosine distance between title + the first 500 chars of rationale (nomic-embed-text, `search_document:`
# prefix). At or under it, a new finding IS an existing problem and takes its key. Chosen on 292
# duplicate pairs the 2026-11-07 sweep marked by hand against the 109 problems it kept (2026-12-12):
#   0.12 catches 63% of the duplicates, 0.15 80%, 0.18 91%, 0.20 94%, 0.25 98%;
#   distinct kept problems sit under 0.15 in 29 of 5,886 pairs, under 0.18 in 85, under 0.20 in 144.
# A wrong merge hides one problem behind another's decision and overwrites its change text; a missed
# merge costs a second line in the weekly review. So the cutoff stays at the tight end: 0.15.
# The model is shown the nearest items as well and names `same_as`, which catches the rest.
DUP_DISTANCE = 0.15
SHOW_NEAREST = 5

# The level a rung lands at; "habit" and "unfiled" are levels with no rung of their own.
LEVEL_OF_RUNG = {"hook": "tools", "note": "memory", "skill": "skills", "rule": "rules"}
LEVELS = ("habit", "rules", "skills", "tools", "memory", "unfiled")
RUNGS = tuple(LEVEL_OF_RUNG)


def slug(s: str, n: int = 60) -> str:
    return re.sub(r"[^a-z0-9]+", "-", s.lower()).strip("-")[:n].strip("-") or "item"


def load_items(path: str = QUEUE) -> dict:
    """The queue's items by key, later lines winning, like queue.ts `fold` (minus its status rule: nothing here needs it)."""
    items = {}
    if os.path.exists(path):
        for line in open(path, encoding="utf-8"):
            if line.strip():
                e = json.loads(line)
                items.setdefault(e["key"], {}).update(e)
    return items


def problem_text(title: str, rationale: str) -> str:
    return f"{title}\n{(rationale or '')[:500]}"


def ollama_embedder(state: str):
    """texts -> L2-normalized rows, through cluster.py's embedder and its cache next to the candidates'."""
    cluster.preflight("nomic-embed-text:latest")
    path = os.path.join(state, "queue-embeddings.jsonl")
    return lambda texts: cluster.embed_all([{"text": t} for t in texts], "nomic-embed-text:latest",
                                           cluster.PREFIX, path, 64)


class Index:
    """The queue's items, searchable by meaning. `embed` maps a list of texts to normalized rows."""

    def __init__(self, items: dict, embed):
        self.items, self.embed = items, embed
        self.keys = list(items)
        self.m = embed([problem_text(i.get("title", ""), i.get("why")) for i in items.values()]) if items else None

    def nearest(self, text: str, k: int = SHOW_NEAREST) -> list:
        """[(cosine distance, key)], closest first."""
        if self.m is None:
            return []
        d = 1.0 - self.m @ self.embed([text])[0]
        return [(float(d[i]), self.keys[i]) for i in np.argsort(d)[:k]]

    def add(self, key: str, text: str) -> None:
        """A key filed this run, so a later cluster about the same problem matches it too."""
        row = self.embed([text])
        self.m = row if self.m is None else np.vstack([self.m, row])
        self.keys.append(key)


def choose_key(index: Index, items: dict, same_as: str, proposed: str, title: str, rationale: str) -> str:
    """Existing problem wins: the model's `same_as`, else the nearest item within DUP_DISTANCE, else the model's own key."""
    if same_as in items:
        return same_as
    near = index.nearest(problem_text(title, rationale), 1)
    if near and near[0][0] <= DUP_DISTANCE:
        return near[0][1]
    return slug(proposed or title)


def evidence(members: list) -> tuple:
    """(session ids, calendar days) a cluster's moments span. Days are the UTC date of each moment's `ts`."""
    return (sorted({m["session_id"] for m in members if m.get("session_id")}),
            sorted({m["ts"][:10] for m in members if m.get("ts")}))


def file_item(items: dict, index, item: dict) -> None:
    """Append `item` (its key already chosen) to the queue. Evidence and days accumulate over what the key already
    holds, so a problem split across two clusters, or seen again tomorrow, counts every session once."""
    prior = items.get(item["key"], {})
    item["evidence"] = sorted(set(prior.get("evidence") or []) | set(item["evidence"]))
    item["evidence_days"] = sorted(set(prior.get("evidence_days") or []) | set(item["evidence_days"]))
    item["sessions"], item["days"] = len(item["evidence"]), len(item["evidence_days"])
    r = subprocess.run(["node", QUEUE_TS, "add", json.dumps(item)], capture_output=True, text=True)
    if r.returncode:
        raise RuntimeError(f"queue.ts add {item['key']}: {(r.stderr or r.stdout).strip()[:300]}")
    items.setdefault(item["key"], {}).update(item)
    if index:
        index.add(item["key"], problem_text(item["title"], item.get("why", "")))


def write_change(state: str, key: str, header: str, change: str, envelope: dict) -> str:
    """The change text the review reads and applies, `<state>/changes/<key>.change.md`, with the envelope write-memory.py
    takes beside it. Returns the change path."""
    d = os.path.join(state, "changes")
    os.makedirs(d, exist_ok=True)
    path = os.path.join(d, f"{key}.change.md")
    open(path, "w", encoding="utf-8").write(header + change + "\n")
    json.dump({"id": key, **envelope}, open(os.path.join(d, f"{key}.json"), "w", encoding="utf-8"), indent=2)
    return path


def today() -> str:
    return time.strftime("%Y-%m-%d", time.gmtime())
