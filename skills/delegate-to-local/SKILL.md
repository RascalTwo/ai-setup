---
name: delegate-to-local
description: "Hands a small, well-specified coding task to a local model in Claude Code (Inkling 2 Mini through Ollama by default; Qwen4 on llama-server when asked), costing no Claude or ChatGPT quota. Use when the user says \"delegate to local\", \"use Inkling\", \"use Qwen4\", \"run it locally\", or asks to save quota with a local model. Never trigger it on usage level alone."
compatibility: Needs the claude CLI, ollama with a local model pulled, and python3 for its scripts.
rascaltwo-ai-setup:
  kind: skill
  state: true
  integrates:
    claude-code: headless local-model subagent
  requires:
    commands: [ollama, claude]
---

# Delegate to local

One launcher runs **one Claude Code turn on `inkling-2-mini`** (Thinking Machines, looped MoE, ~3.4B active, 20 GB) through Ollama's Anthropic-compatible endpoint. It runs with an isolated config folder plus `--safe-mode`, so none of the user's hooks, MCP servers, skills, plugins or CLAUDE.md load. It works like `delegate-to-codex`, but the compute is this Mac.

The local model is much weaker than you. Delegate **small, well-specified tasks with a test or an exact check**: implement a function against tests, fix a named bug, a one-file edit. Keep design, ambiguity and anything needing judgement or broad repo reading for yourself.

## Run it

```bash
~/.agents/skills/delegate-to-local/scripts/delegate-local.py -C <working-dir> "<task prompt>"
```

Options: `--minutes N` time limit (default 30), `--resume <session_id>` continue a previous run, `--model M` (default `inkling-2-mini`; `qwen4` is the opt-in below).

Run it as a background Bash call (`run_in_background: true`): a task takes 1-7 min, and the first call adds ~30 s to load the model. When it finishes, it prints one line (`done` / `error` / `timed out after N min`, the run folder, the session id) and exits 0 / 1 / 124. Stopping the launcher (or its background task) stops the local run with it. Read **`<run folder>/result.md`**, not stdout. The run folder (`~/.agents/state/delegate-to-local/runs/<timestamp>/`) also holds `session_id`, `meta.json`, raw `stdout.json` and `stderr.log`.

Full access in place: it runs with `--dangerously-skip-permissions` in `<working-dir>`, like Codex's bypass mode. Prefer a git repo with a clean tree as the working dir, so the change is a reviewable diff.

The launcher checks before starting and exits 2 with a message saying what to do (Ollama not answering, model missing, another model or another run in the way). Relay it to the user; act on it only with their go-ahead. Read `reference/refusals.md` when it exits 2.

`--model qwen4` is opt-in: Qwen4-35B-A3B on llama-server, faster but less proven; Inkling stays the default. When the user asks for Qwen4 (or `--model qwen4`, the home PC, or herdr's Qwen4 picker), read `reference/qwen4.md`.

## One call is one turn

Inside one call the model runs its own agent loop (read, edit, run tests) until it decides the turn is done. It never blocks to ask. If it needs something, it ends the turn with a question in `result.md`. Answer it (from the conversation, or ask the user) and continue the same session:

```bash
delegate-local.py -C <working-dir> --resume <session_id> "<your answer / next instruction>"
```

The session id is fixed before the run starts, so a timed-out run can be resumed too.

## Writing the task prompt

Brief it as `delegate-to-codex` does ("Brief it like a subagent that starts cold": goal, definition of done, exact paths, the PATH of a task already written down). Here that means:

- The definition of done is the test command that must pass, or the precise change.
- File paths are relative to the working dir. Name the files it must not touch (tests).
- A written task is passed as "Read TASK.md and do what it says."
- Ask it to end with a one-paragraph summary of what it changed.

## Check the work yourself

The model saying "done" is a claim, not a result. Before you report the task as done:

1. Read the diff (`git -C <dir> diff`, or the files it names). Look for edits outside the task, deleted or weakened tests, and stubs.
2. Run the tests or the check yourself.
3. Fix small slips yourself, or resume the session with what's wrong. Report what you verified.

On `timed out after N min`, tell the user exactly that, show `git diff` of what it changed so far, then resume with a narrower instruction or finish the work yourself.

## Terms

- **memory gate**: `delegate-to-local`'s check before loading Qwen4: it measures wired and available memory, refuses only when the ~23 GB model can't fit beside what's already wired, warns when other apps will be swapped out, and lists the biggest memory users either way, never stopping anything itself.
