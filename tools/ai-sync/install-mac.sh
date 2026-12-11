#!/bin/sh
# Installs (or reloads) the Mac's ai-sync launch agent. Safe to re-run.
set -eu
here="$(cd "$(dirname "$0")" && pwd)"
dest="$HOME/Library/LaunchAgents/com.rascaltwo.ai-sync.plist"
mkdir -p "$HOME/.agents/state/ai-sync"
launchctl bootout "gui/$(id -u)/com.rascaltwo.ai-sync" 2>/dev/null || true
sed "s#__HOME__#$HOME#g; s#__SCRIPT__#$here/ai-sync.ts#g" "$here/com.rascaltwo.ai-sync.plist" > "$dest"
launchctl bootstrap "gui/$(id -u)" "$dest"
echo "loaded com.rascaltwo.ai-sync; log: ~/.agents/state/ai-sync.log"
