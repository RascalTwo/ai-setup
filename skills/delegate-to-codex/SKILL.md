---
name: delegate-to-codex
description: "Hands a task to the headless OpenAI Codex CLI, billed to ChatGPT instead of Claude tokens. Use for \"delegate to codex\", \"have codex do it\", \"offload to codex\", a GPT second opinion, or saving Claude quota. \"code X\"/\"codecs\" mean Codex."
compatibility: Needs the OpenAI Codex CLI (codex) on PATH, signed in to ChatGPT.
rascaltwo-ai-setup:
  kind: skill
  state: false
  integrates:
    codex: headless exec subagent
  requires:
    commands: [codex]
---

# Delegate to Codex

Run the OpenAI **Codex CLI** as a headless sub-agent via `codex exec`. Codex does
the actual work (reads files, edits code, runs commands, answers questions) and
returns a result you collect and relay. Because Codex authenticates with the
user's **ChatGPT subscription**, none of this consumes Claude tokens — that is
the entire point of delegating.

Think of it as the `Agent` tool, but the compute is on OpenAI's dime.

## When to reach for this

- The user explicitly wants Codex to do the work ("delegate to codex", "let codex handle it").
- A task is token-heavy or long-running and the user wants to conserve Claude quota/context.
- You want an independent second opinion from a different model on a diff or design.
- Several independent tasks can run in parallel cheaply.

Do **not** use it when the user asked *Claude* to do something, for trivial work
where the ~5-10s Codex startup isn't worth it, or when Codex isn't authenticated.

## Preflight (once per session, cheap)

```bash
codex login status   # want: "Logged in using ChatGPT"  → work is billed to ChatGPT, not Claude
```

If it says logged out / API key, tell the user — running on an API key would spend
real OpenAI money, and the token-saving rationale still holds vs. Claude but flag it.
`codex --version` confirms the CLI is installed (`~/.local/bin/codex`).

## The core invocation

Default to **full access, no sandbox** — the user runs this on their own machine
and wants Codex to actually get the job done without babysitting:

```bash
codex exec \
  --dangerously-bypass-approvals-and-sandbox \
  --dangerously-bypass-hook-trust \
  --skip-git-repo-check \
  --trust \
  -C "<working-dir>" \
  --output-last-message "<scratch>/result.txt" \
  "<the full task prompt>" < /dev/null
```

Then read `<scratch>/result.txt` — that file holds Codex's final message, clean,
with none of the streaming noise. Relay/act on it.

**Brief it like a subagent that starts cold.** Codex has none of this conversation's context and cannot ask follow-ups mid-run, so front-load everything:

- State the **goal** and the **definition of done** concretely.
- Name **exact file paths** and the **working dir** (via `-C`).
- If you want a specific return shape, use `--output-schema` or say "end your final message with just X" so `--output-last-message` is clean.
- **When the context is already a document, pass the PATH, not the contents.** If the task was written up by `r2-handoff` (or any spec/plan/ADR already on disk), point Codex at the file: `codex exec ... "Read <path> and continue the work described there" < /dev/null`. That keeps the artifact reviewable before launch, re-runnable after a bad turn, and handable to a Claude background session instead (`claude --bg --name "<name>" "Read <path> and continue"`) without rewriting the prompt. Inlining a long summary buries it in one process's arguments, where nothing can read it again.

Flag-by-flag, why each matters:

- `--dangerously-bypass-approvals-and-sandbox` — the YOLO switch. No approval
  prompts (there's no human at the keyboard in a delegated run) and no sandbox,
  so Codex can edit files and run commands freely. This is the intended default
  here. To lock a call down instead, drop this flag and use
  `-s read-only | workspace-write | danger-full-access` for a graduated sandbox.
- `--dangerously-bypass-hook-trust` — skips the first-run "trust this hook?" prompt
  for any Codex lifecycle hooks (e.g. an rtk rewrite hook). Without it a headless
  run can hang on an un-trusted hook.
- `--skip-git-repo-check` — lets Codex run outside a git repo. Harmless inside one.
- `--trust` — since Codex 0.169, `exec` keeps the project's `.codex/config.toml` and its MCP servers off in an untrusted directory, even with the bypass flag (`AGENTS.md` still loads). `--trust` loads them, and **saves** `trust_level = "trusted"` for `-C` in `~/.codex/config.toml`, for this and every later run, even with `--ephemeral`. Use it for the user's own repos. For a cloned or unfamiliar directory, drop it. See `docs/adr/2026-11-14-pass-trust-when-delegating-to-codex.md`.
- `-C <dir>` — Codex's working root. Set it to the repo/folder the task is about.
- `--output-last-message <file>` — **the clean way to collect the answer.** Always
  use this instead of scraping stdout.
- `< /dev/null` — **required.** Without stdin redirected, `codex exec` blocks on
  "Reading additional input from stdin..." and hangs forever. This is the #1
  gotcha.

Optional additions:

- `-m <model>` — pick a model (e.g. `-m gpt-6.3-astra`). Omit to use the configured default.
- `--oss --local-provider ollama` — run against a **local** model instead — literally
  zero cost, no cloud tokens at all. Good for cheap/bulk/offline delegation; weaker
  than the cloud model, so reserve for simpler tasks.
- `--ephemeral` — don't persist the session to disk (good for throwaway one-shots).
- `--json` — stream events as JSONL to stdout (see `reference/long-and-parallel.md`).

## Interaction model: a turn-based agent

One `codex exec` call is one autonomous turn: Codex runs its own agent loop until it decides the turn is done, and it never blocks to ask you a question (approvals are off in `exec`; a question or blocker comes back in its final message). When the final message asks a question or reports a blocker, or you need to continue a session, read `reference/multi-turn.md` (resume with the answer, capturing the `thread_id`, making "needs input" machine-detectable).

When you need a JSON result instead of prose, read `reference/structured-output.md`. For runs over a few minutes or several tasks at once, read `reference/long-and-parallel.md`.

## Gotchas

- **`-a` / `--ask-for-approval` is NOT an `exec` flag**: it's top-level only. `exec` is non-interactive by design; control execution with `-s` or the bypass flag instead.
- **Codex loads the user's `~/.codex` skills** on each run: a minor context tax, occasionally a "descriptions shortened" warning. Harmless.
- Startup is ~5-10s even for trivial prompts; that's the floor, not a bug.
