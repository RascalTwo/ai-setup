#!/usr/bin/env bash
# vendor.sh: copy the whole agent-run harness (both workflows and their scripts) into another repo's checkout, for a
# caller in another GitHub org (secrets: inherit only crosses repositories within one org; see README, "Where the
# harness's scripts come from"). The copies name their new home, so they fetch their scripts from it and nothing points
# back here.
#
#   tools/agent-run/vendor.sh <checkout> <owner/repo> <branch> [<scripts dir>]
#     <checkout>     a checkout of the repo that receives the copy, on <branch>
#     <owner/repo>   that repo, as callers write it on their `uses:` line
#     <branch>       the branch callers follow there (the copies fetch their scripts from its tip)
#     <scripts dir>  where the scripts go in that repo; default .github/workflows/agent-run, beside the workflows
#                    (GitHub runs only the .yml files directly in .github/workflows, so a folder there is just files)
#
# Then review, commit and push in <checkout>. Run it again to refresh: the copy is always this checkout's version.
set -euo pipefail
usage="usage: vendor.sh <checkout> <owner/repo> <branch> [<scripts dir>]"
dest=${1:?$usage}
repo=${2:?$usage}
branch=${3:?$usage}
dir=${4:-.github/workflows/agent-run}
[[ "$repo" =~ ^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$ ]] || { echo "not owner/repo: $repo" >&2; exit 1; }
[[ "$branch" =~ ^[A-Za-z0-9._/-]+$ && "$branch" != *..* && "$branch" != -* ]] || { echo "not a branch name: $branch" >&2; exit 1; }
[[ "$dir" =~ ^[A-Za-z0-9._/-]+$ && "$dir" != *..* && "$dir" != /* ]] || { echo "not a relative folder: $dir" >&2; exit 1; }
[ -e "$dest/.git" ] || { echo "not a git checkout: $dest" >&2; exit 1; }
src=$(cd "$(dirname "$0")/../.." && pwd)
from=$(git -C "$src" rev-parse --short HEAD)
note="# Vendored from RascalTwo/ai-setup ($from) by tools/agent-run/vendor.sh: edit it there and run vendor.sh again."

mkdir -p "$dest/.github/workflows"
for w in agent-run agent-run-pr; do
  { echo "$note"; sed -e "s#^  HARNESS_REPO: .*#  HARNESS_REPO: $repo#" -e "s#^  HARNESS_REF: .*#  HARNESS_REF: $branch#" \
      -e "s#^  HARNESS_PATH: .*#  HARNESS_PATH: $dir#" "$src/.github/workflows/$w.yml"; } > "$dest/.github/workflows/$w.yml"
done
grep -q "^  HARNESS_PATH: $dir$" "$dest/.github/workflows/agent-run.yml" || { echo "the HARNESS_ lines weren't rewritten" >&2; exit 1; }
rm -rf "${dest:?}/$dir" && mkdir -p "$dest/$dir"
# The scripts and their docs; their tests stay here, where they run (node --test), out of the copy's own test runner.
find "$src/tools/agent-run" -maxdepth 1 -name '*.mjs' ! -name '*.test.mjs' -exec cp {} "$dest/$dir/" \;
cp "$src/tools/agent-run/README.md" "$dest/$dir/"
echo "copied agent-run ($from) into $dest for $repo@$branch: .github/workflows/{agent-run,agent-run-pr}.yml, $dir/"
