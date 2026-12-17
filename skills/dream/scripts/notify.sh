#!/usr/bin/env bash
# dream — tell Joseph, through herald's Discord DMs, that a night failed.
#
#   usage: notify.sh <status> [error]      (nightly.sh calls it last, after the heartbeat)
#
# What dream finds goes to the improvement queue and the weekly review shows it, so a clean night
# says nothing. A night that failed or sat a stage out gets one message: silence would read as
# "nothing to review", which is how the dream before this one died.
#
# Delivery is a `dream` entry in herald's `now` queue (retinue's mailroom), written
# the way @r2/contracts/spool writes: .tmp then rename. No mailroom → no message,
# never an error: the nightly must not fail because a notifier is absent.
set -uo pipefail

STATUS="${1:-}"
ERROR="${2:-}"
STATE="${DREAM_STATE:-$HOME/.agents/state/dream}"
QUEUE="${DREAM_HERALD_QUEUE:-$HOME/retinue/members/mailroom/queue/now}"

case "$STATUS" in ok|skipped) exit 0 ;; esac   # skipped = on battery: nothing ran, nothing to say
[ -d "$(dirname "$QUEUE")" ] || { echo "dream/notify: no herald queue at $QUEUE, not notifying" >&2; exit 0; }

text="dream's night was $STATUS: ${ERROR:-see $STATE/logs}"

id=$(uuidgen | tr '[:upper:]' '[:lower:]')
ms=$(( $(date +%s) * 1000 ))
mkdir -p "$QUEUE"
jq -n --arg id "$id" --arg at "$(date -u +%Y-%m-%dT%H:%M:%S.000Z)" --arg text "${text:0:1500}" \
  '{id: $id, receivedAt: $at, type: "dream", dream: {text: $text}}' > "$QUEUE/$ms-$id.tmp" \
  && mv "$QUEUE/$ms-$id.tmp" "$QUEUE/$ms-$id.json"
echo "dream/notify: spooled: $text" >&2
