---
rascaltwo-ai-setup:
  kind: tool
  state: false
  integrates:
    claude-code-hooks: [PreToolUse Bash]
  requires:
    commands: [node]
---
# json-capture

A Claude Code PreToolUse hook that refuses `producer | python3 -c '…json.load(sys.stdin)…'`. When the producer prints anything but JSON (an HTML error page, "not logged in", an empty body), the parse error replaces the output that explained it, and the agent reruns blind. AGENTS.md §9 already says to capture output to a file first; this makes that hold. The refusal hands over the capture-then-parse form.

Allowed, because nothing is lost: `cat`, `echo` or `printf` as the producer, a redirected file (`python3 … < f.json`), any pipe to something other than Python (`| jq`), and text inside quotes or a heredoc body.

Test: `node --test tools/json-capture/json-capture.test.mjs`.
