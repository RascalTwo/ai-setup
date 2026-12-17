#!/usr/bin/env bash
# dream memory pass: write-memory.py on an approved change, and tend-memory.py's note selection, edit
# ops and queue item, against a throwaway knowledge base, state dir and queue. No model is called.
# `bash tests/dream-memory.sh`
set -uo pipefail
REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SCRIPTS="$REPO/skills/dream/scripts"
T="$(mktemp -d)"; trap 'rm -rf "$T"' EXIT
export GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@t GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@t

pass=0; fail=0
ok(){ printf '  ✅ %s\n' "$1"; pass=$((pass+1)); }
no(){ printf '  ❌ %s\n' "$1"; fail=$((fail+1)); }
sha(){ python3 -c 'import hashlib,sys; print(hashlib.sha1(open(sys.argv[1],encoding="utf-8").read().encode()).hexdigest())' "$1"; }

# A knowledge base with two notes.
M="$T/mem"; mkdir -p "$M/tools"
printf '# A\nThe port is 8080.\n' > "$M/tools/a.md"
printf '# B\nkeep me\n' > "$M/b.md"
git -C "$M" init -q -b mac && git -C "$M" add -A && git -C "$M" commit -qm base

S="$T/state"; P="$S/changes"; mkdir -p "$P/m1.memory"
printf 'import sys\nopen("%s/outbox.log", "a").write(sys.stdin.read())\n' "$T" > "$T/outbox.py"
export DREAM_MEMORY_DIR="$M" DREAM_STATE="$S" DREAM_TIMELINE_OUTBOX="$T/outbox.py" IMPROVE_QUEUE="$T/queue.jsonl"
W="$SCRIPTS/write-memory.py"

# m1: an edit computed from the current note, with a Timeline Studio task.
printf '# A\nThe port is 9090.\n' > "$P/m1.memory/0.md"
jq -n --arg s "$(sha "$M/tools/a.md")" '{id:"m1",title:"Fix the port",
  memory_edits:[{path:"tools/a.md",before_sha:$s,after:"m1.memory/0.md"}],
  timeline_tasks:[{label:"Do the thing",desc:"from a note"}]}' > "$P/m1.json"
# m2: computed from an older b.md, so it must go stale and write nothing.
jq -n '{id:"m2",title:"Stale",memory_edits:[{path:"b.md",before_sha:"0000",after:null}]}' > "$P/m2.json"
# s1: a session-mined note in synthesize.py's NEW FILE shape (its envelope has no memory_edits).
jq -n '{id:"s1",title:"New fact"}' > "$P/s1.json"
printf '## Change\n### NEW FILE: basic-memory://ollama-stall\nCreate the note (folder: infra) with:\n\n```\n# Ollama stalls\nfact\n```\n\n## How to verify it worked\nx\n' > "$P/s1.change.md"

python3 "$W" "$P/m1.json" > "$T/out" 2>&1; rc=$?
[ "$rc" -eq 0 ]                                           && ok "m1 writes (exit 0)"                     || { no "m1 exit $rc"; cat "$T/out"; }
grep -q 'port is 9090' "$M/tools/a.md"                    && ok "m1's edit written"                      || no "m1 not written"
git -C "$M" log -1 --format=%s -- tools/a.md | grep -q '^dream(m1)' && ok "m1 is its own dream() commit"  || no "no dream(m1) commit"
grep -q '"addTask"' "$T/outbox.log" 2>/dev/null            && ok "m1's Timeline Studio task sent"         || no "no task sent"
python3 "$W" "$P/m2.json" > "$T/out" 2>&1; rc=$?
[ "$rc" -eq 3 ] && [ -f "$M/b.md" ] && grep -q 'keep me' "$M/b.md" && ok "stale m2: exit 3, wrote nothing" || no "m2 exit $rc"
python3 "$W" "$P/s1.json" > "$T/out" 2>&1; rc=$?
[ "$rc" -eq 0 ] && grep -qx 'fact' "$M/infra/ollama-stall.md" 2>/dev/null && ok "s1 NEW FILE written to infra/" || no "s1 note missing"
[ -z "$(git -C "$M" status --porcelain)" ]                && ok "knowledge base left clean"              || no "uncommitted files in knowledge base"

