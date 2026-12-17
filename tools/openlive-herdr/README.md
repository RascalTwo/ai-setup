---
rascaltwo-ai-setup:
  kind: tool
  state: true
  deletion-policy: delete
  integrates:
    openlive: [acpCommand:claude-code]
    herdr: [workspace, tab, pane run]
    claude-code: [statusLine]
  requires:
    commands: [node, herdr]
  platforms: macOS
---
# openlive-herdr

Makes an OpenLive voice session visible and typeable in herdr. OpenLive (the local voice app) drives Claude Code through an ACP adapter (ACP is the Agent Client Protocol: JSON-RPC over stdio) that it starts headless: no terminal shows the session, you cannot type to it, and the adapter runs its own bundled Claude Code, not the one you installed. This tool sits in the middle and changes none of what OpenLive sees.

- `wrapper.mjs` is what OpenLive starts instead of the adapter. It starts the real adapter with `CLAUDE_CODE_EXECUTABLE` set to your installed `claude` and your login shell's `PATH`, and relays every line both ways byte for byte. Its stdout is the ACP channel, so it prints nothing else; its log is `~/.agents/state/openlive-herdr/logs/wrapper.log`.
- On a session's first turn (not its creation: OpenLive starts and drops warm-up sessions that never get one) the wrapper opens a herdr tab in the workspace labelled `OpenLive` (created on demand, named `OpenLive · HH:MM`) running `view.mjs`. Tabs are never closed by the tool.
- `view.mjs` is a small chat view: it shows each turn live (OpenLive's and yours), tool names and permission questions, has an input line, and shows your own `statusLine.command` from `~/.claude/settings.json` at the bottom, fed a payload built from ACP data (model, effort and context from the session; rate limits from the newest `ai-tidemark` line).
- Text you type is sent to the same adapter session as a prompt of its own. A second Claude process on the same session forks the conversation (proved in the spec's PoC runs), so there is only ever one.
- When OpenLive lets the session go, the view replaces itself with `claude --resume <sessionId>` in the session's folder.

## Setup (once)

OpenLive has no screen for this setting. Add one key to `~/.openlive/settings.json` (OpenLive reads the file fresh each time it starts an agent, so no restart is needed); the agent id is `claude-code`, and any other key is silently ignored:

```
"acpCommand:claude-code": "node /Users/jmilliken/.agents/ai-setup/tools/openlive-herdr/wrapper.mjs"
```

Removing the key restores stock behaviour. Optional env: `OPENLIVE_HERDR_ADAPTER` replaces the adapter command (default `npx -y @agentclientprotocol/claude-agent-acp@0.100.0`).

## Limits

- No typing once OpenLive has let the session go: the view is then plain `claude --resume`.
- A typed turn is not spoken and not shown in OpenLive, and its updates are dropped there (OpenLive renders only turns it started).
- A typed turn cannot use OpenLive's own tools (computer use): OpenLive's tool server refuses calls made outside one of its turns.
- Turns never overlap: a typed prompt waits for OpenLive's turn in flight; an OpenLive prompt that arrives during a typed turn is held, then forwarded when it ends.
- Permission questions in a typed turn are answered in the view only. OpenLive's own turns keep OpenLive's approval path (Flow's bypass mode and auto-approval pass through unchanged).
- One tab per adapter process (its first session). If herdr is missing, the relay carries on silently.
- The view keeps no scrollback; `claude --resume` afterwards has the full history.

Test: `node --test tools/openlive-herdr/openlive-herdr.test.mjs`.

## Terms

- **wrapper**: `wrapper.mjs`, the pass-through process OpenLive starts in place of the ACP adapter.
- **view**: `view.mjs`, the chat view that runs in the herdr tab.
- **injected turn**: a `session/prompt` the wrapper sends itself (id `olh-<n>`, never forwarded to OpenLive) for text typed in the view.
