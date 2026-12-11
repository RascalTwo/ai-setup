#!/bin/sh
# Pastes chunk files into the focused Notepad tab in the VDI (native Horizon client), one by one, and checks
# Notepad's character count after each against the running total chunk.py printed. Stops on the first mismatch.
# Usage: bring-in.sh <chunk dir> <chunk.py output> <first chunk index>
# Needs Horizon frontmost with the Notepad tab focused; stops if the user brings another app forward.
set -u
dir=$1 counts=$2 i=$3
B=~/.agents/state/omnissa-horizon-vdi/bin OCR=~/.agents/state/omnissa-horizon-vdi/ocr
shot=~/.agents/state/omnissa-horizon-vdi/shots/bring-in.png
# OCR misreads the count on a whole-window capture (8,388,572 read as 388572), so read the status bar alone,
# cropped from the bottom-left of the window (Notepad maximized) and enlarged 3x.
count() {
  screencapture -x -o -l "$($B/winid)" "$shot" || return
  h=$(sips -g pixelHeight "$shot" | awk '/pixelHeight/ { print $2 }')
  sips -c 90 900 --cropOffset $((h - 168)) 0 "$shot" --out "$shot" >/dev/null && sips -z 270 2700 "$shot" --out "$shot" >/dev/null
  "$OCR" "$shot" | /usr/bin/grep -o '[0-9,]* characters' | tr -d ', characters'
}
while f=$(printf '%s/%03d.txt' "$dir" "$i"); [ -f "$f" ]; do
  want=$(awk -v i="$i" '$1 == i { print $3 }' "$counts")
  pbcopy < "$f"; sleep 3 # Horizon syncs the Mac clipboard into the guest
  $B/vdi-chord ctrl+end || exit 4
  $B/vdi-chord ctrl+v || exit 4
  last= got= t=0
  while [ $t -lt 60 ]; do # Notepad takes a big paste in over a few seconds: wait until the count holds still
    sleep 3; t=$((t + 3)); got=$(count)
    [ "$got" = "$want" ] && break
    [ $t -ge 9 ] && [ -n "$got" ] && [ "$got" = "$last" ] && break # still for 3 s, after the paste had time to start
    last=$got
  done
  if [ "$got" != "$want" ]; then echo "STOP chunk $i: Notepad shows ${got:-nothing}, expected $want"; exit 1; fi
  echo "ok chunk $i: $got"
  i=$((i + 1))
done
pbcopy < /dev/null # leave nothing of the file on the Mac clipboard
echo "DONE"
