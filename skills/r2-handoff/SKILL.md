---
name: r2-handoff
description: Hands off this conversation to a fresh agent; `/r2-handoff split` writes one handoff per parallel work stream; `/r2-handoff rescue {herdr tab | session id}` rescues an abandoned Claude session from its transcript. Agents call it too, without asking, when a work stream should continue in a fresh session (a new herdr tab, `claude --bg`, or `delegate-to-codex`); writing a handoff never ends this session.
compatibility: Needs python3 for its scripts; herdr only to resolve a tab label in rescue mode.
argument-hint: "[split | rescue <tab|session-id>] [what will the next session be used for?]"
rascaltwo-ai-setup:
  kind: skill
  state: false
  integrates:
    herdr: resolves a tab label to a Claude session (rescue mode only)
  requires:
    commands: [python3]
---

# r2-handoff

One document, two sources, and a split mode that fans one handoff into several. Every mode writes to [`template.md`](template.md); that section list is where the quality comes from. Derived from an upstream skill: see [`PROVENANCE.md`](PROVENANCE.md) before editing the first block below.

## Handoff: this session writes its own

Write a handoff document summarising the current conversation so a fresh agent can continue the work. Save to `~/.agents/state/handoffs/` (create it if missing) - not the current workspace, and never a temporary directory: handoffs are often picked up days later, and the OS cleans temp directories.

Include a "suggested skills" section in the document, naming which skills the next agent should call the Skill tool for.

Do not duplicate content already captured in other artifacts (specs, plans, ADRs, issues, commits, diffs). Reference them by path or URL instead.

Redact any sensitive information, such as API keys, passwords, or personally identifiable information.

If the user passed arguments, treat them as a description of what the next session will focus on and tailor the doc accordingly.

Cover every section of `template.md`. Done when each one is present and the final reply is the file's path.

## Split: one handoff per parallel work stream

When invoked as `split`, read `reference/split.md`. The default handoff above stays the plain one-session path.

## Auto: the session is about to be cleared

When a message starts `AUTO HANDOFF` and names an output path (it comes from [`tools/auto-handoff`](../../tools/auto-handoff/README.md), not the user), read `reference/auto.md`: it holds the `Topic:`, `Next session:` and `Waiting on you:` lines the tool reads back.

## Rescue: a session you already walked away from

When invoked as `rescue <target>`, read `reference/rescue.md`.

## Terms

- **Extracted state**: the section auto-handoff appends to an auto handoff, listing exact details (files, failed calls, recent calls, todos, SHAs and URLs) copied from the transcript by `skills/r2-handoff/scripts/extract.py`, no LLM.
