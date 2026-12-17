---
name: wait-for-github-workflow
description: Waits for a GitHub Actions workflow run to complete by polling its status. Use when the user asks to "wait for the run to finish" or "poll until the Actions run completes".
compatibility: Needs the GitHub CLI (gh), signed in, and jq.
rascaltwo-ai-setup:
  kind: skill
  state: false
  integrates:
    github: actions run polling via gh cli
  requires:
    commands: [gh]
---

Wait for a GitHub Actions workflow run (or a specific job within it) to complete by polling its status.

## Usage
Provide either:
- A run ID (e.g. `22379581209`)
- Or say "latest" and optionally a workflow filename (e.g. `deploy.yml`) to auto-detect the most recent run
- Optionally add `--job <name>` to wait only for a specific job (substring match, case-insensitive)

## Steps

Run the polling script (single Bash call, timeout 600000ms):

```bash
~/.agents/skills/wait-for-github-workflow/scripts/wait-for-github-workflow.sh <run-id-or-latest> [workflow-file] [--job <job-name>]
```

Examples:
- `~/.agents/skills/wait-for-github-workflow/scripts/wait-for-github-workflow.sh 22379581209`
- `~/.agents/skills/wait-for-github-workflow/scripts/wait-for-github-workflow.sh latest deploy.yml`
- `~/.agents/skills/wait-for-github-workflow/scripts/wait-for-github-workflow.sh latest deploy.yml --job build`
- `~/.agents/skills/wait-for-github-workflow/scripts/wait-for-github-workflow.sh latest deploy.yml --job test`

The script handles resolving "latest", polling every 20 seconds, and reporting the final result.

When `--job` is used, the script returns as soon as that job completes (success or failure) without waiting for the full run. The job name is matched as a case-insensitive substring.

If the run/job failed, suggest running `/analyze-github-workflow-failure <run-id>` to investigate.
