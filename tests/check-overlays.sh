#!/usr/bin/env bash
# scripts/check-overlays.ts and scripts/overlay-pre-commit.sh against fixture overlays, under a throwaway $HOME so
# the real ~/.agents/overlays.json is never read. `bash tests/check-overlays.sh`
set -uo pipefail
REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
T="$(mktemp -d)"; trap 'rm -rf "$T"' EXIT
export HOME="$T/home"; mkdir -p "$HOME"
CHECK="$REPO/scripts/check-overlays.ts"
pass=0; fail=0; out=""; code=0
ok(){ printf '  ✅ %s\n' "$1"; pass=$((pass+1)); }
no(){ printf '  ❌ %s\n' "$1"; fail=$((fail+1)); printf '%s\n' "$out"; }
run(){ out="$(node "$CHECK" "$@" 2>&1)"; code=$?; }
says(){ grep -qF -- "$1" <<<"$out"; }

# A poster with the five beats, a diagram, and its subject named three times.
poster(){ # <dir> <subject>
  mkdir -p "$1"
  { for b in why using limits where how; do printf '<h2 data-beat="%s">%s</h2><p>%s</p>\n' "$b" "$2" "$2"; done; printf '<svg></svg>\n'; } > "$1/index.html"
}
# A good overlay named <name> under <parent>, holding one skill, <name>-skill.
good(){ # <parent> <name>
  local d="$1/$2" s="$2-skill"
  mkdir -p "$d/skills/$s"
  printf '{ "name": "%s", "description": "Acme skills.", "audience": "Everyone at Acme", "repo": "https://example.com/acme" }\n' "$2" > "$d/overlay.json"
  printf '# %s\n' "$2" > "$d/README.md"
  printf -- '---\nname: %s\ndescription: x\nrascaltwo-ai-setup:\n  kind: skill\n  state: false\n---\n' "$s" > "$d/skills/$s/SKILL.md"
  poster "$d/viz-pages/overlay-$2" "$2"; poster "$d/viz-pages/skill-$s" "$s"
}

good "$T" acme
run --overlay "$T/acme"
[ $code -eq 0 ] && says "✓ overlay acme" && ok "a good overlay passes" || no "good overlay failed"

good "$T" noid; rm "$T/noid/overlay.json"
run --overlay "$T/noid"
[ $code -eq 1 ] && says "✗ overlay.json is missing" && ok "no overlay.json fails" || no "missing overlay.json passed"

good "$T" badname; sed -i.bak 's/"name": "badname"/"name": "other"/' "$T/badname/overlay.json"
run --overlay "$T/badname"
[ $code -eq 1 ] && says 'must match the folder name, badname' && ok "a name other than the folder's fails" || no "bad name passed"

good "$T" nodesc; printf '{ "name": "nodesc", "audience": "all" }\n' > "$T/nodesc/overlay.json"
run --overlay "$T/nodesc"
[ $code -eq 1 ] && says "no description" && ok "a missing description fails" || no "missing description passed"

good "$T" noreadme; rm "$T/noreadme/README.md"
run --overlay "$T/noreadme"
[ $code -eq 1 ] && says "README.md is missing" && ok "no README fails" || no "missing README passed"

good "$T" noposter; rm -r "$T/noposter/viz-pages/overlay-noposter"
run --overlay "$T/noposter"
[ $code -eq 1 ] && says "overlay poster is missing" && ok "no overlay poster fails" || no "missing overlay poster passed"

good "$T" thin; printf '<h2 data-beat="why">thin</h2>\n' > "$T/thin/viz-pages/overlay-thin/index.html"
run --overlay "$T/thin"
[ $code -eq 1 ] && says "overlay poster missing beat(s)" && ok "an overlay poster is held to the poster structure" || no "thin overlay poster passed"

good "$T" noskillposter; rm -r "$T/noskillposter/viz-pages/skill-noskillposter-skill"
run --overlay "$T/noskillposter"
[ $code -eq 1 ] && says "noskillposter-skill — no poster" && ok "a skill without a poster fails" || no "missing skill poster passed"

good "$T" dupb; mv "$T/dupb/skills/dupb-skill" "$T/dupb/skills/acme-skill"; mv "$T/dupb/viz-pages/skill-dupb-skill" "$T/dupb/viz-pages/skill-acme-skill"
run --overlay "$T/acme" --overlay "$T/dupb"
[ $code -eq 1 ] && says "acme-skill — the same skill name is also in" && ok "a skill name in two sources fails" || no "duplicate skill name passed"

good "$T" badreq; printf -- '---\nname: s\nrascaltwo-ai-setup:\n  kind: skill\n  requires:\n    skills: [no-such-skill]\n---\n' > "$T/badreq/skills/badreq-skill/SKILL.md"
run --overlay "$T/badreq"
[ $code -eq 1 ] && says "names no-such-skill" && ok "a requires that names nothing fails" || no "bad requires passed"

# repo is optional only while nothing is committed: a git repo with a remote needs it.
mkdir "$T/r"; good "$T/r" committed; git -C "$T/r" init -q; git -C "$T/r" remote add origin https://example.com/r.git
printf '{ "name": "committed", "description": "d", "audience": "a" }\n' > "$T/r/committed/overlay.json"
run --overlay "$T/r/committed"
[ $code -eq 1 ] && says "has no repo" && ok "an overlay in a repo with a remote needs repo" || no "missing repo passed"
good "$T" local; printf '{ "name": "local", "description": "d", "audience": "a" }\n' > "$T/local/overlay.json"
run --overlay "$T/local"
[ $code -eq 0 ] && ok "repo is optional for an overlay that is not committed" || no "uncommitted overlay needed repo"

# Without --overlay: every overlay in ~/.agents/overlays.json; no list, nothing to check.
run
[ $code -eq 0 ] && says "no overlays to check" && ok "no overlays.json passes" || no "no list failed"
mkdir -p "$HOME/.agents"; printf '{ "overlays": ["~/../acme", "%s/noid"] }\n' "$T" > "$HOME/.agents/overlays.json"
run
[ $code -eq 1 ] && says "✓ overlay acme" && says "overlay noid" && ok "overlays.json lists what is checked; one failure fails the run" || no "overlays.json not honoured"
rm "$HOME/.agents/overlays.json"

# An overlay repo's pre-commit: every overlay folder in the repo, found by its overlay.json.
mkdir "$T/hooked"; git -C "$T/hooked" init -q; good "$T/hooked" ai-one; good "$T/hooked" ai-two; rm "$T/hooked/ai-two/README.md"
out="$(cd "$T/hooked" && sh "$REPO/scripts/overlay-pre-commit.sh" 2>&1)"; code=$?
[ $code -eq 1 ] && says "✓ overlay ai-one" && says "README.md is missing" && ok "the repo hook checks each overlay folder in the repo" || no "hook missed an overlay"
printf '# two\n' > "$T/hooked/ai-two/README.md"
out="$(cd "$T/hooked" && sh "$REPO/scripts/overlay-pre-commit.sh" 2>&1)"; code=$?
[ $code -eq 0 ] && ok "the repo hook passes when every overlay does" || no "hook failed a good repo"

printf '\n%d passed, %d failed\n' "$pass" "$fail"
[ "$fail" -eq 0 ]
