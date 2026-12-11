#!/usr/bin/env bash
# The hook in tools/ttyimgspool copies nothing from a folder named in its ignore file, by whatever path a tool names it.
set -uo pipefail
pass=0; fail=0
ok(){ printf '  ✅ %s\n' "$1"; pass=$((pass+1)); }
no(){ printf '  ❌ %s\n' "$1"; fail=$((fail+1)); }

here=$(cd "$(dirname "$0")/.." && pwd)
home=$(mktemp -d); trap 'chmod -R u+rw "$home"; rm -rf "$home"' EXIT
mkdir -p "$home/private/msg" "$home/private-not" "$home/open"
for p in private/msg/a.png private-not/b.png open/c.png; do head -c 4096 /dev/zero > "$home/$p"; done
ln -s "$home/private" "$home/link"
conf="$home/ignore"

hook() { # payload on stdin; prints how many pictures are spooled afterwards
  rm -rf "$home/.agents"
  env -u HERDR_PANE_ID HOME="$home" TTYIMGSPOOL_IGNORE="$conf" python3 "$here/tools/ttyimgspool/ttyimgspool-hook.py" >/dev/null 2>&1
  find "$home/.agents" -type f ! -name .hook.log 2>/dev/null | wc -l | tr -d ' '
}
bash_call() { printf '{"hook_event_name":"PostToolUse","session_id":"s","tool_name":"Bash","tool_input":{"command":"%s"}}' "$1"; }
is() { [ "$2" = "$3" ] && ok "$1" || no "$1 (wanted $3, got $2)"; }

# GIVEN no ignore file, WHEN a command names a picture, THEN it's spooled, as before
is "no ignore file: spooled" "$(bash_call "look $home/private/msg/a.png" | hook)" 1
printf '# private\n\n%s/private/\n' "$home" > "$conf"
# GIVEN the folder is listed, THEN nothing under it is, by its own path, a link to it, or a detour
is "listed folder: not spooled" "$(bash_call "look $home/private/msg/a.png" | hook)" 0
is "through a link: not spooled" "$(bash_call "look $home/link/msg/a.png" | hook)" 0
is "through ..: not spooled" "$(bash_call "look $home/open/../private/msg/a.png" | hook)" 0
is "Read of it, with the picture in the answer: not spooled" "$(printf '{"hook_event_name":"PostToolUse","session_id":"s","tool_name":"Read","tool_input":{"file_path":"%s/private/msg/a.png"},"tool_response":{"type":"image","source":{"media_type":"image/png","data":"%s"}}}' "$home" "$(head -c 4096 /dev/zero | base64 | tr -d '\n')" | hook)" 0
is "show-image of it: not spooled" "$(printf '{"hook_event_name":"PostToolUse","session_id":"s","tool_name":"Bash","tool_input":{"command":"x"},"tool_response":{"stdout":"show-image: %s/private/msg/a.png"}}' "$home" | hook)" 0
is "copied out of it in the same command: neither is spooled" "$(bash_call "cp $home/private/msg/a.png $home/open/c.png" | hook)" 0
# AND other folders still are, even one whose name starts the same
is "a folder that only starts the same: spooled" "$(bash_call "look $home/private-not/b.png" | hook)" 1
is "another folder: spooled" "$(bash_call "look $home/open/c.png" | hook)" 1
# GIVEN an ignore file that can't be read, THEN nothing is spooled: it can't tell what is private
chmod 000 "$conf"
is "unreadable ignore file: nothing spooled" "$(bash_call "look $home/open/c.png" | hook)" 0

printf '%d passed, %d failed\n' "$pass" "$fail"
[ "$fail" -eq 0 ]
