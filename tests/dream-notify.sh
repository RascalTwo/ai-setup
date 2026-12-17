#!/usr/bin/env bash
# dream notify.sh check: what it spools into a throwaway herald queue, never the real
# one. `bash tests/dream-notify.sh`
set -uo pipefail
REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
T="$(mktemp -d)"; trap 'rm -rf "$T"' EXIT
N="$REPO/skills/dream/scripts/notify.sh"
export DREAM_STATE="$T/state" DREAM_HERALD_QUEUE="$T/mailroom/queue/now"
mkdir -p "$DREAM_STATE" "$T/mailroom/queue"

pass=0; fail=0
ok(){ printf '  ✅ %s\n' "$1"; pass=$((pass+1)); }
no(){ printf '  ❌ %s\n' "$1"; fail=$((fail+1)); }
spooled(){ ls "$DREAM_HERALD_QUEUE"/*.json 2>/dev/null | wc -l | tr -d ' '; }
last(){ jq -r "$1" "$(ls "$DREAM_HERALD_QUEUE"/*.json | tail -1)"; }
reset(){ rm -rf "$DREAM_HERALD_QUEUE"; }

bash "$N" ok 2>/dev/null
[ "$(spooled)" -eq 0 ]                                  && ok "clean night: silent"                    || no "spooled on a clean night"

bash "$N" partial "Ollama busy" 2>/dev/null
[ "$(spooled)" -eq 1 ]                                  && ok "partial night: one message"             || no "spooled $(spooled)"
[ "$(last .type)" = dream ]                             && ok "entry type is dream"                    || no "type $(last .type)"
last .dream.text | grep -q "night was partial: Ollama busy" && ok "says why"                      || no "text: $(last .dream.text)"
[ -z "$(ls "$DREAM_HERALD_QUEUE"/*.tmp 2>/dev/null)" ]  && ok "no .tmp left (atomic rename)"           || no ".tmp left behind"

reset; bash "$N" failed "environment not ready" 2>/dev/null
[ "$(spooled)" -eq 1 ] && last .dream.text | grep -q "failed: environment not ready" \
                                                        && ok "failed night says so"                   || no "silent on failure"

reset; bash "$N" skipped 2>/dev/null
[ "$(spooled)" -eq 0 ]                                  && ok "battery skip: silent"                   || no "spooled on a skip"

rm -rf "$T/mailroom"; bash "$N" failed x 2>/dev/null; rc=$?
[ "$rc" -eq 0 ] && [ ! -d "$T/mailroom" ]               && ok "no mailroom: exits 0, creates nothing"  || no "rc $rc or created mailroom"

printf '\n%d passed, %d failed\n' "$pass" "$fail"
[ "$fail" -eq 0 ]
