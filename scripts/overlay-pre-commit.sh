#!/bin/sh
# An overlay repo's pre-commit: check every overlay in the repo against docs/overlays.md, in ai-setup's
# scripts/check-overlays.ts. Install it by putting this one line in the repo's pre-commit hook:
#
#   sh ~/.agents/ai-setup/scripts/overlay-pre-commit.sh || exit 1
#
# It judges the working tree, not the index. Deliberate override: git commit --no-verify
NODE="$(command -v node || echo /opt/homebrew/bin/node)" # GUI git clients run hooks without a login PATH, where nvm's node is absent.
exec "$NODE" "$(dirname "$0")/check-overlays.ts" --in "$(git rev-parse --show-toplevel)"
