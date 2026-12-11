# Auto: the session is about to be cleared

Reached when a message starting `AUTO HANDOFF` names an output path; it comes from [`tools/auto-handoff`](../../tools/auto-handoff/README.md), not the user. The session is cleared and resumed from the document with no human in between, so:

- Ask nothing. Write the default handoff (the "Handoff" section of `SKILL.md`) to the given path, not a new one.
- Right after the lineage line, add `Topic: <at most 12 words: what you were doing, what remains>`. It is shown to the user, who may not have seen this session for an hour.
- Right after `Topic:`, add one `Next session:` line, copied exactly from these three options (nothing else is honoured; there is no Opus high):
  - `Next session: model haiku, effort high`: mechanical, well-specified work.
  - `Next session: model sonnet, effort high`: mechanical coding and research with a clear spec.
  - `Next session: model opus, effort medium`: the default: ordinary coding and research, ambiguous design, or work that can lose data.
  Auto handoff types `/model` and `/effort` after `/clear`, when the cache is already gone, so the switch is free. Leave the line out to keep this session's own model and effort. Auto handoff only ever keeps or raises them: a lower choice is ignored.
- When nothing is left that the next session could start without the user (an answer, a login, an approval, a review), add a `Waiting on you:` block right after `Next session:` (or `Topic:`): the heading line, then one `- ` bullet per thing they owe, as many as it takes, ending at a blank line. Auto handoff then clears and types the continue prompt with those items in front, but does not send it, so no fresh session spends tokens only to say it is waiting. Leave it out if any agent work remains; the user can answer then.
- In section 3, list every background task that outlives `/clear` (background Bash, Monitors, scheduled tasks): its ID, what it does, and its output path. Subagents and workflows do not survive; auto handoff waits for them.
- When the remaining steps fall into independent streams (the Partition test in `split.md`), add one line suggesting `/r2-handoff split`. Never split.
- If the user asked a question that is still unanswered, put it first in section 8, so the next session asks it again.

Done when the file exists at the given path; end the turn with its path and nothing else.
