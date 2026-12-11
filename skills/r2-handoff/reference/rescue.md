# Rescue: a session you already walked away from

`rescue <target>`: the session is never resumed, so its expired prompt cache is never rewritten. `<target>` is a herdr tab label, a tab or pane id, or a session id; any words after it say what the next session is for. Claude Code sessions only. `<skill folder>` is the folder holding `SKILL.md`. `<skill folder>` is the folder holding `SKILL.md`.

1. **Resolve.** Run `python3 <skill folder>/scripts/resolve.py <target>`. Done when it prints one session as JSON (`session_id`, `transcript`, `title`, `age_minutes`). On an ambiguous match, ask the user which.
2. **Digest.** Run `python3 <skill folder>/scripts/digest.py <transcript> > ~/.agents/state/handoffs/digest-<first 8 of session_id>.md`. It keeps every user message, the assistant's text, one line per tool call and the last turns verbatim; it drops tool results and thinking.
3. **Write.** Dispatch one general-purpose subagent with the prompt below, filled in. Relay its path and summary to the user; read the document back into this context only on request.

```
Write ONE file only: ~/.agents/state/handoffs/handoff-<tab or title slug>-<first 8 of session_id>.md. Change nothing else; run only read-only commands.

Context: a Claude Code session (<tab> / "<title>", id <session_id>, cwd <cwd>) went idle and its prompt cache expired; no handoff was written. Write the handoff for a FRESH session. The user dictates by voice, so odd words may be homophones. <If the user gave a focus: the next session will be used for: <focus>.>

PRIMARY INPUT, read fully: <digest path>. It holds the user's messages, the assistant's text (clipped), tool calls as one line each, tool errors and the last turns; tool results and thinking are dropped.
FULL TRANSCRIPT, for targeted lookups only, never read whole: <transcript>. When the digest leaves a fact open (did a command succeed, what did a test print, why was an approach rejected, did the assistant retract something), grep or jq for it. Count the lookups.

Follow <skill folder>/template.md, and add the "suggested skills" section. Check every path with ls, and read-only `git status`/`git log`, so the document states the state now.

Reply with only: the output path, a 4-line summary, the lookup count, and where the digest was insufficient. Under 200 words.
```

Done when the subagent's reply names an output file that exists.
