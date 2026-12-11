# Multi-turn delegation: resume, questions and blockers

Understand this before delegating anything non-trivial:

- **One `codex exec` call = one full autonomous turn**, not one action. Inside a
  single call Codex runs its own agent loop (read, run commands, edit, re-check,
  many steps) until it decides the turn is done. A big multi-step task can
  complete in a single call.
- **It never blocks mid-run to ask you a question.** In `exec` mode approvals are
  off, so Codex decides for itself and proceeds; a failed command is fed back to
  Codex to recover from, not to you. It will **not hang** waiting on a human. If
  it truly needs something, it ends the turn and states the question/blocker/
  assumption in its **final message**.
- **You are not limited to one shot.** `codex exec resume <thread_id> "<reply>"`
  continues the *same session with full memory* (verified: a value set in turn 1
  is recalled in a separate turn-2 process). So the delegation loop is:

  ```
  codex exec "<task>"            # Codex works a turn, returns final message
  read the final message:
    done            → collect result
    asked / blocked → resume with the answer:
      codex exec resume <thread_id> \
        --dangerously-bypass-approvals-and-sandbox --skip-git-repo-check \
        --output-last-message result.txt "<your answer / next instruction>" < /dev/null
  # repeat until done
  ```

  **Claude Code is the orchestrator that answers Codex's questions on the user's
  behalf** — pull the answer from the conversation, or ask the user, then resume.
  This makes it an interactive session, just at turn boundaries rather than a
  live blocking prompt.

**Capturing the `thread_id` to resume:** run turn 1 with `--json` and grab the
`thread.started` event's `thread_id` (a UUID); or skip the id and use
`codex exec resume --last`. Do NOT use `--ephemeral` if you intend to resume —
ephemeral sessions aren't persisted and can't be resumed.

**Resume flag notes:** put options *before* the positional `<thread_id>` and
`<prompt>`. `-C`/`--cd` is **not** a resume flag — the working dir is inherited
from the original session. `--output-last-message`, `--output-schema`, `--json`,
and the bypass flags all work on resume.

**Making "needs input" machine-detectable:** pair resume with `--output-schema`
and a status field, e.g. `{"status": "done"|"needs_input", "question": "...",
"result": "..."}`. Then branch on `status` instead of parsing prose to decide
whether to resume.

**Approval caveat:** bypass mode means Codex never asks permission before risky
actions — it just does them. There is no "ask before acting" in headless exec;
that only exists in the interactive TUI. That's the price of unattended delegation.
