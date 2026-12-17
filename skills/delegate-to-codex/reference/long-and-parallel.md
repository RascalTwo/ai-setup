# Long and parallel runs

## Watching progress on a long task

For long delegations, add `--json` and tee it to a log so you can inspect what
Codex actually did (which commands it ran, what it read):

```bash
codex exec --dangerously-bypass-approvals-and-sandbox --skip-git-repo-check \
  -C "<dir>" --json --output-last-message "<scratch>/result.txt" \
  "<prompt>" < /dev/null > "<scratch>/events.jsonl" 2>&1
```

Each line is an event; `command_execution` events show the shell commands Codex
ran. If a run misbehaves, read `events.jsonl` to see why. For very long runs,
prefer launching in the background (a background Bash call) and polling the log,
rather than blocking — Codex tasks can take minutes.

## Fanning out (parallel delegation)

Independent tasks run concurrently — launch several `codex exec` calls as
background processes writing to separate result files, then collect:

```bash
codex exec ... -C repoA "task A" < /dev/null > a.log 2>&1 &
codex exec ... -C repoB "task B" < /dev/null > b.log 2>&1 &
wait
# read result-a.txt, result-b.txt
```

Each is a fully independent agent. This is where delegation shines: N tasks, zero
Claude tokens, wall-clock of the slowest one.
