"""dream: did it help? Four weeks after a dream fix lands, count its pattern in the 4 weeks before and after.

For every queue item with `status: merged`, a `landed_at` at least WINDOW days ago, a `pattern` and no `verdict`,
this embeds the pattern and counts the candidate moments (scan.py's output) within MATCH of it, per active session,
in the window before and after `landed_at`. It writes `verdict` (helped, no-change or worse) with the numbers, and
files a `take-out` item for anything but helped, so the weekly review asks whether to revert it. Nothing reverts
itself ([ADR](../../../docs/adr/2026-12-12-judge-a-fix-by-its-pattern-rate-four-weeks-either-side.md)).
"""
import argparse, glob, json, os, subprocess, sys
from datetime import datetime, timedelta, timezone

import numpy as np

import cluster
import queue_feed

WINDOW = timedelta(days=28)
# Cosine distance from the pattern's embedding at or under which a moment counts as the problem. Measured on the
# first 18 items the 2026-12-12 re-mine filed (887 of their own cluster's moments vs 500k other pairs):
#   0.225 catches 56% of an item's own moments, 0.25 80%, 0.275 89%, 0.30 93%;
#   other moments under it: 0.14%, 0.35%, 0.94%, 2.6%. Past 0.25 the false matches swamp a real drop.
MATCH = 0.25
HELPED, WORSE = 0.5, 1.5  # rate after / rate before, both +1 smoothed so a quiet window doesn't divide by zero


def parse_ts(s: str) -> datetime:
    d = datetime.fromisoformat(s.replace("Z", "+00:00"))
    return d if d.tzinfo else d.replace(tzinfo=timezone.utc)


def due(items: dict, now: datetime) -> list:
    return [i for i in items.values()
            if i.get("status") == "merged" and i.get("landed_at") and i.get("pattern") and not i.get("verdict")
            and i.get("source") == "dream" and parse_ts(i["landed_at"]) + WINDOW <= now]


def window_counts(moments: list, matched: np.ndarray, landed: datetime) -> dict:
    """moments: [{"session_id", "ts"}]; matched: bool per moment. Matches and active sessions either side of landed."""
    out = {"before": 0, "after": 0, "sessions_before": set(), "sessions_after": set()}
    for m, hit in zip(moments, matched):
        t = parse_ts(m["ts"])
        side = "before" if landed - WINDOW <= t < landed else "after" if landed <= t < landed + WINDOW else None
        if side:
            out["sessions_" + side].add(m["session_id"])
            out[side] += int(hit)
    out["sessions_before"], out["sessions_after"] = len(out["sessions_before"]), len(out["sessions_after"])
    return out


def verdict(c: dict) -> str:
    before = (c["before"] + 1) / (c["sessions_before"] + 1)
    after = (c["after"] + 1) / (c["sessions_after"] + 1)
    r = after / before
    return "helped" if r <= HELPED else "worse" if r >= WORSE else "no-change"


def numbers(c: dict) -> str:
    return (f"{c['before']} matching moments in {c['sessions_before']} active sessions the 4 weeks before it landed, "
            f"{c['after']} in {c['sessions_after']} the 4 weeks after")


def queue(*args: str) -> None:
    r = subprocess.run(["node", queue_feed.QUEUE_TS, *args], capture_output=True, text=True)
    if r.returncode:
        raise RuntimeError(f"queue.ts {args[0]}: {(r.stderr or r.stdout).strip()[:300]}")


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--state", default=os.path.expanduser(os.environ.get("DREAM_STATE", "~/.agents/state/dream")))
    ap.add_argument("--dry-run", action="store_true", help="print verdicts, write nothing")
    a = ap.parse_args()

    todo = due(queue_feed.load_items(), datetime.now(timezone.utc))
    if not todo:
        print("no merged fixes are 4 weeks old yet", file=sys.stderr)
        return 0
    moments = [json.loads(l) for f in glob.glob(os.path.join(a.state, "candidates", "*.jsonl"))
               for l in open(f, encoding="utf-8") if l.strip()]
    moments = [m for m in moments if m.get("ts") and m.get("text")]
    embed = queue_feed.ollama_embedder(a.state)
    m = cluster.embed_all(moments, "nomic-embed-text:latest", cluster.PREFIX,
                          os.path.join(a.state, "embeddings.jsonl"), 64)
    for item in todo:
        c = window_counts(moments, (1.0 - m @ embed([item["pattern"]])[0]) <= MATCH, parse_ts(item["landed_at"]))
        v = verdict(c)
        print(f"  {item['key']}: {v} ({numbers(c)})", file=sys.stderr)
        if a.dry_run:
            continue
        queue("set", item["key"], f"verdict={v}", f"verdict_numbers={numbers(c)}")
        if v != "helped":
            queue("add", json.dumps({
                "key": f"take-out-{item['key']}", "title": f"Take out: {item['title']}", "kind": "take-out",
                "level": item["level"], "source": "dream", "sessions": item.get("sessions", 0),
                "days": item.get("days", 0), "evidence": [item.get("branch") or item["key"]],
                "why": f"Landed {item['landed_at'][:10]} and the problem {'got worse' if v == 'worse' else 'did not drop'}: "
                       f"{numbers(c)}. Yes reverts it; no keeps it and this is not asked again."}))
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except cluster.OllamaUnavailable as e:  # an environment condition: nightly.sh soft-skips exit 1
        print(f"cannot embed ({e}); judged tomorrow", file=sys.stderr)
        sys.exit(1)
    except Exception:  # anything else is a defect, and a plain traceback would also exit 1
        import traceback
        traceback.print_exc()
        sys.exit(2)
