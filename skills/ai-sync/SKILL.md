---
name: ai-sync
description: "Keeps this setup's repos in step between two machines (a Mac and a Windows PC) through a private git hub, every 30 minutes, never resetting work away, and re-runs install.ts when ai-setup moved. Use when asked why a change didn't reach the other machine, about a sync conflict or stashed edits, to read the sync log, or to set the sync up on a new machine."
compatibility: Needs git and the ai-sync tool from this repo (tools/ai-sync, set up by install.ts).
rascaltwo-ai-setup:
  kind: skill
  personal: true
  state: true
  state-owner: ai-sync
  requires:
    tools: [ai-sync]
---

# ai-sync

Every 30 minutes on each machine, the `ai-sync` tool (`~/.agents/ai-setup/tools/ai-sync/ai-sync.ts`) walks the repos in `~/.agents/ai-sync.json`. For each one, on its configured branch only, it stashes uncommitted tracked edits, fetches the `hub` remote, fast-forwards or rebases local commits onto it, pushes, and reapplies the edits. It never resets work away. Why it works this way: `docs/adr/2026-12-01-sync-both-machines-through-a-nas-hub.md`.

## Read the log first

`~/.agents/state/ai-sync.log` gets one line per run (`run on <host>: 4 in step, 1 pulled, …`) plus one per repo that did something. Look for these:

- **`CONFLICT rebasing`**: the machine's commits were left as they were. Resolve with the command the line gives (`git -C <dir> rebase hub/<branch>`), then the next run pushes.
- **`edits conflict with what came in`**: the tree is at the new commit, and the uncommitted edits are in `stash@{0}` (`ai-sync: edits set aside during sync`). Run `git stash pop` and resolve.
- **`on "<branch>", not <branch>; left alone`** or **`a rebase … in progress`**: by design. Finish or switch back.
- **`can't reach hub`**: the hub is down or the tailnet is off. Nothing changed, and nothing is lost.

No line at all for a run means the job didn't start. On the Mac, run `launchctl print gui/$(id -u)/com.rascaltwo.ai-sync` and check `~/.agents/state/ai-sync/launchd.err`. On the PC, run `schtasks /query /tn "ai-setup sync" /v`.

## Config and setup

The tool's `README.md` (`~/.agents/ai-setup/tools/ai-sync/README.md`) covers `~/.agents/ai-sync.json` and how to set up a machine. Read it when asked to add a repo or a machine.
