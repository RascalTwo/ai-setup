---
rascaltwo-ai-setup:
  kind: tool
  state: false
  integrates:
    claude-code-hooks: [PreToolUse Bash]
  requires:
    commands: [node]
---
# sed-inplace

A Claude Code PreToolUse hook, active on macOS only, that refuses GNU-style in-place `sed`: `sed -i 's/a/b/' f`, `sed -i -e …`, `sed -Ei …` and `--in-place`. The Mac has BSD sed, which reads the word after `-i` as a backup suffix, so the call fails with `unterminated substitute pattern` (or, with `-e`, leaves an `f-e` backup file) and the rest of a `&&` chain never runs. In past sessions that skipped a copy to the PC and left a ticket marked open. The refusal points to the Edit tool or the BSD form.

Allowed, because they work: the BSD forms `sed -i '' …`, `sed -i .bak …` and `sed -i.bak …`; any `sed` without `-i`; text inside quotes (`ssh pc "sed -i …"` runs on the PC) or a heredoc body.

Test: `node --test tools/sed-inplace/sed-inplace.test.mjs` (`SED_INPLACE_ANY_OS=1` turns the hook on off macOS).