# tend-memory.py: edit ops and note selection, called as a module.
python3 - "$SCRIPTS/tend-memory.py" > "$T/py" 2>&1 <<'PY'
import importlib.util, json, os, sys
sys.path.insert(0, os.path.dirname(sys.argv[1]))
spec = importlib.util.spec_from_file_location("tm", sys.argv[1]); tm = importlib.util.module_from_spec(spec); spec.loader.exec_module(tm)
def check(name, cond): print(("PASS " if cond else "FAIL ") + name)
f = tm.apply_edits([{"path": "b.md", "op": "append", "text": "## Relations\n- relates_to [[A]]"}])
check("append keeps the note and adds the link", f["b.md"][1].startswith("# B\nkeep me\n") and "[[A]]" in f["b.md"][1])
for bad, why in ([{"path": "b.md", "op": "replace", "find": "nope", "text": "x"}], "replace of absent text"), \
                ([{"path": "../x.md", "op": "create", "text": "x"}], "path outside the knowledge base"), \
                ([{"path": "b.md", "op": "create", "text": "x"}], "create over an existing note"):
    try: tm.apply_edits(bad); check(f"refuses {why}", False)
    except ValueError: check(f"refuses {why}", True)
check("delete yields None", tm.apply_edits([{"path": "b.md", "op": "delete"}])["b.md"][1] is None)
cur = {"a.md": "s1", "b.md": "s2", "c.md": "s3", "d.md": "s4"}
last = {"a.md": ("s1", "2026-11-01"), "b.md": ("old", "2026-11-05"), "c.md": ("s3", "2026-10-01")}
envs = [{"status": "open", "note": "d.md"}]
check("changed first, then oldest-checked, open skipped", tm.pick(list(cur), cur, last, envs, 9) == ["b.md", "c.md", "a.md"])
envs = [{"status": "no", "note": "c.md", "note_sha": "s3"}]
check("declined-and-unchanged skipped", "c.md" not in tm.pick(list(cur), cur, last, envs, 9))
check("a note changed since its declined item is picked again", "c.md" in tm.pick(list(cur), {**cur, "c.md": "s9"}, last, envs, 9))
check("never-checked counts as changed", tm.pick(["d.md", "a.md"], cur, last, [], 1) == ["d.md"])
check("superseded_by in frontmatter marks history", tm.is_superseded("---\ntitle: x\nsuperseded_by: New\n---\n# x\n") and not tm.is_superseded("---\ntitle: x\n---\nsuperseded_by: y\n") and not tm.is_superseded("# x\n"))
f = tm.apply_edits([{"path": "b.md", "op": "append", "text": "- superseded_by [[A]]"}, {"path": "tools/a.md", "op": "append", "text": "- supersedes [[B]]"}])
check("a supersession is two ordinary note edits", set(f) == {"b.md", "tools/a.md"} and "supersedes [[B]]" in f["tools/a.md"][1])
# The queue item for a note fix: files through queue.ts, carries the change path, and a re-check of the same note is a re-add.
files = tm.apply_edits([{"path": "b.md", "op": "append", "text": "- relates_to [[A]]"}])
items = {}
key = tm.propose("b.md", "abcdef123", {"title": "Link B to A", "rationale": "unlinked", "claims": []}, files, False, {"A"}, items)
q = [json.loads(l) for l in open(os.environ["IMPROVE_QUEUE"])]
check("a note fix is one queue item at level memory, rung note, gate-ready counts",
      len(q) == 1 and q[0]["key"] == key == "memory-b-abcdef" and q[0]["level"] == "memory" and q[0]["rung"] == "note"
      and q[0]["source"] == "dream" and q[0]["sessions"] == 1 and q[0]["days"] == 1 and q[0]["status"] == "open")
check("its change text and envelope are on disk where the item points",
      q[0]["change"].endswith("changes/memory-b-abcdef.change.md") and os.path.exists(q[0]["change"])
      and json.load(open(q[0]["change"][:-len(".change.md")] + ".json"))["memory_edits"][0]["path"] == "b.md")
tm.propose("b.md", "abcdef123", {"title": "Link B to A", "rationale": "unlinked", "claims": []}, files, False, {"A"}, items)
check("re-checking the same note re-adds its key", len({json.loads(l)["key"] for l in open(os.environ["IMPROVE_QUEUE"])}) == 1)
check("folded YAML title read whole", tm.title_of("x.md", "---\ntitle: 'a long: title that\n  wraps here'\ntype: note\n---\n") == "a long: title that wraps here")
PY
while read -r st name; do [ "$st" = PASS ] && ok "$name" || no "$name"; done < <(grep -E '^(PASS|FAIL) ' "$T/py")
grep -qE '^(PASS|FAIL) ' "$T/py" || { no "tend-memory module check did not run"; cat "$T/py"; }

echo "dream-memory: $pass passed, $fail failed"
[ "$fail" -eq 0 ]
