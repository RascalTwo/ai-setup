---
rascaltwo-ai-setup:
  kind: tool
  personal: true
  state: true
  deletion-policy: retain
  integrates:
    launchd: [com.rascaltwo.ai-sync]
    windows-task-scheduler: the "ai-setup sync" task
    git: a hub remote per repo
  requires:
    commands: [git, node]
---

# ai-sync

Keeps this setup's repos in step between two machines through a private git hub, every 30 minutes, never resetting work away, and re-runs `install.ts` when ai-setup moved. It is personal: the installer never schedules it, and you set it up by hand below. Why it works this way: `docs/adr/2026-12-01-sync-both-machines-through-a-nas-hub.md`. Reading its log: the `ai-sync` skill.

## Config: `~/.agents/ai-sync.json`

Machine-specific values live here, never in this repo: a plain file on each machine, written once by hand. It is a handful of lines that rarely change, and a machine needs it before it can sync anything, so it is not itself synced.

```json
{
  "hub": "https://git.example.ts.net/you",
  "repos": { "Desktop/Code/ai-setup": "private/trunk", "notes": "main" },
  "links": { ".agents/overlays.json": "Desktop/Code/my-private/overlays.json" }
}
```

`repos` maps a home-relative path to the one branch that syncs; a missing repo is cloned from `<hub>/<folder name>.git`. `links` maps a home-relative link to a home-relative target, and each run creates any that are missing. Use it for machine-local files you keep in a private repo; it can be left out.

## Set up a machine

1. Add a `hub` remote to each repo, and give the machine a token for the hub.
2. Write `~/.agents/ai-sync.json` (copy the other machine's; on Windows it lives at `%USERPROFILE%\.agents\ai-sync.json`).
3. Schedule it. Mac: `sh install-mac.sh`, which loads `com.rascaltwo.ai-sync` with your paths. PC: `powershell -File windows\register-task.ps1`, which registers the "ai-setup sync" task.
4. Run it once by hand (`node ai-sync.ts`), then read the log.

`--force` re-runs `install.ts --externals` even when nothing moved.

## Tests

`node --test ai-sync.test.ts` runs against real throwaway git repos: a bare hub and two clones.
